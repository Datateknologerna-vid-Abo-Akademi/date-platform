import { defineFeature } from "@/features/manifest";

export const luciaFeature = defineFeature({
  key: "lucia",
  publicRoutes: ["/lucia"],
  permissions: {
    "lucia.candidate.view": ["View Lucia candidates", "View Lucia candidates in admin."],
    "lucia.candidate.change": [
      "Manage Lucia candidates",
      "Create, edit, publish, and delete Lucia candidates.",
    ],
  },
  adminApp: {
    group: "Community",
    to: "/admin/lucia",
    label: { en: "Lucia", sv: "Lucia", fi: "Lucia" },
    icon: "Sparkles",
    permissions: ["lucia.candidate.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/lucia/$slug"],
      require: ["lucia.candidate.view", "lucia.candidate.change"],
      to: "/admin/lucia",
      idPath: ["candidate", "id"],
      labels: {
        en: ["Edit candidate", "Edit this Lucia candidate in admin"],
        sv: ["Redigera kandidat", "Redigera den här Luciakandidaten i admin"],
        fi: ["Muokkaa ehdokasta", "Muokkaa tätä Lucia-ehdokasta hallinnassa"],
      },
    },
    {
      routeIds: ["/lucia/", "/lucia/candidates"],
      require: ["lucia.candidate.view", "lucia.candidate.change"],
      to: "/admin/lucia",
      labels: {
        en: ["Manage Lucia", "Open Lucia in admin"],
        sv: ["Hantera Lucia", "Öppna Lucia i admin"],
        fi: ["Hallitse Luciaa", "Avaa Lucia hallinnassa"],
      },
    },
  ],
});
