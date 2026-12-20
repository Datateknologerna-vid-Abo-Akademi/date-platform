import { useRouter } from "@tanstack/react-router";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { createAdminMemberFn, type listMemberAdminOptionsFn } from "../server-fns";

type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;

export function CreateMemberPanel({
  membershipTypes,
  onCreated,
  onCancel,
  onError,
}: {
  membershipTypes: MemberAdminOptions["membershipTypes"];
  onCreated: (memberId: string) => void;
  onCancel: () => void;
  onError: (message: string | null) => void;
}) {
  const router = useRouter();
  const [allowMissingEmail, setAllowMissingEmail] = React.useState(false);
  const [createEmail, setCreateEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await createAdminMemberFn({
        data: {
          name: form.get("name"),
          email: allowMissingEmail ? "" : createEmail,
          allowMissingEmail,
          username: form.get("username"),
          password: form.get("password"),
          firstName: form.get("firstName") ?? "",
          lastName: form.get("lastName") ?? "",
          membershipTypeId: form.get("membershipTypeId") || null,
          isActive: form.get("isActive") === "on",
        },
      });
      if (!result.ok) {
        onError(
          result.code === "duplicate_email"
            ? "That email address is already in use."
            : result.code === "duplicate_username"
              ? "That username is already in use."
              : result.code === "missing_email"
                ? "An email address is required unless the no-email override is enabled."
                : "Please enter a valid non-placeholder email address.",
        );
        return;
      }
      setAllowMissingEmail(false);
      setCreateEmail("");
      onCreated(result.id);
      await router.invalidate().catch(() => undefined);
    } catch {
      onError("Could not create the member. Check the required fields and password length.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-section overflow-hidden">
      <div className="border-b border-[var(--border)] px-5 py-4">
        <h2 className="text-sm font-semibold text-stone-900">Create member account</h2>
        <p className="text-xs text-stone-500">
          The account can be activated immediately or left pending for review.
        </p>
      </div>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="admin-label" htmlFor="member-name">
            {translateAdminPhrase("Display name")}
            <Input id="member-name" name="name" required maxLength={200} />
          </label>
          <label className="admin-label" htmlFor="member-email">
            {translateAdminPhrase("Email")}
            <Input
              id="member-email"
              name="email"
              type="email"
              required={!allowMissingEmail}
              disabled={allowMissingEmail}
              value={allowMissingEmail ? "" : createEmail}
              placeholder={allowMissingEmail ? "Generated placeholder (@no-email.invalid)" : ""}
              onChange={(event) => setCreateEmail(event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="member-username">
            {translateAdminPhrase("Username")}
            <Input id="member-username" name="username" required minLength={2} maxLength={150} />
          </label>
          <label className="admin-label" htmlFor="member-password">
            Temporary password
            <Input id="member-password" name="password" type="password" required minLength={8} />
          </label>
          <label className="admin-label" htmlFor="member-first">
            First name
            <Input id="member-first" name="firstName" maxLength={120} />
          </label>
          <label className="admin-label" htmlFor="member-last">
            Last name
            <Input id="member-last" name="lastName" maxLength={120} />
          </label>
          <label className="admin-label" htmlFor="member-type">
            {translateAdminPhrase("Membership type")}
            <select id="member-type" name="membershipTypeId" className="admin-input">
              <option value="">No membership type</option>
              {membershipTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-5 flex items-center gap-2 text-sm text-stone-700">
            <input type="checkbox" name="isActive" defaultChecked />
            Activate immediately
          </label>
        </div>
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            allowMissingEmail
              ? "border-amber-300 bg-amber-50 text-amber-950"
              : "border-stone-200 bg-stone-50 text-stone-700"
          }`}
        >
          <label className="flex cursor-pointer items-center gap-2 font-medium">
            <input
              type="checkbox"
              name="allowMissingEmail"
              checked={allowMissingEmail}
              onChange={(event) => {
                const checked = event.target.checked;
                setAllowMissingEmail(checked);
                if (checked) setCreateEmail("");
              }}
            />
            Override: create this account without an email address
          </label>
          <p className="mt-1 text-stone-600">
            {allowMissingEmail
              ? "A non-routable placeholder address (@no-email.invalid) will be generated. Activation and password-reset emails will not be sent, and the member must sign in with their username."
              : "Only enable this case-by-case when helping a member who has no email address. You can add a real email later on the member detail page."}
          </p>
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? "Creating..." : "Create member"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAllowMissingEmail(false);
              setCreateEmail("");
              onCancel();
            }}
          >
            {translateAdminPhrase("Cancel")}
          </Button>
        </div>
      </form>
    </section>
  );
}
