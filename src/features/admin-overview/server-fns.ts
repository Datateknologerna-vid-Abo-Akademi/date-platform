import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { requireAnyPermission } from "@/platform/auth/session";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { hasAnyPermission, hasPermission } from "@/platform/permissions";
import { type AdminOverviewVisibility, getAdminOverviewSummary } from "./service";

export const getAdminOverviewFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const headers = getRequestHeaders();
  const { actor } = await requireAnyPermission(env, headers, []);
  const features = getAssociationConfig(env).features;

  const visibility: AdminOverviewVisibility = {
    events: features.events && hasPermission(actor, "events.event.view"),
    news: features.news && hasPermission(actor, "news.post.view"),
    pages: features.pages && hasPermission(actor, "pages.page.view"),
    gallery: features.gallery && hasPermission(actor, "gallery.album.view"),
    archive: features.archive && hasPermission(actor, "archive.collection.view"),
    exambank: features.exambank && hasPermission(actor, "exambank.archive.view"),
    polls: features.polls && hasPermission(actor, "polls.poll.view"),
    booking:
      features.booking && hasAnyPermission(actor, ["booking.room.view", "booking.closure.view"]),
    ctf: features.ctf && hasAnyPermission(actor, ["ctf.event.view", "ctf.post_mortem.view"]),
    alumni:
      features.alumni &&
      hasAnyPermission(actor, ["alumni.recipient.view", "alumni.submission.view"]),
    members: hasPermission(actor, "members.member.view"),
    expenses: features.expenses && hasPermission(actor, "expenses.claim.view"),
  };

  const summary = await getAdminOverviewSummary(env, visibility);
  return { ...summary, visibility };
});
