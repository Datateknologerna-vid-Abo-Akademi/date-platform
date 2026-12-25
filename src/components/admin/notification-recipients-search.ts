import { parseAdminPageParam } from "@/components/admin/list-search";

export type NotificationRecipientsSearch = {
  recipientQ?: string;
  recipientActive?: "active" | "paused";
  recipientPage?: number;
};

export function validateNotificationRecipientsSearch(
  search: Record<string, unknown>,
): NotificationRecipientsSearch {
  const out: NotificationRecipientsSearch = {};
  if (typeof search.recipientQ === "string" && search.recipientQ.trim()) {
    out.recipientQ = search.recipientQ.trim();
  }
  if (search.recipientActive === "active" || search.recipientActive === "paused") {
    out.recipientActive = search.recipientActive;
  }
  const page = parseAdminPageParam(search.recipientPage);
  if (page) out.recipientPage = page;
  return out;
}

export function notificationRecipientsLoaderDeps(search: NotificationRecipientsSearch) {
  return {
    query: search.recipientQ,
    active: search.recipientActive ?? ("all" as const),
    page: search.recipientPage ?? 1,
  };
}
