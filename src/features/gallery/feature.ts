import { defineFeature } from "@/features/manifest";

export const galleryFeature = defineFeature({
  key: "gallery",
  publicRoutes: ["/gallery"],
  permissions: {
    "gallery.album.view": ["View gallery albums", "View gallery albums in the admin workbench."],
    "gallery.album.add": ["Add gallery albums", "Create new gallery albums."],
    "gallery.album.change": ["Edit gallery albums", "Edit gallery album details and cover photos."],
    "gallery.album.delete": [
      "Delete gallery albums",
      "Delete gallery albums and their photo records.",
    ],
    "gallery.photo.view": ["View gallery photos", "View gallery photos in the admin workbench."],
    "gallery.photo.add": ["Add gallery photos", "Upload and add photos to gallery albums."],
    "gallery.photo.change": ["Edit gallery photos", "Edit gallery photo captions and ordering."],
    "gallery.photo.delete": ["Delete gallery photos", "Delete photos from gallery albums."],
  },
  adminApp: {
    group: "Content",
    to: "/admin/gallery",
    label: { en: "Gallery", sv: "Galleri", fi: "Galleria" },
    icon: "Images",
    permissions: ["gallery.album.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/gallery/$slug"],
      require: [
        "gallery.album.view",
        ["gallery.album.change", "gallery.photo.add", "gallery.photo.change"],
      ],
      to: "/admin/gallery",
      idPath: ["album", "id"],
      labels: {
        en: ["Edit album", "Edit this gallery album in admin"],
        sv: ["Redigera album", "Redigera det här albumet i admin"],
        fi: ["Muokkaa albumia", "Muokkaa tätä albumia hallinnassa"],
      },
    },
    {
      routeIds: ["/gallery/", "/gallery/upload"],
      require: [
        "gallery.album.view",
        ["gallery.album.add", "gallery.album.change", "gallery.photo.add"],
      ],
      to: "/admin/gallery",
      labels: {
        en: ["Manage gallery", "Open Gallery in admin"],
        sv: ["Hantera galleri", "Öppna Galleri i admin"],
        fi: ["Hallitse galleriaa", "Avaa Galleria hallinnassa"],
      },
    },
  ],
});
