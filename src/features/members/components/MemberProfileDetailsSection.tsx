import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type getOwnMemberProfileFn,
  updateOwnMemberProfileFn,
} from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { getDisplayEmail } from "@/platform/email/placeholder";

export type MemberProfileData = NonNullable<Awaited<ReturnType<typeof getOwnMemberProfileFn>>>;

export function MemberProfileDetailsSection({
  profile,
  associationEmail,
  showFunctionaries,
  showExpenses,
  onSaved,
}: {
  profile: MemberProfileData;
  associationEmail: string;
  showFunctionaries: boolean;
  showExpenses: boolean;
  onSaved: () => Promise<void>;
}) {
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
      await onSaved();
      setSaved(true);
      setEditing(false);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  const displayEmail = getDisplayEmail(profile.email);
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
    <>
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
            {showFunctionaries ? (
              <Link to="/members/funktionar" className="member-profile__action">
                <span>{m.roles_title()}</span>
                <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
              </Link>
            ) : null}
            <Link to="/members/cert" className="member-profile__action">
              <span>{m.profile_membership_card()}</span>
              <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
            </Link>
            {showExpenses ? (
              <Link to="/expenses" className="member-profile__action">
                <span>{m.expenses_title()}</span>
                <ChevronRight className="member-profile__action-chevron" aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          <p className="member-profile__note">
            {m.profile_email_username_note()}{" "}
            <a href={`mailto:${associationEmail}`}>{associationEmail}</a>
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
    </>
  );
}
