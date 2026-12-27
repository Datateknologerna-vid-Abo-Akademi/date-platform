import { defineFeature } from "@/features/manifest";

export const attendanceFeature = defineFeature({
  key: "attendance",
  publicRoutes: ["/attendance"],
  permissions: {
    "attendance.event.view": [
      "View attendance overview",
      "View live attendance overviews and export attendance CSV reports.",
    ],
    "attendance.event.add": ["Add attendance events", "Create new attendance check-in events."],
    "attendance.event.change": [
      "Edit attendance events",
      "Edit attendance event configuration and guest settings.",
    ],
    "attendance.event.delete": ["Delete attendance events", "Delete attendance check-in events."],
    "attendance.non_member.view": [
      "View attendance non-members",
      "View guest non-member records used for meeting check-in.",
    ],
    "attendance.non_member.delete": [
      "Delete attendance non-members",
      "Remove guest non-member attendance records.",
    ],
    "attendance.change.change": [
      "Correct attendance entries",
      "Correct member check-in and check-out timestamps and states.",
    ],
    "attendance.change.delete": [
      "Delete attendance entries",
      "Delete erroneous attendance log entries.",
    ],
    "attendance.poll.view": ["View attendance polls", "View polls linked to attendance events."],
    "attendance.poll.add": ["Add attendance polls", "Create polls linked to attendance events."],
    "attendance.poll.change": ["Edit attendance polls", "Edit polls linked to attendance events."],
    "attendance.poll.delete": [
      "Delete attendance polls",
      "Delete polls linked to attendance events.",
    ],
  },
  adminApp: {
    group: "Workspace",
    to: "/admin/attendance",
    label: { en: "Attendance", sv: "Närvaro", fi: "Läsnäolo" },
    icon: "ClipboardCheck",
    permissions: ["attendance.event.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/attendance/$slug/", "/attendance/$slug/overview"],
      require: ["attendance.event.view", ["attendance.event.change", "attendance.change.change"]],
      to: "/admin/attendance",
      idPath: ["event", "id"],
      labels: {
        en: ["Manage attendance", "Manage this attendance event in admin"],
        sv: ["Hantera närvaro", "Hantera den här närvarohändelsen i admin"],
        fi: ["Hallitse läsnäoloa", "Hallitse tätä läsnäolotapahtumaa hallinnassa"],
      },
    },
    {
      routeIds: ["/attendance/"],
      require: ["attendance.event.view", ["attendance.event.add", "attendance.event.change"]],
      to: "/admin/attendance",
      labels: {
        en: ["Manage attendance", "Open Attendance in admin"],
        sv: ["Hantera närvaro", "Öppna Närvaro i admin"],
        fi: ["Hallitse läsnäoloa", "Avaa Läsnäolo hallinnassa"],
      },
    },
  ],
});
