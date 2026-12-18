import { createFileRoute, getRouteApi, Link, redirect, useRouter } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BackupCodeDownload } from "@/features/members/BackupCodeDownload";
import {
  getOwnMemberProfileFn,
  getSecurityOverviewFn,
  requestOwnEmailChangeFn,
  unlinkGithubAccountFn,
  updateOwnMemberProfileFn,
} from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import { getDisplayEmail } from "@/platform/email/placeholder";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";
import "@/features/members/member-profile.css";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/members/profile")({
  beforeLoad: async ({ location }) => {
    const profile = await getOwnMemberProfileFn();
    if (!profile) {
      throw redirect({
        to: "/login",
        search: { redirect: location.pathname },
      });
    }
    const security = await getSecurityOverviewFn();
    return { profile, security };
  },
  loader: async ({ context }) => ({
    profile: context.profile,
    security: context.security,
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Min profil", en: "My profile", fi: "Oma profiili" }, matches, {
      noIndex: true,
    }),
  component: MemberProfilePage,
});

function MemberProfilePage() {
  const { profile, security } = Route.useLoaderData();
  const { association, currentUser } = rootRouteApi.useLoaderData();
  const router = useRouter();

  const [editing, setEditing] = React.useState(false);
  const [firstName, setFirstName] = React.useState(profile.firstName ?? "");
  const [lastName, setLastName] = React.useState(profile.lastName ?? "");
  const [phone, setPhone] = React.useState(profile.phone ?? "");
  const [address, setAddress] = React.useState(profile.address ?? "");
  const [postalCode, setPostalCode] = React.useState(profile.postalCode ?? "");
  const [city, setCity] = React.useState(profile.city ?? "");
  const [country, setCountry] = React.useState(profile.country ?? "Finland");
  const [saved, setSaved] = React.useState(false);
  const [saveError, setSaveError] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  const [twoFactorEnabled, setTwoFactorEnabled] = React.useState(profile.twoFactorEnabled);
  const [twoFactorPanelOpen, setTwoFactorPanelOpen] = React.useState(false);
  const [twoFactorPassword, setTwoFactorPassword] = React.useState("");
  const [twoFactorSetup, setTwoFactorSetup] = React.useState<{
    uri: string;
    backupCodes: string[];
  } | null>(null);
  const [twoFactorCode, setTwoFactorCode] = React.useState("");
  const [securityMessage, setSecurityMessage] = React.useState<string | null>(null);
  const [securityError, setSecurityError] = React.useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = React.useState(false);

  const [githubBusy, setGithubBusy] = React.useState(false);
  const [confirmingGithub, setConfirmingGithub] = React.useState(false);

  const [emailChangeOpen, setEmailChangeOpen] = React.useState(false);
  const [newEmail, setNewEmail] = React.useState("");
  const [emailChangePassword, setEmailChangePassword] = React.useState("");
  const [emailChangeBusy, setEmailChangeBusy] = React.useState(false);

  React.useEffect(() => {
    setTwoFactorEnabled(profile.twoFactorEnabled);
  }, [profile.twoFactorEnabled]);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash === "#two-factor") {
      setTwoFactorPanelOpen(true);
    }
  }, []);

  function startEditing() {
    setFirstName(profile.firstName ?? "");
    setLastName(profile.lastName ?? "");
    setPhone(profile.phone ?? "");
    setAddress(profile.address ?? "");
    setPostalCode(profile.postalCode ?? "");
    setCity(profile.city ?? "");
    setCountry(profile.country ?? "Finland");
    setSaved(false);
    setSaveError(false);
    setEditing(true);
  }

  function cancelEditing() {
    setSaveError(false);
    setEditing(false);
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setSaveError(false);
    setSaving(true);
    try {
      await updateOwnMemberProfileFn({
        data: { firstName, lastName, phone, address, postalCode, city, country },
      });
      await router.invalidate();
      setSaved(true);
      setEditing(false);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  async function enableTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSecurityError(null);
    setSecurityMessage(null);
    setSecurityBusy(true);
    try {
      const result = await authClient.twoFactor.enable({
        password: twoFactorPassword,
        method: "totp",
      });
      if (result.error) {
        setSecurityError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.security_enable_error(),
        );
        return;
      }
      const data = result.data as { totpURI?: string; backupCodes?: string[] } | null;
      if (!data?.totpURI) {
        setSecurityError(m.security_enable_error());
        return;
      }
      setTwoFactorSetup({ uri: data.totpURI, backupCodes: data.backupCodes ?? [] });
      setTwoFactorPassword("");
    } catch {
      setSecurityError(m.security_enable_error());
    } finally {
      setSecurityBusy(false);
    }
  }

  async function confirmTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSecurityError(null);
    setSecurityBusy(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code: twoFactorCode.trim() });
      if (result.error) {
        setSecurityError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_two_factor_failed(),
        );
        return;
      }
      setTwoFactorEnabled(true);
      setTwoFactorSetup(null);
      setTwoFactorCode("");
      setTwoFactorPanelOpen(false);
      setSecurityMessage(m.auth_two_factor_enabled());
      await router.invalidate();
    } catch {
      setSecurityError(m.auth_two_factor_failed());
    } finally {
      setSecurityBusy(false);
    }
  }

  async function disableTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSecurityError(null);
    setSecurityMessage(null);
    setSecurityBusy(true);
    try {
      const result = await authClient.twoFactor.disable({ password: twoFactorPassword });
      if (result.error) {
        setSecurityError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.security_disable_error(),
        );
        return;
      }
      setTwoFactorEnabled(false);
      setTwoFactorPassword("");
      setTwoFactorSetup(null);
      setTwoFactorPanelOpen(false);
      setSecurityMessage(m.profile_two_factor_disabled());
      await router.invalidate();
    } catch {
      setSecurityError(m.security_disable_error());
    } finally {
      setSecurityBusy(false);
    }
  }

  async function connectGithub() {
    setSecurityError(null);
    setSecurityMessage(null);
    setGithubBusy(true);
    try {
      await authClient.linkSocial({
        provider: "github",
        callbackURL: `${window.location.origin}/members/profile`,
      });
    } catch {
      setSecurityError(m.security_github_failed());
    } finally {
      setGithubBusy(false);
    }
  }

  async function disconnectGithub() {
    setSecurityError(null);
    setSecurityMessage(null);
    setGithubBusy(true);
    try {
      const result = await unlinkGithubAccountFn();
      if (!result.ok) {
        setSecurityError(
          result.code === "cannot_remove_last_login_method"
            ? m.security_github_guard()
            : m.security_github_missing(),
        );
        return;
      }
      setSecurityMessage(m.security_github_removed());
      await router.invalidate();
    } catch {
      setSecurityError(m.security_github_error());
    } finally {
      setGithubBusy(false);
    }
  }

  async function handleRequestEmailChange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSecurityError(null);
    setSecurityMessage(null);
    setEmailChangeBusy(true);
    try {
      const result = await requestOwnEmailChangeFn({
        data: {
          newEmail,
          currentPassword: security.hasPassword ? emailChangePassword : undefined,
          locale: getActiveLocale(),
        },
      });
      if (!result.ok) {
        if (result.code === "invalid_current_password") {
          setSecurityError(m.security_incorrect());
        } else if (result.code === "same_email") {
          setSecurityError(m.profile_change_email_same());
        } else if (result.code === "invalid_email") {
          setSecurityError(m.profile_change_email_invalid());
        } else if (result.code === "rate_limited") {
          setSecurityError(m.profile_change_email_rate_limited());
        } else {
          setSecurityError(m.profile_change_email_delivery_failed());
        }
        return;
      }
      setSecurityMessage(m.profile_change_email_sent({ email: result.pendingEmail }));
      setNewEmail("");
      setEmailChangePassword("");
      setEmailChangeOpen(false);
    } catch {
      setSecurityError(m.profile_change_email_delivery_failed());
    } finally {
      setEmailChangeBusy(false);
    }
  }

  const twoFactorSecret = twoFactorSetup
    ? new URL(twoFactorSetup.uri).searchParams.get("secret")
    : null;
  const displayEmail = getDisplayEmail(profile.email);
  const heading = profile.username || profile.name;

  const infoRows: Array<{ label: string; value: string }> = [
    { label: m.common_email(), value: displayEmail ?? "-" },
    { label: m.common_first_name(), value: profile.firstName?.trim() || "-" },
    { label: m.common_last_name(), value: profile.lastName?.trim() || "-" },
    { label: m.common_phone(), value: profile.phone?.trim() || "-" },
    { label: m.common_address(), value: profile.address?.trim() || "-" },
    { label: m.common_postal_code(), value: profile.postalCode?.trim() || "-" },
    { label: m.common_city(), value: profile.city?.trim() || "-" },
    { label: m.common_country(), value: profile.country?.trim() || "-" },
    { label: m.profile_membership_type(), value: profile.membershipTypeName?.trim() || "-" },
  ];

  return (
    <div className="member-profile">
      <header className="member-profile__header">
        <h1 id="profile-heading" className="member-profile__title">
          {heading}
        </h1>
        <span
          className="member-profile__status-pill"
          data-active={profile.hasActiveSubscription ? "true" : "false"}
        >
          {profile.hasActiveSubscription
            ? m.profile_active_subscription()
            : m.profile_no_subscription()}
        </span>
      </header>

      {saved ? (
        <p role="status" className="member-profile__banner mb-4" data-tone="success">
          {m.profile_saved()}
        </p>
      ) : null}

      {!editing ? (
        <div>
          <table className="member-profile__table">
            <tbody>
              {infoRows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}:</th>
                  <td>{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="member-profile__grid">
            <button type="button" onClick={startEditing} className="member-profile__action">
              {m.profile_edit()}
            </button>
            {association.features.functionaries ? (
              <Link to="/members/funktionar" className="member-profile__action">
                <span>{m.roles_title()}</span>
                <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
              </Link>
            ) : null}
            <Link to="/members/cert" className="member-profile__action">
              <span>{m.profile_membership_card()}</span>
              <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
            </Link>
            {association.features.expenses ? (
              <Link to="/expenses" className="member-profile__action">
                <span>{m.expenses_title()}</span>
                <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          <p className="member-profile__note">
            {m.profile_email_username_note()}{" "}
            <a href={`mailto:${association.email}`}>{association.email}</a>
          </p>
        </div>
      ) : (
        <form onSubmit={handleSave} aria-labelledby="profile-heading">
          {saveError ? (
            <p role="alert" className="member-profile__banner mb-4" data-tone="error">
              {m.profile_failed()}
            </p>
          ) : null}

          <table className="member-profile__table member-profile__edit-table">
            <tbody>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-first">{m.common_first_name()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-first"
                    name="firstName"
                    autoComplete="given-name"
                    data-dark-input="true"
                    className="member-profile__input"
                    required
                    value={firstName}
                    onChange={(event) => setFirstName(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-last">{m.common_last_name()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-last"
                    name="lastName"
                    autoComplete="family-name"
                    data-dark-input="true"
                    className="member-profile__input"
                    required
                    value={lastName}
                    onChange={(event) => setLastName(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-phone">{m.common_phone()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    data-dark-input="true"
                    className="member-profile__input"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-address">{m.common_address()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-address"
                    name="address"
                    autoComplete="street-address"
                    data-dark-input="true"
                    className="member-profile__input"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-postal">{m.common_postal_code()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-postal"
                    name="postalCode"
                    autoComplete="postal-code"
                    data-dark-input="true"
                    className="member-profile__input"
                    value={postalCode}
                    onChange={(event) => setPostalCode(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-city">{m.common_city()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-city"
                    name="city"
                    autoComplete="address-level2"
                    data-dark-input="true"
                    className="member-profile__input"
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  <label htmlFor="prof-country">{m.common_country()}:</label>
                </th>
                <td>
                  <Input
                    id="prof-country"
                    name="country"
                    autoComplete="country-name"
                    data-dark-input="true"
                    className="member-profile__input"
                    value={country}
                    onChange={(event) => setCountry(event.target.value)}
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">{m.profile_membership_type()}:</th>
                <td>{profile.membershipTypeName?.trim() || "-"}</td>
              </tr>
            </tbody>
          </table>

          <div className="member-profile__form-actions">
            <Button type="submit" disabled={saving}>
              {saving ? "..." : m.profile_save()}
            </Button>
            <Button type="button" variant="outline" onClick={cancelEditing} disabled={saving}>
              {m.common_cancel()}
            </Button>
          </div>
        </form>
      )}

      <section id="two-factor" className="member-profile__section" aria-labelledby="security-title">
        <h2 id="security-title" className="member-profile__section-title">
          {m.profile_sign_in_security()}
        </h2>

        <p className="member-profile__2fa-status">
          <span
            className="member-profile__2fa-dot"
            data-enabled={twoFactorEnabled ? "true" : "false"}
            aria-hidden="true"
          />
          <span>{twoFactorEnabled ? m.profile_two_factor_on() : m.profile_two_factor_off()}</span>
        </p>

        {security.staffMfaRequired ? (
          <p role="alert" className="member-profile__banner mb-4" data-tone="warning">
            {m.security_staff_mfa_required()}
          </p>
        ) : null}

        {securityMessage ? (
          <p role="status" className="member-profile__banner mb-4" data-tone="success">
            {securityMessage}
          </p>
        ) : null}
        {securityError ? (
          <p role="alert" className="member-profile__banner mb-4" data-tone="error">
            {securityError}
          </p>
        ) : null}

        <div className="member-profile__grid">
          <button
            type="button"
            aria-expanded={emailChangeOpen}
            aria-controls="email-change-drawer"
            onClick={() => {
              setSecurityError(null);
              setTwoFactorPanelOpen(false);
              setEmailChangeOpen((open) => !open);
            }}
            className="member-profile__action"
          >
            <span>{m.profile_change_email()}</span>
            <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
          </button>

          {security.hasPassword ? (
            <Link to="/members/security" hash="password" className="member-profile__action">
              <span>{m.security_change()}</span>
              <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
            </Link>
          ) : null}

          {!twoFactorEnabled ? (
            <button
              type="button"
              aria-expanded={twoFactorPanelOpen}
              aria-controls="two-factor-drawer"
              onClick={() => {
                setSecurityError(null);
                setEmailChangeOpen(false);
                setTwoFactorPanelOpen((open) => !open);
              }}
              className="member-profile__action"
            >
              <span>{m.security_app()}</span>
              <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
            </button>
          ) : null}

          <Link to="/members/security" hash="passkeys" className="member-profile__action">
            <span>{m.security_keys()}</span>
            <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
          </Link>

          {twoFactorEnabled ? (
            <>
              <Link to="/members/security" hash="backup-codes" className="member-profile__action">
                <span>{m.auth_two_factor_backup_codes()}</span>
                <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
              </Link>
              <button
                type="button"
                aria-expanded={twoFactorPanelOpen}
                aria-controls="two-factor-drawer"
                onClick={() => {
                  setSecurityError(null);
                  setEmailChangeOpen(false);
                  setTwoFactorPanelOpen((open) => !open);
                }}
                className="member-profile__action"
              >
                <span>{m.auth_two_factor_disable()}</span>
                <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
              </button>
            </>
          ) : null}

          {currentUser?.isStaff ? (
            <Link to="/members/agent-access" className="member-profile__action">
              <span>{m.profile_agent_access()}</span>
              <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
            </Link>
          ) : null}
        </div>

        {emailChangeOpen ? (
          <div id="email-change-drawer" className="member-profile__drawer space-y-4">
            <p className="text-sm text-[var(--muted-foreground)]">
              {m.profile_change_email_help()}
            </p>
            <form onSubmit={handleRequestEmailChange} className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="email-change-new" className="block text-sm font-medium">
                  {m.profile_new_email()}
                </label>
                <Input
                  id="email-change-new"
                  name="newEmail"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  data-dark-input="true"
                  className="member-profile__input"
                  required
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                />
              </div>
              {security.hasPassword ? (
                <div className="space-y-1.5">
                  <label htmlFor="email-change-password" className="block text-sm font-medium">
                    {m.security_current()}
                  </label>
                  <Input
                    id="email-change-password"
                    name="currentPassword"
                    type="password"
                    autoComplete="current-password"
                    data-dark-input="true"
                    className="member-profile__input"
                    required
                    value={emailChangePassword}
                    onChange={(event) => setEmailChangePassword(event.target.value)}
                  />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="submit" disabled={emailChangeBusy}>
                  {emailChangeBusy ? "..." : m.profile_change_email_submit()}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={emailChangeBusy}
                  onClick={() => {
                    setNewEmail("");
                    setEmailChangePassword("");
                    setEmailChangeOpen(false);
                  }}
                >
                  {m.common_cancel()}
                </Button>
              </div>
            </form>
          </div>
        ) : null}

        {twoFactorPanelOpen || twoFactorSetup ? (
          <div id="two-factor-drawer" className="member-profile__drawer space-y-4">
            {twoFactorSetup ? (
              <>
                <p className="text-sm">{m.auth_scan()}</p>
                <div className="member-profile__qr-frame">
                  <QRCodeSVG
                    value={twoFactorSetup.uri}
                    size={196}
                    marginSize={2}
                    title={m.auth_scan()}
                  />
                </div>
                <p className="text-sm">{m.auth_two_factor_confirm()}</p>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium">{m.auth_two_factor_secret()}</p>
                  <code className="block break-all rounded bg-[var(--muted)] p-2 text-xs">
                    {twoFactorSecret ?? twoFactorSetup.uri}
                  </code>
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium">{m.auth_two_factor_backup_codes()}</p>
                  <code className="grid grid-cols-2 gap-1 rounded bg-[var(--muted)] p-2 text-xs">
                    {twoFactorSetup.backupCodes.map((backupCode) => (
                      <span key={backupCode}>{backupCode}</span>
                    ))}
                  </code>
                </div>
                <BackupCodeDownload codes={twoFactorSetup.backupCodes} />
                <form onSubmit={confirmTwoFactor} className="flex flex-wrap items-end gap-2">
                  <div className="min-w-44 flex-1 space-y-1.5">
                    <label htmlFor="two-factor-code" className="block text-sm font-medium">
                      {m.auth_two_factor_label()}
                    </label>
                    <Input
                      id="two-factor-code"
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      data-dark-input="true"
                      className="member-profile__input"
                      required
                      value={twoFactorCode}
                      onChange={(event) => setTwoFactorCode(event.target.value)}
                    />
                  </div>
                  <Button type="submit" disabled={securityBusy}>
                    {m.auth_two_factor_submit()}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={securityBusy}
                    onClick={() => {
                      setTwoFactorSetup(null);
                      setTwoFactorCode("");
                      setTwoFactorPanelOpen(false);
                    }}
                  >
                    {m.common_cancel()}
                  </Button>
                </form>
              </>
            ) : twoFactorEnabled ? (
              <form onSubmit={disableTwoFactor} className="flex flex-wrap items-end gap-2">
                <div className="min-w-44 flex-1 space-y-1.5">
                  <label
                    htmlFor="two-factor-disable-password"
                    className="block text-sm font-medium"
                  >
                    {m.auth_password_label()}
                  </label>
                  <Input
                    id="two-factor-disable-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    data-dark-input="true"
                    className="member-profile__input"
                    required
                    value={twoFactorPassword}
                    onChange={(event) => setTwoFactorPassword(event.target.value)}
                  />
                </div>
                <Button type="submit" variant="destructive" disabled={securityBusy}>
                  {m.auth_two_factor_disable()}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={securityBusy}
                  onClick={() => {
                    setTwoFactorPassword("");
                    setTwoFactorPanelOpen(false);
                  }}
                >
                  {m.common_cancel()}
                </Button>
              </form>
            ) : (
              <form onSubmit={enableTwoFactor} className="flex flex-wrap items-end gap-2">
                <div className="min-w-44 flex-1 space-y-1.5">
                  <label htmlFor="two-factor-enable-password" className="block text-sm font-medium">
                    {m.auth_password_label()}
                  </label>
                  <Input
                    id="two-factor-enable-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    data-dark-input="true"
                    className="member-profile__input"
                    required
                    value={twoFactorPassword}
                    onChange={(event) => setTwoFactorPassword(event.target.value)}
                  />
                </div>
                <Button type="submit" disabled={securityBusy}>
                  {m.auth_two_factor_enable()}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={securityBusy}
                  onClick={() => {
                    setTwoFactorPassword("");
                    setTwoFactorPanelOpen(false);
                  }}
                >
                  {m.common_cancel()}
                </Button>
              </form>
            )}
          </div>
        ) : null}

        {security.githubAvailable || security.githubLinked ? (
          <div className="member-profile__subsection">
            <h3 className="member-profile__subsection-title">GitHub</h3>
            <p className="mb-3 text-sm text-[var(--muted-foreground)]">
              {security.githubLinked
                ? m.profile_github_connected()
                : m.profile_github_not_connected()}
            </p>
            {security.githubLinked ? (
              confirmingGithub ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={githubBusy}
                    onClick={async () => {
                      setConfirmingGithub(false);
                      await disconnectGithub();
                    }}
                  >
                    {m.security_disconnect()}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={githubBusy}
                    onClick={() => setConfirmingGithub(false)}
                  >
                    {m.common_cancel()}
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={githubBusy}
                  onClick={() => setConfirmingGithub(true)}
                  className="member-profile__action member-profile__action--inline"
                >
                  {m.security_disconnect()}
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={githubBusy}
                onClick={connectGithub}
                className="member-profile__action member-profile__action--inline"
              >
                {m.security_connect()}
              </button>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
