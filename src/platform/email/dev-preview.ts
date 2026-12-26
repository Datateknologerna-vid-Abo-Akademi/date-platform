const DEV_EMAIL_BODY_MAX_CHARS = 800;

/**
 * Formats a compact, clickable terminal preview of an outgoing email for `pnpm dev`
 * so developers can inspect password-reset, event-management, and booking links
 * locally without configuring an external email provider.
 */
export function formatDevEmailPreview(params: {
  to: string;
  from: string;
  subject: string;
  textBody: string;
  htmlBody?: string;
  attachmentNames?: readonly string[];
}): string {
  const urlRe = /https?:\/\/[^\s<>"'`]+/g;
  const links = new Set<string>();
  for (const source of [params.textBody, params.htmlBody ?? ""]) {
    for (const match of source.matchAll(urlRe)) {
      const cleaned = match[0].replace(/[.,);\]>'"!?]+$/, "");
      if (cleaned) links.add(cleaned);
    }
  }

  const trimmedBody = params.textBody.trim();
  const bodySnippet =
    trimmedBody.length > DEV_EMAIL_BODY_MAX_CHARS
      ? `${trimmedBody.slice(0, DEV_EMAIL_BODY_MAX_CHARS)}...`
      : trimmedBody;

  const lines = [
    "+--- [dev:email] ----------------------------------------",
    `| To:      ${params.to}`,
    `| From:    ${params.from}`,
    `| Subject: ${params.subject}`,
  ];
  if (params.attachmentNames && params.attachmentNames.length > 0) {
    lines.push(`| Files:   ${params.attachmentNames.join(", ")}`);
  }
  if (links.size > 0) {
    lines.push("| Links:");
    for (const link of links) {
      lines.push(`|   ${link}`);
    }
  }
  if (bodySnippet) {
    lines.push("| Body:");
    for (const bodyLine of bodySnippet.split(/\r?\n/)) {
      lines.push(`|   ${bodyLine}`);
    }
  }
  lines.push("+--------------------------------------------------------");
  return lines.join("\n");
}
