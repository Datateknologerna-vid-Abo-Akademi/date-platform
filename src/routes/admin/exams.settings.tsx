import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Lock } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { getExamBankPolicyAdminFn, updateExamBankPolicyFn } from "@/features/exambank/server-fns";

export const Route = createFileRoute("/admin/exams/settings")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("exambank.settings.view")) return null;
    const policy = await getExamBankPolicyAdminFn();
    return {
      policy,
      canChange: permissions.has("exambank.settings.change"),
    };
  },
  component: AdminExamSettingsPage,
});

function AdminExamSettingsPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const [requireSignIn, setRequireSignIn] = React.useState(data?.policy.requireSignIn ?? true);
  const [password, setPassword] = React.useState("");
  const [clearPassword, setClearPassword] = React.useState(false);
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (data?.policy) {
      setRequireSignIn(data.policy.requireSignIn);
      if (!data.policy.hasPassword) {
        setClearPassword(false);
      }
    }
  }, [data?.policy]);

  const back = (
    <Link
      to="/admin/exams"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Exam bank")}
    </Link>
  );

  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Lock className="h-7 w-7" />}
          title="Access settings"
          back={back}
        />
        <AdminNotice tone="error">
          You do not have permission to view exam bank access settings.
        </AdminNotice>
      </div>
    );
  }

  const { policy, canChange } = data;

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const nextPassword = clearPassword ? "" : password === "" ? undefined : password;
      await updateExamBankPolicyFn({
        data: {
          requireSignIn,
          password: nextPassword,
        },
      });
      await router.invalidate();
      setPassword("");
      setClearPassword(false);
      setNotice({
        tone: "success",
        message: clearPassword
          ? "Access settings saved. Shared password cleared."
          : "Access settings saved.",
      });
    } catch {
      setError("Could not save the exam bank access settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Lock className="h-7 w-7" />}
        title="Access settings"
        description="Control who can open the exam bank and manage the shared password."
        back={back}
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}
      {!canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with exam bank settings change permission to
          update these settings.
        </AdminNotice>
      ) : null}

      {canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Lock className="h-4 w-4" />}
            title="Exam bank access"
            description="Sign-in requirement and shared unlock password."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/exams" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save settings"}
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              <label className="flex items-start gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={requireSignIn}
                  onChange={(event) => setRequireSignIn(event.target.checked)}
                />
                <span>
                  Require sign-in
                  <span className="admin-help block">
                    Visitors must be signed in before they can open the exam bank.
                  </span>
                </span>
              </label>
              <div className="max-w-md space-y-3">
                <label className="admin-label" htmlFor="exam-bank-password">
                  {policy.hasPassword
                    ? "New shared password (leave blank to keep current)"
                    : "Shared password"}
                  <Input
                    id="exam-bank-password"
                    type="password"
                    autoComplete="new-password"
                    disabled={clearPassword}
                    value={password}
                    onChange={(event) => {
                      const value = event.target.value;
                      setPassword(value);
                      if (value !== "") setClearPassword(false);
                    }}
                  />
                </label>
                <p className="admin-help">
                  {policy.hasPassword
                    ? "A shared password is set. Enter a new one to replace it, leave blank to keep it, or clear it below."
                    : "No shared password is set. Enter one to require a password to open the exam bank."}
                </p>
                {policy.hasPassword ? (
                  <label className="flex items-start gap-2 text-sm text-stone-700">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setClearPassword(checked);
                        if (checked) setPassword("");
                      }}
                    />
                    <span>
                      Clear shared password
                      <span className="admin-help block">
                        Remove the current shared password so visitors no longer need it to unlock
                        the exam bank.
                      </span>
                    </span>
                  </label>
                ) : null}
              </div>
            </div>
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Lock className="h-4 w-4" />}
          title="Exam bank access"
          description="Sign-in requirement and shared unlock password."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">Require sign-in</dt>
              <dd className="text-sm text-stone-700">
                {policy.requireSignIn ? "Required" : "Not required"}
              </dd>
            </div>
            <div>
              <dt className="admin-label">Shared password</dt>
              <dd className="text-sm text-stone-700">{policy.hasPassword ? "Set" : "Not set"}</dd>
            </div>
          </dl>
        </AdminSection>
      )}
    </div>
  );
}
