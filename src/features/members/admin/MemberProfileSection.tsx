import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import type { listMemberAdminOptionsFn } from "../server-fns";

type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;

export type MemberDetailFormState = {
  name: string;
  email: string;
  allowMissingEmail: boolean;
  username: string;
  isActive: boolean;
  selectedGroupIds: string[];
  membershipTypeId: string;
  yearOfAdmission: string;
  archiveAccessEligible: boolean;
  firstName: string;
  lastName: string;
  phone: string;
  address: string;
  postalCode: string;
  city: string;
  country: string;
};

export function MemberProfileSection({
  memberEmail,
  memberHasPlaceholderEmail,
  isLifetimeScoped,
  githubAvailable,
  githubLinked,
  membershipTypes,
  form,
  onUpdate,
  onToggleAllowMissingEmail,
}: {
  memberEmail: string;
  memberHasPlaceholderEmail: boolean;
  isLifetimeScoped: boolean;
  githubAvailable: boolean;
  githubLinked: boolean;
  membershipTypes: MemberAdminOptions["membershipTypes"];
  form: MemberDetailFormState;
  onUpdate: <K extends keyof MemberDetailFormState>(
    key: K,
    value: MemberDetailFormState[K],
  ) => void;
  onToggleAllowMissingEmail: (checked: boolean) => void;
}) {
  return (
    <>
      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Identity</h2>
          <p className="text-xs text-stone-500">Name, login, and contact identity.</p>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="admin-label" htmlFor="admin-member-name">
            {translateAdminPhrase("Display name")}
            <Input
              id="admin-member-name"
              required
              value={form.name}
              onChange={(event) => onUpdate("name", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-username">
            {translateAdminPhrase("Username")}
            <Input
              id="admin-member-username"
              required
              value={form.username}
              onChange={(event) => onUpdate("username", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-email">
            {translateAdminPhrase("Email")}
            <Input
              id="admin-member-email"
              type="email"
              required={!form.allowMissingEmail}
              disabled={form.allowMissingEmail}
              value={form.allowMissingEmail ? "" : form.email}
              placeholder={form.allowMissingEmail ? "No email (placeholder address in use)" : ""}
              onChange={(event) => onUpdate("email", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-type">
            {translateAdminPhrase("Membership type")}
            <select
              id="admin-member-type"
              className="admin-input"
              value={form.membershipTypeId}
              disabled={isLifetimeScoped}
              onChange={(event) => onUpdate("membershipTypeId", event.target.value)}
            >
              <option value="">No membership type</option>
              {membershipTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-label" htmlFor="admin-member-year">
            Year of admission
            <Input
              id="admin-member-year"
              type="number"
              min={1900}
              max={3000}
              value={form.yearOfAdmission}
              onChange={(event) => onUpdate("yearOfAdmission", event.target.value)}
            />
          </label>
          <div
            className={`rounded-xl border px-4 py-3 text-xs sm:col-span-2 ${
              form.allowMissingEmail
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : "border-stone-200 bg-stone-50 text-stone-700"
            }`}
          >
            <label className="flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={form.allowMissingEmail}
                onChange={(event) => onToggleAllowMissingEmail(event.target.checked)}
              />
              Override: account has no email address
            </label>
            <p className="mt-1 text-stone-600">
              {form.allowMissingEmail ? (
                <>
                  Outbound activation and password-reset emails are blocked for this account.
                  {memberHasPlaceholderEmail ? (
                    <>
                      {" "}
                      Current placeholder: <code>{memberEmail}</code>. Uncheck this box and enter a
                      real address to restore email delivery.
                    </>
                  ) : (
                    " Saving will replace the current email with a non-routable @no-email.invalid placeholder."
                  )}
                </>
              ) : (
                "A real email address is required by default. Only enable this override for members who do not have an email address."
              )}
            </p>
          </div>
        </div>
      </section>

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Contact details</h2>
          <p className="text-xs text-stone-500">
            Profile name and contact information stored on the member record.
          </p>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="admin-label" htmlFor="admin-member-first-name">
            First name
            <Input
              id="admin-member-first-name"
              value={form.firstName}
              onChange={(event) => onUpdate("firstName", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-last-name">
            Last name
            <Input
              id="admin-member-last-name"
              value={form.lastName}
              onChange={(event) => onUpdate("lastName", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-phone">
            Phone
            <Input
              id="admin-member-phone"
              type="tel"
              value={form.phone}
              onChange={(event) => onUpdate("phone", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-address">
            {translateAdminPhrase("Address")}
            <Input
              id="admin-member-address"
              value={form.address}
              onChange={(event) => onUpdate("address", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-postal-code">
            Postal code
            <Input
              id="admin-member-postal-code"
              value={form.postalCode}
              onChange={(event) => onUpdate("postalCode", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-city">
            City
            <Input
              id="admin-member-city"
              value={form.city}
              onChange={(event) => onUpdate("city", event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-country">
            Country
            <Input
              id="admin-member-country"
              value={form.country}
              onChange={(event) => onUpdate("country", event.target.value)}
            />
          </label>
          {githubAvailable || githubLinked ? (
            <label className="admin-label" htmlFor="admin-member-github">
              GitHub
              <Input
                id="admin-member-github"
                readOnly
                value={githubLinked ? "Linked account" : "Not linked"}
              />
              <span className="mt-1 block text-xs font-normal text-stone-500">
                GitHub is a sign-in provider. Only the linked account is stored, not a GitHub
                username, so it cannot be edited here.
              </span>
            </label>
          ) : null}
        </div>
      </section>
    </>
  );
}
