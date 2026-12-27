import { Link } from "@tanstack/react-router";
import { Check, Copy, Download, Printer, UserPlus, X } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { downloadCsvFile } from "@/lib/csv-download";
import { getAdminEventAttendeeEmailsFn } from "../attendee-emails-server-fns";
import { exportAdminEventAttendeesCsvFn } from "../server-fns";
import type { AdminEventAttendeeEmailsData } from "../service";
import type { PanelNotice } from "./EventAttendeeForms";

type EmailGroupKey = "confirmed" | "reserve" | "all";

async function writeTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function useEventAttendeeCopyEmails({
  eventId,
  onNotice,
}: {
  eventId: string;
  onNotice: (notice: PanelNotice | null) => void;
}) {
  const [loading, setLoading] = React.useState(false);
  const [data, setData] = React.useState<AdminEventAttendeeEmailsData | null>(null);
  const [panelOpen, setPanelOpen] = React.useState(false);
  const [copiedGroup, setCopiedGroup] = React.useState<EmailGroupKey | null>(null);
  const [fallbackText, setFallbackText] = React.useState<string | null>(null);

  const reset = React.useCallback(() => {
    setData(null);
    setPanelOpen(false);
    setCopiedGroup(null);
    setFallbackText(null);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: clear cached emails when switching events
  React.useEffect(() => {
    reset();
  }, [eventId, reset]);

  async function copyList(emails: string[], group: EmailGroupKey, skippedPlaceholderCount: number) {
    if (emails.length === 0) {
      onNotice({
        tone: "error",
        message: translateAdminPhrase("No valid attendee emails to copy."),
      });
      return;
    }

    const joined = emails.join(", ");
    const copied = await writeTextToClipboard(joined);
    if (copied) {
      setCopiedGroup(group);
      setFallbackText(null);
      const countText = translateAdminPhrase(
        emails.length === 1
          ? "Copied {count} email to clipboard. Paste into BCC so attendees do not see each other's addresses."
          : "Copied {count} emails to clipboard. Paste into BCC so attendees do not see each other's addresses.",
      ).replace("{count}", String(emails.length));
      const skippedText =
        skippedPlaceholderCount > 0
          ? ` ${translateAdminPhrase(
              skippedPlaceholderCount === 1
                ? "{count} placeholder address excluded."
                : "{count} placeholder addresses excluded.",
            ).replace("{count}", String(skippedPlaceholderCount))}`
          : "";
      onNotice({
        tone: "success",
        message: `${countText}${skippedText}`,
      });
      return;
    }

    setFallbackText(joined);
    setPanelOpen(true);
    onNotice({
      tone: "error",
      message: translateAdminPhrase(
        "Clipboard access was blocked. Copy the addresses from the box below.",
      ),
    });
  }

  async function triggerCopy() {
    onNotice(null);
    setCopiedGroup(null);
    setFallbackText(null);
    setLoading(true);
    try {
      const result = await getAdminEventAttendeeEmailsFn({ data: { eventId } });
      if (!result) {
        reset();
        onNotice({
          tone: "error",
          message: translateAdminPhrase("Could not load attendee emails."),
        });
        return;
      }
      if (result.allEmails.length === 0) {
        reset();
        onNotice({
          tone: "error",
          message: translateAdminPhrase("No valid attendee emails to copy."),
        });
        return;
      }
      setData(result);
      if (result.reserveEmails.length > 0) {
        setPanelOpen(true);
        return;
      }
      setPanelOpen(false);
      await copyList(result.allEmails, "all", result.skippedPlaceholderCount);
    } catch {
      reset();
      onNotice({
        tone: "error",
        message: translateAdminPhrase("Could not load attendee emails."),
      });
    } finally {
      setLoading(false);
    }
  }

  function closePanel() {
    setPanelOpen(false);
    setFallbackText(null);
  }

  return {
    loading,
    data,
    panelOpen,
    copiedGroup,
    fallbackText,
    triggerCopy,
    reset,
    copyGroup: async (group: EmailGroupKey) => {
      if (!data) return;
      const list =
        group === "confirmed"
          ? data.confirmedEmails
          : group === "reserve"
            ? data.reserveEmails
            : data.allEmails;
      const skipped =
        group === "confirmed"
          ? data.skippedConfirmedPlaceholderCount
          : group === "reserve"
            ? data.skippedReservePlaceholderCount
            : data.skippedPlaceholderCount;
      await copyList(list, group, skipped);
    },
    closePanel,
  };
}

export function EventAttendeeToolbarActions({
  eventId,
  hasAttendees,
  canAdd,
  adding,
  busy,
  copyLoading,
  onBusyChange,
  onNotice,
  onCopyEmails,
  onStartAdding,
}: {
  eventId: string;
  hasAttendees: boolean;
  canAdd: boolean;
  adding: boolean;
  busy: boolean;
  copyLoading: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: PanelNotice | null) => void;
  onCopyEmails: () => void;
  onStartAdding: () => void;
}) {
  async function exportCsv() {
    onNotice(null);
    onBusyChange(true);
    try {
      const csv = await exportAdminEventAttendeesCsvFn({ data: { eventId } });
      if (!csv) {
        onNotice({
          tone: "error",
          message: translateAdminPhrase("Could not export attendee CSV."),
        });
        return;
      }
      downloadCsvFile(csv, `attendees-${eventId}.csv`);
    } catch {
      onNotice({
        tone: "error",
        message: translateAdminPhrase("Could not export attendee CSV."),
      });
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasAttendees ? (
        <>
          <Link
            to="/admin/events/$eventId/list"
            params={{ eventId }}
            className="admin-secondary-button h-8 px-3 text-xs"
          >
            <Printer className="h-3.5 w-3.5" /> {translateAdminPhrase("Print list")}
          </Link>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || copyLoading}
            onClick={onCopyEmails}
          >
            <Copy className="h-3.5 w-3.5" /> {translateAdminPhrase("Copy emails")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void exportCsv()}
          >
            <Download className="h-3.5 w-3.5" /> {translateAdminPhrase("Export CSV")}
          </Button>
        </>
      ) : null}
      {canAdd && !adding ? (
        <Button type="button" size="sm" variant="outline" onClick={onStartAdding}>
          <UserPlus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add attendee")}
        </Button>
      ) : null}
    </div>
  );
}

