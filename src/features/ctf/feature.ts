import { defineFeature } from "@/features/manifest";

export const ctfFeature = defineFeature({
  key: "ctf",
  publicRoutes: ["/ctf"],
  permissions: {
    "ctf.event.view": ["View CTF events", "View CTF events in the admin workbench."],
    "ctf.event.add": ["Add CTF events", "Create new CTF events."],
    "ctf.event.change": ["Edit CTF events", "Edit CTF events."],
    "ctf.flag.view": ["View CTF flags", "View CTF flags."],
    "ctf.flag.add": ["Add CTF flags", "Create CTF flags."],
    "ctf.flag.change": ["Edit CTF flags", "Edit CTF flags, clues, and solutions."],
    "ctf.flag.delete": ["Delete CTF flags", "Delete CTF flags."],
    "ctf.post_mortem.view": ["View CTF post-mortems", "View CTF post-mortem writeups."],
    "ctf.post_mortem.change": [
      "Edit CTF post-mortems",
      "Create and update CTF post-mortem writeups.",
    ],
    "ctf.post_mortem.delete": ["Delete CTF post-mortems", "Delete CTF post-mortem writeups."],
  },
  adminApp: {
    group: "Content",
    to: "/admin/ctf",
    label: { en: "CTF", sv: "CTF", fi: "CTF" },
    icon: "Flag",
    permissions: ["ctf.event.view", "ctf.post_mortem.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/ctf/$slug/", "/ctf/$slug/$flagSlug"],
      require: ["ctf.event.view", ["ctf.event.change", "ctf.flag.add", "ctf.flag.change"]],
      to: "/admin/ctf",
      idPath: ["ctf", "id"],
      labels: {
        en: ["Edit CTF", "Edit this CTF in admin"],
        sv: ["Redigera CTF", "Redigera den här CTF:en i admin"],
        fi: ["Muokkaa CTF:ää", "Muokkaa tätä CTF:ää hallinnassa"],
      },
    },
    {
      routeIds: ["/ctf/", "/ctf/post-mortem/", "/ctf/post-mortem/$slug"],
      require: [
        ["ctf.event.view", "ctf.post_mortem.view"],
        ["ctf.event.add", "ctf.event.change", "ctf.post_mortem.change"],
      ],
      to: "/admin/ctf",
      labels: {
        en: ["Manage CTF", "Open CTF in admin"],
        sv: ["Hantera CTF", "Öppna CTF i admin"],
        fi: ["Hallitse CTF:ää", "Avaa CTF hallinnassa"],
      },
    },
  ],
});
