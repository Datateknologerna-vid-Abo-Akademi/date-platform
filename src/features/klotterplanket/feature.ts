import { defineFeature } from "@/features/manifest";

export const klotterplanketFeature = defineFeature({
  key: "klotterplanket",
  publicRoutes: ["/klotterplanket"],
  permissions: {
    "klotterplanket.post.view": [
      "View Klotterplanket moderation",
      "View Klotterplanket posts in the admin moderation workbench.",
    ],
    "klotterplanket.post.change": [
      "Edit Klotterplanket posts",
      "Edit Klotterplanket posts in moderation.",
    ],
    "klotterplanket.post.delete": ["Delete Klotterplanket posts", "Delete Klotterplanket posts."],
  },
  adminApp: {
    group: "Community",
    to: "/admin/klotterplanket",
    label: { en: "Klotterplanket", sv: "Klotterplanket", fi: "Klotterplanket" },
    icon: "StickyNote",
    permissions: ["klotterplanket.post.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/klotterplanket"],
      require: [
        "klotterplanket.post.view",
        ["klotterplanket.post.change", "klotterplanket.post.delete"],
      ],
      to: "/admin/klotterplanket",
      labels: {
        en: ["Moderate wall", "Moderate Klotterplanket in admin"],
        sv: ["Moderera planket", "Moderera Klotterplanket i admin"],
        fi: ["Moderoi seinää", "Moderoi Klotterplanketia hallinnassa"],
      },
    },
  ],
});
