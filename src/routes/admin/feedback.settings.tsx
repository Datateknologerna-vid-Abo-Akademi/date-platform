import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Mail, Plus, Settings2 } from "lucide-react";
import * as React from "react";
import {
  AdminClearFiltersButton,
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { FeedbackSectionNav } from "@/features/feedback/FeedbackSectionNav";
import {
  addFeedbackRecipientFn,
  deleteFeedbackRecipientFn,
  getFeedbackIntroSettingsAdminFn,
  listFeedbackRecipientsAdminPageFn,
  setFeedbackRecipientActiveFn,
  updateFeedbackIntroSettingsFn,
} from "@/features/feedback/server-fns";

type FeedbackSettingsSearch = {
  recipientQ?: string;
  recipientActive?: "active" | "paused";
  recipientPage?: number;
};

const feedbackRouteApi = getRouteApi("/admin/feedback");

const INTRO_BY_LANGUAGE: Record<AdminLanguage, "introTextSv" | "introTextEn" | "introTextFi"> = {
  sv: "introTextSv",
  en: "introTextEn",
  fi: "introTextFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export const Route = createFileRoute("/admin/feedback/settings")({
  validateSearch: (search: Record<string, unknown>): FeedbackSettingsSearch => {
    const out: FeedbackSettingsSearch = {};
    if (typeof search.recipientQ === "string" && search.recipientQ.trim()) {
      out.recipientQ = search.recipientQ.trim();
    }
    if (search.recipientActive === "active" || search.recipientActive === "paused") {
      out.recipientActive = search.recipientActive;
    }
    const rawPage =
      typeof search.recipientPage === "number"
        ? search.recipientPage
        : typeof search.recipientPage === "string"
          ? Number.parseInt(search.recipientPage, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.recipientPage = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.recipientQ,
    active: search.recipientActive ?? "all",
    page: search.recipientPage ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("feedback.settings.change")) return null;
    const [intro, directory] = await Promise.all([
      getFeedbackIntroSettingsAdminFn(),
      listFeedbackRecipientsAdminPageFn({ data: { ...deps, pageSize: 25 } }),
    ]);
    return { intro, directory };
  },
  component: AdminFeedbackSettingsPage,
});

function AdminFeedbackSettingsPage() {
  const data = Route.useLoaderData();
  const access = feedbackRouteApi.useLoaderData();
  const back = (
    <Link
      to="/admin/feedback"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Feedback")}
    </Link>
  );
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<Settings2 className="h-7 w-7" />}
          title="Feedback settings"
          back={back}
        />
        <AdminNotice tone="error">
          You do not have permission to manage feedback settings.
        </AdminNotice>
      </div>
    );
  }
  return <FeedbackSettingsView data={data} access={access} back={back} />;
}

type SettingsData = {
  intro: Awaited<ReturnType<typeof getFeedbackIntroSettingsAdminFn>>;
  directory: Awaited<ReturnType<typeof listFeedbackRecipientsAdminPageFn>>;
};
type Access = ReturnType<typeof feedbackRouteApi.useLoaderData>;

