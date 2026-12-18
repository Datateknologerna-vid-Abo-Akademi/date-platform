import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  cancelManagedRegistrationFn,
  getManagedRegistrationFn,
  updateManagedRegistrationFn,
} from "@/features/events/server-fns";
import {
  formatRegistrationDeadline,
  parseStoredPreferenceRecord,
} from "@/features/events/validation";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/events/$slug/change/$token")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, location }) => {
    const result = await getManagedRegistrationFn({
      data: { slug: params.slug, token: params.token },
    });
    if (!result.ok && result.code === "auth_required") {
      throw redirect({
        to: "/login",
        search: { redirect: location.pathname },
      });
    }
    return result.ok ? result.state : null;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      {
        sv: "Hantera anmälan",
        en: "Manage registration",
        fi: "Hallinnoi ilmoittautumista",
      },
      matches,
      { noIndex: true },
    ),
  component: ManagedRegistrationPage,
});

function ManagedRegistrationPage() {
  const { slug, token } = Route.useParams();
  const state = Route.useLoaderData();
  const locale = getActiveLocale();

  const [firstName, setFirstName] = React.useState(state?.attendee.firstName ?? "");
  const [lastName, setLastName] = React.useState(state?.attendee.lastName ?? "");
  const [anonymous, setAnonymous] = React.useState(state?.attendee.anonymous ?? false);
  const [preferences, setPreferences] = React.useState<Record<string, string | boolean | number>>(
    () => parseStoredPreferenceRecord(state?.attendee.preferencesJson ?? ""),
  );

  const [avecFirstName, setAvecFirstName] = React.useState(state?.avec?.firstName ?? "");
  const [avecLastName, setAvecLastName] = React.useState(state?.avec?.lastName ?? "");
  const [avecAnonymous, setAvecAnonymous] = React.useState(state?.avec?.anonymous ?? false);
  const [avecPreferences, setAvecPreferences] = React.useState<
    Record<string, string | boolean | number>
  >(() => parseStoredPreferenceRecord(state?.avec?.preferencesJson ?? ""));

  const [status, setStatus] = React.useState<{ kind: "success" | "error"; text: string } | null>(
    null,
  );
  const [cancelled, setCancelled] = React.useState(false);
  const [confirmingCancel, setConfirmingCancel] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  if (!state) {
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>
            {locale === "en"
              ? "Link expired or invalid"
              : locale === "fi"
                ? "Linkki on vanhentunut tai virheellinen"
                : "Länken är ogiltig eller har gått ut"}
          </CardTitle>
          <CardDescription>
            {locale === "en"
              ? "This registration management link is no longer valid. Request a fresh link if registration changes are still open."
              : locale === "fi"
                ? "Tämä hallintalinkki ei ole enää voimassa. Pyydä uusi linkki, jos muokkaus on vielä auki."
                : "Denna hanteringslänk gäller inte längre. Begär en ny länk om ändringar fortfarande är öppna."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          <Link
            to="/events/$slug"
            params={{ slug }}
            className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          >
            {locale === "en"
              ? "Back to event"
              : locale === "fi"
                ? "Takaisin tapahtumaan"
                : "Tillbaka till evenemanget"}
          </Link>
          <Link
            to="/events/$slug/change"
            params={{ slug }}
            className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          >
            {locale === "en"
              ? "Request a new management link"
              : locale === "fi"
                ? "Pyydä uusi hallintalinkki"
                : "Begär en ny hanteringslänk"}
          </Link>
        </CardContent>
      </Card>
    );
  }

  const eventTitle = pickLocalizedText(
    { sv: state.event.titleSv, en: state.event.titleEn, fi: state.event.titleFi },
    locale,
  );

  if (cancelled) {
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>
            {locale === "en"
              ? "Registration cancelled"
              : locale === "fi"
                ? "Ilmoittautuminen peruttu"
                : "Anmälan avbokad"}
          </CardTitle>
          <CardDescription>
            {locale === "en"
              ? `Your registration for ${eventTitle} has been removed.`
              : locale === "fi"
                ? `Ilmoittautumisesi tapahtumaan ${eventTitle} on poistettu.`
                : `Din anmälan till ${eventTitle} har tagits bort.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/events/$slug"
            params={{ slug }}
            className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          >
            {locale === "en"
              ? "Back to event"
              : locale === "fi"
                ? "Takaisin tapahtumaan"
                : "Tillbaka till evenemanget"}
          </Link>
        </CardContent>
      </Card>
    );
  }

  const primaryFields = state.isAvec
    ? state.fields.filter((field) => !field.hideForAvec)
    : state.fields;
  const avecFields = state.fields.filter((field) => !field.hideForAvec);

  async function handleUpdate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(null);
    setBusy(true);
    try {
      const result = await updateManagedRegistrationFn({
        data: {
          slug,
          token,
          firstName,
          lastName,
          anonymous,
          preferences,
          ...(state?.avec
            ? {
                avec: {
                  firstName: avecFirstName,
                  lastName: avecLastName,
                  anonymous: avecAnonymous,
                  preferences: avecPreferences,
                },
              }
            : {}),
        },
      });
      if (result.ok) {
        setStatus({
          kind: "success",
          text:
            locale === "en"
              ? "Registration updated."
              : locale === "fi"
                ? "Ilmoittautuminen päivitetty."
                : "Anmälan uppdaterad.",
        });
      } else if (result.code === "auth_required") {
        window.location.assign(
          `/login?redirect=${encodeURIComponent(`/events/${slug}/change/${token}`)}`,
        );
      } else {
        setStatus({
          kind: "error",
          text:
            result.code === "validation_failed"
              ? result.message ||
                (locale === "en"
                  ? "Please check your registration form answers."
                  : locale === "fi"
                    ? "Tarkista ilmoittautumislomakkeen vastaukset."
                    : "Kontrollera dina svar i anmälningsformuläret.")
              : result.code === "invoiced_price_locked"
                ? locale === "en"
                  ? "The selected price option cannot be changed because an invoice has already been issued."
                  : locale === "fi"
                    ? "Valittua hintavaihtoehtoa ei voi muuttaa, koska lasku on jo luotu."
                    : "Det valda prisalternativet kan inte ändras eftersom en faktura redan har skapats."
                : locale === "en"
                  ? "Changes are no longer allowed for this registration."
                  : locale === "fi"
                    ? "Muutokset eivät ole enää sallittuja tälle ilmoittautumiselle."
                    : "Ändringar tillåts inte längre för denna anmälan.",
        });
      }
    } catch {
      setStatus({
        kind: "error",
        text:
          locale === "en"
            ? "Could not save changes. Please try again."
            : locale === "fi"
              ? "Muutosten tallentaminen epäonnistui. Yritä uudelleen."
              : "Det gick inte att spara ändringarna. Försök igen.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    setStatus(null);
    setBusy(true);
    try {
      const result = await cancelManagedRegistrationFn({ data: { slug, token } });
      if (result.ok) {
        setCancelled(true);
      } else if (result.code === "auth_required") {
        window.location.assign(
          `/login?redirect=${encodeURIComponent(`/events/${slug}/change/${token}`)}`,
        );
      } else {
        setStatus({
          kind: "error",
          text:
            result.code === "invoiced_cannot_cancel"
              ? locale === "en"
                ? "This registration cannot be cancelled because an invoice has already been issued. Please contact the board."
                : locale === "fi"
                  ? "Ilmoittautumista ei voi perua, koska lasku on jo luotu. Ota yhteyttä hallitukseen."
                  : "Anmälan kan inte avbokas eftersom en faktura redan har skapats. Kontakta styrelsen."
              : locale === "en"
                ? "Cancellation is closed for this event."
                : locale === "fi"
                  ? "Peruminen ei ole auki tälle tapahtumalle."
                  : "Avbokning är stängd för detta evenemang.",
        });
      }
    } catch {
      setStatus({
        kind: "error",
        text:
          locale === "en"
            ? "Could not cancel the registration. Please try again."
            : locale === "fi"
              ? "Ilmoittautumisen peruminen epäonnistui. Yritä uudelleen."
              : "Det gick inte att avboka anmälan. Försök igen.",
      });
    } finally {
      setBusy(false);
    }
  }

  function renderFieldControl(
    field: NonNullable<typeof state>["fields"][number],
    values: Record<string, string | boolean | number>,
    setValues: React.Dispatch<React.SetStateAction<Record<string, string | boolean | number>>>,
    idPrefix: string,
    allowRequired: boolean,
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
    const currentValue = String(values[field.name] ?? "");
    const displayChoices =
      currentValue && !choices.includes(currentValue) ? [...choices, currentValue] : choices;

    const isPriceLocked = Boolean(
      state?.hasInvoice && state.lockedPriceField && field.name === state.lockedPriceField,
    );
    const controlDisabled = !state?.canEdit || busy || isPriceLocked;

    if (field.fieldType === "checkbox") {
      return (
        <label key={inputId} htmlFor={inputId} className="flex items-center gap-2 text-sm">
          <input
            id={inputId}
            type="checkbox"
            required={allowRequired && field.required && !isPriceLocked}
            disabled={controlDisabled}
            checked={Boolean(values[field.name])}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
          />
          <span>{label}</span>
        </label>
      );
    }

    if (
      (field.fieldType === "choice" || field.fieldType === "select") &&
      displayChoices.length > 0
    ) {
      return (
        <div key={inputId} className="space-y-1.5">
          <label htmlFor={inputId} className="text-sm font-medium">
            {label}
          </label>
          <select
            id={inputId}
            required={allowRequired && field.required && !isPriceLocked}
            disabled={controlDisabled}
            value={currentValue}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
            className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
          >
            <option value="">--</option>
            {displayChoices.map((choice) => (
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
          required={allowRequired && field.required && !isPriceLocked}
          disabled={controlDisabled}
          value={String(values[field.name] ?? "")}
          onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
        />
      </div>
    );
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <CardTitle>
          {locale === "en"
            ? `Manage registration: ${eventTitle}`
            : locale === "fi"
              ? `Hallinnoi ilmoittautumista: ${eventTitle}`
              : `Hantera anmälan: ${eventTitle}`}
        </CardTitle>
        <CardDescription>
          #{state.attendee.attendeeNr} ({state.attendee.email})
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-sm text-[var(--muted-foreground)]">
          {locale === "en"
            ? `${state.attendee.firstName} ${state.attendee.lastName} is registered (${state.attendee.email}).`
            : locale === "fi"
              ? `${state.attendee.firstName} ${state.attendee.lastName} on ilmoittautunut (${state.attendee.email}).`
              : `${state.attendee.firstName} ${state.attendee.lastName} är anmäld (${state.attendee.email}).`}
        </p>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">
            {locale === "en"
              ? "Edit details"
              : locale === "fi"
                ? "Muokkaa tietoja"
                : "Ändra uppgifterna"}
          </h2>
          <p className="text-sm text-[var(--muted-foreground)]">
            {state.canEdit
              ? locale === "en"
                ? `You can change the details until ${formatRegistrationDeadline(state.changeDeadline)}.`
                : locale === "fi"
                  ? `Voit muuttaa tietoja ${formatRegistrationDeadline(state.changeDeadline)} asti.`
                  : `Du kan ändra uppgifterna till ${formatRegistrationDeadline(state.changeDeadline)}.`
              : locale === "en"
                ? "Changes are no longer possible for this registration."
                : locale === "fi"
                  ? "Tämän ilmoittautumisen tietoja ei voi enää muuttaa."
                  : "Det går inte längre att ändra uppgifterna."}
          </p>
        </div>
        <form onSubmit={handleUpdate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="m-first" className="text-sm font-medium">
                {locale === "en" ? "First name" : locale === "fi" ? "Etunimi" : "Förnamn"}
              </label>
              <Input
                id="m-first"
                required
                disabled={!state.canEdit || busy}
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="m-last" className="text-sm font-medium">
                {locale === "en" ? "Last name" : locale === "fi" ? "Sukunimi" : "Efternamn"}
              </label>
              <Input
                id="m-last"
                required
                disabled={!state.canEdit || busy}
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!state.canEdit || busy}
              checked={anonymous}
              onChange={(e) => setAnonymous(e.target.checked)}
            />
            <span>
              {locale === "en"
                ? "Hide my name on the public attendee list"
                : locale === "fi"
                  ? "Piilota nimeni julkiselta osallistujalistalta"
                  : "Dölj mitt namn på den offentliga deltagarlistan"}
            </span>
          </label>

          {primaryFields.map((field) =>
            renderFieldControl(field, preferences, setPreferences, "m-field", !state.isAvec),
          )}

          {state.avec ? (
            <div className="space-y-4 rounded-md border border-[var(--border)] p-4">
              <div>
                <h3 className="text-sm font-semibold">
                  {locale === "en"
                    ? "Avec information"
                    : locale === "fi"
                      ? "Avecin tiedot"
                      : "Avec information"}
                </h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  #{state.avec.attendeeNr} ({state.avec.email})
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="m-avec-first" className="text-sm font-medium">
                    {locale === "en" ? "First name" : locale === "fi" ? "Etunimi" : "Förnamn"}
                  </label>
                  <Input
                    id="m-avec-first"
                    required
                    disabled={!state.canEdit || busy}
                    value={avecFirstName}
                    onChange={(e) => setAvecFirstName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="m-avec-last" className="text-sm font-medium">
                    {locale === "en" ? "Last name" : locale === "fi" ? "Sukunimi" : "Efternamn"}
                  </label>
                  <Input
                    id="m-avec-last"
                    required
                    disabled={!state.canEdit || busy}
                    value={avecLastName}
                    onChange={(e) => setAvecLastName(e.target.value)}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!state.canEdit || busy}
                  checked={avecAnonymous}
                  onChange={(e) => setAvecAnonymous(e.target.checked)}
                />
                <span>
                  {locale === "en"
                    ? "Hide avec name on the public attendee list"
                    : locale === "fi"
                      ? "Piilota avecin nimi julkiselta osallistujalistalta"
                      : "Dölj avecs namn på den offentliga deltagarlistan"}
                </span>
              </label>
              {avecFields.map((field) =>
                renderFieldControl(
                  field,
                  avecPreferences,
                  setAvecPreferences,
                  "m-avec-field",
                  false,
                ),
              )}
            </div>
          ) : null}

          {status ? (
            <p
              role="status"
              className={`text-sm font-medium ${
                status.kind === "error" ? "text-[var(--destructive)]" : "text-[var(--success)]"
              }`}
            >
              {status.text}
            </p>
          ) : null}

          <Button type="submit" disabled={!state.canEdit || busy}>
            {locale === "en"
              ? "Save changes"
              : locale === "fi"
                ? "Tallenna muutokset"
                : "Spara ändringar"}
          </Button>
        </form>
        <div className="space-y-2 border-t border-[var(--border)] pt-4">
          <h2 className="text-base font-semibold">
            {locale === "en"
              ? "Cancel registration"
              : locale === "fi"
                ? "Peru ilmoittautuminen"
                : "Avanmäl"}
          </h2>
          {state.hasInvoice ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              {locale === "en"
                ? "An invoice has been issued for this registration, so self-service cancellation is disabled. Contact the board if you need to cancel."
                : locale === "fi"
                  ? "Tästä ilmoittautumisesta on luotu lasku, joten itsepalveluperuminen ei ole käytössä. Ota yhteyttä hallitukseen."
                  : "En faktura har skapats för denna anmälan och självbetjäningsavbokning är därför avstängd. Kontakta styrelsen vid behov."}
            </p>
          ) : state.canCancel ? (
            <>
              <p className="text-sm text-[var(--muted-foreground)]">
                {state.avec
                  ? locale === "en"
                    ? `Cancelling your registration will also cancel your linked avec. You can cancel until ${formatRegistrationDeadline(state.cancelDeadline ?? state.changeDeadline)}.`
                    : locale === "fi"
                      ? `Ilmoittautumisen peruminen poistaa myös liitetyn avecin. Voit perua ${formatRegistrationDeadline(state.cancelDeadline ?? state.changeDeadline)} asti.`
                      : `Avbokning av din anmälan avbokar också din kopplade avec. Du kan avanmäla dig till ${formatRegistrationDeadline(state.cancelDeadline ?? state.changeDeadline)}.`
                  : locale === "en"
                    ? `You can cancel until ${formatRegistrationDeadline(state.cancelDeadline ?? state.changeDeadline)}. Cancellation cannot be undone.`
                    : locale === "fi"
                      ? `Voit perua ${formatRegistrationDeadline(state.cancelDeadline ?? state.changeDeadline)} asti. Perumista ei voi perua.`
                      : `Du kan avanmäla dig till ${formatRegistrationDeadline(state.cancelDeadline ?? state.changeDeadline)}. Det går inte att ångra.`}
              </p>
              {confirmingCancel ? (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={busy}
                    onClick={handleCancel}
                  >
                    {locale === "en"
                      ? "Confirm cancellation"
                      : locale === "fi"
                        ? "Vahvista peruminen"
                        : "Bekräfta avbokning"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmingCancel(false)}
                  >
                    {locale === "en" ? "Keep" : locale === "fi" ? "Peruuta" : "Avbryt"}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => setConfirmingCancel(true)}
                >
                  {locale === "en"
                    ? "Cancel registration"
                    : locale === "fi"
                      ? "Peru ilmoittautuminen"
                      : "Avboka anmälan"}
                </Button>
              )}
            </>
          ) : (
            <p className="text-sm text-[var(--muted-foreground)]">
              {locale === "en"
                ? "Cancellation is closed."
                : locale === "fi"
                  ? "Peruminen on suljettu."
                  : "Avanmälningen är stängd."}
            </p>
          )}
        </div>
        <Link
          to="/events/$slug"
          params={{ slug }}
          className="inline-block text-xs font-medium text-[var(--assoc-link)] hover:underline"
        >
          {locale === "en"
            ? "Back to event"
            : locale === "fi"
              ? "Takaisin tapahtumaan"
              : "Tillbaka till evenemanget"}
        </Link>
      </CardContent>
    </Card>
  );
}
