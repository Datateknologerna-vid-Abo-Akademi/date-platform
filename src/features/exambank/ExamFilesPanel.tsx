import { ExternalLink, FileText, Pencil, Search, Upload, X } from "lucide-react";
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
import {
  deleteExamFileFn,
  type listExamFilesAdminPageFn,
  updateExamFileAdminFn,
} from "./server-fns";
import { uploadExamFile } from "./upload";

const EXAM_FILE_ACCEPT =
  ".pdf,.doc,.docx,.docm,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.odt,.ods,.odp,.zip,.7z,.rar,.gz,.tar,.jpg,.jpeg,.png,.webp";

type FilePage = Awaited<ReturnType<typeof listExamFilesAdminPageFn>>;
type FileRecord = FilePage["items"][number];
type PanelNotice = { tone: "success" | "error"; message: string };

export function ExamFilesPanel({
  archiveId,
  archiveSlug,
  directory,
  query,
  onSearch,
  onPageChange,
  canAdd,
  canEdit,
  canDelete,
  onChanged,
}: {
  archiveId: string;
  archiveSlug: string;
  directory: FilePage;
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
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingTitle, setEditingTitle] = React.useState("");
  const [renaming, setRenaming] = React.useState(false);

  React.useEffect(() => {
    setQueryInput(query);
  }, [query]);

  function startRename(file: FileRecord) {
    setNotice(null);
    setEditingId(file.id);
    setEditingTitle(file.title);
  }

  function cancelRename() {
    setEditingId(null);
    setEditingTitle("");
  }

  async function saveRename(event: React.FormEvent<HTMLFormElement>, file: FileRecord) {
    event.preventDefault();
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setNotice({ tone: "error", message: "Enter a file title before saving." });
      return;
    }
    setNotice(null);
    setRenaming(true);
    try {
      const result = await updateExamFileAdminFn({
        data: { fileId: file.id, title: trimmed },
      });
      if (!result.ok) {
        setNotice({ tone: "error", message: "The exam file could not be updated." });
        return;
      }
      setEditingId(null);
      setEditingTitle("");
      await onChanged();
      setNotice({ tone: "success", message: "Exam file renamed." });
    } catch {
      setNotice({ tone: "error", message: "Could not rename the exam file." });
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
        setUploading(`Uploading ${index + 1} of ${files.length}: ${file.name}`);
        await uploadExamFile({ id: archiveId, slug: archiveSlug }, file);
        uploaded += 1;
      }
      await onChanged();
      setNotice({
        tone: "success",
        message: uploaded === 1 ? "Exam file uploaded." : `${uploaded} exam files uploaded.`,
      });
    } catch (error) {
      await onChanged().catch(() => undefined);
      setNotice({
        tone: "error",
        message:
          uploaded > 0
            ? `${uploaded} ${uploaded === 1 ? "file" : "files"} uploaded, then the upload failed: ${
                error instanceof Error ? error.message : "unknown error"
              }`
            : error instanceof Error
              ? error.message
              : "Could not upload the exam files.",
      });
    } finally {
      setUploading(null);
      event.target.value = "";
    }
  }

  async function removeFile(file: FileRecord) {
    setNotice(null);
    setDeleting(file.id);
    try {
      const result = await deleteExamFileFn({ data: { fileId: file.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "The exam file could not be found." });
        return;
      }
      await onChanged();
      setNotice({ tone: "success", message: `Exam file "${file.title}" deleted.` });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the exam file." });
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
            <label className="sr-only" htmlFor="exam-file-search">
              Search exam files
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="exam-file-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search file title or storage key"
                className="pl-8"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
              Search
            </Button>
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "file" : "files"}`}
        activeFilters={
          query
            ? [
                {
                  key: "q",
                  label: `Search: ${query}`,
                  onRemove: clearSearch,
                },
              ]
            : []
        }
        onClearFilters={clearSearch}
      />

      <AdminSection
        tourId="exam-files"
        icon={<FileText className="h-4 w-4" />}
        title="Exam files"
        description="Upload exam papers and remove files you no longer need."
        actions={
          canAdd ? (
            <label className="admin-secondary-button cursor-pointer">
              <Upload className="h-4 w-4" />
              {uploading ? "Uploading..." : "Upload exams"}
              <input
                type="file"
                multiple
                accept={EXAM_FILE_ACCEPT}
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
            {uploading}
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
              title={query ? "No exam files match this search" : "No exam files yet"}
              description={
                query
                  ? "Try a different title or storage key."
                  : "Upload PDFs or images to publish exams for this archive."
              }
              action={
                query ? (
                  <Button type="button" size="sm" variant="outline" onClick={clearSearch}>
                    Clear search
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
                      File
                    </th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      Added
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {directory.items.map((file) => {
                    const isEditing = editingId === file.id;
                    return (
                      <tr key={file.id} className="hover:bg-stone-50/80">
                        <td className="px-4 py-3">
                          {isEditing ? (
                            <form
                              onSubmit={(event) => void saveRename(event, file)}
                              className="flex flex-wrap items-center gap-2"
                            >
                              <label className="sr-only" htmlFor={`rename-exam-${file.id}`}>
                                Exam file title
                              </label>
                              <Input
                                id={`rename-exam-${file.id}`}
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
                                {renaming ? "Saving..." : "Save"}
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
                                <span className="sr-only">Cancel</span>
                              </Button>
                            </form>
                          ) : file.downloadUrl ? (
                            <a
                              href={file.downloadUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium break-words text-stone-900 hover:underline"
                            >
                              {file.title}
                            </a>
                          ) : (
                            <p className="font-medium break-words text-stone-900">{file.title}</p>
                          )}
                          <p className="mt-0.5 truncate font-mono text-[11px] text-stone-400">
                            {file.storageKey}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500 md:hidden">
                            Added {formatAdminDate(file.createdAt)}
                          </p>
                        </td>
                        <td className="hidden px-4 py-3 text-xs text-stone-500 md:table-cell">
                          {formatAdminDate(file.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {file.downloadUrl ? (
                              <a
                                href={file.downloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Open
                              </a>
                            ) : null}
                            {canEdit && !isEditing ? (
                              <button
                                type="button"
                                disabled={renaming || deleting !== null}
                                onClick={() => startRename(file)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200 disabled:opacity-50"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Rename
                              </button>
                            ) : null}
                            {canDelete ? (
                              <AdminDeleteAction
                                layout="inline"
                                label="Delete"
                                confirmLabel="Confirm"
                                prompt="Delete?"
                                disabled={deleting !== null || renaming}
                                onConfirm={() => removeFile(file)}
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
            itemLabel="files"
            embedded
            onPrevious={() => onPageChange(directory.page - 1)}
            onNext={() => onPageChange(directory.page + 1)}
          />
        </div>
      </AdminSection>
    </div>
  );
}
