import type * as React from "react";
import { translateAdminPhrase } from "@/features/admin/copy";

export function AdminFormSection({
  icon: Icon,
  title,
  description,
  children,
  tourId,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  children: React.ReactNode;
  tourId?: string;
}) {
  return (
    <section data-admin-tour={tourId} className="admin-section overflow-hidden">
      <div className="flex items-start gap-3 border-b border-[var(--border)] px-5 py-4">
        <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-stone-900">{translateAdminPhrase(title)}</h2>
          <p className="text-xs text-stone-500">{translateAdminPhrase(description)}</p>
        </div>
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

export function AdminFormLabel({
  text,
  htmlFor,
  required,
  help,
  children,
}: {
  text: string;
  htmlFor: string;
  required?: boolean;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="admin-label" htmlFor={htmlFor}>
      {translateAdminPhrase(text)}
      {required ? <span className="ml-0.5 text-amber-700">*</span> : null}
      {children}
      {help ? <span className="admin-help">{translateAdminPhrase(help)}</span> : null}
    </label>
  );
}

export function AdminFormToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 bg-stone-50/50 p-3 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="block font-semibold text-stone-800">{translateAdminPhrase(label)}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">
          {translateAdminPhrase(description)}
        </span>
      </span>
    </label>
  );
}

export function AdminSummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <span className="font-medium text-stone-700">{value}</span>
    </div>
  );
}
