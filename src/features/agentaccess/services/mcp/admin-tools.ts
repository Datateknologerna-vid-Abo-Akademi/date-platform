import { asc, desc, eq, like, or } from "drizzle-orm";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { setMemberActiveStatus } from "@/features/members/service";
import { user as authUsers } from "@/platform/auth/schema";
import { getAssociationConfig } from "@/platform/env";
import {
  canActorAccessMemberByScope,
  getRestrictedMembershipTypeName,
  isLifetimeScopedActor,
} from "@/platform/permissions";
import {
  assertActorDominatesTargetMember,
  PermissionGuardError,
} from "@/platform/permissions/service";
import {
  serializeBillingInvoiceForAgent,
  serializeExpenseClaimForAgent,
  serializeMemberForAgent,
} from "../../policy";
import {
  type AgentHandleMappingEntry,
  paginateRows,
  recordAgentHandleMappings,
  resolveAgentHandleForToken,
} from "../shared";
import {
  combineWhere,
  createHandleGetHandler,
  createTableGetHandler,
  createTableListHandler,
  denyResult,
  failResult,
  type McpToolContext,
  type McpToolHandler,
  type McpToolOutcome,
  okResult,
  strArg,
} from "./context";

const EXPENSE_CLAIM_SELECT = {
  id: expenseClaims.id,
  submittedById: expenseClaims.submittedById,
  amountCents: expenseClaims.amountCents,
  paymentMethod: expenseClaims.paymentMethod,
  status: expenseClaims.status,
  signedAt: expenseClaims.treasurerSignatureDate,
  paidAt: expenseClaims.paidAt,
  createdAt: expenseClaims.createdAt,
};

const BILLING_CONFIG_SELECT = {
  id: eventBillingConfigurations.id,
  eventId: eventBillingConfigurations.eventId,
  integrationType: eventBillingConfigurations.integrationType,
  dueDate: eventBillingConfigurations.dueDate,
  basePriceCents: eventBillingConfigurations.basePriceCents,
  priceSelector: eventBillingConfigurations.priceSelector,
  currency: eventBillingConfigurations.currency,
  createdAt: eventBillingConfigurations.createdAt,
};

const MEMBER_SELECT = {
  id: authUsers.id,
  isActive: authUsers.isActive,
  isSuperuser: authUsers.isSuperuser,
  membershipTypeName: membershipTypes.name,
  yearOfAdmission: memberProfiles.yearOfAdmission,
  archiveAccessEligible: memberProfiles.archiveAccessEligible,
};

function serializeBillingConfig(row: {
  id: string;
  eventId: string;
  integrationType: string;
  dueDate: Date;
  basePriceCents: number;
  priceSelector: string | null;
  currency: string;
  createdAt: Date;
}) {
  return {
    id: row.id,
    event_id: row.eventId,
    integration_type: row.integrationType,
    due_date: row.dueDate.toISOString(),
    base_price_cents: row.basePriceCents,
    price_selector: row.priceSelector,
    currency: row.currency,
    created_at: row.createdAt.toISOString(),
  };
}

async function resolveScopedMemberByHandle({ db, resolved, args }: McpToolContext) {
  const handle = strArg(args, "handle");
  if (!handle.startsWith("m_")) {
    return { ok: false as const, error: failResult("Missing or invalid member handle") };
  }
  const targetId = await resolveAgentHandleForToken(
    db,
    resolved.tokenId,
    handle,
    "members",
    "member",
  );
  if (!targetId) return { ok: false as const, error: failResult("Member not found") };
  const [member] = await db
    .select(MEMBER_SELECT)
    .from(authUsers)
    .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(eq(authUsers.id, targetId))
    .limit(1);
  if (!member) return { ok: false as const, error: failResult("Member not found") };
  return { ok: true as const, handle, member };
}

