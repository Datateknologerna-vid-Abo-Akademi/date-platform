export function formatPollRestriction(restriction: string, locale: "sv" | "en" | "fi"): string {
  switch (restriction) {
    case "anyone":
      return locale === "en" ? "Anyone" : locale === "fi" ? "Kaikki" : "Alla";
    case "members":
      return locale === "en" ? "Members" : locale === "fi" ? "Jäsenet" : "Medlemmar";
    case "ordinary_members":
      return locale === "en"
        ? "Ordinary members"
        : locale === "fi"
          ? "Varsinaiset jäsenet"
          : "Ordinarie medlemmar";
    case "voting_members":
      return locale === "en"
        ? "Voting members"
        : locale === "fi"
          ? "Äänioikeutetut jäsenet"
          : "Röstberättigade medlemmar";
    default:
      return restriction;
  }
}

export function toTimestampMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function isPollClosed(
  question: { ended: boolean; closesAt?: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (question.ended) return true;
  const closesMs = toTimestampMs(question.closesAt);
  return closesMs !== null && closesMs <= now.getTime();
}
