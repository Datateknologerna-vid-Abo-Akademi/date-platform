import { Input } from "@/components/ui/input";

export type ExamArchiveDraft = {
  slug: string;
  title: string;
  courseCode: string;
  hideForGulis: boolean;
};

export const EMPTY_EXAM_ARCHIVE_DRAFT: ExamArchiveDraft = {
  slug: "",
  title: "",
  courseCode: "",
  hideForGulis: false,
};

export function ExamArchiveFields({
  value,
  onChange,
  idPrefix = "exam",
}: {
  value: ExamArchiveDraft;
  onChange: (patch: Partial<ExamArchiveDraft>) => void;
  idPrefix?: string;
}) {
  return (
    <div className="space-y-5">
      <label className="admin-label" htmlFor={`${idPrefix}-title`}>
        Title
        <Input
          id={`${idPrefix}-title`}
          required
          maxLength={250}
          value={value.title}
          onChange={(event) => onChange({ title: event.target.value })}
          placeholder="Mathematics 2026"
        />
        <span className="admin-help">Shown as the exam archive title.</span>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-slug`}>
          Slug
          <Input
            id={`${idPrefix}-slug`}
            required
            maxLength={100}
            value={value.slug}
            onChange={(event) => onChange({ slug: event.target.value })}
            placeholder="mat111-2026"
          />
          <span className="admin-help">Used in the public URL: /archive/exams/&lt;slug&gt;.</span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-course-code`}>
          Course code
          <Input
            id={`${idPrefix}-course-code`}
            maxLength={50}
            value={value.courseCode}
            onChange={(event) => onChange({ courseCode: event.target.value })}
            placeholder="MAT111"
          />
          <span className="admin-help">Optional. Helps members find the right course.</span>
        </label>
      </div>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">Visibility</legend>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={value.hideForGulis}
            onChange={(event) => onChange({ hideForGulis: event.target.checked })}
          />
          <span>
            Hide from freshmen
            <span className="admin-help block">
              Freshmen cannot see this exam archive until they are no longer freshmen.
            </span>
          </span>
        </label>
      </fieldset>
    </div>
  );
}