async function setMemberActiveViaHandle(
  ctx: McpToolContext,
  nextActive: boolean,
): Promise<McpToolOutcome> {
  const found = await resolveScopedMemberByHandle(ctx);
  if (!found.ok) return found.error;
  const { handle, member } = found;
  if (!nextActive && member.id === ctx.resolved.userId) {
    return denyResult("Cannot deactivate your own account");
  }
  const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(ctx.env));
  if (!canActorAccessMemberByScope(ctx.resolved.actor, member.membershipTypeName, restrictedType)) {
    return denyResult("Member is outside your permission scope");
  }
  if (member.isSuperuser && !ctx.resolved.actor.isSuperuser) {
    return denyResult("Only superusers may modify superuser accounts");
  }
  try {
    await assertActorDominatesTargetMember(ctx.env, ctx.resolved.actor, member.id);
    await setMemberActiveStatus(ctx.env, member.id, nextActive);
  } catch (err) {
    if (err instanceof PermissionGuardError) return denyResult(err.message);
    throw err;
  }
  return okResult(
    nextActive
      ? { activated: true, handle, is_active: true }
      : { deactivated: true, handle, is_active: false },
  );
}

export const adminToolHandlers: Record<string, McpToolHandler> = {
  expenses_claim_list: createTableListHandler({
    table: expenseClaims,
    select: EXPENSE_CLAIM_SELECT,
    searchCols: [expenseClaims.status, expenseClaims.paymentMethod],
    orderBy: [desc(expenseClaims.createdAt), asc(expenseClaims.id)],
    mapRow: (claim, { resolved }) => serializeExpenseClaimForAgent(claim, resolved.handleKey),
    afterMap: async (pageRows, items, { env, resolved }) => {
      await recordAgentHandleMappings(
        env,
        resolved,
        pageRows.flatMap((row, index) => {
          const item = items[index];
          const entries: AgentHandleMappingEntry[] = [];
          if (item?.handle) {
            entries.push({
              handle: item.handle,
              appLabel: "expenses",
              modelName: "claim",
              targetId: row.id,
            });
          }
          if (item?.submitter_handle && row.submittedById) {
            entries.push({
              handle: item.submitter_handle,
              appLabel: "members",
              modelName: "member",
              targetId: row.submittedById,
            });
          }
          return entries;
        }),
      );
    },
  }),

  expenses_claim_get: createHandleGetHandler({
    table: expenseClaims,
    select: EXPENSE_CLAIM_SELECT,
    idCol: expenseClaims.id,
    appLabel: "expenses",
    modelName: "claim",
    missingMessage: "Missing expense claim handle",
    notFoundMessage: "Expense claim not found",
    serialize: (row, { resolved }) => serializeExpenseClaimForAgent(row, resolved.handleKey),
    extraHandles: (row, item) =>
      item.submitter_handle && row.submittedById
        ? [
            {
              handle: item.submitter_handle,
              appLabel: "members",
              modelName: "member",
              targetId: row.submittedById,
            },
          ]
        : [],
  }),

  members_member_list: async ({ env, db, resolved, limit, offset, search, searchPattern }) => {
    const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(env));
    const numericYear = /^\d{4}$/.test(search) ? Number.parseInt(search, 10) : null;
    const rows = await db
      .select(MEMBER_SELECT)
      .from(authUsers)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(
        combineWhere(
          isLifetimeScopedActor(resolved.actor)
            ? eq(membershipTypes.name, restrictedType)
            : undefined,
          searchPattern
            ? numericYear !== null
              ? or(
                  like(membershipTypes.name, searchPattern),
                  eq(memberProfiles.yearOfAdmission, numericYear),
                )
              : like(membershipTypes.name, searchPattern)
            : undefined,
        ),
      )
      .orderBy(desc(authUsers.createdAt), asc(authUsers.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    const scopedRows = pageRows.filter((row) =>
      canActorAccessMemberByScope(resolved.actor, row.membershipTypeName, restrictedType),
    );
    const items = await Promise.all(
      scopedRows.map((row) =>
        serializeMemberForAgent(
          {
            id: row.id,
            isActive: row.isActive,
            membershipTypeName: row.membershipTypeName ?? null,
            yearOfAdmission: row.yearOfAdmission ?? null,
            archiveAccessEligible: Boolean(row.archiveAccessEligible),
          },
          resolved.handleKey,
        ),
      ),
    );
    await recordAgentHandleMappings(
      env,
      resolved,
      scopedRows.flatMap((row, index) => {
        const handle = items[index]?.handle;
        return handle
          ? [{ handle, appLabel: "members", modelName: "member", targetId: row.id }]
          : [];
      }),
    );
    return okResult({ count: items.length, items, nextCursor });
  },

  members_member_get: async (ctx) => {
    const found = await resolveScopedMemberByHandle(ctx);
    if (!found.ok) return found.error;
    const { member } = found;
    const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(ctx.env));
    if (
      !canActorAccessMemberByScope(ctx.resolved.actor, member.membershipTypeName, restrictedType)
    ) {
      return denyResult("Member is outside your permission scope");
    }
    return okResult(
      await serializeMemberForAgent(
        {
          id: member.id,
          isActive: member.isActive,
          membershipTypeName: member.membershipTypeName ?? null,
          yearOfAdmission: member.yearOfAdmission ?? null,
          archiveAccessEligible: Boolean(member.archiveAccessEligible),
        },
        ctx.resolved.handleKey,
      ),
    );
  },

  members_member_activate: (ctx) => setMemberActiveViaHandle(ctx, true),
  members_member_deactivate: (ctx) => setMemberActiveViaHandle(ctx, false),

  billing_config_list: createTableListHandler({
    table: eventBillingConfigurations,
    select: BILLING_CONFIG_SELECT,
    searchCols: [
      eventBillingConfigurations.integrationType,
      eventBillingConfigurations.currency,
      eventBillingConfigurations.eventId,
    ],
    orderBy: [desc(eventBillingConfigurations.createdAt), asc(eventBillingConfigurations.id)],
    mapRow: serializeBillingConfig,
  }),

  billing_config_get: createTableGetHandler({
    table: eventBillingConfigurations,
    select: {
      ...BILLING_CONFIG_SELECT,
      selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
    },
    idCol: eventBillingConfigurations.id,
    secondary: { arg: "event_id", col: eventBillingConfigurations.eventId },
    missingMessage: "Missing billing config id or event_id",
    notFoundMessage: "Billing configuration not found",
    serialize: (row) => {
      let selectionPrices: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(row.selectionPricesJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          selectionPrices = parsed as Record<string, unknown>;
        }
      } catch {
        selectionPrices = {};
      }
      return { ...serializeBillingConfig(row), selection_prices: selectionPrices };
    },
  }),

  billing_invoice_list: createTableListHandler({
    table: eventInvoices,
    select: {
      id: eventInvoices.id,
      eventId: eventInvoices.eventId,
      attendeeId: eventInvoices.attendeeId,
      invoiceNumber: eventInvoices.invoiceNumber,
      referenceNumber: eventInvoices.referenceNumber,
      amountCents: eventInvoices.amountCents,
      currency: eventInvoices.currency,
      invoiceDate: eventInvoices.invoiceDate,
      dueDate: eventInvoices.dueDate,
      createdAt: eventInvoices.createdAt,
    },
    extraWhere: ({ args }) => {
      const id = strArg(args, "event_id");
      return id ? eq(eventInvoices.eventId, id) : undefined;
    },
    searchCols: [eventInvoices.invoiceNumber, eventInvoices.referenceNumber],
    orderBy: [desc(eventInvoices.createdAt), asc(eventInvoices.id)],
    mapRow: (inv, { resolved }) => serializeBillingInvoiceForAgent(inv, resolved.handleKey),
    afterMap: async (pageRows, items, { env, resolved }) => {
      await recordAgentHandleMappings(
        env,
        resolved,
        pageRows.flatMap((row, index) => {
          const handle = items[index]?.attendee_handle;
          return handle
            ? [{ handle, appLabel: "events", modelName: "attendee", targetId: row.attendeeId }]
            : [];
        }),
      );
    },
  }),
};
