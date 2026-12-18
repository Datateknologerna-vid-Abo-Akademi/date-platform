import { BookOpen, Pencil, Plus, Search, Upload } from "lucide-react";
import * as React from "react";
import { formatAdminDate, helsinkiDayStartIso } from "@/components/admin/admin-format";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPagination,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HELSINKI_TIME_ZONE } from "@/platform/i18n/helsinki-time";
import {
  addPublicationAdminFn,
  deletePublicationAdminFn,
  type listPublicationsInCollectionAdminPageFn,
  updatePublicationAdminFn,
} from "./server-fns";
import { uploadPublicationAsset } from "./upload";

type IssuePage = Awaited<ReturnType<typeof listPublicationsInCollectionAdminPageFn>>;
type IssueRecord = IssuePage["items"][number];
type PanelNotice = { tone: "success" | "error"; message: string };
export type IssueVisibilityFilter = "all" | "public" | "hidden";
export type IssueLoginFilter = "all" | "required" | "not_required";

type IssueDraft = {
  slug: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  description: string;
  storageKey: string;
  coverImageKey: string;
  redirectUrl: string;
  publishedAt: string;
  requiresLogin: boolean;
  isPublic: boolean;
};

function toHelsinkiDateInput(value: Date | string): string {
  return new Date(value).toLocaleDateString("sv-SE", { timeZone: HELSINKI_TIME_ZONE });
}

