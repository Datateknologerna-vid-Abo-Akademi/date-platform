import { defineFeature } from "@/features/manifest";

export const billingFeature = defineFeature({
  key: "billing",
  permissions: {
    "billing.config.view": [
      "View event billing configs",
      "View event billing configurations and pricing.",
    ],
    "billing.config.add": [
      "Add event billing configs",
      "Create new event billing configurations and pricing tiers.",
    ],
    "billing.config.change": [
      "Change event billing configs",
      "Update existing event billing configurations and pricing tiers.",
    ],
    "billing.config.delete": [
      "Delete event billing configs",
      "Remove billing configuration from an event.",
    ],
    "billing.invoice.view": ["View event invoices", "View and export event billing invoices."],
  },
  adminApp: {
    group: "Finance",
    to: "/admin/billing",
    label: { en: "Billing", sv: "Fakturering", fi: "Laskutus" },
    icon: "FileSpreadsheet",
    permissions: ["billing.config.view", "billing.invoice.view"],
  },
});
