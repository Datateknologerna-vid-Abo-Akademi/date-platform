import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { type getSecurityOverviewFn, unlinkGithubAccountFn } from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import {
  EmailChangeDrawer,
  TwoFactorDrawer,
  type TwoFactorSetupState,
} from "./MemberSecurityDrawers";

export type SecurityOverviewData = Awaited<ReturnType<typeof getSecurityOverviewFn>>;

export function MemberSecuritySection({
  initialTwoFactorEnabled,
  security,
  isStaff,
  onInvalidate,
}: {
  initialTwoFactorEnabled: boolean;
  security: SecurityOverviewData;
  isStaff: boolean;
  onInvalidate: () => Promise<void>;
}) {
  const [twoFactorEnabled, setTwoFactorEnabled] = React.useState(initialTwoFactorEnabled);
  const [twoFactorPanelOpen, setTwoFactorPanelOpen] = React.useState(false);
  const [twoFactorSetup, setTwoFactorSetup] = React.useState<TwoFactorSetupState | null>(null);
  const [securityMessage, setSecurityMessage] = React.useState<string | null>(null);
  const [securityError, setSecurityError] = React.useState<string | null>(null);
  const [githubBusy, setGithubBusy] = React.useState(false);
  const [confirmingGithub, setConfirmingGithub] = React.useState(false);
  const [emailChangeOpen, setEmailChangeOpen] = React.useState(false);

  React.useEffect(() => {
    setTwoFactorEnabled(initialTwoFactorEnabled);
  }, [initialTwoFactorEnabled]);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash === "#two-factor") {
      setTwoFactorPanelOpen(true);
    }
  }, []);

  function clearFeedback() {
    setSecurityError(null);
    setSecurityMessage(null);
  }

  async function connectGithub() {
    clearFeedback();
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
    clearFeedback();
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
      await onInvalidate();
    } catch {
      setSecurityError(m.security_github_error());
    } finally {
      setGithubBusy(false);
    }
  }

  return (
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

        {isStaff ? (
          <Link to="/members/agent-access" className="member-profile__action">
            <span>{m.profile_agent_access()}</span>
            <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
          </Link>
        ) : null}
      </div>

      {emailChangeOpen ? (
        <EmailChangeDrawer
          hasPassword={security.hasPassword}
          onClearFeedback={clearFeedback}
          onSuccess={(message) => setSecurityMessage(message)}
          onError={(message) => setSecurityError(message)}
          onClose={() => setEmailChangeOpen(false)}
        />
      ) : null}

      {twoFactorPanelOpen || twoFactorSetup ? (
        <TwoFactorDrawer
          twoFactorEnabled={twoFactorEnabled}
          twoFactorSetup={twoFactorSetup}
          onTwoFactorSetupChange={setTwoFactorSetup}
          onTwoFactorEnabledChange={setTwoFactorEnabled}
          onClearFeedback={clearFeedback}
          onSuccess={(message) => setSecurityMessage(message)}
          onError={(message) => setSecurityError(message)}
          onClose={() => setTwoFactorPanelOpen(false)}
          onInvalidate={onInvalidate}
        />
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
  );
}
