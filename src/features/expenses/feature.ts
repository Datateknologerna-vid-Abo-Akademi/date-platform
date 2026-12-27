import { defineFeature } from "@/features/manifest";

export const expensesFeature = defineFeature({
  key: "expenses",
  publicRoutes: ["/expenses"],
  permissions: {
    "expenses.claim.view": ["View expense claims", "View submitted expense claims."],
    "expenses.claim.change": ["Edit expense claims", "Edit expense claim records."],
    "expenses.claim.review": ["Review expense claims", "Approve or reject expense claims."],
    "expenses.claim.sign": [
      "Sign expense claims",
      "Sign approved expense claims for reimbursement and mark them paid.",
    ],
    "expenses.claim.delete": [
      "Delete expense claims",
      "Delete expense claims and their stored receipt files.",
    ],
    "expenses.signature.view": [
      "View treasurer signatures",
      "View uploaded treasurer signature images used on expense claim PDFs.",
    ],
    "expenses.signature.change": [
      "Manage treasurer signatures",
      "Upload, resize, preview, activate, and delete unused treasurer signatures.",
    ],
  },
  adminApp: {
    group: "Finance",
    to: "/admin/expenses",
    label: { en: "Expenses", sv: "Utlägg", fi: "Kulukorvaukset" },
    icon: "Receipt",
    permissions: ["expenses.claim.view", "expenses.signature.view"],
  },
  publicAdminLinks: [
    {
      routeIds: ["/expenses/$claimId"],
      require: [["expenses.claim.change", "expenses.claim.review", "expenses.claim.sign"]],
      to: "/admin/expenses",
      idPath: ["claim", "id"],
      paramKey: "claimId",
      labels: {
        en: ["Review claim", "Review this expense claim in admin"],
        sv: ["Granska utlägg", "Granska det här utlägget i admin"],
        fi: ["Tarkista korvaus", "Tarkista tämä kulukorvaus hallinnassa"],
      },
    },
    {
      routeIds: ["/expenses/", "/expenses/new"],
      require: [["expenses.claim.change", "expenses.claim.review", "expenses.claim.sign"]],
      to: "/admin/expenses",
      labels: {
        en: ["Manage expenses", "Open Expenses in admin"],
        sv: ["Hantera utlägg", "Öppna Utlägg i admin"],
        fi: ["Hallitse kulukorvauksia", "Avaa Kulukorvaukset hallinnassa"],
      },
    },
  ],
});