const EMPTY_ISSUE_DRAFT: IssueDraft = {
  slug: "",
  titleSv: "",
  titleEn: "",
  titleFi: "",
  description: "",
  storageKey: "",
  coverImageKey: "",
  redirectUrl: "",
  publishedAt: "",
  requiresLogin: false,
  isPublic: true,
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = {
  sv: "SV",
  en: "EN",
  fi: "FI",
};

export function PublicationIssuesPanel({
  collectionId,
  directory,
  query,
  visibility,
  login,
  onNavigate,
  canAdd,
  canChange,
  canDelete,
  onChanged,
}: {
  collectionId: string;
  directory: IssuePage;
  query: string;
  visibility: IssueVisibilityFilter;
  login: IssueLoginFilter;
  onNavigate: (patch: {
    query?: string;
    visibility?: IssueVisibilityFilter;
    login?: IssueLoginFilter;
    page?: number;
  }) => void;
  canAdd: boolean;
  canChange: boolean;
  canDelete: boolean;
  onChanged: () => Promise<void>;
}) {
  const [queryInput, setQueryInput] = React.useState(query);
  const [notice, setNotice] = React.useState<PanelNotice | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [initialPublishedDate, setInitialPublishedDate] = React.useState("");
  const [draft, setDraft] = React.useState<IssueDraft>(EMPTY_ISSUE_DRAFT);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [uploadingAsset, setUploadingAsset] = React.useState<"pdf" | "cover" | null>(null);
  const formOpen = adding || editingId !== null;
  const titleField = TITLE_BY_LANGUAGE[activeLanguage];

  React.useEffect(() => {
    setQueryInput(query);
  }, [query]);

  function patchDraft(patch: Partial<IssueDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function startAdd() {
    setNotice(null);
    setAdding(true);
    setEditingId(null);
    const today = toHelsinkiDateInput(new Date());
    setInitialPublishedDate(today);
    setDraft({ ...EMPTY_ISSUE_DRAFT, publishedAt: today });
    setActiveLanguage("sv");
  }

  function startEdit(issue: IssueRecord) {
    setNotice(null);
    setAdding(false);
    setEditingId(issue.id);
    const publishedDate = toHelsinkiDateInput(issue.publishedAt);
    setInitialPublishedDate(publishedDate);
    setDraft({
      slug: issue.slug,
      titleSv: issue.titleSv,
      titleEn: issue.titleEn ?? "",
      titleFi: issue.titleFi ?? "",
      description: issue.description,
      storageKey: issue.storageKey ?? "",
      coverImageKey: issue.coverImageKey ?? "",
      redirectUrl: issue.redirectUrl ?? "",
      publishedAt: publishedDate,
      requiresLogin: issue.requiresLogin,
      isPublic: issue.isPublic,
    });
    setActiveLanguage("sv");
  }

  function closeForm() {
    setAdding(false);
    setEditingId(null);
    setInitialPublishedDate("");
    setDraft(EMPTY_ISSUE_DRAFT);
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onNavigate({ query: queryInput.trim(), page: 1 });
  }

  function clearFilters() {
    setQueryInput("");
    onNavigate({ query: "", visibility: "all", login: "all", page: 1 });
  }

  async function handleUpload(event: React.ChangeEvent<HTMLInputElement>, kind: "pdf" | "cover") {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadingAsset(kind);
    setNotice(null);
    try {
      const key = await uploadPublicationAsset(file, kind);
      if (kind === "pdf") patchDraft({ storageKey: key });
      else patchDraft({ coverImageKey: key });
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Could not upload the file.",
      });
    } finally {
      setUploadingAsset(null);
      event.target.value = "";
    }
  }

  async function submitForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    const rawPublishedDate = draft.publishedAt.trim();
    const publishedAtIso = rawPublishedDate ? helsinkiDayStartIso(rawPublishedDate) : undefined;
    if (rawPublishedDate && !publishedAtIso) {
      setNotice({ tone: "error", message: "Enter a valid publication date (YYYY-MM-DD)." });
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        const result = await updatePublicationAdminFn({
          data: {
            id: editingId,
            titleSv: draft.titleSv,
            titleEn: draft.titleEn.trim() || null,
            titleFi: draft.titleFi.trim() || null,
            description: draft.description,
            storageKey: draft.storageKey.trim() || null,
            coverImageKey: draft.coverImageKey.trim() || null,
            redirectUrl: draft.redirectUrl.trim() || null,
            publishedAt:
              publishedAtIso && rawPublishedDate !== initialPublishedDate
                ? publishedAtIso
                : undefined,
            requiresLogin: draft.requiresLogin,
            isPublic: draft.isPublic,
          },
        });
        if (!result.ok) {
          setNotice({ tone: "error", message: "The issue could not be found." });
          return;
        }
        const savedTitle = draft.titleSv;
        closeForm();
        await onChanged();
        setNotice({ tone: "success", message: `Issue "${savedTitle}" saved.` });
      } else {
        const addedTitle = draft.titleSv;
        const added = await addPublicationAdminFn({
          data: {
            collectionId,
            slug: draft.slug,
            titleSv: draft.titleSv,
            titleEn: draft.titleEn.trim() || undefined,
            titleFi: draft.titleFi.trim() || undefined,
            description: draft.description,
            storageKey: draft.storageKey.trim() || null,
            coverImageKey: draft.coverImageKey.trim() || null,
            redirectUrl: draft.redirectUrl.trim() || null,
            publishedAt: publishedAtIso,
            isPublic: draft.isPublic,
            requiresLogin: draft.requiresLogin,
          },
        });
        if (!added.ok) {
          setNotice({
            tone: "error",
            message:
              added.code === "slug_conflict"
                ? "An issue with this slug already exists."
                : "Could not add the publication issue.",
          });
          return;
        }
        closeForm();
        await onChanged();
        setNotice({ tone: "success", message: `Issue "${addedTitle}" added.` });
      }
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Could not save the publication issue.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function removeIssue(issue: IssueRecord) {
    setNotice(null);
    setBusy(true);
    try {
      const result = await deletePublicationAdminFn({ data: { id: issue.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not delete the issue." });
        return;
      }
      if (editingId === issue.id) closeForm();
      await onChanged();
      setNotice({ tone: "success", message: `Issue "${issue.titleSv}" deleted.` });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the issue." });
    } finally {
      setBusy(false);
    }
  }

  async function toggleVisibility(issue: IssueRecord) {
    setNotice(null);
    setBusy(true);
    try {
      const result = await updatePublicationAdminFn({
        data: { id: issue.id, isPublic: !issue.isPublic },
      });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not update issue visibility." });
        return;
      }
      await onChanged();
      setNotice({
        tone: "success",
        message: issue.isPublic ? "Issue hidden." : "Issue shown.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update issue visibility." });
    } finally {
      setBusy(false);
    }
  }

  const activeFilters = [
    ...(query
      ? [
          {
            key: "q",
            label: `Search: ${query}`,
            onRemove: () => {
              setQueryInput("");
              onNavigate({ query: "", page: 1 });
            },
          },
        ]
      : []),
    ...(visibility !== "all"
      ? [
          {
            key: "visibility",
            label: `Visibility: ${visibility === "public" ? "Public" : "Hidden"}`,
            onRemove: () => onNavigate({ visibility: "all", page: 1 }),
          },
        ]
      : []),
    ...(login !== "all"
      ? [
          {
            key: "login",
            label: `Login: ${login === "required" ? "Required" : "Not required"}`,
            onRemove: () => onNavigate({ login: "all", page: 1 }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="issue-search">
              Search issues
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="issue-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search issue title or slug"
                className="pl-8"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
              Search
            </Button>
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "issue" : "issues"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="issue-filter-visibility">
              Visibility
              <select
                id="issue-filter-visibility"
                className="admin-input h-9 py-0"
                value={visibility}
                onChange={(event) =>
                  onNavigate({
                    visibility: event.target.value as IssueVisibilityFilter,
                    page: 1,
                  })
                }
              >
                <option value="all">All visibility</option>
                <option value="public">Public</option>
                <option value="hidden">Hidden</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="issue-filter-login">
              Member login
              <select
                id="issue-filter-login"
                className="admin-input h-9 py-0"
                value={login}
                onChange={(event) =>
                  onNavigate({
                    login: event.target.value as IssueLoginFilter,
                    page: 1,
                  })
                }
              >
                <option value="all">Any</option>
                <option value="required">Required</option>
                <option value="not_required">Not required</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <AdminSection
        icon={<BookOpen className="h-4 w-4" />}
        title="Issues in this collection"
        description="Add issues, upload PDFs and covers, and control who can open each issue."
        actions={
          canAdd && !adding ? (
            <Button type="button" size="sm" variant="outline" onClick={startAdd}>
              <Plus className="h-3.5 w-3.5" /> Add issue
            </Button>
          ) : null
        }
      >
        {notice ? (
          <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.message}
          </AdminNotice>
        ) : null}

        {formOpen && (adding ? canAdd : canChange) ? (
          <form
            onSubmit={submitForm}
            className="mt-4 space-y-4 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
          >
            <h3 className="text-sm font-semibold text-stone-900">
              {adding ? "New issue" : "Edit issue"}
            </h3>
            <div className="grid gap-6 sm:grid-cols-2">
              {adding ? (
                <label className="admin-label" htmlFor="issue-slug">
                  Slug
                  <Input
                    id="issue-slug"
                    required
                    maxLength={100}
                    value={draft.slug}
                    onChange={(event) => patchDraft({ slug: event.target.value })}
                    placeholder="issue-1-2026"
                  />
                  <span className="admin-help">Public URL: /publications/collection/issue.</span>
                </label>
              ) : (
                <div>
                  <p className="admin-label">Slug</p>
                  <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">/{draft.slug}</code>
                  <p className="admin-help">The slug stays fixed once the issue exists.</p>
                </div>
              )}
              <div>
                <span className="admin-label">Issue title</span>
                <LanguageTabs
                  label="Issue title language"
                  languages={["sv", "en", "fi"]}
                  active={activeLanguage}
                  onChange={setActiveLanguage}
                  filled={{
                    sv: Boolean(draft.titleSv.trim()),
                    en: Boolean(draft.titleEn.trim()),
                    fi: Boolean(draft.titleFi.trim()),
                  }}
                />
                <label className="admin-label mt-3" htmlFor="issue-title">
                  Title ({LANGUAGE_LABEL[activeLanguage]})
                  <Input
                    id="issue-title"
                    required={activeLanguage === "sv"}
                    maxLength={200}
                    value={draft[titleField]}
                    onChange={(event) => patchDraft({ [titleField]: event.target.value })}
                  />
                </label>
                <p className="admin-help">Swedish is required. English and Finnish are optional.</p>
              </div>
            </div>
            <label className="admin-label" htmlFor="issue-description">
              Description
              <textarea
                id="issue-description"
                className="admin-input"
                rows={3}
                value={draft.description}
                onChange={(event) => patchDraft({ description: event.target.value })}
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label className="admin-label" htmlFor="issue-pdf-key">
                  PDF storage key
                  <Input
                    id="issue-pdf-key"
                    value={draft.storageKey}
                    onChange={(event) => patchDraft({ storageKey: event.target.value })}
                    placeholder="publications/issue-1.pdf"
                  />
                </label>
                <label className="admin-secondary-button cursor-pointer">
                  <Upload className="h-4 w-4" />
                  {uploadingAsset === "pdf" ? "Uploading..." : "Upload PDF"}
                  <input
                    type="file"
                    accept="application/pdf"
                    className="sr-only"
                    disabled={uploadingAsset !== null || busy}
                    onChange={(event) => void handleUpload(event, "pdf")}
                  />
                </label>
              </div>
              <div className="space-y-2">
                <label className="admin-label" htmlFor="issue-cover-key">
                  Cover image key
                  <Input
                    id="issue-cover-key"
                    value={draft.coverImageKey}
                    onChange={(event) => patchDraft({ coverImageKey: event.target.value })}
                    placeholder="editor/pub-cover-..."
                  />
                </label>
                <label className="admin-secondary-button cursor-pointer">
                  <Upload className="h-4 w-4" />
                  {uploadingAsset === "cover" ? "Uploading..." : "Upload cover"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={uploadingAsset !== null || busy}
                    onChange={(event) => void handleUpload(event, "cover")}
                  />
                </label>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="admin-label" htmlFor="issue-published-at">
                Publication date
                <Input
                  id="issue-published-at"
                  type="date"
                  value={draft.publishedAt}
                  onChange={(event) => patchDraft({ publishedAt: event.target.value })}
                />
                <span className="admin-help">
                  Controls the date shown to readers and chronological sorting (Helsinki time).
                </span>
              </label>
              <label className="admin-label" htmlFor="issue-redirect">
                External PDF URL
                <Input
                  id="issue-redirect"
                  type="url"
                  value={draft.redirectUrl}
                  onChange={(event) => patchDraft({ redirectUrl: event.target.value })}
                  placeholder="https://..."
                />
                <span className="admin-help">
                  Optional. Used instead of an uploaded PDF to open an external page.
                </span>
              </label>
            </div>
            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={draft.isPublic}
                  onChange={(event) => patchDraft({ isPublic: event.target.checked })}
                />
                Visible on the public collection page
              </label>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={draft.requiresLogin}
                  onChange={(event) => patchDraft({ requiresLogin: event.target.checked })}
                />
                Require member login
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || uploadingAsset !== null}
                onClick={closeForm}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || uploadingAsset !== null}>
                {busy ? "Saving..." : adding ? "Add issue" : "Save issue"}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="mt-4">
          {directory.items.length === 0 ? (
            <AdminEmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title={activeFilters.length > 0 ? "No issues match these filters" : "No issues yet"}
              description={
                activeFilters.length > 0
                  ? "Try a different search or clear the filters."
                  : "Add the first issue to publish this collection on the public site."
              }
              action={
                activeFilters.length > 0 ? (
                  <Button type="button" size="sm" variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : canAdd && !adding ? (
                  <Button type="button" size="sm" variant="outline" onClick={startAdd}>
                    <Plus className="h-3.5 w-3.5" /> Add issue
                  </Button>
                ) : null
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="w-full text-left text-sm md:min-w-[760px]">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.15em] text-stone-500 uppercase">
                    <th scope="col" className="px-4 py-3">
                      Issue
                    </th>
                    <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                      Published
                    </th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      File
                    </th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      Visibility
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {directory.items.map((issue) => (
                    <tr key={issue.id} className="hover:bg-stone-50/80">
                      <td className="px-4 py-3">
                        <p className="font-medium text-stone-900">{issue.titleSv}</p>
                        <p className="font-mono text-[11px] text-stone-400">
                          /{issue.slug}
                          <span className="sm:hidden">
                            {" · "}
                            {formatAdminDate(issue.publishedAt)}
                          </span>
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5 md:hidden">
                          <AdminStatusBadge tone={issue.isPublic ? "success" : "neutral"}>
                            {issue.isPublic ? "Public" : "Hidden"}
                          </AdminStatusBadge>
                          {issue.requiresLogin ? (
                            <AdminStatusBadge tone="info">Login required</AdminStatusBadge>
                          ) : null}
                        </div>
                      </td>
                      <td className="hidden px-4 py-3 text-xs whitespace-nowrap text-stone-600 sm:table-cell">
                        {formatAdminDate(issue.publishedAt)}
                      </td>
                      <td className="hidden px-4 py-3 md:table-cell">
                        <p className="max-w-[220px] truncate text-xs text-stone-600">
                          {issue.storageKey ?? issue.redirectUrl ?? "No file attached"}
                        </p>
                      </td>
                      <td className="hidden px-4 py-3 md:table-cell">
                        <div className="flex flex-wrap gap-1.5">
                          <AdminStatusBadge tone={issue.isPublic ? "success" : "neutral"}>
                            {issue.isPublic ? "Public" : "Hidden"}
                          </AdminStatusBadge>
                          {issue.requiresLogin ? (
                            <AdminStatusBadge tone="info">Login required</AdminStatusBadge>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {canChange ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => startEdit(issue)}
                              >
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void toggleVisibility(issue)}
                              >
                                {issue.isPublic ? "Hide" : "Show"}
                              </Button>
                            </>
                          ) : null}
                          {canDelete ? (
                            <AdminDeleteAction
                              layout="inline"
                              label="Delete"
                              confirmLabel="Confirm"
                              prompt="Delete?"
                              disabled={busy}
                              onConfirm={() => removeIssue(issue)}
                            />
                          ) : null}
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
            itemLabel="issues"
            embedded
            onPrevious={() => onNavigate({ page: directory.page - 1 })}
            onNext={() => onNavigate({ page: directory.page + 1 })}
          />
        </div>
      </AdminSection>
    </div>
  );
}
