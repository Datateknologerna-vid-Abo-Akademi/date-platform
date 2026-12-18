import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getAgentAccessCopy } from "@/features/agentaccess/copy";
import {
  getAgentAccessOverviewFn,
  mintAgentTokenFn,
  revokeAgentTokenFn,
} from "@/features/agentaccess/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/members/agent-access")({
  beforeLoad: async ({ location }) => {
    const overview = await getAgentAccessOverviewFn().catch(() => null);
    if (!overview) {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    return { overview };
  },
  loader: ({ context }) => ({ ...context.overview, nowMs: Date.now() }),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Agentåtkomst (MCP)", en: "Agent access (MCP)", fi: "Agenttipääsy (MCP)" },
      matches,
      { noIndex: true },
    ),
  component: AgentAccessPage,
});

function AgentAccessPage() {
  const { tokens, scopes, associationName, mcpEndpoint, nowMs } = Route.useLoaderData();
  const router = useRouter();
  const locale = getActiveLocale();
  const copy = getAgentAccessCopy(locale);
  const [creating, setCreating] = React.useState(false);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [ttlDays, setTtlDays] = React.useState("30");
  const [rawToken, setRawToken] = React.useState<string | null>(null);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function mint(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const parsedTtl = Math.min(90, Math.max(1, Number.parseInt(ttlDays, 10) || 30));
    try {
      const result = await mintAgentTokenFn({
        data: { name: form.get("name"), scopes: selected, ttlDays: parsedTtl },
      });
      if (!result.ok) {
        setError(copy.scopeError);
        return;
      }
      setRawToken(result.rawToken);
      setCreating(false);
      setSelected([]);
      setTtlDays("30");
      await router.invalidate();
    } catch {
      setError(copy.createError);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(tokenId: string) {
    setError(null);
    setRevokingId(tokenId);
    try {
      await revokeAgentTokenFn({ data: { tokenId } });
      setConfirmRevokeId(null);
      await router.invalidate();
    } catch {
      setError(copy.revokeError);
    } finally {
      setRevokingId(null);
    }
  }

  function toggleScope(scope: string) {
    setSelected((current) =>
      current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope],
    );
  }

  const scopeEntries = Object.entries(scopes);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border)] pb-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <KeyRound className="h-6 w-6" />
            {copy.title}
          </h1>
          <p className="text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
            {copy.intro}
          </p>
        </div>
        <Button type="button" onClick={() => setCreating(!creating)}>
          <Plus className="mr-1.5 h-4 w-4" />
          {copy.newToken}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link
          to="/members/agent-access/handles"
          className="font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          {copy.handlesLink}
        </Link>
        <Link
          to="/members/security"
          className="font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          {copy.securityLink}
        </Link>
      </div>

      <p className="break-words text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
        <span className="font-semibold">{copy.mcpEndpoint}</span>{" "}
        <code className="break-all">{mcpEndpoint}</code>
      </p>

      {rawToken ? (
        <Card>
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">{copy.copyNowTitle}</CardTitle>
              <CardDescription>{copy.copyNowDesc}</CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(rawToken);
                  setCopiedToken(true);
                  window.setTimeout(() => setCopiedToken(false), 2000);
                } catch {
                  // Ignore clipboard errors if blocked by browser permissions.
                }
              }}
            >
              {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedToken
                ? locale === "en"
                  ? "Copied"
                  : locale === "fi"
                    ? "Kopioitu"
                    : "Kopierad"
                : locale === "en"
                  ? "Copy"
                  : locale === "fi"
                    ? "Kopioi"
                    : "Kopiera"}
            </Button>
          </CardHeader>
          <CardContent>
            <code className="block break-all rounded bg-[var(--muted)] p-3 text-sm">
              {rawToken}
            </code>
          </CardContent>
        </Card>
      ) : null}

      {scopeEntries.length > 0 ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--muted)]/60 p-3 text-xs text-[var(--muted-foreground)]">
          {copy.privacyNotice}
        </p>
      ) : null}

      {creating ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{copy.createTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            {scopeEntries.length === 0 ? (
              <p className="text-sm text-[var(--muted-foreground)]">{copy.noScopes}</p>
            ) : (
              <form onSubmit={mint} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-sm font-medium" htmlFor="agent-token-name">
                    {copy.nameLabel}
                    <Input id="agent-token-name" name="name" required maxLength={100} />
                  </label>
                  <label className="space-y-1 text-sm font-medium" htmlFor="agent-token-ttl">
                    {copy.ttlLabel}
                    <Input
                      id="agent-token-ttl"
                      name="ttlDays"
                      type="number"
                      min={1}
                      max={90}
                      required
                      value={ttlDays}
                      onChange={(e) => setTtlDays(e.target.value)}
                    />
                  </label>
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{copy.scopesLegend}</legend>
                  <p className="text-xs text-[var(--muted-foreground)]">{copy.scopesHint}</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {scopeEntries.map(([scope, description]) => (
                      <label key={scope} className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={selected.includes(scope)}
                          onChange={() => toggleScope(scope)}
                        />
                        <span>
                          <code>{scope}</code>
                          <span className="block text-xs text-[var(--muted-foreground)]">
                            {description}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {error ? (
                  <p role="alert" className="text-sm text-[var(--destructive)]">
                    {error}
                  </p>
                ) : null}
                <Button type="submit" disabled={busy || selected.length === 0}>
                  {busy ? copy.creating : copy.createButton}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}

      {error && !creating ? (
        <p role="alert" className="text-sm text-[var(--destructive)]">
          {error}
        </p>
      ) : null}

      {tokens.length === 0 ? (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-[var(--muted-foreground)]">
          {copy.noTokens}
        </p>
      ) : (
        tokens.map((token) => {
          const parsedScopes = JSON.parse(token.scopesJson) as string[];
          const isExpired =
            !token.revokedAt &&
            token.expiresAt !== null &&
            new Date(token.expiresAt).getTime() <= nowMs;
          const statusLabel = token.revokedAt
            ? copy.statusRevoked
            : isExpired
              ? copy.statusExpired
              : copy.statusActive;
          return (
            <Card key={token.id}>
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <CardTitle className="break-words text-base">{token.name}</CardTitle>
                  <CardDescription className="break-words">
                    {token.tokenPrefix}… · {parsedScopes.join(", ")}
                  </CardDescription>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Badge variant={token.revokedAt || isExpired ? "secondary" : "default"}>
                    {statusLabel}
                  </Badge>
                  {!token.revokedAt ? (
                    confirmRevokeId === token.id ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={revokingId === token.id}
                          onClick={() => revoke(token.id)}
                        >
                          {m.security_confirm()}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={revokingId === token.id}
                          onClick={() => setConfirmRevokeId(null)}
                        >
                          {m.common_cancel()}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={revokingId === token.id}
                        aria-label={copy.revoke}
                        onClick={() => setConfirmRevokeId(token.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="text-xs text-[var(--muted-foreground)]">
                {copy.created}{" "}
                {new Date(token.createdAt).toLocaleString(locale, { timeZone: "Europe/Helsinki" })}
                {token.expiresAt
                  ? ` · ${copy.expires} ${new Date(token.expiresAt).toLocaleString(locale, {
                      timeZone: "Europe/Helsinki",
                    })}`
                  : ""}
                {token.lastUsedAt
                  ? ` · ${copy.lastUsed} ${new Date(token.lastUsedAt).toLocaleString(locale, {
                      timeZone: "Europe/Helsinki",
                    })}`
                  : ` · ${copy.neverUsed}`}
              </CardContent>
            </Card>
          );
        })
      )}
      <p className="sr-only">{associationName}</p>
    </div>
  );
}