export function EventAttendeeCopyEmailsPanel({
  data,
  copiedGroup,
  fallbackText,
  onCopyGroup,
  onClose,
}: {
  data: AdminEventAttendeeEmailsData;
  copiedGroup: EmailGroupKey | null;
  fallbackText: string | null;
  onCopyGroup: (group: EmailGroupKey) => void;
  onClose: () => void;
}) {
  return (
    <div className="mt-4 rounded-xl border border-[var(--border)] bg-stone-50/70 p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="font-medium text-stone-900">
            {translateAdminPhrase("Copy attendee emails")}
          </p>
          <p className="text-xs text-stone-600">
            {translateAdminPhrase("Paste into BCC so attendees do not see each other's addresses.")}
          </p>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          <X className="h-3.5 w-3.5" /> {translateAdminPhrase("Close")}
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {data.reserveEmails.length > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={data.confirmedEmails.length === 0}
            onClick={() => onCopyGroup("confirmed")}
          >
            {copiedGroup === "confirmed" ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}{" "}
            {translateAdminPhrase("Copy confirmed ({count})").replace(
              "{count}",
              String(data.confirmedEmails.length),
            )}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="outline" onClick={() => onCopyGroup("all")}>
          {copiedGroup === "all" ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}{" "}
          {translateAdminPhrase("Copy all ({count})").replace(
            "{count}",
            String(data.allEmails.length),
          )}
        </Button>
        {data.reserveEmails.length > 0 ? (
          <Button type="button" size="sm" variant="outline" onClick={() => onCopyGroup("reserve")}>
            {copiedGroup === "reserve" ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}{" "}
            {translateAdminPhrase("Copy reserve ({count})").replace(
              "{count}",
              String(data.reserveEmails.length),
            )}
          </Button>
        ) : null}
      </div>

      {fallbackText ? (
        <div className="mt-3">
          <textarea
            readOnly
            rows={3}
            value={fallbackText}
            onFocus={(event) => event.currentTarget.select()}
            aria-label={translateAdminPhrase("Attendee emails")}
            className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 font-mono text-xs text-stone-800"
          />
        </div>
      ) : null}
    </div>
  );
}
