import { createFileRoute, Link, notFound, redirect, useRouter } from "@tanstack/react-router";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  addOwnFunctionaryFn,
  deleteOwnFunctionaryFn,
  getOwnFunctionariesFn,
} from "@/features/functionaries/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/members/funktionar")({
  loader: async () => {
    const data = await getOwnFunctionariesFn();
    if (data.status === "disabled") throw notFound();
    if (data.status === "login")
      throw redirect({ to: "/login", search: { redirect: "/members/funktionar" } });
    return data;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      {
        sv: "Mina funktionärsposter",
        en: "My functionary roles",
        fi: "Omat toimihenkilövirat",
      },
      matches,
      { noIndex: true },
    ),
  component: OwnRoles,
});

function OwnRoles() {
  const { roles, history, currentYear } = Route.useLoaderData();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const locale = getActiveLocale();
  async function save(change: string | { roleId: string; year: number }) {
    setBusy(true);
    setError("");
    try {
      const result =
        typeof change === "string"
          ? await deleteOwnFunctionaryFn({ data: change })
          : await addOwnFunctionaryFn({ data: change });
      if (!result.ok) {
        const isRateLimited = "code" in result && result.code === "rate_limited";
        setError(
          typeof change === "string" || isRateLimited ? m.roles_error() : m.roles_duplicate(),
        );
      }
      await router.invalidate();
    } catch {
      setError(m.roles_error());
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link to="/members/profile" className="text-sm underline">
        {m.cert_back()}
      </Link>
      <Card>
        <CardHeader>
          <h1 className="text-lg font-semibold leading-none tracking-tight">{m.roles_title()}</h1>
        </CardHeader>
        <CardContent className="space-y-5">
          {roles.length > 0 ? (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await save({ roleId: String(form.get("role")), year: Number(form.get("year")) });
              }}
            >
              <label className="min-w-0 flex-1 text-sm">
                {m.roles_role()}
                <select
                  className="mt-1 block h-9 w-full rounded-md border bg-[var(--card)] px-2"
                  name="role"
                  required
                >
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {pickLocalizedText(
                        { sv: role.titleSv, en: role.titleEn, fi: role.titleFi },
                        locale,
                      )}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="role-year" className="w-24 text-sm">
                {m.roles_year()}
                <Input
                  id="role-year"
                  name="year"
                  type="number"
                  defaultValue={currentYear}
                  required
                  min={1999}
                  max={3000}
                />
              </label>
              <Button disabled={busy}>{m.roles_add()}</Button>
            </form>
          ) : (
            <p className="text-sm text-[var(--muted-foreground)]">{m.roles_no_active_roles()}</p>
          )}
          {error && (
            <p role="alert" className="text-sm text-[var(--destructive)]">
              {error}
            </p>
          )}
          {history.length === 0 ? (
            <p>{m.roles_empty()}</p>
          ) : (
            <ul className="divide-y">
              {history.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 py-3">
                  <strong>{entry.year}</strong>
                  <span className="flex-1">
                    {pickLocalizedText(
                      { sv: entry.roleTitleSv, en: entry.roleTitleEn, fi: entry.roleTitleFi },
                      locale,
                    )}
                  </span>
                  {confirmingId === entry.id ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onClick={async () => {
                          setConfirmingId(null);
                          await save(entry.id);
                        }}
                      >
                        {m.security_confirm()}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setConfirmingId(null)}
                      >
                        {m.common_cancel()}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setConfirmingId(entry.id)}
                    >
                      {m.security_remove()}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Link className="text-sm underline" to="/members/functionaries">
            {m.roles_directory()}
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
