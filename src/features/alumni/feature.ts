import { defineFeature } from "@/features/manifest";

export const alumniFeature = defineFeature({
  key: "alumni",
  publicRoutes: ["/alumni"],
  permissions: {
    "alumni.submission.view": ["View alumni submissions", "View alumni registry submissions."],
    "alumni.submission.change": ["Edit alumni submissions", "Edit alumni registry submissions."],
    "alumni.recipient.view": [
      "View alumni recipients",
      "View alumni notification email recipients.",
    ],
    "alumni.recipient.add": ["Add alumni recipients", "Add alumni notification email recipients."],
    "alumni.recipient.delete": [
      "Delete alumni recipients",
      "Delete alumni notification email recipients.",
    ],
  },
  adminApp: {
    group: "Community",
    to: "/admin/alumni",
    label: { en: "Alumni", sv: "Alumner", fi: "Alumnit" },
    icon: "GraduationCap",
    permissions: ["alumni.recipient.view", "alumni.submission.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/alumni/signup", "/alumni/update/", "/alumni/update/$token"],
      require: ["alumni.recipient.view", "alumni.recipient.add"],
      to: "/admin/alumni",
      labels: {
        en: ["Manage alumni", "Open Alumni in admin"],
        sv: ["Hantera alumner", "Öppna Alumner i admin"],
        fi: ["Hallitse alumneja", "Avaa Alumnit hallinnassa"],
      },
    },
    {
      routeIds: ["/alumni/signup", "/alumni/update/", "/alumni/update/$token"],
      require: ["alumni.submission.view", "alumni.submission.change"],
      to: "/admin/alumni/submissions",
      labels: {
        en: ["Manage alumni", "Open Alumni submissions in admin"],
        sv: ["Hantera alumner", "Öppna Alumninlämningar i admin"],
        fi: ["Hallitse alumneja", "Avaa Alumnivastaukset hallinnassa"],
      },
    },
  ],
});
