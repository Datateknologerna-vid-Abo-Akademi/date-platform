import { defineFeature } from "@/features/manifest";

export const bookingFeature = defineFeature({
  key: "booking",
  publicRoutes: ["/booking"],
  permissions: {
    "booking.room.view": ["View bookable rooms", "View bookable rooms in the admin workbench."],
    "booking.room.add": ["Add bookable rooms", "Create new bookable rooms."],
    "booking.room.change": ["Edit bookable rooms", "Edit bookable room configuration."],
    "booking.closure.view": ["View room closures", "View scheduled room closures."],
    "booking.closure.add": ["Add room closures", "Create room closure windows."],
    "booking.closure.delete": ["Delete room closures", "Remove scheduled room closures."],
    "booking.booking.view": [
      "View room bookings",
      "View all room bookings in the admin workbench.",
    ],
    "booking.booking.change": [
      "Manage room bookings",
      "Cancel or restore room bookings from the admin workbench.",
    ],
    "booking.settings.view": [
      "View booking settings",
      "View public instructions for obtaining the room booking code.",
    ],
    "booking.settings.change": [
      "Change booking settings",
      "Edit public instructions for obtaining the room booking code.",
    ],
  },
  adminApp: {
    group: "Workspace",
    to: "/admin/booking",
    label: { en: "Booking", sv: "Bokning", fi: "Tilavaraus" },
    icon: "CalendarDays",
    permissions: ["booking.room.view", "booking.closure.view", "booking.booking.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/booking/$roomId"],
      require: ["booking.room.view", "booking.room.change"],
      to: "/admin/booking",
      idPath: ["room", "id"],
      paramKey: "roomId",
      labels: {
        en: ["Edit room", "Edit this bookable room in admin"],
        sv: ["Redigera rum", "Redigera det här rummet i admin"],
        fi: ["Muokkaa tilaa", "Muokkaa tätä tilaa hallinnassa"],
      },
    },
    {
      routeIds: ["/booking/", "/booking/mine", "/booking/cancel"],
      require: [
        "booking.room.view",
        ["booking.room.add", "booking.room.change", "booking.closure.add"],
      ],
      to: "/admin/booking",
      labels: {
        en: ["Manage booking", "Open Booking in admin"],
        sv: ["Hantera bokning", "Öppna Bokning i admin"],
        fi: ["Hallitse tilavarausta", "Avaa Tilavaraus hallinnassa"],
      },
    },
    {
      routeIds: ["/booking/$roomId", "/booking/", "/booking/mine", "/booking/cancel"],
      require: ["booking.booking.view", "booking.booking.change"],
      to: "/admin/booking/bookings",
      labels: {
        en: ["Manage bookings", "Open Bookings in admin"],
        sv: ["Hantera bokningar", "Öppna Bokningar i admin"],
        fi: ["Hallitse varauksia", "Avaa Varaukset hallinnassa"],
      },
    },
  ],
});