function FeedbackSettingsView({
  data,
  access,
  back,
}: {
  data: SettingsData;
  access: Access;
  back: React.ReactNode;
}) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [introSv, setIntroSv] = React.useState(data.intro.introTextSv);
  const [introEn, setIntroEn] = React.useState(data.intro.introTextEn);
  const [introFi, setIntroFi] = React.useState(data.intro.introTextFi);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [queryInput, setQueryInput] = React.useState(search.recipientQ ?? "");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [savingIntro, setSavingIntro] = React.useState(false);
  const [recipientBusy, setRecipientBusy] = React.useState(false);
  const [addingRecipient, setAddingRecipient] = React.useState(false);
  const [newRecipient, setNewRecipient] = React.useState("");

  React.useEffect(() => {
    setQueryInput(search.recipientQ ?? "");
  }, [search.recipientQ]);

  const { intro, directory } = data;
  const introDraft = {
    introTextSv: introSv,
    introTextEn: introEn,
    introTextFi: introFi,
  };
  const introField = INTRO_BY_LANGUAGE[activeLanguage];

  function updateRecipientSearch(patch: Partial<FeedbackSettingsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: FeedbackSettingsSearch = { ...prev, ...patch };
        if (resetPage) delete next.recipientPage;
        if (!next.recipientQ) delete next.recipientQ;
        if (!next.recipientActive) delete next.recipientActive;
        if (!next.recipientPage || next.recipientPage <= 1) delete next.recipientPage;
        return next;
      },
    });
  }

  function submitRecipientSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateRecipientSearch({ recipientQ: queryInput.trim() || undefined });
  }

  function clearRecipientFilters() {
    setQueryInput("");
    void navigate({ search: () => ({}) });
  }

  async function saveIntro(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setSavingIntro(true);
    try {
      const result = await updateFeedbackIntroSettingsFn({
        data: { introTextSv: introSv, introTextEn: introEn, introTextFi: introFi },
      });
      if (!result.ok) {
        setError("Could not save feedback settings.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Feedback intro text saved." });
    } catch {
      setError("Could not save feedback settings.");
    } finally {
      setSavingIntro(false);
    }
  }

  async function addRecipient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!newRecipient.trim()) return;
    setRecipientBusy(true);
    try {
      const result = await addFeedbackRecipientFn({ data: { email: newRecipient.trim() } });
      if (!result.ok) {
        setError("That email is already on the feedback recipient list.");
        return;
      }
      setNewRecipient("");
      setAddingRecipient(false);
      await router.invalidate();
      setNotice({ tone: "success", message: "Feedback recipient added." });
    } catch {
      setError("Could not add the feedback recipient.");
    } finally {
      setRecipientBusy(false);
    }
  }

  async function toggleRecipient(recipient: SettingsData["directory"]["items"][number]) {
    setError(null);
    setNotice(null);
    setRecipientBusy(true);
    try {
      const result = await setFeedbackRecipientActiveFn({
        data: { id: recipient.id, isActive: !recipient.isActive },
      });
      if (!result.ok) {
        setError("The feedback recipient could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: recipient.isActive ? "Recipient paused." : "Recipient activated.",
      });
    } catch {
      setError("Could not update the feedback recipient.");
    } finally {
      setRecipientBusy(false);
    }
  }

  async function removeRecipient(recipient: SettingsData["directory"]["items"][number]) {
    setError(null);
    setNotice(null);
    setRecipientBusy(true);
    try {
      const result = await deleteFeedbackRecipientFn({ data: { id: recipient.id } });
      if (!result.ok) {
        setError("The feedback recipient could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Feedback recipient removed." });
    } catch {
      setError("Could not remove the feedback recipient.");
    } finally {
      setRecipientBusy(false);
    }
  }

  const activeFilters = [
    ...(search.recipientQ
      ? [
          {
            key: "q",
            label: `Search: ${search.recipientQ}`,
            onRemove: () => {
              setQueryInput("");
              updateRecipientSearch({ recipientQ: undefined });
            },
          },
        ]
      : []),
    ...(search.recipientActive
      ? [
          {
            key: "active",
            label: `Status: ${search.recipientActive === "active" ? "Active" : "Paused"}`,
            onRemove: () => updateRecipientSearch({ recipientActive: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Settings2 className="h-7 w-7" />}
        title="Feedback settings"
        description="Control the public feedback form intro copy and who receives feedback notifications."
        back={back}
      />
      <FeedbackSectionNav active="settings" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <form onSubmit={saveIntro}>
        <AdminSection
          icon={<Settings2 className="h-4 w-4" />}
          title="Form intro copy"
          description="Shown at the top of the public feedback form in the selected language."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/feedback" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={savingIntro}>
                {savingIntro ? "Saving..." : "Save intro settings"}
              </Button>
            </div>
          }
        >
          <span className="admin-label">Intro text</span>
          <LanguageTabs
            label="Intro language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={setActiveLanguage}
            filled={{
              sv: Boolean(introSv.trim()),
              en: Boolean(introEn.trim()),
              fi: Boolean(introFi.trim()),
            }}
          />
          <label className="admin-label mt-3" htmlFor={`intro-text-${activeLanguage}`}>
            Intro text ({LANGUAGE_LABEL[activeLanguage]})
            <textarea
              id={`intro-text-${activeLanguage}`}
              className="admin-input"
              rows={4}
              maxLength={4000}
              value={introDraft[introField]}
              onChange={(event) => {
                const value = event.target.value;
                if (introField === "introTextSv") setIntroSv(value);
                else if (introField === "introTextEn") setIntroEn(value);
                else setIntroFi(value);
              }}
            />
          </label>
          <p className="admin-help">
            Switch language with the tabs. Swedish is used as the fallback when another language is
            empty.
          </p>
          {intro.updatedAt && new Date(intro.updatedAt).getTime() > 0 ? (
            <p className="mt-2 text-xs text-stone-500">
              Last updated{" "}
              {new Date(intro.updatedAt).toLocaleString("sv-SE", { timeZone: "Europe/Helsinki" })}
            </p>
          ) : null}
        </AdminSection>
      </form>

      <AdminFilterBar
        search={
          <form onSubmit={submitRecipientSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="feedback-recipient-search">
              Search recipients
            </label>
            <div className="relative min-w-0 flex-1">
              <Input
                id="feedback-recipient-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search recipient email"
                className="pl-3"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "recipient" : "recipients"}`}
        filters={
          <label className="admin-label" htmlFor="feedback-recipient-status">
            Recipient status
            <select
              id="feedback-recipient-status"
              className="admin-input h-9 py-0"
              value={search.recipientActive ?? "all"}
              onChange={(event) =>
                updateRecipientSearch({
                  recipientActive:
                    event.target.value === "active" || event.target.value === "paused"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">All recipients</option>
              <option value="active">{translateAdminPhrase("Active")}</option>
              <option value="paused">Paused</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearRecipientFilters}
      />

      <AdminSection
        icon={<Mail className="h-4 w-4" />}
        title="Notification recipients"
        description="Active recipients receive an email when new feedback is submitted."
        actions={
          !addingRecipient ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAddingRecipient(true);
                setNotice(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add recipient")}
            </Button>
          ) : null
        }
      >
        {addingRecipient ? (
          <form
            onSubmit={addRecipient}
            className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
          >
            <label className="admin-label min-w-[260px] flex-1" htmlFor="feedback-recipient-email">
              {translateAdminPhrase("Email")}
              <Input
                id="feedback-recipient-email"
                type="email"
                required
                value={newRecipient}
                onChange={(event) => setNewRecipient(event.target.value)}
                placeholder="board@example.org"
              />
              <span className="admin-help">The address is stored in lowercase.</span>
            </label>
            <Button type="submit" disabled={recipientBusy}>
              {recipientBusy ? "Adding..." : "Add recipient"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={recipientBusy}
              onClick={() => {
                setAddingRecipient(false);
                setNewRecipient("");
              }}
            >
              {translateAdminPhrase("Cancel")}
            </Button>
          </form>
        ) : null}

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Mail className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No recipients match these filters"
                : "No notification recipients yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Add the recipients who should receive new feedback by email."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearRecipientFilters} />
              ) : !addingRecipient ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setAddingRecipient(true)}
                >
                  <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add recipient")}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm md:min-w-[540px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Recipient")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((recipient) => (
                  <tr key={recipient.id} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3">
                      <p
                        className={
                          recipient.isActive
                            ? "font-medium break-all text-stone-900"
                            : "font-medium break-all text-stone-400 line-through"
                        }
                      >
                        {recipient.email}
                      </p>
                      <div className="mt-1 md:hidden">
                        <AdminStatusBadge tone={recipient.isActive ? "success" : "neutral"}>
                          {recipient.isActive ? "Active" : "Paused"}
                        </AdminStatusBadge>
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <AdminStatusBadge tone={recipient.isActive ? "success" : "neutral"}>
                        {recipient.isActive ? "Active" : "Paused"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={recipientBusy}
                          onClick={() => void toggleRecipient(recipient)}
                        >
                          {recipient.isActive ? "Pause" : "Activate"}
                        </Button>
                        <AdminDeleteAction
                          layout="inline"
                          label={translateAdminPhrase("Delete")}
                          confirmLabel={translateAdminPhrase("Confirm")}
                          prompt={translateAdminPhrase("Remove recipient?")}
                          disabled={recipientBusy}
                          onConfirm={() => removeRecipient(recipient)}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="recipients"
          embedded
          onPrevious={() => updateRecipientSearch({ recipientPage: directory.page - 1 }, false)}
          onNext={() => updateRecipientSearch({ recipientPage: directory.page + 1 }, false)}
        />
      </AdminSection>
    </div>
  );
}
