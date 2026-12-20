import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  redirect,
  useRouter,
} from "@tanstack/react-router";
import { ArrowLeft, Calendar, Lock } from "lucide-react";
import * as React from "react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { detectSeasonalTheme, SeasonalEventShell } from "@/components/events/SeasonalEventShell";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  formatPublicPreference,
  selectPublicAttendeeFields,
} from "@/features/events/public-preferences";
import {
  getEventBySlugFn,
  getEventLiveAttendeesFn,
  registerForEventFn,
  unlockEventPasscodeFn,
} from "@/features/events/server-fns";
import { useLiveAttendees } from "@/features/events/use-live-attendees";
import {
  formatRelativeDuration,
  normalizeSafeEventRedirectLink,
} from "@/features/events/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildOgMetaTags, siteNameFromMatches } from "@/platform/seo/og-meta";
import "@/features/events/event-background.css";

function formatShortHelsinkiDateTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${day}.${month} ${hour}:${minute}`;
}

function formatRemainingPlaces(count: number, locale: "sv" | "en" | "fi"): string {
  if (locale === "fi") {
    return `${count} ${count === 1 ? "paikka" : "paikkaa"} jäljellä!`;
  }
  if (locale === "en") {
    return `${count} ${count === 1 ? "spot" : "spots"} left!`;
  }
  return `Det finns ${count} ${count === 1 ? "plats" : "platser"} kvar!`;
}

function attendeeTableCellClass(isFirst: boolean, isLast: boolean): string {
  return `p-2 text-left${isFirst ? " rounded-l-[5px]" : ""}${isLast ? " rounded-r-[5px]" : ""}`;
}

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/events/$slug/")({
  remountDeps: ({ params }) => params,
  loader: async ({ params }) => {
    const detail = await getEventBySlugFn({ data: params.slug });
    if (!detail) {
      throw notFound();
    }
    if (detail.status === "requires_auth") {
      throw redirect({
        to: "/login",
        search: { redirect: `/events/${params.slug}` },
      });
    }
    const safeRedirect =
      detail.status === "ok" ? normalizeSafeEventRedirectLink(detail.event.redirectLink) : null;
    if (safeRedirect) {
      throw redirect({ href: safeRedirect });
    }
    return detail;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.event) return {};
    const description =
      loaderData.status === "ok"
        ? pickLocalizedText(
            {
              sv: loaderData.event.contentSv,
              en: loaderData.event.contentEn,
              fi: loaderData.event.contentFi,
            },
            getActiveLocale(),
          )
        : "";
    const imageUrl =
      loaderData.status === "ok" ? (loaderData.event.backgroundImageUrl ?? null) : null;
    return {
      meta: buildOgMetaTags({
        title: pickLocalizedText(
          {
            sv: loaderData.event.titleSv,
            en: loaderData.event.titleEn,
            fi: loaderData.event.titleFi,
          },
          getActiveLocale(),
        ),
        description,
        siteName: siteNameFromMatches(matches),
        imageUrl,
        type: "article",
      }),
    };
  },
  component: EventDetailPage,
});

function EventDetailPage() {
  const loaderData = Route.useLoaderData();
  if (loaderData.status === "passcode_required") {
    return <EventPasscodeGate event={loaderData.event} />;
  }
  return <UnlockedEventDetailPage detail={loaderData} />;
}

function EventPasscodeGate({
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

function UnlockedEventDetailPage({
  detail,
}: {
  detail: Extract<Awaited<ReturnType<typeof getEventBySlugFn>>, { status: "ok" }>;
}) {
  const { association, currentUser, turnstileSiteKey } = rootRouteApi.useLoaderData();
  const rootSearch = rootRouteApi.useSearch();
  const { event, fields, registrationState, attendees: initialAttendees } = detail;
  const locale = getActiveLocale();
  const anonymousLabel = locale === "en" ? "Anonymous" : locale === "fi" ? "Anonyymi" : "Anonymt";
  const handleResyncAttendees = React.useCallback(async () => {
    const fresh = await getEventLiveAttendeesFn({ data: event.slug });
    if (!fresh) return null;
    return {
      attendees: fresh.attendees,
      attendeeCount: fresh.attendeeCount,
    };
  }, [event.slug]);
  const {
    attendees,
    attendeeCount: liveAttendeeCount,
    connected: liveConnected,
    resync: resyncAttendees,
  } = useLiveAttendees(event.id, initialAttendees, {
    initialAttendeeCount: detail.attendeeCount,
    onResync: handleResyncAttendees,
  });

  const [firstName, setFirstName] = React.useState("");
  const [lastName, setLastName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [anonymous, setAnonymous] = React.useState(false);
  const [termsAccepted, setTermsAccepted] = React.useState(false);
  const [preferences, setPreferences] = React.useState<Record<string, string | boolean>>({});
  const [includeAvec, setIncludeAvec] = React.useState(false);
  const [avecFirstName, setAvecFirstName] = React.useState("");
  const [avecLastName, setAvecLastName] = React.useState("");
  const [avecEmail, setAvecEmail] = React.useState("");
  const [avecAnonymous, setAvecAnonymous] = React.useState(false);
  const [avecPreferences, setAvecPreferences] = React.useState<Record<string, string | boolean>>(
    {},
  );
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [statusMessage, setStatusMessage] = React.useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const idempotencyKeyRef = React.useRef<{ signature: string; key: string } | null>(null);

  const title = pickLocalizedText(
    { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
    locale,
  );
  const content = pickLocalizedText(
    { sv: event.contentSv, en: event.contentEn, fi: event.contentFi },
    locale,
  );

  const start = new Date(event.eventDateStart);
  const end = new Date(event.eventDateEnd);
  const dateLabel = start.toLocaleString(locale, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Helsinki",
  });
  const endTimeLabel = end.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Helsinki",
  });
  const sameDay =
    start.toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" }) ===
    end.toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" });
  const dateRangeLabel = sameDay
    ? `${dateLabel} - ${endTimeLabel}`
    : `${dateLabel} - ${end.toLocaleString(locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Helsinki",
      })}`;
  const deadlineLabel = event.signUpDeadline
    ? new Date(event.signUpDeadline).toLocaleString(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/Helsinki",
      })
    : null;

  const effectiveAttendeeCount = registrationState.showAttendeeList
    ? attendees.length
    : liveAttendeeCount;
  const isFull =
    event.signUpMaxParticipants > 0 && effectiveAttendeeCount >= event.signUpMaxParticipants;
  const isChildFull = isFull && event.parentEventId !== null;
  const requiresTerms = association.features.registrationTerms && event.requireRegistrationTerms;
  const termsError =
    locale === "en"
      ? "Accept the event registration terms to register."
      : locale === "fi"
        ? "Hyväksy tapahtuman ilmoittautumisehdot ilmoittautuaksesi."
        : "Godkänn anmälningsvillkoren för att anmäla dig.";
  const avecSameEmailError =
    locale === "en"
      ? "Your avec's email address cannot be the same as yours."
      : locale === "fi"
        ? "Avecin sähköpostiosoite ei voi olla sama kuin omasi."
        : "Avecs email kan inte vara samma som din!";
  const seasonalTheme = detectSeasonalTheme(
    event.slug,
    rootSearch.theme,
    event.template,
    event.titleSv,
  );
  const avecFields = fields.filter((field) => !field.hideForAvec);

  async function handleRegister(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    setStatusMessage(null);
    if (requiresTerms && !termsAccepted) {
      setStatusMessage({ kind: "error", text: termsError });
      return;
    }
    if (
      event.avecAllowed &&
      includeAvec &&
      avecEmail.trim().toLowerCase() === email.trim().toLowerCase()
    ) {
      setStatusMessage({ kind: "error", text: avecSameEmailError });
      return;
    }
    setSubmitting(true);

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedAvecEmail =
      event.avecAllowed && includeAvec ? avecEmail.trim().toLowerCase() : "";
    const submissionSignature = `${event.slug}|${normalizedEmail}|${normalizedAvecEmail}`;
    if (!idempotencyKeyRef.current || idempotencyKeyRef.current.signature !== submissionSignature) {
      idempotencyKeyRef.current = {
        signature: submissionSignature,
        key: crypto.randomUUID(),
      };
    }
    const idempotencyKey = idempotencyKeyRef.current.key;

    try {
      const result = await registerForEventFn({
        data: {
          eventSlug: event.slug,
          firstName,
          lastName,
          email,
          anonymous,
          termsAccepted,
          preferences,
          idempotencyKey,
          avec:
            event.avecAllowed && includeAvec
              ? {
                  firstName: avecFirstName,
                  lastName: avecLastName,
                  email: avecEmail,
                  anonymous: avecAnonymous,
                  preferences: avecPreferences,
                }
              : undefined,
          turnstileToken: turnstileToken || undefined,
        },
      });

      if (result.ok) {
        idempotencyKeyRef.current = null;
        const confirmedNr = result.avecAttendeeNr
          ? `${result.attendeeNr} & #${result.avecAttendeeNr}`
          : String(result.attendeeNr);
        setStatusMessage({
          kind: "success",
          text: m.events_signup_success({ nr: confirmedNr }),
        });
        setFirstName("");
        setLastName("");
        setEmail("");
        setAnonymous(false);
        setTermsAccepted(false);
        setPreferences({});
        setIncludeAvec(false);
        setAvecFirstName("");
        setAvecLastName("");
        setAvecEmail("");
        setAvecAnonymous(false);
        setAvecPreferences({});
        if (!liveConnected) {
          void resyncAttendees();
        }
        if (
          (seasonalTheme === "arsfest" || seasonalTheme === "baal" || seasonalTheme === "kk100") &&
          typeof window !== "undefined"
        ) {
          window.location.hash = "#/attendee-list";
        }
      } else {
        const errorText =
          result.code === "duplicate_email"
            ? m.events_signup_duplicate()
            : result.code === "avec_same_email"
              ? avecSameEmailError
              : result.code === "invalid_field"
                ? locale === "en"
                  ? "Please check your registration form answers."
                  : locale === "fi"
                    ? "Tarkista ilmoittautumislomakkeen vastaukset."
                    : "Kontrollera dina svar i anmälningsformuläret."
                : result.code === "child_event_full"
                  ? m.events_signup_full()
                  : result.code === "captcha_failed"
                    ? m.form_captcha_failed()
                    : result.code === "terms_required"
                      ? termsError
                      : result.code === "rate_limited"
                        ? m.events_passcode_rate_limited()
                        : result.code === "invalid_passcode"
                          ? m.events_passcode_invalid()
                          : m.events_closed();
        setStatusMessage({ kind: "error", text: errorText });
      }
    } catch {
      setStatusMessage({ kind: "error", text: m.events_signup_network_error() });
    } finally {
      setSubmitting(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  function renderCustomField(
    field: (typeof fields)[number],
    values: Record<string, string | boolean>,
    setValues: React.Dispatch<React.SetStateAction<Record<string, string | boolean>>>,
    idPrefix: string,
    enforceRequired: boolean,
  ) {
    const label = pickLocalizedText(
      { sv: field.labelSv, en: field.labelEn, fi: field.labelFi },
      locale,
    );
    const inputId = `${idPrefix}-${field.id}`;
    const choices = field.choiceList
      ? field.choiceList
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];

    if (field.fieldType === "checkbox") {
      return (
        <label key={inputId} htmlFor={inputId} className="flex items-center gap-2 text-sm">
          <input
            id={inputId}
            type="checkbox"
            required={enforceRequired && field.required}
            checked={Boolean(values[field.name])}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
          />
          <span>{label}</span>
        </label>
      );
    }

    if ((field.fieldType === "choice" || field.fieldType === "select") && choices.length > 0) {
      return (
        <div key={inputId} className="space-y-1.5">
          <label htmlFor={inputId} className="text-sm font-medium">
            {label}
          </label>
          <select
            id={inputId}
            required={enforceRequired && field.required}
            value={String(values[field.name] ?? "")}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
            className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
          >
            <option value="">--</option>
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>
        </div>
      );
    }

    return (
      <div key={inputId} className="space-y-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          {label}
        </label>
        <Input
          id={inputId}
          type={field.fieldType === "number" ? "number" : "text"}
          required={enforceRequired && field.required}
          value={String(values[field.name] ?? "")}
          onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
        />
      </div>
    );
  }

  const registrationForm = (
    <form onSubmit={handleRegister} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="reg-first-name" className="text-sm font-medium">
            {m.common_first_name()}
          </label>
          <Input
            id="reg-first-name"
            required
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="reg-last-name" className="text-sm font-medium">
            {m.common_last_name()}
          </label>
          <Input
            id="reg-last-name"
            required
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="reg-email" className="text-sm font-medium">
          {m.common_email()}
        </label>
        <Input
          id="reg-email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={anonymous}
          onChange={(e) => setAnonymous(e.target.checked)}
        />
        <span>{m.events_hide_name()}</span>
      </label>

      {fields.map((field) => renderCustomField(field, preferences, setPreferences, "field", true))}

      {requiresTerms ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            required
            checked={termsAccepted}
            onChange={(e) => setTermsAccepted(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            {locale === "en"
              ? "I have read and agree to the "
              : locale === "fi"
                ? "Olen lukenut ja hyväksyn "
                : "Jag har läst och godkänner "}
            <Link
              to="/registration-terms"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-2"
            >
              {locale === "en"
                ? "event registration terms"
                : locale === "fi"
                  ? "tapahtuman ilmoittautumisehdot"
                  : "anmälningsvillkoren för evenemanget"}
            </Link>
            .
            <span className="mt-1 block text-xs text-[var(--muted-foreground)]">
              {locale === "en" ? "Read more: " : locale === "fi" ? "Lue myös: " : "Läs också: "}
              <Link
                to="/equality-plan"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2"
              >
                {locale === "en"
                  ? "Equality plan"
                  : locale === "fi"
                    ? "Yhdenvertaisuussuunnitelma"
                    : "Jämlikhetsplan"}
              </Link>
            </span>
          </span>
        </label>
      ) : null}

      {event.avecAllowed ? (
        <div className="space-y-4">
          <label htmlFor="reg-avec" className="flex items-center gap-2 text-sm font-medium">
            <input
              id="reg-avec"
              type="checkbox"
              checked={includeAvec}
              onChange={(e) => setIncludeAvec(e.target.checked)}
            />
            <span>Avec</span>
          </label>

          {includeAvec ? (
            <fieldset
              id="avec-information"
              className="space-y-4 rounded-md border border-[var(--border)] p-4"
            >
              <legend className="px-1.5 text-sm font-semibold">
                {locale === "en"
                  ? "Avec information"
                  : locale === "fi"
                    ? "Avecin tiedot"
                    : "Avec information"}
              </legend>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="reg-avec-first-name" className="text-sm font-medium">
                    {m.common_first_name()}
                  </label>
                  <Input
                    id="reg-avec-first-name"
                    required={includeAvec}
                    value={avecFirstName}
                    onChange={(e) => setAvecFirstName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="reg-avec-last-name" className="text-sm font-medium">
                    {m.common_last_name()}
                  </label>
                  <Input
                    id="reg-avec-last-name"
                    required={includeAvec}
                    value={avecLastName}
                    onChange={(e) => setAvecLastName(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-avec-email" className="text-sm font-medium">
                  {m.common_email()}
                </label>
                <Input
                  id="reg-avec-email"
                  type="email"
                  required={includeAvec}
                  value={avecEmail}
                  onChange={(e) => setAvecEmail(e.target.value)}
                />
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={avecAnonymous}
                  onChange={(e) => setAvecAnonymous(e.target.checked)}
                />
                <span>
                  {locale === "en" ? "Anonymous" : locale === "fi" ? "Anonyymi" : "Anonymt"}
                </span>
              </label>

              {avecFields.map((field) =>
                renderCustomField(field, avecPreferences, setAvecPreferences, "avec-field", false),
              )}
            </fieldset>
          ) : null}
        </div>
      ) : null}

      {event.captchaRequired ? (
        <TurnstileWidget
          siteKey={turnstileSiteKey}
          onToken={setTurnstileToken}
          resetKey={captchaReset}
        />
      ) : null}

      {statusMessage ? (
        <p
          role="status"
          className={`text-sm font-medium ${
            statusMessage.kind === "error" ? "text-[var(--destructive)]" : "text-[var(--success)]"
          }`}
        >
          {statusMessage.text}
        </p>
      ) : null}

      <Button type="submit" disabled={submitting}>
        {submitting ? "..." : m.events_register()}
      </Button>

      <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
        {locale === "en"
          ? `By registering, you agree that ${association.fullName} stores your name, email address, and any other required information. During the registration period your name is shown in the attendee list below. After the event the information is retained for statistical purposes and visible only to site administrators.`
          : locale === "fi"
            ? `Ilmoittautumalla hyväksyt, että ${association.fullName} tallentaa nimesi, sähköpostiosoitteesi sekä muut tarvittavat tiedot. Ilmoittautumisaikana nimesi näkyy alla olevassa osallistujalistassa. Tapahtuman jälkeen tiedot säilytetään tilastointia varten vain sivuston ylläpitäjien nähtävillä.`
            : `Genom att anmäla dig godkänner du att ${association.fullName} lagrar ditt namn, din e-post samt eventuell annan nödvändig information. Under anmälningstiden syns den anmäldas namn i listan nedan. Efter evenemanget sparas informationen för statistiska ändamål och syns endast för hemsidans administratörer.`}
      </p>
    </form>
  );

  const closedDuration = formatRelativeDuration(
    registrationState.nowMs - new Date(registrationState.closedAt).getTime(),
    locale,
  );
  const closingDuration = formatRelativeDuration(
    new Date(registrationState.closedAt).getTime() - registrationState.nowMs,
    locale,
  );
  const openingDuration = registrationState.nextSignupTime
    ? formatRelativeDuration(
        new Date(registrationState.nextSignupTime).getTime() - registrationState.nowMs,
        locale,
      )
    : null;

  function renderRegistrationSection(isDarkSeasonal: boolean) {
    const reserveClass = isDarkSeasonal
      ? "rounded border border-amber-400/40 bg-amber-950/50 p-3 text-xs font-medium text-amber-200"
      : "rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-medium text-amber-500";
    const warningClass = isDarkSeasonal
      ? "rounded border border-red-400/40 bg-red-950/50 p-3 text-sm font-medium text-red-200"
      : "rounded-md border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 p-3 text-sm font-medium text-[var(--destructive)]";

    return (
      <div className="space-y-4">
        {registrationState.canRegisterNow ? (
          <>
            {event.signUpDeadline ? (
              <p className="text-sm font-medium">
                {locale === "en"
                  ? `Registration closes ${formatShortHelsinkiDateTime(event.signUpDeadline)}, in ${closingDuration}`
                  : locale === "fi"
                    ? `Ilmoittautuminen sulkeutuu ${formatShortHelsinkiDateTime(event.signUpDeadline)}, ${closingDuration} kuluttua`
                    : `Anmälan stängs ${formatShortHelsinkiDateTime(event.signUpDeadline)}, om ${closingDuration}`}
              </p>
            ) : null}
            <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
              {locale === "en"
                ? "Note: Registration is binding unless stated otherwise. Please cancel as soon as possible if you are unable to attend."
                : locale === "fi"
                  ? "HUOM! Ilmoittautuminen on sitova, ellei toisin mainita. Muista perua mahdollisimman pian, jos et pääsekään osallistumaan."
                  : "OBS! Anmälningen är bindande om inget annat meddelas. Kom ihåg att avanmäla dig så snabbt som möjligt i fall du stöter på förhinder."}
            </p>
            {isChildFull ? (
              <p className={warningClass}>
                {locale === "en"
                  ? "This event is unfortunately full. Please contact the event organizer."
                  : locale === "fi"
                    ? "Tapahtuma on valitettavasti täynnä! Ota yhteyttä tapahtuman yhteyshenkilöön."
                    : "Evenemanget är tyvärr fullt! Vänligen kontakta evenemangets kontaktperson."}
              </p>
            ) : (
              <>
                {isFull ? <p className={reserveClass}>{m.events_reserve_notice()}</p> : null}
                {registrationForm}
              </>
            )}
          </>
        ) : registrationState.registrationClosed ? (
          <p id="no-registration" className="text-base font-semibold">
            {locale === "en"
              ? `Registration closed ${closedDuration} ago`
              : locale === "fi"
                ? `Ilmoittautumisaika päättyi ${closedDuration} sitten`
                : `Anmälningstiden gick ut för ${closedDuration} sedan`}
          </p>
        ) : registrationState.membersOnlyBlocked ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium">
              {locale === "en"
                ? "Registration for this event is open to active members only."
                : locale === "fi"
                  ? "Ilmoittautuminen tähän tapahtumaan on avoinna vain aktiivijäsenille."
                  : "Anmälan till detta evenemang är öppen endast för aktiva medlemmar."}
            </p>
            {!currentUser ? (
              <p>
                <Link
                  to="/login"
                  search={{ redirect: `/events/${event.slug}` }}
                  className="font-medium text-[var(--assoc-link)] underline underline-offset-2"
                >
                  {locale === "en"
                    ? "Log in to register"
                    : locale === "fi"
                      ? "Kirjaudu sisään ilmoittautuaksesi"
                      : "Logga in för att anmäla dig"}
                </Link>
              </p>
            ) : null}
          </div>
        ) : registrationState.nextSignupTime && openingDuration ? (
          <p className="text-base font-medium">
            {locale === "en"
              ? `Registration opens ${formatShortHelsinkiDateTime(registrationState.nextSignupTime)}, in ${openingDuration}`
              : locale === "fi"
                ? `Ilmoittautuminen avautuu ${formatShortHelsinkiDateTime(registrationState.nextSignupTime)}, ${openingDuration} kuluttua`
                : `Anmälan öppnas ${formatShortHelsinkiDateTime(registrationState.nextSignupTime)}, om ${openingDuration}`}
          </p>
        ) : (
          <p className="text-sm font-medium">{m.events_closed()}</p>
        )}

        {registrationState.managementOpen ? (
          <p className="pt-1">
            <Link
              to="/events/$slug/change"
              params={{ slug: event.slug }}
              className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
            >
              {locale === "en"
                ? "Already registered? Change or cancel your registration"
                : locale === "fi"
                  ? "Jo ilmoittautunut? Muokkaa tai peru ilmoittautumisesi"
                  : "Redan anmäld? Ändra eller avanmäl din anmälan"}
            </Link>
          </p>
        ) : null}
      </div>
    );
  }

  const publicFields = selectPublicAttendeeFields(fields);

  const attendeeListBody = (
    <div className="space-y-3">
      {event.signUpMaxParticipants > 0 ? (
        <p>
          {formatRemainingPlaces(
            Math.max(0, event.signUpMaxParticipants - attendees.length),
            locale,
          )}
        </p>
      ) : null}
      <h2 className="text-2xl font-medium leading-tight sm:text-[2rem]">
        {m.events_tab_attendees()}
      </h2>
      {attendees.length === 0 ? (
        <p id="no-attendee">{m.events_no_attendees()}</p>
      ) : (
        <div className="overflow-x-auto">
          <table id="attendees" className="w-auto border-collapse">
            <thead>
              <tr id="attendees-header">
                <th scope="col" className={attendeeTableCellClass(true, false)}>
                  #
                </th>
                <th
                  scope="col"
                  className={attendeeTableCellClass(false, publicFields.length === 0)}
                >
                  {m.events_attendee_name()}
                </th>
                {publicFields.map((field, fieldIndex) => (
                  <th
                    key={field.id}
                    scope="col"
                    className={attendeeTableCellClass(
                      false,
                      fieldIndex === publicFields.length - 1,
                    )}
                  >
                    {pickLocalizedText(
                      { sv: field.labelSv, en: field.labelEn, fi: field.labelFi },
                      locale,
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {attendees.map((attendee, index) => {
                const isReserve =
                  !event.parentEventId &&
                  event.signUpMaxParticipants > 0 &&
                  index + 1 > event.signUpMaxParticipants;
                return (
                  <tr
                    key={attendee.id}
                    className={`transition-colors duration-200 hover:bg-[var(--arsfest-row-hover-bg,var(--assoc-primary-lighter))] hover:text-white ${
                      isReserve ? "event-full text-[var(--muted-foreground)]" : ""
                    }`}
                  >
                    <td className={attendeeTableCellClass(true, false)}>{index + 1}</td>
                    <td className={attendeeTableCellClass(false, publicFields.length === 0)}>
                      {attendee.anonymous ? <i>{anonymousLabel}</i> : attendee.displayName}
                    </td>
                    {publicFields.map((field, fieldIndex) => (
                      <td
                        key={field.id}
                        className={attendeeTableCellClass(
                          false,
                          fieldIndex === publicFields.length - 1,
                        )}
                      >
                        {formatPublicPreference(attendee.publicPreferences[field.name])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  if (seasonalTheme !== "default") {
    const isDarkSeasonal = seasonalTheme === "arsfest" || seasonalTheme === "kk100";
    const isKk100 = seasonalTheme === "kk100";
    const showAttendeeTab =
      registrationState.showAttendeeList && (event.signUpEnabled || attendees.length > 0);
    const headingClass = isKk100
      ? "text-3xl font-medium text-[#f3c26c]"
      : isDarkSeasonal
        ? "text-3xl font-medium text-[#e9ecef]"
        : "text-2xl font-bold text-zinc-900";
    const subheadingClass = isKk100
      ? "text-xl font-medium text-[#f3c26c]"
      : isDarkSeasonal
        ? "text-xl font-medium text-[#e9ecef]"
        : "text-xl font-bold text-zinc-900";
    const dateClass = isKk100
      ? "text-base font-normal text-[#f3c26c]/85"
      : isDarkSeasonal
        ? "text-base font-normal text-[#e9ecef]/90"
        : "text-sm font-semibold text-zinc-600";

    return (
      <SeasonalEventShell
        theme={seasonalTheme}
        association={association}
        title={title}
        titleShine={Boolean(event.titleShine && association.features.titleShine)}
        dateLabel={dateRangeLabel}
        backgroundImageUrl={event.backgroundImageUrl}
        tabs={[
          {
            id: "main",
            label: m.events_tab_welcome(),
            content: (
              <div className="space-y-4">
                <h2 className={headingClass}>
                  <span
                    className={
                      event.titleShine && association.features.titleShine
                        ? isDarkSeasonal
                          ? "title-shine-on-dark"
                          : "title-shine"
                        : ""
                    }
                  >
                    {title}
                  </span>
                </h2>
                <p className={dateClass}>{dateRangeLabel}</p>
                <RichHtmlContent html={content} />
              </div>
            ),
          },
          ...(event.signUpEnabled
            ? [
                {
                  id: "anmalan" as const,
                  label: m.events_tab_registration(),
                  content: (
                    <div className="space-y-4">
                      <h2 className={subheadingClass}>{m.events_register()}</h2>
                      {renderRegistrationSection(isDarkSeasonal)}
                    </div>
                  ),
                },
              ]
            : []),
          ...(showAttendeeTab
            ? [
                {
                  id: "attendees" as const,
                  label: m.events_tab_attendees(),
                  content: attendeeListBody,
                },
              ]
            : []),
        ]}
      />
    );
  }

  const hasFullBg = Boolean(event.backgroundImageUrl && event.backgroundImageLayout === "full");
  const hasSidesBg = Boolean(event.backgroundImageUrl && event.backgroundImageLayout === "sides");
  const bgTintColor =
    event.backgroundImageUrl && event.backgroundImageColor ? event.backgroundImageColor : null;
  const bgWrapperClass = [
    "event-bg",
    hasFullBg ? "event-bg--full" : hasSidesBg ? "event-bg--sides" : "",
    bgTintColor ? "event-bg--tinted" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={bgWrapperClass}
      style={bgTintColor ? ({ "--event-bg-color": bgTintColor } as React.CSSProperties) : undefined}
    >
      {hasFullBg && event.backgroundImageUrl ? (
        <div className="event-bg__layer" aria-hidden="true">
          <img className="event-bg__full" src={event.backgroundImageUrl} alt="" />
          <div className="event-bg__scrim" />
        </div>
      ) : null}

      <div className="event-bg__inner">
        <Link
          to="/events"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {m.events_back_to_events()}
        </Link>

        <div className="event-bg__body">
          {hasSidesBg && event.backgroundImageUrl ? (
            <>
              <div className="event-bg__side event-bg__side--left" aria-hidden="true">
                <img src={event.backgroundImageUrl} alt="" />
              </div>
              <div className="event-bg__side event-bg__side--right" aria-hidden="true">
                <img src={event.backgroundImageUrl} alt="" />
              </div>
              <img className="event-bg__banner" src={event.backgroundImageUrl} alt={title} />
            </>
          ) : event.backgroundImageUrl && !hasFullBg ? (
            <img className="event-bg__banner" src={event.backgroundImageUrl} alt={title} />
          ) : null}

          <article className="rounded-md border border-[var(--border)] bg-[var(--assoc-surface)] p-5 text-[var(--foreground)] sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              {event.signUpMembersOnly ? (
                <Badge variant="outline">{m.events_members_only()}</Badge>
              ) : null}
              {isFull && event.parentEventId === null ? (
                <Badge variant="accent">{m.events_reserve_badge()}</Badge>
              ) : null}
            </div>
            <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
              <span
                className={event.titleShine && association.features.titleShine ? "title-shine" : ""}
              >
                {title}
              </span>
            </h1>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-[var(--muted-foreground)]">
              <Calendar className="h-3.5 w-3.5" />
              {dateRangeLabel}
            </p>
            {deadlineLabel ? (
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                {m.events_deadline_label({ date: deadlineLabel })}
              </p>
            ) : null}
            <div className="mt-5">
              <RichHtmlContent html={content} />
            </div>
          </article>

          {event.signUpEnabled ? (
            <section
              id="registration"
              className="mt-5 rounded-md border border-[var(--border)] bg-[var(--assoc-surface)] p-5 text-[var(--foreground)] sm:p-7"
            >
              <h2 className="text-xl font-bold">{m.events_register()}</h2>
              <div className="mt-4">{renderRegistrationSection(false)}</div>
            </section>
          ) : null}

          {event.signUpEnabled || effectiveAttendeeCount > 0 ? (
            <section
              id="attendees-section"
              className="mt-5 rounded-md border border-[var(--border)] bg-[var(--assoc-surface)] p-5 text-[var(--foreground)] sm:p-7"
            >
              {registrationState.showAttendeeList ? (
                attendeeListBody
              ) : (
                <p className="text-sm text-[var(--muted-foreground)]">
                  {locale === "en"
                    ? "The attendee list has been hidden because this is a past event. Contact the board if needed."
                    : locale === "fi"
                      ? "Osallistujalista on piilotettu, koska tapahtuma on jo mennyt. Ota tarvittaessa yhteyttä hallitukseen."
                      : "Deltagarlistan har gömts eftersom det är ett gammalt evenemang, kontakta styrelsen vid behov."}
                </p>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
