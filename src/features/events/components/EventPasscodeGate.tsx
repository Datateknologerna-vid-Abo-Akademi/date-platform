import { useRouter } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { type getEventBySlugFn, unlockEventPasscodeFn } from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";

export function EventPasscodeGate({
  event,
}: {
  event: Extract<
    Awaited<ReturnType<typeof getEventBySlugFn>>,
    { status: "passcode_required" }
  >["event"];
}) {
  const router = useRouter();
  const locale = getActiveLocale();
  const [passcodeInput, setPasscodeInput] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const title = pickLocalizedText(
    { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
    locale,
  );

  async function handleUnlock(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await unlockEventPasscodeFn({
        data: { slug: event.slug, passcode: passcodeInput.trim() },
      });
      if (!res.ok) {
        setError(
          res.code === "rate_limited"
            ? m.events_passcode_rate_limited()
            : m.events_passcode_invalid(),
        );
        return;
      }
      setPasscodeInput("");
      await router.invalidate();
    } catch {
      setError(m.events_passcode_invalid());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <Card>
        <CardHeader>
          <Lock className="mb-2 h-6 w-6 text-[var(--muted-foreground)]" />
          <CardTitle className="text-xl">{title}</CardTitle>
          <CardDescription>{m.events_passcode_prompt()}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleUnlock} className="space-y-3">
            <Input
              type="password"
              required
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={m.events_passcode_placeholder()}
            />
            {error ? (
              <p className="text-xs font-medium text-[var(--destructive)]">{error}</p>
            ) : null}
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? "..." : m.events_passcode_unlock()}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
