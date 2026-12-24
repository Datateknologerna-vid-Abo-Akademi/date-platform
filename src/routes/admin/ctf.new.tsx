import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Flag } from "lucide-react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { createCtfEventFn } from "@/features/ctf/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

function parseHelsinkiDateTime(value: string): string | null {
  try {
    const iso = helsinkiLocalToIso(value);
    if (!iso) return null;
    return Number.isNaN(new Date(iso).getTime()) ? null : iso;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/admin/ctf/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const dates = defaultDates();
    return {
      canAddEvent: permissions.has("ctf.event.add"),
      defaultStartDate: dates.startDate,
      defaultEndDate: dates.endDate,
    };
  },
  component: AdminCtfNewPage,
});

function defaultDates() {
  const now = Date.now();
  return {
    startDate: toAdminDateTimeInput(new Date(now + 86_400_000)),
    endDate: toAdminDateTimeInput(new Date(now + 2 * 86_400_000)),
  };
}

function AdminCtfNewPage() {
  const { canAddEvent, defaultStartDate, defaultEndDate } = Route.useLoaderData();
  const navigate = useNavigate();
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [slug, setSlug] = React.useState("");
  const [titleSv, setTitleSv] = React.useState("");
  const [titleEn, setTitleEn] = React.useState("");
  const [titleFi, setTitleFi] = React.useState("");
  const [contentSv, setContentSv] = React.useState("");
  const [contentEn, setContentEn] = React.useState("");
  const [contentFi, setContentFi] = React.useState("");
  const [startDate, setStartDate] = React.useState(defaultStartDate);
  const [endDate, setEndDate] = React.useState(defaultEndDate);
  const [publishedAt, setPublishedAt] = React.useState("");
  const [publishImmediately, setPublishImmediately] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const languageLabel = activeLanguage === "sv" ? "SV" : activeLanguage === "en" ? "EN" : "FI";
  const filled = {
    sv: Boolean(titleSv.trim() || contentSv.trim()),
    en: Boolean(titleEn.trim() || contentEn.trim()),
    fi: Boolean(titleFi.trim() || contentFi.trim()),
  };
  const currentTitle =
    activeLanguage === "sv" ? titleSv : activeLanguage === "en" ? titleEn : titleFi;
  const currentContent =
    activeLanguage === "sv" ? contentSv : activeLanguage === "en" ? contentEn : contentFi;

  function handleTitleChange(next: string) {
    if (activeLanguage === "sv") setTitleSv(next);
    else if (activeLanguage === "en") setTitleEn(next);
    else setTitleFi(next);
  }

  function handleContentChange(next: string) {
    if (activeLanguage === "sv") setContentSv(next);
    else if (activeLanguage === "en") setContentEn(next);
    else setContentFi(next);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const startIso = parseHelsinkiDateTime(startDate);
    const endIso = parseHelsinkiDateTime(endDate);
    if (!startIso || !endIso || new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setError("Choose a valid start and end time. The end must be after the start.");
      return;
    }
    let publishedAtIso: string | undefined;
    if (publishedAt.trim()) {
      const converted = parseHelsinkiDateTime(publishedAt);
      if (!converted) {
        setError("Choose a valid publish date and time, or leave it blank.");
        return;
      }
      publishedAtIso = converted;
    }
    setBusy(true);
    try {
      const result = await createCtfEventFn({
        data: {
          slug,
          titleSv,
          titleEn,
          titleFi,
          contentSv,
          contentEn,
          contentFi,
          startDate: startIso,
          endDate: endIso,
          publishImmediately: publishedAtIso !== undefined || publishImmediately,
          ...(publishedAtIso !== undefined ? { publishedAt: publishedAtIso } : {}),
        },
      });
      if (!result.ok) {
        setError("A CTF with that slug already exists. Choose a different slug.");
        return;
      }
      await navigate({ to: "/admin/ctf/$ctfId", params: { ctfId: result.id } });
    } catch {
      setError("Could not create the CTF. Check that the slug is unique and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!canAddEvent) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Flag className="h-7 w-7" />}
          title="New CTF"
          back={
            <Link
              to="/admin/ctf"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All CTFs")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to create CTF events.")}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Flag className="h-7 w-7" />}
        title="New CTF"
        description="Create the event first. Flags and the post-mortem are managed on the CTF page."
        back={
          <Link
            to="/admin/ctf"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All CTFs")}
          </Link>
        }
      />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={submit} className="space-y-5">
        <AdminSection
          icon={<Flag className="h-4 w-4" />}
          title="CTF details"
          description="Public title, URL slug, schedule, and description."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/ctf" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {translateAdminPhrase(busy ? "Creating..." : "Create CTF")}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label
                  className="text-xs font-semibold text-[var(--foreground)]"
                  htmlFor={`new-ctf-title-${activeLanguage}`}
                >
                  {translateAdminPhrase("Title")} ({languageLabel})
                </label>
                <LanguageTabs
                  label="Content language"
                  languages={["sv", "en", "fi"]}
                  active={activeLanguage}
                  onChange={setActiveLanguage}
                  filled={filled}
                />
              </div>
              <Input
                id={`new-ctf-title-${activeLanguage}`}
                required={activeLanguage === "sv"}
                maxLength={200}
                value={currentTitle}
                onChange={(event) => handleTitleChange(event.target.value)}
                placeholder="Årets CTF"
              />
              <p className="admin-help">
                {translateAdminPhrase("Swedish is required. English and Finnish are optional.")}
              </p>
            </div>

            <CkeditorField
              key={`new-ctf-content-${activeLanguage}`}
              name={`content-${activeLanguage}`}
              label={`${translateAdminPhrase("Description")} (${languageLabel})`}
              value={currentContent}
              onChange={handleContentChange}
              minHeight={200}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="admin-label sm:col-span-2" htmlFor="new-ctf-slug">
                {translateAdminPhrase("Slug")}
                <Input
                  id="new-ctf-slug"
                  required
                  maxLength={100}
                  value={slug}
                  onChange={(event) => setSlug(event.target.value)}
                  placeholder="arets-ctf"
                />
                <span className="admin-help">
                  {translateAdminPhrase(
                    "Used in the public URL: /ctf/<slug>. Lowercase letters, digits, and hyphens.",
                  )}
                </span>
              </label>
              <label className="admin-label" htmlFor="new-ctf-start">
                {translateAdminPhrase("Starts")}
                <DateTimePicker
                  variant="admin"
                  id="new-ctf-start"
                  required
                  value={startDate}
                  onChange={setStartDate}
                />
              </label>
              <label className="admin-label" htmlFor="new-ctf-end">
                {translateAdminPhrase("Ends")}
                <DateTimePicker
                  variant="admin"
                  id="new-ctf-end"
                  required
                  value={endDate}
                  onChange={setEndDate}
                />
              </label>
            </div>

            <fieldset className="rounded-xl border border-[var(--border)] p-4">
              <legend className="px-1 text-xs font-semibold text-stone-600">
                {translateAdminPhrase("Publishing")}
              </legend>
              <div className="flex flex-wrap items-end gap-3">
                <label className="admin-label min-w-[240px] flex-1" htmlFor="new-ctf-published-at">
                  {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
                  <DateTimePicker
                    variant="admin"
                    id="new-ctf-published-at"
                    value={publishedAt}
                    onChange={setPublishedAt}
                  />
                </label>
                {publishedAt ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setPublishedAt("")}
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
                      checked={publishImmediately}
                      onChange={(event) => setPublishImmediately(event.target.checked)}
                    />
                    {translateAdminPhrase("Publish immediately")}
                  </label>
                  <p className="admin-help">
                    {translateAdminPhrase(
                      "Leave unchecked to save as a draft, or pick a future publish date above to schedule it.",
                    )}
                  </p>
                </div>
              ) : (
                <p className="admin-help mt-2">
                  {translateAdminPhrase(
                    "The CTF will be published at the chosen Europe/Helsinki time.",
                  )}
                </p>
              )}
            </fieldset>
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
