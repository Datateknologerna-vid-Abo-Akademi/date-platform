import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { getAdminCopy, translateAdminPhrase, translateAdminTitle } from "@/features/admin/copy";
import { getActiveLocale } from "@/platform/i18n";

function localizeAdminNode(node: React.ReactNode): React.ReactNode {
  if (typeof node === "string") return translateAdminPhrase(node);
  if (Array.isArray(node)) {
    return node.map((child) => localizeAdminNode(child));
  }
  if (React.isValidElement(node)) {
    const element = node as React.ReactElement<{ children?: React.ReactNode }>;
    if (element.props.children == null) return element;
    return React.cloneElement(element, undefined, localizeAdminNode(element.props.children));
  }
  return node;
}

/**
 * Shared styling for clickable numeric count cells that drill down into a
 * filtered list or detail section (e.g. group member counts -> filtered members).
 */
export const ADMIN_COUNT_LINK_CLASS =
  "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums text-stone-700 underline decoration-stone-300 underline-offset-2 transition-colors hover:bg-stone-100 hover:text-stone-950 hover:decoration-stone-500";

/**
 * Shared admin page primitives. Every admin app uses the same list/change
 * structure: a paged list route that links to a per-record change route, with
 * consistent headers, sections, notices, empty states, and delete confirms.
 */
