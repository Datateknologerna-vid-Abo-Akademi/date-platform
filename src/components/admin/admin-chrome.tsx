import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft, Search } from "lucide-react";
import type * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSearchButton } from "@/components/admin/admin-ui";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

type AdminRouteTarget = Pick<LinkProps, "to" | "params" | "search">;

export function AdminBackLink({
  to,
  params,
  search,
  label,
}: AdminRouteTarget & {
  label: string;
}) {
  return (
    <Link
      to={to}
      params={params}
      search={search}
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase(label)}
    </Link>
  );
}

export function AdminAccessDenied({
  message,
  header,
  eyebrow,
  title,
  icon,
  back,
  variant = "notice",
}: {
  message: string;
  header?: React.ReactNode;
  eyebrow?: string;
  title?: string;
  icon?: React.ReactNode;
  back?: React.ReactNode;
  variant?: "card" | "notice";
}) {
  if (header) {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">{message}</AdminNotice>
      </div>
    );
  }
  if (eyebrow && title) {
    return (
      <div className="space-y-5">
        <AdminPageHeader eyebrow={eyebrow} icon={icon} title={title} back={back} />
        <AdminNotice tone="error">{message}</AdminNotice>
      </div>
    );
  }
  if (variant === "card") {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">{translateAdminPhrase(message)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <AdminNotice tone="error">{message}</AdminNotice>
    </div>
  );
}

export interface AdminNotFoundProps {
  title: string;
  description: string;
  backTo: LinkProps["to"];
  backLabel: string;
}

export function AdminNotFound({ title, description, backTo, backLabel }: AdminNotFoundProps) {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">{translateAdminPhrase(title)}</p>
      <p className="mt-1 text-xs text-stone-500">{translateAdminPhrase(description)}</p>
      <Link to={backTo} className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase(backLabel)}
      </Link>
    </div>
  );
}

export function createAdminNotFound(props: AdminNotFoundProps) {
  const renderNotFound = () => <AdminNotFound {...props} />;
  return renderNotFound;
}

export function AdminSearchForm({
  id,
  value,
  onChange,
  onSubmit,
  placeholder,
  label = "Search",
  showIcon = true,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  placeholder: string;
  label?: string;
  showIcon?: boolean;
}) {
  return (
    <form onSubmit={onSubmit} data-admin-search-form="true" className="flex items-center gap-2">
      <label className="sr-only" htmlFor={id}>
        {translateAdminPhrase(label)}
      </label>
      <div className="relative min-w-0 flex-1">
        {showIcon ? (
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
        ) : null}
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={translateAdminPhrase(placeholder)}
          className={showIcon ? "pl-8" : "pl-3"}
        />
      </div>
      <AdminSearchButton />
    </form>
  );
}

export interface AdminSubNavItem<TKey extends string = string> {
  key: TKey;
  to: LinkProps["to"];
  params?: LinkProps["params"];
  search?: LinkProps["search"];
  label: string;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  show?: boolean;
}

export function AdminSubNav<TKey extends string>({
  label,
  active,
  items,
  minVisible = 2,
  variant = "card",
}: {
  label: string;
  active: TKey;
  items: ReadonlyArray<AdminSubNavItem<TKey>>;
  minVisible?: number;
  variant?: "card" | "underline";
}) {
  const visible = items.filter((item) => item.show !== false);
  if (visible.length < minVisible) return null;

  const navClassName =
    variant === "underline"
      ? "flex flex-wrap items-center gap-1 border-b border-[var(--border)] pb-2"
      : "flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1";

  return (
    <nav
      data-admin-tour="section-tabs"
      aria-label={translateAdminPhrase(label)}
      className={navClassName}
    >
      {visible.map((item) => {
        const Icon = item.icon;
        const isActive = active === item.key;
        const inactiveClass =
          variant === "underline"
            ? "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            : "text-stone-600 hover:bg-stone-100";
        return (
          <Link
            key={item.key}
            to={item.to}
            params={item.params}
            search={item.search ?? {}}
            className={`${Icon ? "inline-flex items-center gap-1.5 " : ""}rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isActive ? "bg-[var(--foreground)] text-[var(--background)]" : inactiveClass
            }`}
          >
            {Icon ? <Icon className="h-3.5 w-3.5" aria-hidden={true} /> : null}
            {translateAdminPhrase(item.label)}
          </Link>
        );
      })}
    </nav>
  );
}
