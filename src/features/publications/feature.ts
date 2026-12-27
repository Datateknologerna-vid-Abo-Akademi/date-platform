import { defineFeature } from "@/features/manifest";

export const publicationsFeature = defineFeature({
  key: "publications",
  publicRoutes: ["/publications"],
  permissions: {
    "publications.collection.view": [
      "View publication collections",
      "View publication collections in the admin workbench.",
    ],
    "publications.collection.add": [
      "Add publication collections",
      "Create new publication collections.",
    ],
    "publications.collection.change": [
      "Edit publication collections",
      "Edit publication collections, access modes, and passwords.",
    ],
    "publications.collection.delete": [
      "Delete publication collections",
      "Delete publication collections.",
    ],
    "publications.file.view": [
      "View publication issues",
      "View publication issues inside collections.",
    ],
    "publications.file.add": [
      "Add publication issues",
      "Add PDF issues or links to publication collections.",
    ],
    "publications.file.change": [
      "Change publication issues",
      "Edit publication issues inside collections.",
    ],
    "publications.file.delete": [
      "Delete publication issues",
      "Delete publication issues from collections.",
    ],
  },
  adminApp: {
    group: "Content",
    to: "/admin/publications",
    label: { en: "Publications", sv: "Publikationer", fi: "Julkaisut" },
    icon: "BookOpen",
    permissions: ["publications.collection.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/publications/$slug"],
      require: [
        "publications.collection.view",
        ["publications.collection.change", "publications.file.add", "publications.file.change"],
      ],
      to: "/admin/publications",
      idPath: ["detail", "collection", "id"],
      labels: {
        en: ["Edit publication", "Edit this publication collection in admin"],
        sv: ["Redigera publikation", "Redigera den här publikationen i admin"],
        fi: ["Muokkaa julkaisua", "Muokkaa tätä julkaisua hallinnassa"],
      },
    },
    {
      routeIds: ["/publications/"],
      require: [
        "publications.collection.view",
        ["publications.collection.add", "publications.collection.change", "publications.file.add"],
      ],
      to: "/admin/publications",
      labels: {
        en: ["Manage publications", "Open Publications in admin"],
        sv: ["Hantera publikationer", "Öppna Publikationer i admin"],
        fi: ["Hallitse julkaisuja", "Avaa Julkaisut hallinnassa"],
      },
    },
  ],
});
