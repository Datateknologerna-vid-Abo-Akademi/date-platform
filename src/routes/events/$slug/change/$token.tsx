import { createFileRoute, getRouteApi, Link, redirect } from "@tanstack/react-router";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  ManagedRegistrationCancelSection,
  ManagedRegistrationFieldControl,
} from "@/features/events/components/ManagedRegistrationSections";
import {
  formatEventStartDateTime,
  formatRegistrationDeadline,
  parseStoredPreferenceRecord,
} from "@/features/events/display";
import {
  cancelManagedRegistrationFn,
  getManagedRegistrationFn,
  updateManagedRegistrationFn,
} from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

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
  const { association } = rootRouteApi.useLoaderData();
  const { slug, token } = Route.useParams();
  const state = Route.useLoaderData();
  const locale = getActiveLocale();
  const associationEmail = association.email?.trim() ?? "";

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
          <CardTitle>{m.events_manage_invalid_title()}</CardTitle>
          <CardDescription>{m.events_manage_invalid_desc()}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          <Link
            to="/events/$slug"
            params={{ slug }}
            className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          >
            {m.events_back_to_event()}
          </Link>
          <Link
            to="/events/$slug/change"
            params={{ slug }}
            className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          >
            {m.events_manage_request_new()}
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
          <CardTitle>{m.events_manage_cancelled_title()}</CardTitle>
          <CardDescription>{m.events_manage_cancelled_desc({ event: eventTitle })}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/events/$slug"
            params={{ slug }}
            className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          >
            {m.events_back_to_event()}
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
          text: m.events_manage_updated(),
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
              ? result.message || m.events_invalid_answers()
              : result.code === "invoiced_price_locked"
                ? m.events_manage_price_locked()
                : m.events_manage_changes_closed(),
        });
      }
    } catch {
      setStatus({
        kind: "error",
        text: m.events_manage_save_error(),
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
              ? m.events_manage_invoiced_cannot_cancel()
              : m.events_manage_cancel_closed(),
        });
      }
    } catch {
      setStatus({
        kind: "error",
        text: m.events_manage_cancel_error(),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <CardTitle>{m.events_manage_heading({ event: eventTitle })}</CardTitle>
        <CardDescription className="space-y-0.5">
          <time className="block" dateTime={new Date(state.event.eventDateStart).toISOString()}>
            {formatEventStartDateTime(state.event.eventDateStart, locale)}
          </time>
          <span className="block">
            #{state.attendee.attendeeNr} ({state.attendee.email})
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-1 text-sm text-[var(--muted-foreground)]">
          <p>
            {m.events_manage_registered_summary({
              name: `${state.attendee.firstName} ${state.attendee.lastName}`,
              email: state.attendee.email,
            })}
          </p>
          {state.avecForName ? (
            <p>{m.events_manage_avec_for({ name: state.avecForName })}</p>
          ) : null}
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{m.events_manage_edit_heading()}</h2>
          <p className="text-sm text-[var(--muted-foreground)]">
            {state.canEdit
              ? m.events_manage_edit_until({
                  deadline: formatRegistrationDeadline(state.changeDeadline),
                })
              : m.events_manage_edit_disabled()}
          </p>
        </div>
        <form onSubmit={handleUpdate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="m-first" className="text-sm font-medium">
                {m.common_first_name()}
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
                {m.common_last_name()}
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
            <span>{m.events_hide_name()}</span>
          </label>

          {primaryFields.map((field) => (
            <ManagedRegistrationFieldControl
              key={`m-field-${field.id}`}
              field={field}
              values={preferences}
              setValues={setPreferences}
              idPrefix="m-field"
              allowRequired={!state.isAvec}
              canEdit={state.canEdit}
              busy={busy}
              hasInvoice={state.hasInvoice}
              lockedPriceField={state.lockedPriceField}
              locale={locale}
            />
          ))}

          {state.avec ? (
            <div className="space-y-4 rounded-md border border-[var(--border)] p-4">
              <div>
                <h3 className="text-sm font-semibold">{m.events_avec_info()}</h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  #{state.avec.attendeeNr} ({state.avec.email})
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="m-avec-first" className="text-sm font-medium">
                    {m.common_first_name()}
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
                    {m.common_last_name()}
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
                <span>{m.events_manage_hide_avec()}</span>
              </label>
              {avecFields.map((field) => (
                <ManagedRegistrationFieldControl
                  key={`m-avec-field-${field.id}`}
                  field={field}
                  values={avecPreferences}
                  setValues={setAvecPreferences}
                  idPrefix="m-avec-field"
                  allowRequired={false}
                  canEdit={state.canEdit}
                  busy={busy}
                  hasInvoice={state.hasInvoice}
                  lockedPriceField={state.lockedPriceField}
                  locale={locale}
                />
              ))}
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
            {m.common_save_changes()}
          </Button>
        </form>
        <ManagedRegistrationCancelSection
          hasInvoice={state.hasInvoice}
          canCancel={state.canCancel}
          hasAvec={Boolean(state.avec)}
          cancelDeadline={state.cancelDeadline}
          changeDeadline={state.changeDeadline}
          associationEmail={associationEmail}
          confirmingCancel={confirmingCancel}
          busy={busy}
          onStartConfirm={() => setConfirmingCancel(true)}
          onAbortConfirm={() => setConfirmingCancel(false)}
          onConfirmCancel={handleCancel}
        />
        <Link
          to="/events/$slug"
          params={{ slug }}
          className="inline-block text-xs font-medium text-[var(--assoc-link)] hover:underline"
        >
          {m.events_back_to_event()}
        </Link>
      </CardContent>
    </Card>
  );
}
