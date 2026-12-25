import { Users } from "lucide-react";
import {
  AdminFormLabel,
  AdminFormSection,
  AdminFormToggle,
} from "@/components/admin/admin-form-primitives";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Input } from "@/components/ui/input";
import type { EventEditFormState, EventFormUpdater } from "./EventFormPrimitives";

export function EventRegistrationSettingsSection({
  form,
  registrationTermsEnabled,
  onUpdate,
}: {
  form: EventEditFormState;
  registrationTermsEnabled: boolean;
  onUpdate: EventFormUpdater;
}) {
  return (
    <AdminFormSection
      tourId="event-registration-settings"
      icon={Users}
      title="Registration"
      description="Capacity, sign-up windows, cancelling, and participant options."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <AdminFormToggle
          label="Registration enabled"
          description="Show the sign-up form on the public page."
          checked={form.signUpEnabled}
          onChange={(value) => onUpdate("signUpEnabled", value)}
        />
        {registrationTermsEnabled ? (
          <AdminFormToggle
            label="Require registration terms"
            description="Participants must accept the event registration terms."
            checked={form.requireRegistrationTerms}
            onChange={(value) => onUpdate("requireRegistrationTerms", value)}
          />
        ) : null}
        <AdminFormToggle
          label="Members only content"
          description="Require a signed-in member to view the event page."
          checked={form.signUpMembersOnly}
          onChange={(value) => onUpdate("signUpMembersOnly", value)}
        />
        <AdminFormToggle
          label="Allow avec"
          description="Participants may bring one accompanying guest."
          checked={form.avecAllowed}
          onChange={(value) => onUpdate("avecAllowed", value)}
        />
        <AdminFormToggle
          label="Self-service cancelling"
          description="Participants can cancel their own registration."
          checked={form.signUpCancelling}
          onChange={(value) => onUpdate("signUpCancelling", value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminFormLabel text="Capacity" htmlFor="event-capacity" help="0 means unlimited.">
          <Input
            id="event-capacity"
            type="number"
            min={0}
            value={form.signUpMaxParticipants}
            onChange={(e) => onUpdate("signUpMaxParticipants", e.target.value)}
          />
        </AdminFormLabel>
        <AdminFormLabel text="Sign-up opens (members)" htmlFor="event-open-members">
          <DateTimePicker
            variant="admin"
            id="event-open-members"
            value={form.signUpOpenMembers}
            onChange={(value) => onUpdate("signUpOpenMembers", value)}
          />
        </AdminFormLabel>
        <AdminFormLabel text="Sign-up opens (others)" htmlFor="event-open-others">
          <DateTimePicker
            variant="admin"
            id="event-open-others"
            value={form.signUpOpenOthers}
            onChange={(value) => onUpdate("signUpOpenOthers", value)}
          />
        </AdminFormLabel>
        <AdminFormLabel text="Sign-up closes" htmlFor="event-deadline">
          <DateTimePicker
            variant="admin"
            id="event-deadline"
            value={form.signUpDeadline}
            onChange={(value) => onUpdate("signUpDeadline", value)}
          />
        </AdminFormLabel>
        <AdminFormLabel
          text="Cancelling closes"
          htmlFor="event-cancel-deadline"
          help="Empty follows the sign-up deadline."
        >
          <DateTimePicker
            variant="admin"
            id="event-cancel-deadline"
            value={form.signUpCancellingDeadline}
            onChange={(value) => onUpdate("signUpCancellingDeadline", value)}
          />
        </AdminFormLabel>
        <AdminFormLabel
          text="Passcode"
          htmlFor="event-passcode"
          help="Optional public-page password."
        >
          <Input
            id="event-passcode"
            value={form.passcode}
            onChange={(e) => onUpdate("passcode", e.target.value)}
          />
        </AdminFormLabel>
        <AdminFormToggle
          label="Captcha on sign-up"
          description="Require Turnstile for the registration form."
          checked={form.captchaRequired}
          onChange={(value) => onUpdate("captchaRequired", value)}
        />
      </div>
    </AdminFormSection>
  );
}
