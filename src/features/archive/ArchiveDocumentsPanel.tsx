import { Check, Copy, ExternalLink, FileText, Pencil, Search, Upload, X } from "lucide-react";
import * as React from "react";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPagination,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  deleteArchiveDocumentFn,
  type listArchiveDocumentsAdminPageFn,
  updateArchiveDocumentAdminFn,
} from "./server-fns";
import { uploadArchiveDocument } from "./upload";

const ARCHIVE_FILE_ACCEPT =
  ".pdf,.doc,.docx,.docm,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.odt,.ods,.odp,.zip,.7z,.rar,.gz,.tar,.jpg,.jpeg,.png,.webp";

type DocumentPage = Awaited<ReturnType<typeof listArchiveDocumentsAdminPageFn>>;
type DocumentRecord = DocumentPage["items"][number];
type PanelNotice = { tone: "success" | "error"; message: string };

export function ArchiveDocumentsPanel({
  collectionId,
  collectionSlug,
  collectionType,
  directory,
  query,
  onSearch,
  onPageChange,
  canAdd,
  canEdit,
  canDelete,
  onChanged,
}: {
  collectionId: string;
  collectionSlug: string;
  collectionType: string;
  directory: DocumentPage;
  query: string;
  onSearch: (query: string) => void;
  onPageChange: (page: number) => void;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onChanged: () => Promise<void>;
}) {
  const [queryInput, setQueryInput] = React.useState(query);
  const [notice, setNotice] = React.useState<PanelNotice | null>(null);
  const [uploading, setUploading] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingTitle, setEditingTitle] = React.useState("");
  const [renaming, setRenaming] = React.useState(false);

  React.useEffect(() => {
    setQueryInput(query);
  }, [query]);

  async function copyPublicUrl(documentId: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(documentId);
      window.setTimeout(() => {
        setCopiedId((current) => (current === documentId ? null : current));
      }, 2000);
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not copy the URL."),
      });
    }
  }

  function startRename(document: DocumentRecord) {
    setNotice(null);
    setEditingId(document.id);
    setEditingTitle(document.title);
  }

  function cancelRename() {
    setEditingId(null);
    setEditingTitle("");
  }

  async function saveRename(event: React.FormEvent<HTMLFormElement>, document: DocumentRecord) {
    event.preventDefault();
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Enter a document title before saving."),
      });
      return;
    }
    setNotice(null);
    setRenaming(true);
    try {
      const result = await updateArchiveDocumentAdminFn({
        data: { documentId: document.id, title: trimmed },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("The document could not be updated."),
        });
        return;
      }
      setEditingId(null);
      setEditingTitle("");
      await onChanged();
      setNotice({
        tone: "success",
        message: translateAdminPhrase("Document renamed."),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not rename the document."),
      });
    } finally {
      setRenaming(false);
    }
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch(queryInput.trim());
  }

  function clearSearch() {
    setQueryInput("");
    onSearch("");
  }

  async function handleUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;
    setNotice(null);
    let uploaded = 0;
    try {
      for (const [index, file] of files.entries()) {
        setUploading(
          translateAdminPhrase("Uploading {index} of {total}: {name}")
            .replace("{index}", String(index + 1))
            .replace("{total}", String(files.length))
            .replace("{name}", file.name),
        );
        await uploadArchiveDocument(
          { id: collectionId, slug: collectionSlug, collectionType },
          file,
        );
        uploaded += 1;
      }
      await onChanged();
      setNotice({
        tone: "success",
        message:
          uploaded === 1
            ? translateAdminPhrase("Document uploaded.")
            : translateAdminPhrase("{count} documents uploaded.").replace(
                "{count}",
                String(uploaded),
              ),
      });
    } catch (error) {
      await onChanged().catch(() => undefined);
      setNotice({
        tone: "error",
        message:
          uploaded > 0
            ? translateAdminPhrase(
                uploaded === 1
                  ? "{count} document uploaded, then the upload failed: {error}"
                  : "{count} documents uploaded, then the upload failed: {error}",
              )
                .replace("{count}", String(uploaded))
                .replace(
                  "{error}",
                  error instanceof Error ? error.message : translateAdminPhrase("unknown error"),
                )
            : error instanceof Error
              ? error.message
              : translateAdminPhrase("Could not upload the documents."),
      });
    } finally {
      setUploading(null);
      event.target.value = "";
    }
  }

  async function removeDocument(document: DocumentRecord) {
    setNotice(null);
    setDeleting(document.id);
    try {
      const result = await deleteArchiveDocumentFn({ data: { documentId: document.id } });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("The document could not be found."),
        });
        return;
      }
      await onChanged();
      setNotice({
        tone: "success",
        message: translateAdminPhrase('Document "{title}" deleted.').replace(
          "{title}",
          document.title,
        ),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not delete the document."),
      });
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-5">
      <AdminFilterBar
        search={
          <form
            onSubmit={submitSearch}
            data-admin-search-form="true"
            className="flex items-center gap-2"
          >
            <label className="sr-only" htmlFor="archive-document-search">
              {translateAdminPhrase("Search documents")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="archive-document-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search document title or file key")}
                className="pl-8"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
              {translateAdminPhrase("Search")}
            </Button>
          </form>
        }
        resultSummary={`${directory.totalCount} ${translateAdminPhrase(
          directory.totalCount === 1 ? "document" : "documents",
        )}`}
        activeFilters={
          query
            ? [
                {
                  key: "q",
                  label: translateAdminPhrase("Search: {query}").replace("{query}", query),
                  onRemove: clearSearch,
                },
              ]
            : []
        }
        onClearFilters={clearSearch}
      />

      <AdminSection
        tourId="archive-documents"
        icon={<FileText className="h-4 w-4" />}
        title={translateAdminPhrase("Documents")}
        description={translateAdminPhrase(
          "Upload files to this collection and remove documents you no longer need.",
        )}
        actions={
          canAdd ? (
            <label className="admin-secondary-button cursor-pointer">
              <Upload className="h-4 w-4" />
              {translateAdminPhrase(uploading ? "Uploading..." : "Upload documents")}
              <input
                type="file"
                multiple
                accept={ARCHIVE_FILE_ACCEPT}
                className="sr-only"
                disabled={uploading !== null}
                onChange={(event) => void handleUpload(event)}
              />
            </label>
          ) : null
        }
      >
        {uploading ? (
          <p role="status" className="mb-3 text-xs font-medium text-stone-500">
            {translateAdminPhrase(uploading)}
          </p>
        ) : null}
        {notice ? (
          <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.message}
          </AdminNotice>
        ) : null}

        <div className="mt-4">
          {directory.items.length === 0 ? (
            <AdminEmptyState
              icon={<FileText className="h-5 w-5" />}
              title={translateAdminPhrase(
                query ? "No documents match this search" : "No documents yet",
              )}
              description={translateAdminPhrase(
                query
                  ? "Try a different title or file key."
                  : "Upload PDFs, images, or other files to make them available in this collection.",
              )}
              action={
                query ? (
                  <Button type="button" size="sm" variant="outline" onClick={clearSearch}>
                    {translateAdminPhrase("Clear search")}
                  </Button>
                ) : null
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="w-full text-left text-sm md:min-w-[620px]">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                    <th scope="col" className="px-4 py-3">
                      {translateAdminPhrase("Document")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      {translateAdminPhrase("Added")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {directory.items.map((document) => {
                    const isPublicDocument =
                      collectionType === "public_files" || document.isPublicFile;
                    const isEditing = editingId === document.id;
                    return (
                      <tr key={document.id} className="hover:bg-stone-50/80">
                        <td className="px-4 py-3">
                          {isEditing ? (
                            <form
                              onSubmit={(event) => void saveRename(event, document)}
                              className="flex flex-wrap items-center gap-2"
                            >
                              <label className="sr-only" htmlFor={`rename-doc-${document.id}`}>
                                {translateAdminPhrase("Document title")}
                              </label>
                              <Input
                                id={`rename-doc-${document.id}`}
                                value={editingTitle}
                                maxLength={250}
                                disabled={renaming}
                                onChange={(event) => setEditingTitle(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === "Escape") cancelRename();
                                }}
                                className="h-8 max-w-sm text-sm"
                              />
                              <Button type="submit" size="sm" disabled={renaming} className="h-8">
                                {translateAdminPhrase(renaming ? "Saving..." : "Save")}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={renaming}
                                onClick={cancelRename}
                                className="h-8"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span className="sr-only">{translateAdminPhrase("Cancel")}</span>
                              </Button>
                            </form>
                          ) : document.fileUrl ? (
                            <a
                              href={document.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium break-words text-stone-900 hover:underline"
                            >
                              {document.title}
                            </a>
                          ) : (
                            <p className="font-medium break-words text-stone-900">
                              {document.title}
                            </p>
                          )}
                          <p className="mt-0.5 truncate font-mono text-[11px] text-stone-400">
                            {document.storageKey}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500 md:hidden">
                            {translateAdminPhrase("Added {date}").replace(
                              "{date}",
                              formatAdminDate(document.createdAt),
                            )}
                          </p>
                        </td>
                        <td className="hidden px-4 py-3 text-xs text-stone-500 md:table-cell">
                          {formatAdminDate(document.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {document.fileUrl ? (
                              <a
                                href={document.fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                {translateAdminPhrase("Open")}
                              </a>
                            ) : null}
                            {isPublicDocument && document.fileUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void copyPublicUrl(document.id, document.fileUrl ?? "")
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                              >
                                {copiedId === document.id ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    {translateAdminPhrase("Copied")}
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    {translateAdminPhrase("Copy public URL")}
                                  </>
                                )}
                              </button>
                            ) : null}
                            {canEdit && !isEditing ? (
                              <button
                                type="button"
                                disabled={renaming || deleting !== null}
                                onClick={() => startRename(document)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200 disabled:opacity-50"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                {translateAdminPhrase("Rename")}
                              </button>
                            ) : null}
                            {canDelete ? (
                              <AdminDeleteAction
                                layout="inline"
                                label={translateAdminPhrase("Delete")}
                                confirmLabel={translateAdminPhrase("Confirm")}
                                prompt={translateAdminPhrase("Delete?")}
                                disabled={deleting !== null || renaming}
                                onConfirm={() => removeDocument(document)}
                              />
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <AdminPagination
            page={directory.page}
            totalPages={directory.totalPages}
            totalCount={directory.totalCount}
            itemLabel={translateAdminPhrase("documents")}
            embedded
            onPrevious={() => onPageChange(directory.page - 1)}
            onNext={() => onPageChange(directory.page + 1)}
          />
        </div>
      </AdminSection>
    </div>
  );
}
