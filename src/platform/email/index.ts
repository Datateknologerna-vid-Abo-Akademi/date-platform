import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { bytesToBase64 } from "@/platform/security/encoding";
import { formatDevEmailPreview } from "./dev-preview";
import { isPlaceholderEmail } from "./placeholder";

export { formatDevEmailPreview } from "./dev-preview";

export {
  generatePlaceholderEmail,
  getDisplayEmail,
  getValidAccountEmail,
  isPlaceholderEmail,
  NO_EMAIL_PLACEHOLDER_DOMAIN,
} from "./placeholder";

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const EMAIL_TIMEOUT_MS = 10_000;

export interface EmailFileAttachment {
  filename: string;
  contentType: string;
  content: Uint8Array;
}

export interface EmailMessage {
  to: string;
  subject: string;
  textBody: string;
  htmlBody?: string;
  calendar?: { bookingId: string; content: string };
  attachments?: EmailFileAttachment[];
}

export type EmailDeliveryResult =
  | { ok: true; providerMessageId: string | null; provider: "cloudflare" | "resend" }
  | {
      ok: false;
      reason: "not_configured" | "rejected" | "retryable" | "placeholder_email";
      provider?: "cloudflare" | "resend";
      status?: number;
    };

type EmailAddress = string | { email: string; name: string };

type CloudflareEmailBinding = {
  send(message: {
    to: string;
    from: EmailAddress;
    subject: string;
    text: string;
    html?: string;
    attachments?: EmailAttachment[];
  }): Promise<{ messageId: string }>;
};

/**
 * Sends one transactional email.
 *
 * The Cloudflare Email Sending binding is the primary provider. A Resend API
 * key remains supported as a fallback for environments where the binding is
 * not configured, which keeps local development and existing tests usable
 * without weakening production delivery.
 */
export async function sendEmail(
  env: PlatformEnv,
  message: EmailMessage,
): Promise<EmailDeliveryResult> {
  const to = sanitizeEmailAddressHeader(message.to);
  if (isPlaceholderEmail(to)) {
    return { ok: false, reason: "placeholder_email" };
  }

  const association = getAssociationConfig(env);
  const rawFrom = sanitizeEmailHeaderValue(
    env.EMAIL_FROM?.trim() || `${association.shortName} <${association.email}>`,
  );
  const subject = sanitizeEmailHeaderValue(message.subject);
  const from = formatSender(rawFrom);
  const binding = (env as PlatformEnv & { EMAIL?: CloudflareEmailBinding }).EMAIL;

  const calendar = message.calendar
    ? {
        filename: `booking-${message.calendar.bookingId}.ics`,
        type: "text/calendar; method=PUBLISH; charset=utf-8",
        content: message.calendar.content,
      }
    : undefined;
  const extraAttachments = message.attachments ?? [];
  const cfAttachments: EmailAttachment[] = [
    ...(calendar ? [{ ...calendar, disposition: "attachment" as const }] : []),
    ...extraAttachments.map((att) => ({
      disposition: "attachment" as const,
      filename: att.filename,
      type: att.contentType,
      content: att.content,
    })),
  ];
  const isLocalDevPreview = Boolean(import.meta.env?.DEV) && import.meta.env?.MODE !== "test";
  const logLocalPreview = () => {
    if (!isLocalDevPreview) return;
    console.info(
      formatDevEmailPreview({
        to,
        from: rawFrom,
        subject,
        textBody: message.textBody,
        htmlBody: message.htmlBody,
        attachmentNames: cfAttachments.map((att) => att.filename),
      }),
    );
  };

  if (binding) {
    try {
      const result = await binding.send({
        to,
        from,
        subject,
        text: message.textBody,
        ...(cfAttachments.length > 0 ? { attachments: cfAttachments } : {}),
        ...(message.htmlBody ? { html: message.htmlBody } : {}),
      });
      logLocalPreview();
      return {
        ok: true,
        providerMessageId: result.messageId ?? null,
        provider: "cloudflare",
      };
    } catch (error) {
      return classifyCloudflareError(error);
    }
  }

  if (!env.EMAIL_API_KEY) {
    logLocalPreview();
    return { ok: false, reason: "not_configured" };
  }

  const resendAttachments = [
    ...(calendar
      ? [
          {
            filename: calendar.filename,
            content_type: calendar.type,
            content: bytesToBase64(new TextEncoder().encode(calendar.content)),
          },
        ]
      : []),
    ...extraAttachments.map((att) => ({
      filename: att.filename,
      content_type: att.contentType,
      content: bytesToBase64(att.content),
    })),
  ];

  let response: Response;
  try {
    response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.EMAIL_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: rawFrom,
        to: [to],
        ...(resendAttachments.length > 0 ? { attachments: resendAttachments } : {}),
        subject,
        text: message.textBody,
        ...(message.htmlBody ? { html: message.htmlBody } : {}),
      }),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "retryable", provider: "resend" };
  }

  if (response.ok) {
    const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
    return {
      ok: true,
      providerMessageId: typeof body?.id === "string" ? body.id : null,
      provider: "resend",
    };
  }

  if (response.status === 429 || response.status >= 500) {
    return { ok: false, reason: "retryable", provider: "resend", status: response.status };
  }

  return { ok: false, reason: "rejected", provider: "resend", status: response.status };
}

function sanitizeEmailHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function sanitizeEmailAddressHeader(value: string): string {
  return value.replace(/[\r\n]+/g, "").trim();
}

function formatSender(value: string): EmailAddress {
  const match = /^(.*?)\s*<([^<>]+)>$/.exec(value);
  if (match?.[2]) {
    const name = match[1]?.trim();
    return name ? { email: match[2].trim(), name } : match[2].trim();
  }
  return value;
}

function classifyCloudflareError(error: unknown): EmailDeliveryResult {
  if (error instanceof TypeError) {
    return { ok: false, reason: "rejected", provider: "cloudflare" };
  }

  const code =
    error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";

  if (
    code === "E_RATE_LIMIT_EXCEEDED" ||
    code === "E_DAILY_LIMIT_EXCEEDED" ||
    code === "E_EMAIL_SENDING_NOT_READY" ||
    code === "E_INTERNAL_SERVER_ERROR"
  ) {
    return { ok: false, reason: "retryable", provider: "cloudflare" };
  }

  return { ok: false, reason: "rejected", provider: "cloudflare" };
}
