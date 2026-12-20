import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import type { getCtfEventAdminFn, listCtfGuessesAdminPageFn } from "../server-fns";

export type CtfDetail = NonNullable<Awaited<ReturnType<typeof getCtfEventAdminFn>>>;
export type CtfFlagRecord = CtfDetail["flags"][number];
export type CtfPostMortemRecord = CtfDetail["postMortem"];
export type CtfGuessesPage = Awaited<ReturnType<typeof listCtfGuessesAdminPageFn>>;

export type CtfDetailPermissions = {
  canViewEvent: boolean;
  canChangeEvent: boolean;
  canViewFlags: boolean;
  canAddFlag: boolean;
  canChangeFlag: boolean;
  canDeleteFlag: boolean;
  canViewPostMortem: boolean;
  canChangePostMortem: boolean;
  canDeletePostMortem: boolean;
  canViewMembers: boolean;
};

export type CtfAdminNotice = { tone: "success" | "error"; message: string };
export type SetCtfAdminNotice = (notice: CtfAdminNotice | null) => void;

export function parseCtfHelsinkiDateTime(value: string): string | null {
  try {
    const iso = helsinkiLocalToIso(value);
    if (!iso) return null;
    return Number.isNaN(new Date(iso).getTime()) ? null : iso;
  } catch {
    return null;
  }
}

export function getCtfPublishStatus(publishedAt: Date | null, nowMs: number) {
  if (publishedAt === null) return "draft" as const;
  return publishedAt.getTime() <= nowMs ? ("published" as const) : ("scheduled" as const);
}

export function hasRichText(value: string): boolean {
  return value.replace(/<[^>]+>/g, " ").trim().length > 0;
}
