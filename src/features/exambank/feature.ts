import { defineFeature } from "@/features/manifest";

export const exambankFeature = defineFeature({
  key: "exambank",
  publicRoutes: ["/archive/exams"],
  permissions: {
    "exambank.archive.view": ["View exam archives", "View exam bank course archives."],
    "exambank.archive.add": ["Add exam archives", "Create exam bank course archives."],
    "exambank.archive.change": ["Edit exam archives", "Edit exam bank course archives."],
    "exambank.archive.delete": ["Delete exam archives", "Delete exam bank course archives."],
    "exambank.file.view": ["View exam files", "View files inside exam bank archives."],
    "exambank.file.add": ["Add exam files", "Upload and attach exam files."],
    "exambank.file.delete": ["Delete exam files", "Delete exam files from archives."],
    "exambank.settings.view": [
      "View exam bank settings",
      "View exam bank sign-in and password policy.",
    ],
    "exambank.settings.change": [
      "Edit exam bank settings",
      "Change exam bank sign-in and password policy.",
    ],
  },
  adminApp: {
    group: "Content",
    to: "/admin/exams",
    label: { en: "Exam bank", sv: "Tentbank", fi: "Tenttipankki" },
    icon: "FileText",
    permissions: ["exambank.archive.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/archive/exams/$slug", "/archive/exams/upload/$slug"],
      require: ["exambank.archive.view", ["exambank.archive.change", "exambank.file.add"]],
      to: "/admin/exams",
      idPath: ["archive", "id"],
      labels: {
        en: ["Edit exam archive", "Edit this exam archive in admin"],
        sv: ["Redigera tentarkiv", "Redigera det här tentarkivet i admin"],
        fi: ["Muokkaa tenttiarkistoa", "Muokkaa tätä tenttiarkistoa hallinnassa"],
      },
    },
    {
      routeIds: ["/archive/exams/", "/archive/exams/archive-upload"],
      require: [
        "exambank.archive.view",
        [
          "exambank.archive.add",
          "exambank.archive.change",
          "exambank.file.add",
          "exambank.settings.change",
        ],
      ],
      to: "/admin/exams",
      labels: {
        en: ["Manage exam bank", "Open Exam bank in admin"],
        sv: ["Hantera tentbank", "Öppna Tentbank i admin"],
        fi: ["Hallitse tenttipankkia", "Avaa Tenttipankki hallinnassa"],
      },
    },
  ],
});
