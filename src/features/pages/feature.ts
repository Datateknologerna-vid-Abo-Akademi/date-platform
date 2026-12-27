import { defineFeature } from "@/features/manifest";

export const newsFeature = defineFeature({
  key: "news",
  publicRoutes: ["/news"],
  permissions: {
    "news.post.view": ["View news posts", "View news posts in the admin workbench."],
    "news.post.add": ["Add news posts", "Create news posts."],
    "news.post.change": ["Edit news posts", "Edit news posts."],
    "news.post.publish": ["Publish news posts", "Publish and unpublish news posts."],
    "news.post.delete": ["Delete news posts", "Permanently delete news posts."],
    "news.category.view": ["View news categories", "View news categories."],
    "news.category.add": ["Add news categories", "Create news categories."],
    "news.category.change": ["Edit news categories", "Edit news categories."],
    "news.category.delete": ["Delete news categories", "Delete news categories."],
  },
  adminApp: {
    group: "Content",
    to: "/admin/news",
    label: { en: "News", sv: "Nyheter", fi: "Uutiset" },
    icon: "Newspaper",
    permissions: ["news.post.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/news/$slug"],
      require: ["news.post.view", ["news.post.change", "news.post.publish"]],
      to: "/admin/news",
      idPath: ["id"],
      labels: {
        en: ["Edit post", "Edit this news post in admin"],
        sv: ["Redigera inlägg", "Redigera det här nyhetsinlägget i admin"],
        fi: ["Muokkaa uutista", "Muokkaa tätä uutista hallinnassa"],
      },
    },
    {
      routeIds: ["/news/", "/news/author/$author"],
      require: ["news.post.view", ["news.post.add", "news.post.change", "news.post.publish"]],
      to: "/admin/news",
      labels: {
        en: ["Manage news", "Open News in admin"],
        sv: ["Hantera nyheter", "Öppna Nyheter i admin"],
        fi: ["Hallitse uutisia", "Avaa Uutiset hallinnassa"],
      },
    },
  ],
});

export const pagesFeature = defineFeature({
  key: "pages",
  publicRoutes: ["/pages"],
  permissionPrefixes: ["pages.page."],
  permissions: {
    "pages.page.view": ["View static pages", "View static pages in the admin workbench."],
    "pages.page.add": ["Add static pages", "Create static pages."],
    "pages.page.change": ["Edit static pages", "Edit and publish static pages."],
    "pages.page.delete": ["Delete static pages", "Permanently delete static pages."],
  },
  adminApp: {
    group: "Content",
    to: "/admin/pages",
    label: { en: "Pages", sv: "Sidor", fi: "Sivut" },
    icon: "FileText",
    permissions: ["pages.page.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/pages/$slug"],
      require: ["pages.page.view", "pages.page.change"],
      to: "/admin/pages",
      idPath: ["id"],
      labels: {
        en: ["Edit page", "Edit this page in admin"],
        sv: ["Redigera sida", "Redigera den här sidan i admin"],
        fi: ["Muokkaa sivua", "Muokkaa tätä sivua hallinnassa"],
      },
    },
  ],
});

export const navigationFeature = defineFeature({
  key: "navigation",
  permissionPrefixes: ["pages.navigation."],
  permissions: {
    "pages.navigation.view": ["View navigation", "View site navigation items."],
    "pages.navigation.add": ["Add navigation items", "Create site navigation items."],
    "pages.navigation.change": ["Edit navigation items", "Edit and reorder site navigation items."],
    "pages.navigation.delete": ["Delete navigation items", "Delete site navigation items."],
  },
  adminApp: {
    group: "Content",
    to: "/admin/navigation",
    label: { en: "Navigation", sv: "Navigering", fi: "Navigaatio" },
    icon: "Menu",
    permissions: ["pages.navigation.view"],
  },
});

export const adsFeature = defineFeature({
  key: "ads",
  permissions: {
    "ads.banner.view": ["View sponsor banners", "View sponsor banners in the admin workbench."],
    "ads.banner.change": [
      "Manage sponsor banners",
      "Create, edit, reorder, and delete sponsor banners.",
    ],
  },
  adminApp: {
    group: "Content",
    to: "/admin/ads",
    label: { en: "Sponsors", sv: "Sponsorer", fi: "Sponsorit" },
    icon: "Megaphone",
    navAliases: ["Ad banners"],
    permissions: ["ads.banner.view"],
  },
});

export const instagramFeature = defineFeature({
  key: "instagram",
  permissions: {
    "instagram.embed.view": [
      "View Instagram embeds",
      "View Instagram post embeds in the admin workbench.",
    ],
    "instagram.embed.change": [
      "Manage Instagram embeds",
      "Create, edit, and delete Instagram post embeds.",
    ],
  },
  adminApp: {
    group: "Content",
    to: "/admin/instagram",
    label: { en: "Instagram", sv: "Instagram", fi: "Instagram" },
    icon: "Camera",
    permissions: ["instagram.embed.view"],
  },
});
