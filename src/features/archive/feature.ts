import { defineFeature } from "@/features/manifest";

export const archiveFeature = defineFeature({
  key: "archive",
  publicRoutes: ["/archive/documents"],
  permissions: {
    "archive.collection.view": [
      "View archive collections",
      "View archive collections in the admin workbench.",
    ],
    "archive.collection.add": ["Add archive collections", "Create archive collections."],
    "archive.collection.change": [
      "Edit archive collections",
      "Edit archive collection titles, type, visibility, and publish state.",
    ],
    "archive.collection.delete": ["Delete archive collections", "Delete archive collections."],
    "archive.document.view": [
      "View archive documents",
      "View archive documents in the admin workbench.",
    ],
    "archive.document.add": [
      "Add archive documents",
      "Upload and attach documents to archive collections.",
    ],
    "archive.document.delete": [
      "Delete archive documents",
      "Delete documents from archive collections.",
    ],
  },
  adminApp: {
    group: "Content",
    to: "/admin/archive",
    label: { en: "Archive", sv: "Arkiv", fi: "Arkisto" },
    icon: "Archive",
    permissions: ["archive.collection.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/archive/documents/$slug"],
      require: ["archive.collection.view", ["archive.collection.change", "archive.document.add"]],
      to: "/admin/archive",
      idPath: ["collection", "id"],
      labels: {
        en: ["Edit collection", "Edit this archive collection in admin"],
        sv: ["Redigera samling", "Redigera den här arkivsamlingen i admin"],
        fi: ["Muokkaa kokoelmaa", "Muokkaa tätä arkistokokoelmaa hallinnassa"],
      },
    },
    {
      routeIds: ["/archive/", "/archive/documents/"],
      require: [
        "archive.collection.view",
        ["archive.collection.add", "archive.collection.change", "archive.document.add"],
      ],
      to: "/admin/archive",
      labels: {
        en: ["Manage archive", "Open Archive in admin"],
        sv: ["Hantera arkiv", "Öppna Arkiv i admin"],
        fi: ["Hallitse arkistoa", "Avaa Arkisto hallinnassa"],
      },
    },
  ],
});
