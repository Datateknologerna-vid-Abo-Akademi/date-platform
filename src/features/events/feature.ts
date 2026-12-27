import { defineFeature } from "@/features/manifest";

export const eventsFeature = defineFeature({
  key: "events",
  publicRoutes: ["/events"],
  permissions: {
    "events.event.view": ["View events", "View events in the admin workbench."],
    "events.event.add": ["Add events", "Create new events."],
    "events.event.change": ["Edit events", "Edit existing events and their settings."],
    "events.event.publish": ["Publish events", "Publish and unpublish events."],
    "events.event.delete": ["Delete events", "Permanently delete events and their registrations."],
    "events.registration.view": [
      "View event registrations",
      "View event registration fields and attendee lists.",
    ],
    "events.registration.add": [
      "Add event registration fields",
      "Add registration fields and attendees to events.",
    ],
    "events.registration.delete": [
      "Delete event registration fields",
      "Delete registration fields and attendees from events.",
    ],
  },
  adminApp: {
    group: "Workspace",
    to: "/admin/events",
    label: { en: "Events", sv: "Evenemang", fi: "Tapahtumat" },
    icon: "Calendar",
    permissions: ["events.event.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/events/$slug/", "/events/$slug/change/", "/events/$slug/change/$token"],
      require: ["events.event.view", ["events.event.change", "events.event.publish"]],
      to: "/admin/events",
      idPath: ["event", "id"],
      labels: {
        en: ["Edit event", "Edit this event in admin"],
        sv: ["Redigera evenemang", "Redigera det här evenemanget i admin"],
        fi: ["Muokkaa tapahtumaa", "Muokkaa tätä tapahtumaa hallinnassa"],
      },
    },
    {
      routeIds: ["/events/"],
      require: [
        "events.event.view",
        ["events.event.add", "events.event.change", "events.event.publish"],
      ],
      to: "/admin/events",
      labels: {
        en: ["Manage events", "Open Events in admin"],
        sv: ["Hantera evenemang", "Öppna Evenemang i admin"],
        fi: ["Hallitse tapahtumia", "Avaa Tapahtumat hallinnassa"],
      },
    },
  ],
});
