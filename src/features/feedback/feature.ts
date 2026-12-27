import { defineFeature } from "@/features/manifest";

export const feedbackFeature = defineFeature({
  key: "feedback",
  publicRoutes: ["/forms"],
  permissions: {
    "feedback.submission.view": [
      "View feedback submissions",
      "View feedback submissions in the admin workbench.",
    ],
    "feedback.settings.change": [
      "Manage feedback settings and recipients",
      "Edit feedback intro copy and recipient addresses.",
    ],
  },
  adminApp: {
    group: "Community",
    to: "/admin/feedback",
    label: { en: "Feedback", sv: "Feedback", fi: "Palaute" },
    icon: "MessageSquare",
    permissions: ["feedback.submission.view", "feedback.settings.change"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/forms"],
      require: ["feedback.settings.change"],
      to: "/admin/feedback/settings",
      labels: {
        en: ["Edit feedback form", "Edit feedback form settings in admin"],
        sv: ["Redigera feedback", "Redigera feedbackinställningar i admin"],
        fi: ["Muokkaa palautetta", "Muokkaa palauteasetuksia hallinnassa"],
      },
    },
  ],
});
