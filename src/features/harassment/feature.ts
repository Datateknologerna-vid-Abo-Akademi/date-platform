import { defineFeature } from "@/features/manifest";

export const harassmentFeature = defineFeature({
  key: "harassment",
  publicRoutes: ["/social/harassment"],
  permissions: {
    "harassment.report.view": ["View harassment reports", "View confidential harassment reports."],
    "harassment.report.change": [
      "Update harassment reports",
      "Update the status or handling notes of harassment reports.",
    ],
    "harassment.recipient.change": [
      "Manage harassment contact recipients",
      "Add, toggle, and remove confidential harassment notification recipients.",
    ],
  },
  adminApp: {
    group: "Community",
    to: "/admin/harassment",
    label: { en: "Harassment", sv: "Trakasserier", fi: "Häirintä" },
    icon: "ShieldAlert",
    permissions: ["harassment.report.view", "harassment.recipient.change"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/social/harassment"],
      require: ["harassment.recipient.change"],
      to: "/admin/harassment/recipients",
      labels: {
        en: ["Manage recipients", "Manage harassment recipients in admin"],
        sv: ["Hantera mottagare", "Hantera trakasseriombud i admin"],
        fi: ["Hallitse vastaanottajia", "Hallitse häirintävastaanottajia hallinnassa"],
      },
    },
    {
      routeIds: ["/social/harassment"],
      require: ["harassment.report.view", "harassment.report.change"],
      to: "/admin/harassment",
      labels: {
        en: ["Manage reports", "Open Harassment reports in admin"],
        sv: ["Hantera rapporter", "Öppna Trakasserirapporter i admin"],
        fi: ["Hallitse ilmoituksia", "Avaa Häirintäilmoitukset hallinnassa"],
      },
    },
  ],
});
