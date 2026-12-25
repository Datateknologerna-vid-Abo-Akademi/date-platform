import { useRouter } from "@tanstack/react-router";
import { BookOpen, Pencil } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import { AdminDeleteAction, AdminSection, AdminStatusBadge } from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { deleteCtfPostMortemFn, upsertCtfPostMortemFn } from "../server-fns";
import {
  type CtfPostMortemRecord,
  getCtfPublishStatus,
  hasRichText,
  parseCtfHelsinkiDateTime,
  type SetCtfAdminNotice,
} from "./ctf-admin-types";

export function CtfPostMortemPanel({
  eventId,
  postMortem,
  nowMs,
  canChange,
  canDelete,
  onNotice,
}: {
  eventId: string;
  postMortem: CtfPostMortemRecord;
  nowMs: number;
  canChange: boolean;
  canDelete: boolean;
  onNotice: SetCtfAdminNotice;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [overview, setOverview] = React.useState(postMortem?.overview ?? "");
  const [publishedAt, setPublishedAt] = React.useState(
    postMortem?.publishedAt ? toAdminDateTimeInput(postMortem.publishedAt) : "",
  );
  const [published, setPublished] = React.useState(
    postMortem !== null && postMortem.publishedAt !== null,
  );
  const [busy, setBusy] = React.useState<"save" | "delete" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  function startEdit() {
    setOverview(postMortem?.overview ?? "");
    setPublishedAt(postMortem?.publishedAt ? toAdminDateTimeInput(postMortem.publishedAt) : "");
    setPublished(postMortem !== null && postMortem.publishedAt !== null);
    setError(null);
    setEditing(true);
  }

  async function save() {
    setError(null);
    let publishedAtIso: string | null | undefined;
    if (publishedAt.trim()) {
      const converted = parseCtfHelsinkiDateTime(publishedAt);
      if (!converted) {
        setError("Choose a valid publish date and time, or clear it to save as a draft.");
        return;
      }
      publishedAtIso = converted;
    } else if (!published) {
      publishedAtIso = null;
    }
    setBusy("save");
    try {
      const result = await upsertCtfPostMortemFn({
        data: {
          ctfId: eventId,
          overview,
          published: publishedAtIso !== undefined ? publishedAtIso !== null : published,
          ...(publishedAtIso !== undefined ? { publishedAt: publishedAtIso } : {}),
        },
      });
      if (!result.ok) {
        setError("Could not save the post-mortem.");
        return;
      }
      setEditing(false);
      await router.invalidate();
      onNotice({ tone: "success", message: "Post-mortem saved." });
    } catch {
      setError("Could not save the post-mortem.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setError(null);
    try {
      const result = await deleteCtfPostMortemFn({ data: { ctfId: eventId } });
      if (!result.ok) {
        setError("Could not delete the post-mortem.");
        return;
      }
      setOverview("");
      setPublishedAt("");
      setPublished(false);
      await router.invalidate();
      onNotice({ tone: "success", message: "Post-mortem deleted." });
    } catch {
      setError("Could not delete the post-mortem.");
    }
  }

  const pmStatus = postMortem ? getCtfPublishStatus(postMortem.publishedAt, nowMs) : null;
  const postMortemState =
    pmStatus === "published"
      ? "Published"
      : pmStatus === "scheduled"
        ? "Scheduled"
        : pmStatus === "draft"
          ? "Draft"
          : "Not started";

  return (
    <AdminSection
      tourId="ctf-post-mortem"
      icon={<BookOpen className="h-4 w-4" />}
      title="Post-mortem"
      description="A public write-up of the CTF, shown after the event ends."
      actions={
        <>
          <AdminStatusBadge
            tone={
              postMortemState === "Published"
                ? "success"
                : postMortemState === "Scheduled" || postMortemState === "Draft"
                  ? "warning"
                  : "neutral"
            }
          >
            {translateAdminPhrase(postMortemState)}
          </AdminStatusBadge>
          {canChange && !editing ? (
            <Button type="button" size="sm" variant="outline" onClick={startEdit}>
              <Pencil className="h-3.5 w-3.5" />{" "}
              {translateAdminPhrase(postMortem ? "Edit post-mortem" : "Write post-mortem")}
            </Button>
          ) : null}
        </>
      }
    >
      {editing ? (
        <div className="space-y-4">
          <CkeditorField
            key={`postmortem-${eventId}`}
            name={`postmortem-${eventId}`}
            label={translateAdminPhrase("Overview")}
            value={overview}
            onChange={setOverview}
            minHeight={200}
          />
          <fieldset className="rounded-xl border border-[var(--border)] p-4">
            <legend className="px-1 text-xs font-semibold text-stone-600">
              {translateAdminPhrase("Publishing")}
            </legend>
            <div className="flex flex-wrap items-end gap-3">
              <label
                className="admin-label min-w-[240px] flex-1"
                htmlFor={`postmortem-published-at-${eventId}`}
              >
                {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
                <DateTimePicker
                  variant="admin"
                  id={`postmortem-published-at-${eventId}`}
                  value={publishedAt}
                  onChange={(next) => {
                    setPublishedAt(next);
                    if (next.trim()) setPublished(true);
                  }}
                />
              </label>
              {publishedAt ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPublishedAt("");
                    setPublished(false);
                  }}
                >
                  {translateAdminPhrase("Clear")}
                </Button>
              ) : null}
            </div>
            {!publishedAt.trim() ? (
              <div className="mt-3 space-y-1">
                <label className="flex items-center gap-2 text-sm text-stone-700">
                  <input
                    type="checkbox"
                    checked={published}
                    onChange={(changeEvent) => setPublished(changeEvent.target.checked)}
                  />
                  {translateAdminPhrase("Publish post-mortem immediately")}
                </label>
                <p className="admin-help">
                  {translateAdminPhrase(
                    "The post-mortem is visible on the public page only after the CTF has ended.",
                  )}
                </p>
              </div>
            ) : (
              <p className="admin-help mt-2">
                {translateAdminPhrase(
                  "The post-mortem will be published at the chosen Europe/Helsinki time (and shown publicly once the CTF has ended).",
                )}
              </p>
            )}
          </fieldset>
          {error ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {translateAdminPhrase(error)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              {translateAdminPhrase("Cancel")}
            </Button>
            <Button type="button" disabled={busy !== null} onClick={() => void save()}>
              {translateAdminPhrase(busy === "save" ? "Saving..." : "Save post-mortem")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {postMortem && hasRichText(postMortem.overview) ? (
            <RichHtmlContent html={postMortem.overview} />
          ) : (
            <p className="text-sm text-stone-500">
              {translateAdminPhrase(
                postMortem
                  ? "The post-mortem has no content yet."
                  : "No post-mortem yet. Write one after the CTF to share the solutions.",
              )}
            </p>
          )}
          {postMortem?.publishedAt ? (
            <p className="text-xs text-stone-500">
              {translateAdminPhrase(
                postMortemState === "Scheduled" ? "Scheduled for" : "Published",
              )}{" "}
              {formatAdminDateTime(postMortem.publishedAt)}
            </p>
          ) : null}
          {error && !editing ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {translateAdminPhrase(error)}
            </p>
          ) : null}
          {postMortem && canDelete ? (
            <div className="border-t border-[var(--border)] pt-4">
              <AdminDeleteAction
                label={translateAdminPhrase("Delete post-mortem")}
                confirmLabel={translateAdminPhrase("Confirm delete")}
                prompt={translateAdminPhrase(
                  "Delete the post-mortem for this CTF? This cannot be undone.",
                )}
                onConfirm={remove}
              />
            </div>
          ) : null}
        </div>
      )}
    </AdminSection>
  );
}
