import type { PlatformEnv } from "@/platform/env";
import { base64ToBytes, toBase64Url } from "@/platform/security/encoding";

export interface AlumniSheetsConfig {
  sheetId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

export type AlumniSheetsConfigResult =
  | { ok: true; config: AlumniSheetsConfig }
  | { ok: false; reason: "not_configured" | "invalid_config" };

export type SheetsFailureReason = "not_configured" | "retryable" | "permanent";

export type SheetsResult<T> =
  { ok: true; data: T } | { ok: false; reason: SheetsFailureReason; status?: number };

export type SheetCell = string | number | boolean | null;

const GOOGLE_SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Reads the legacy `ALUMNI_SETTINGS` JSON shape:
 * `{"auth": {service account credentials}, "sheet": "<spreadsheet id>"}`.
 */
export function parseAlumniSheetsConfig(
  env: Pick<PlatformEnv, "ALUMNI_SETTINGS">,
): AlumniSheetsConfigResult {
  const raw = env.ALUMNI_SETTINGS?.trim();
  if (!raw) return { ok: false, reason: "not_configured" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid_config" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "invalid_config" };
  }

  const root = parsed as Record<string, unknown>;
  let auth: unknown = root.auth;
  if (typeof auth === "string") {
    try {
      auth = JSON.parse(auth);
    } catch {
      return { ok: false, reason: "invalid_config" };
    }
  }
  if (!auth || typeof auth !== "object" || Array.isArray(auth)) {
    return { ok: false, reason: "invalid_config" };
  }
  const authRecord = auth as Record<string, unknown>;
  const clientEmail =
    typeof authRecord.client_email === "string" ? authRecord.client_email.trim() : "";
  const rawPrivateKey = typeof authRecord.private_key === "string" ? authRecord.private_key : "";
  const sheetId = typeof root.sheet === "string" ? root.sheet.trim() : "";
  if (!clientEmail || !rawPrivateKey || !sheetId) {
    return { ok: false, reason: "invalid_config" };
  }

  const tokenUri =
    typeof authRecord.token_uri === "string" && authRecord.token_uri.trim()
      ? authRecord.token_uri.trim()
      : GOOGLE_TOKEN_URI;

  return {
    ok: true,
    config: {
      sheetId,
      clientEmail,
      privateKey: rawPrivateKey.replace(/\\n/g, "\n"),
      tokenUri,
    },
  };
}

export function quoteWorksheetName(worksheet: string): string {
  return `'${worksheet.replace(/'/g, "''")}'`;
}

export function columnNumberToLetter(columnNumber: number): string {
  let n = Math.max(1, Math.trunc(columnNumber));
  let result = "";
  while (n > 0) {
    const remainder = (n - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bytes = base64ToBytes(body);
  if (!bytes) {
    throw new Error("Invalid private key PEM encoding");
  }
  return bytes.buffer;
}

async function signServiceAccountJwt(config: AlumniSheetsConfig): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const header = toBase64Url(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = toBase64Url(
    encoder.encode(
      JSON.stringify({
        iss: config.clientEmail,
        scope: GOOGLE_SHEETS_SCOPE,
        aud: config.tokenUri,
        iat: now,
        exp: now + 3600,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(config.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${toBase64Url(new Uint8Array(signature))}`;
}

function classifyStatus(status: number): SheetsFailureReason {
  if (status === 401 || status === 408 || status === 429 || status >= 500) {
    return "retryable";
  }
  return "permanent";
}

function normalizeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function normalizeRow(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(normalizeCell);
}

const SHEET_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * with a leading single quote before writing string cells to Google Sheets.
 */
export function sanitizeSheetCellValue(value: SheetCell): string | number | boolean {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") {
    return SHEET_FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
  }
  return value;
}

function writeCell(value: SheetCell): string | number | boolean {
  return sanitizeSheetCellValue(value);
}

/**
 * Minimal Google Sheets API v4 client authenticating with a service account
 * JWT (the Workers equivalent of the legacy gspread adapter).
 */
export class AlumniSheetsClient {
  private accessToken: string | null = null;

  constructor(private readonly config: AlumniSheetsConfig) {}

  private async getAccessToken(): Promise<SheetsResult<string>> {
    if (this.accessToken) {
      return { ok: true, data: this.accessToken };
    }

    let assertion: string;
    try {
      assertion = await signServiceAccountJwt(this.config);
    } catch {
      return { ok: false, reason: "permanent" };
    }

    let response: Response;
    try {
      response = await fetch(this.config.tokenUri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: "retryable" };
    }

    if (!response.ok) {
      return { ok: false, reason: classifyStatus(response.status), status: response.status };
    }

    const payload = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
    if (typeof payload?.access_token !== "string" || !payload.access_token) {
      return { ok: false, reason: "retryable" };
    }
    this.accessToken = payload.access_token;
    return { ok: true, data: payload.access_token };
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<SheetsResult<T>> {
    const tokenResult = await this.getAccessToken();
    if (!tokenResult.ok) return tokenResult;

    const url = `${SHEETS_API_BASE}/${encodeURIComponent(this.config.sheetId)}${path}`;
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${tokenResult.data}`,
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: "retryable" };
    }

    if (!response.ok) {
      if (response.status === 401) {
        this.accessToken = null;
      }
      return { ok: false, reason: classifyStatus(response.status), status: response.status };
    }

    const body = (await response.json().catch(() => null)) as T | null;
    return { ok: true, data: body as T };
  }

  async getSheetRows(worksheet: string, cellRange = "A:Z"): Promise<SheetsResult<string[][]>> {
    const range = `${quoteWorksheetName(worksheet)}!${cellRange}`;
    const result = await this.requestJson<{ values?: unknown[] }>(
      `/values/${encodeURIComponent(range)}?majorDimension=ROWS`,
      { method: "GET" },
    );
    if (!result.ok) return result;
    const values = Array.isArray(result.data?.values) ? result.data.values : [];
    return { ok: true, data: values.map(normalizeRow) };
  }

  async appendRow(worksheet: string, values: SheetCell[]): Promise<SheetsResult<null>> {
    const range = `${quoteWorksheetName(worksheet)}!A1`;
    const result = await this.requestJson<unknown>(
      `/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: "POST",
        body: JSON.stringify({ values: [values.map(writeCell)] }),
      },
    );
    if (!result.ok) return result;
    return { ok: true, data: null };
  }

  async batchUpdateCells(
    worksheet: string,
    updates: Array<{ row: number; column: number; value: SheetCell }>,
  ): Promise<SheetsResult<null>> {
    if (updates.length === 0) return { ok: true, data: null };
    const data = updates.map((update) => ({
      range: `${quoteWorksheetName(worksheet)}!${columnNumberToLetter(update.column)}${update.row}`,
      values: [[writeCell(update.value)]],
    }));
    const result = await this.requestJson<unknown>("/values:batchUpdate", {
      method: "POST",
      body: JSON.stringify({ valueInputOption: "RAW", data }),
    });
    if (!result.ok) return result;
    return { ok: true, data: null };
  }
}
