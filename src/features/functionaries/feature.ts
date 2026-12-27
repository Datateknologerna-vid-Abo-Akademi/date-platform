import { defineFeature } from "@/features/manifest";

export const functionariesFeature = defineFeature({
  key: "functionaries",
  publicRoutes: ["/members/functionaries", "/members/funktionar"],
  permissions: {
    "functionaries.role.view": [
      "View functionary roles",
      "View board, tutor, and committee functionary roles.",
    ],
    "functionaries.role.add": ["Add functionary roles", "Create new functionary roles."],
    "functionaries.role.change": [
      "Edit functionary roles",
      "Edit functionary role titles, board/tutor flags, and sort order.",
    ],
    "functionaries.role.delete": ["Delete functionary roles", "Delete functionary roles."],
    "functionaries.assignment.view": [
      "View functionary assignments",
      "View yearly functionary assignments and member history.",
    ],
    "functionaries.assignment.add": [
      "Add functionary assignments",
      "Assign members or officers to functionary roles for a year.",
    ],
    "functionaries.assignment.delete": [
      "Delete functionary assignments",
      "Remove functionary assignments.",
    ],
  },
  adminApp: {
    group: "Community",
    to: "/admin/functionaries",
    label: { en: "Functionaries", sv: "Funktionärer", fi: "Toimihenkilöt" },
    icon: "Award",
    permissions: ["functionaries.role.view", "functionaries.assignment.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/members/functionaries", "/members/funktionar"],
      require: ["functionaries.role.view", ["functionaries.role.add", "functionaries.role.change"]],
      to: "/admin/functionaries",
      labels: {
        en: ["Manage functionaries", "Open Functionaries in admin"],
        sv: ["Hantera funktionärer", "Öppna Funktionärer i admin"],
        fi: ["Hallitse toimihenkilöitä", "Avaa Toimihenkilöt hallinnassa"],
      },
    },
    {
      routeIds: ["/members/functionaries", "/members/funktionar"],
      require: ["functionaries.assignment.view", "functionaries.assignment.add"],
      to: "/admin/functionaries/assignments",
      labels: {
        en: ["Manage assignments", "Open Functionary assignments in admin"],
        sv: ["Hantera uppdrag", "Öppna Funktionärsuppdrag i admin"],
        fi: ["Hallitse tehtäviä", "Avaa Toimihenkilötehtävät hallinnassa"],
      },
    },
  ],
});