export function AdminPageHeader({
  eyebrow,
  title,
  literalTitle = false,
  icon,
  badge,
  description,
  actions,
  back,
}: {
  eyebrow: string;
  title: string;
  literalTitle?: boolean;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  description?: string;
  actions?: React.ReactNode;
  back?: React.ReactNode;
}) {
  const copy = getAdminCopy(getActiveLocale());
  const eyebrowLabel = copy.groups[eyebrow] ?? eyebrow;
  return (
    <div className="space-y-2" data-admin-tour="page-header">
      {back}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-[0.18em] text-stone-500 uppercase">
            {eyebrowLabel}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-stone-900">
              {icon}
              <span className="truncate">{literalTitle ? title : translateAdminTitle(title)}</span>
            </h1>
            {badge ? <span>{badge}</span> : null}
          </div>
          {description ? (
            <p className="mt-1 max-w-2xl text-sm text-stone-600">
              {translateAdminPhrase(description)}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div
            data-admin-tour="page-actions"
            className="flex flex-wrap items-center justify-end gap-2"
          >
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AdminSearchButton() {
  const copy = getAdminCopy(getActiveLocale()).shared;
  return (
    <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
      {copy.search}
    </Button>
  );
}

export function AdminSection({
  icon,
  title,
  description,
  actions,
  children,
  footer,
  tone = "default",
  tourId,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  tone?: "default" | "danger";
  tourId?: string;
}) {
  const headerTone = tone === "danger" ? "bg-red-50 text-red-700" : "bg-stone-100 text-stone-600";
  return (
    <section
      data-admin-tour={tourId}
      className={`admin-section overflow-hidden ${tone === "danger" ? "border-red-200" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          {icon ? (
            <span
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${headerTone}`}
            >
              {icon}
            </span>
          ) : null}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-stone-900">{translateAdminTitle(title)}</h2>
            {description ? (
              <p className="mt-0.5 text-xs text-stone-500">{translateAdminPhrase(description)}</p>
            ) : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className="p-5">{children}</div>
      {footer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-stone-50/60 px-5 py-3">
          {footer}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Compact destructive-action footer. Rendered as a thin warning strip so it
 * reads as a consequence of the record, not as another content card.
 */
export function AdminDangerZone({
  title,
  description,
  action,
}: {
  title?: string;
  description: string;
  action: React.ReactNode;
}) {
  const copy = getAdminCopy(getActiveLocale()).shared;
  const resolvedTitle = title ?? copy.dangerZone;
  return (
    <section
      data-admin-tour="danger-zone"
      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-5 py-4"
    >
      <div className="flex min-w-0 items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-red-700">{resolvedTitle}</h2>
          <p className="mt-0.5 text-xs text-red-700">{translateAdminPhrase(description)}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>
    </section>
  );
}

export interface AdminActiveFilter {
  key: string;
  label: string;
  onRemove: () => void;
}

/**
 * Shared list toolbar: search is always visible, secondary filters sit behind
 * a Filters button, and active filters appear as removable chips.
 */
export function AdminFilterBar({
  search,
  resultSummary,
  filters,
  activeFilters = [],
  onClearFilters,
}: {
  search: React.ReactNode;
  resultSummary?: string;
  filters?: React.ReactNode;
  activeFilters?: AdminActiveFilter[];
  onClearFilters?: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const copy = getAdminCopy(getActiveLocale()).shared;

  return (
    <section data-admin-tour="filter-bar" className="admin-section p-4">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="min-w-0 basis-full sm:max-w-md sm:basis-auto sm:flex-1">{search}</div>
        {filters ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {copy.filters}
            {activeFilters.length > 0 ? (
              <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--foreground)] px-1.5 text-[10px] font-bold text-[var(--background)]">
                {activeFilters.length}
              </span>
            ) : null}
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </Button>
        ) : null}
        {resultSummary ? (
          <span className="ml-auto text-xs text-stone-500">
            {translateAdminPhrase(resultSummary)}
          </span>
        ) : null}
      </div>

      {activeFilters.length > 0 ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3"
          aria-live="polite"
        >
          {activeFilters.map((filter) => (
            <span
              key={filter.key}
              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
            >
              {filter.label}
              <button
                type="button"
                aria-label={`${copy.removeFilter} ${filter.label}`}
                className="rounded-full p-0.5 hover:bg-amber-100"
                onClick={filter.onRemove}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {onClearFilters ? (
            <button
              type="button"
              className="ml-1 text-xs font-semibold text-stone-500 underline underline-offset-2 hover:text-stone-900"
              onClick={onClearFilters}
            >
              {copy.clearFilters}
            </button>
          ) : null}
        </div>
      ) : null}

      {filters && open ? (
        <div
          id={panelId}
          className="mt-3 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fit,minmax(180px,240px))]">
            {filters}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function AdminClearFiltersButton({ onClick }: { onClick: () => void }) {
  const copy = getAdminCopy(getActiveLocale()).shared;
  return (
    <Button type="button" size="sm" variant="outline" onClick={onClick}>
      {copy.clearFilters}
    </Button>
  );
}

export function AdminNotice({
  tone,
  children,
  onDismiss,
}: {
  tone: "success" | "error" | "info";
  children: React.ReactNode;
  onDismiss?: () => void;
}) {
  const copy = getAdminCopy(getActiveLocale()).shared;
  const toneClasses =
    tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : tone === "info"
        ? "border-sky-200 bg-sky-50 text-sky-700"
        : "border-red-200 bg-red-50 text-red-700";
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? undefined : "polite"}
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${toneClasses}`}
    >
      <span className="flex items-start gap-2">
        {tone === "success" ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
        ) : tone === "info" ? (
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
        ) : (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        )}
        <span>{typeof children === "string" ? translateAdminPhrase(children) : children}</span>
      </span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={copy.dismissNotification}
          className="rounded p-0.5 opacity-70 hover:opacity-100"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

export function AdminEmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
      {icon ? (
        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-stone-100 text-stone-500">
          {icon}
        </span>
      ) : null}
      <p className="text-sm font-semibold text-stone-900">{translateAdminPhrase(title)}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-xs text-stone-500">{translateAdminPhrase(description)}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function AdminPagination({
  page,
  totalPages,
  totalCount,
  onPrevious,
  onNext,
  itemLabel = "records",
  embedded = false,
}: {
  page: number;
  totalPages: number;
  totalCount: number;
  onPrevious: () => void;
  onNext: () => void;
  itemLabel?: string;
  embedded?: boolean;
}) {
  if (totalPages <= 1) return null;
  const copy = getAdminCopy(getActiveLocale()).shared;
  const pageSummary = copy.pageOf
    .replace("{page}", String(page))
    .replace("{totalPages}", String(totalPages))
    .replace("{totalCount}", String(totalCount))
    .replace("{itemLabel}", translateAdminPhrase(itemLabel));
  return (
    <div
      className={`flex items-center justify-between border-t border-[var(--border)] text-xs text-stone-600 ${
        embedded ? "pt-3" : "px-5 py-3"
      }`}
    >
      <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={onPrevious}>
        <ChevronLeft className="h-3.5 w-3.5" /> {copy.previous}
      </Button>
      <span>{pageSummary}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={page >= totalPages}
        onClick={onNext}
      >
        {copy.next} <ChevronRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

export function AdminStatusBadge({
  tone,
  children,
}: {
  tone: "success" | "neutral" | "info" | "warning" | "danger";
  children: React.ReactNode;
}) {
  const classes = {
    success: "bg-emerald-50 text-emerald-700",
    neutral: "bg-stone-100 text-stone-500",
    info: "bg-sky-50 text-sky-700",
    warning: "bg-amber-50 text-amber-800",
    danger: "bg-red-50 text-red-700",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-semibold ${classes}`}
    >
      {localizeAdminNode(children)}
    </span>
  );
}

/**
 * Two-step delete control. The first click opens a confirmation prompt; the
 * destructive write only runs after the operator explicitly confirms.
 */
export function AdminDeleteAction({
  label,
  confirmLabel,
  prompt,
  onConfirm,
  disabled = false,
  layout = "panel",
}: {
  label: string;
  confirmLabel: string;
  prompt: string;
  onConfirm: () => Promise<void> | void;
  disabled?: boolean;
  layout?: "panel" | "inline";
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const copy = getAdminCopy(getActiveLocale()).shared;

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        className="text-red-700 hover:bg-red-50"
        onClick={() => setConfirming(true)}
      >
        <Trash2 className="mr-1 h-3.5 w-3.5" />
        {translateAdminPhrase(label)}
      </Button>
    );
  }

  if (layout === "inline") {
    return (
      <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
        <span className="text-xs font-medium text-red-700">{translateAdminPhrase(prompt)}</span>
        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={confirm}>
          {busy ? copy.deleting : translateAdminPhrase(confirmLabel)}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => setConfirming(false)}
        >
          {copy.cancel}
        </Button>
      </span>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
      <p>{translateAdminPhrase(prompt)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={confirm}>
          {busy ? copy.deleting : translateAdminPhrase(confirmLabel)}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setConfirming(false)}
        >
          {copy.cancel}
        </Button>
      </div>
    </div>
  );
}
