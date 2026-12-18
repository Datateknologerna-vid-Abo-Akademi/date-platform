import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ArrowLeft, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getAgentAccessCopy } from "@/features/agentaccess/copy";
import { listAgentHandleMappingsFn } from "@/features/agentaccess/server-fns";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

interface HandlesSearch {
  q?: string;
  tokenId?: string;
}

export const Route = createFileRoute("/members/agent-access_/handles")({
  validateSearch: (search: Record<string, unknown>): HandlesSearch => ({
    q: typeof search.q === "string" && search.q.trim() ? search.q.trim() : undefined,
    tokenId:
      typeof search.tokenId === "string" && search.tokenId.trim()
        ? search.tokenId.trim()
        : undefined,
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "", tokenId: search.tokenId ?? "" }),
  loader: async ({ deps, location }) => {
    const data = await listAgentHandleMappingsFn({ data: deps }).catch(() => null);
    if (!data) {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    return data;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Handle-mappning", en: "Handle mapping", fi: "Handle-kartoitus" },
      matches,
      { noIndex: true },
    ),
  component: AgentAccessHandlesPage,
});

function formatTimestamp(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("sv-SE", { timeZone: "Europe/Helsinki" }).slice(0, 16);
}

function AgentAccessHandlesPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const copy = getAgentAccessCopy(getActiveLocale());

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <KeyRound className="h-6 w-6" />
          {copy.handlesTitle}
        </h1>
        <p className="text-sm text-[var(--muted-foreground)]">{copy.handlesIntro}</p>
      </div>

      <Link
        to="/members/agent-access"
        className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {copy.backToAgentAccess}
      </Link>

      <Card>
        <CardContent className="pt-5">
          <form
            method="get"
            action="/members/agent-access/handles"
            className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          >
            <label className="space-y-1 text-sm font-medium" htmlFor="handle-search">
              {copy.searchLabel}
              <Input
                id="handle-search"
                type="search"
                name="q"
                defaultValue={search.q ?? ""}
                placeholder="m_..."
              />
            </label>
            <label className="space-y-1 text-sm font-medium" htmlFor="handle-token-filter">
              {copy.tokenFilterLabel}
              <select
                id="handle-token-filter"
                name="tokenId"
                defaultValue={search.tokenId ?? ""}
                className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
              >
                <option value="">{copy.allTokens}</option>
                {data.tokens.map((token) => (
                  <option key={token.id} value={token.id}>
                    {token.name} ({token.prefix}…)
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit">{copy.searchButton}</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{copy.handlesTitle}</CardTitle>
          <CardDescription>{data.mappings.length}</CardDescription>
        </CardHeader>
        <CardContent>
          {data.mappings.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">{copy.handlesEmpty}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase tracking-wide text-[var(--muted-foreground)]">
                    <th className="py-2 pr-3">{copy.colHandle}</th>
                    <th className="py-2 pr-3">{copy.colTarget}</th>
                    <th className="py-2 pr-3">{copy.colToken}</th>
                    <th className="py-2">{copy.colLastSeen}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.mappings.map((mapping) => (
                    <tr key={mapping.id} className="border-b border-[var(--border)]/60">
                      <td className="py-2 pr-3">
                        <code>{mapping.handle}</code>
                      </td>
                      <td className="py-2 pr-3">{mapping.memberLabel ?? "-"}</td>
                      <td className="py-2 pr-3">
                        {mapping.tokenName
                          ? `${mapping.tokenName} (${mapping.tokenPrefix ?? ""}…)`
                          : "-"}
                      </td>
                      <td className="py-2">{formatTimestamp(mapping.lastSeenAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
