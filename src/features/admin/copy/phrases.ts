export interface AdminPhrasePair {
  readonly sv: string;
  readonly fi: string;
}

export type AdminPhraseTable = Readonly<Record<string, AdminPhrasePair>>;

export function defineAdminPhrases<T extends AdminPhraseTable>(table: T): T {
  return table;
}

export function splitAdminPhrases(table: AdminPhraseTable): {
  sv: Record<string, string>;
  fi: Record<string, string>;
} {
  const sv: Record<string, string> = {};
  const fi: Record<string, string> = {};
  for (const [key, pair] of Object.entries(table)) {
    sv[key] = pair.sv;
    fi[key] = pair.fi;
  }
  return { sv, fi };
}
