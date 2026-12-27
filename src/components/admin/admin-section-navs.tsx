import { AdminSubNav } from "@/components/admin/admin-chrome";

export function AlumniSectionNav({
  active,
  canViewRecipients,
  canViewSubmissions,
}: {
  active: "recipients" | "submissions";
  canViewRecipients: boolean;
  canViewSubmissions: boolean;
}) {
  return (
    <AdminSubNav
      label="Alumni sections"
      active={active}
      items={[
        { key: "recipients", to: "/admin/alumni", label: "Mailing list", show: canViewRecipients },
        {
          key: "submissions",
          to: "/admin/alumni/submissions",
          label: "Submissions",
          show: canViewSubmissions,
        },
      ]}
    />
  );
}

export type AttendanceSectionKey = "events" | "polls" | "guests";

export function AttendanceSectionNav({
  active,
  canViewEvents,
  canViewPolls,
  canViewGuests,
}: {
  active: AttendanceSectionKey;
  canViewEvents: boolean;
  canViewPolls: boolean;
  canViewGuests: boolean;
}) {
  return (
    <AdminSubNav
      label="Attendance sections"
      active={active}
      items={[
        { key: "events", to: "/admin/attendance", label: "Events", show: canViewEvents },
        { key: "polls", to: "/admin/attendance/polls", label: "Poll links", show: canViewPolls },
        { key: "guests", to: "/admin/attendance/guests", label: "Guests", show: canViewGuests },
      ]}
    />
  );
}

export type BookingSection = "rooms" | "bookings" | "closures" | "settings";

export function BookingSectionNav({
  active,
  canViewRooms,
  canViewBookings,
  canViewClosures = false,
  canViewSettings,
}: {
  active: BookingSection;
  canViewRooms: boolean;
  canViewBookings: boolean;
  canViewClosures?: boolean;
  canViewSettings: boolean;
}) {
  return (
    <AdminSubNav
      label="Booking sections"
      active={active}
      items={[
        { key: "rooms", to: "/admin/booking", label: "Rooms", show: canViewRooms },
        {
          key: "bookings",
          to: "/admin/booking/bookings",
          label: "Bookings",
          show: canViewBookings,
        },
        {
          key: "closures",
          to: "/admin/booking/closures",
          label: "Closures",
          show: canViewClosures,
        },
        {
          key: "settings",
          to: "/admin/booking/settings",
          label: "Settings",
          show: canViewSettings,
        },
      ]}
    />
  );
}

export function FeedbackSectionNav({
  active,
  canViewSubmissions,
  canViewSettings,
}: {
  active: "submissions" | "settings";
  canViewSubmissions: boolean;
  canViewSettings: boolean;
}) {
  return (
    <AdminSubNav
      label="Feedback sections"
      active={active}
      items={[
        {
          key: "submissions",
          to: "/admin/feedback",
          label: "Submissions",
          show: canViewSubmissions,
        },
        {
          key: "settings",
          to: "/admin/feedback/settings",
          label: "Settings",
          show: canViewSettings,
        },
      ]}
    />
  );
}

export type FunctionariesSection = "roles" | "assignments" | "history";

export function FunctionariesSectionNav({
  active,
  canViewRoles,
  canViewAssignments,
}: {
  active: FunctionariesSection;
  canViewRoles: boolean;
  canViewAssignments: boolean;
}) {
  return (
    <AdminSubNav
      label="Functionaries sections"
      active={active}
      items={[
        { key: "roles", to: "/admin/functionaries", label: "Roles", show: canViewRoles },
        {
          key: "assignments",
          to: "/admin/functionaries/assignments",
          label: "Assignments",
          show: canViewAssignments,
        },
        {
          key: "history",
          to: "/admin/functionaries/history",
          label: "History",
          show: canViewAssignments,
        },
      ]}
    />
  );
}

export function HarassmentSectionNav({
  active,
  canViewReports,
  canManageRecipients,
}: {
  active: "reports" | "recipients";
  canViewReports: boolean;
  canManageRecipients: boolean;
}) {
  return (
    <AdminSubNav
      label="Harassment sections"
      active={active}
      items={[
        { key: "reports", to: "/admin/harassment", label: "Reports", show: canViewReports },
        {
          key: "recipients",
          to: "/admin/harassment/recipients",
          label: "Recipients",
          show: canManageRecipients,
        },
      ]}
    />
  );
}
