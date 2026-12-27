import { defineFeature } from "@/features/manifest";

export const pollsFeature = defineFeature({
  key: "polls",
  publicRoutes: ["/polls"],
  permissions: {
    "polls.poll.view": ["View polls", "View polls and results in the admin workbench."],
    "polls.poll.add": ["Add polls", "Create new polls."],
    "polls.poll.change": ["Edit polls", "Publish, close, and update polls."],
    "polls.poll.delete": ["Delete polls", "Delete polls."],
  },
  adminApp: {
    group: "Content",
    to: "/admin/polls",
    label: { en: "Polls", sv: "Omröstningar", fi: "Äänestykset" },
    icon: "BarChart3",
    permissions: ["polls.poll.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/polls/$pollId"],
      require: ["polls.poll.view", "polls.poll.change"],
      to: "/admin/polls",
      idPath: ["question", "id"],
      paramKey: "pollId",
      labels: {
        en: ["Edit poll", "Edit this poll in admin"],
        sv: ["Redigera omröstning", "Redigera den här omröstningen i admin"],
        fi: ["Muokkaa äänestystä", "Muokkaa tätä äänestystä hallinnassa"],
      },
    },
    {
      routeIds: ["/polls/"],
      require: ["polls.poll.view", ["polls.poll.add", "polls.poll.change"]],
      to: "/admin/polls",
      labels: {
        en: ["Manage polls", "Open Polls in admin"],
        sv: ["Hantera omröstningar", "Öppna Omröstningar i admin"],
        fi: ["Hallitse äänestyksiä", "Avaa Äänestykset hallinnassa"],
      },
    },
  ],
});
