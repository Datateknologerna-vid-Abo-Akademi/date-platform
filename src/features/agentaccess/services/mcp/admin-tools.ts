import { and, asc, desc, eq, like, or } from "drizzle-orm";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { setMemberActiveStatus } from "@/features/members/service";
import { user as authUsers } from "@/platform/auth/schema";
import {
  canActorAccessMemberByScope,
  isLifetimeScopedActor,
  LIFETIME_MEMBERSHIP_TYPE_NAME,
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
import { denyResult, failResult, type McpToolHandler, okResult } from "./context";

export const adminToolHandlers: Record<string, McpToolHandler> = {
  expenses_claim_list: async ({ env, db, resolved, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(expenseClaims.status, searchPattern),
          like(expenseClaims.paymentMethod, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: expenseClaims.id,
        submittedById: expenseClaims.submittedById,
        amountCents: expenseClaims.amountCents,
        paymentMethod: expenseClaims.paymentMethod,
        status: expenseClaims.status,
        signedAt: expenseClaims.treasurerSignatureDate,
        paidAt: expenseClaims.paidAt,
        createdAt: expenseClaims.createdAt,
      })
      .from(expenseClaims)
      .where(whereClause)
      .orderBy(desc(expenseClaims.createdAt), asc(expenseClaims.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    const items = await Promise.all(
      pageRows.map((claim) => serializeExpenseClaimForAgent(claim, resolved.handleKey)),
    );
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
    return okResult({ count: items.length, items, nextCursor });
  },

  expenses_claim_get: async ({ env, db, resolved, args }) => {
    const handle = typeof args.handle === "string" ? args.handle.trim() : "";
    if (!handle) return failResult("Missing expense claim handle");
    const targetId = await resolveAgentHandleForToken(
      db,
      resolved.tokenId,
      handle,
      "expenses",
      "claim",
    );
    if (!targetId) return failResult("Expense claim not found");
    const rows = await db
      .select({
        id: expenseClaims.id,
        submittedById: expenseClaims.submittedById,
        amountCents: expenseClaims.amountCents,
        paymentMethod: expenseClaims.paymentMethod,
        status: expenseClaims.status,
        signedAt: expenseClaims.treasurerSignatureDate,
        paidAt: expenseClaims.paidAt,
        createdAt: expenseClaims.createdAt,
      })
      .from(expenseClaims)
      .where(eq(expenseClaims.id, targetId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Expense claim not found");
    const serialized = await serializeExpenseClaimForAgent(row, resolved.handleKey);
    if (serialized.submitter_handle && row.submittedById) {
      await recordAgentHandleMappings(env, resolved, [
        {
          handle: serialized.submitter_handle,
          appLabel: "members",
          modelName: "member",
          targetId: row.submittedById,
        },
      ]);
    }
    return okResult(serialized);
  },

  members_member_list: async ({ env, db, resolved, limit, offset, search, searchPattern }) => {
    const lifetimeOnly = isLifetimeScopedActor(resolved.actor);
    const conditions = [];
    if (lifetimeOnly) {
      conditions.push(eq(membershipTypes.name, LIFETIME_MEMBERSHIP_TYPE_NAME));
    }
    if (searchPattern) {
      const numericYear = /^\d{4}$/.test(search) ? Number.parseInt(search, 10) : null;
      conditions.push(
        numericYear !== null
          ? or(
              like(membershipTypes.name, searchPattern),
              eq(memberProfiles.yearOfAdmission, numericYear),
            )
          : like(membershipTypes.name, searchPattern),
      );
    }
    const rows = await db
      .select({
        id: authUsers.id,
        isActive: authUsers.isActive,
        membershipTypeName: membershipTypes.name,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        archiveAccessEligible: memberProfiles.archiveAccessEligible,
      })
      .from(authUsers)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(authUsers.createdAt), asc(authUsers.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    const scopedRows = pageRows.filter((row) =>
      canActorAccessMemberByScope(resolved.actor, row.membershipTypeName),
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
          ? [
              {
                handle,
                appLabel: "members",
                modelName: "member",
                targetId: row.id,
              },
            ]
          : [];
      }),
    );
    return okResult({ count: items.length, items, nextCursor });
  },

  members_member_get: async ({ db, resolved, args }) => {
    const handle = typeof args.handle === "string" ? args.handle.trim() : "";
    if (!handle.startsWith("m_")) {
      return failResult("Missing or invalid member handle");
    }
    const targetId = await resolveAgentHandleForToken(
      db,
      resolved.tokenId,
      handle,
      "members",
      "member",
    );
    if (!targetId) return failResult("Member not found");
    const rows = await db
      .select({
        id: authUsers.id,
        isActive: authUsers.isActive,
        membershipTypeName: membershipTypes.name,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        archiveAccessEligible: memberProfiles.archiveAccessEligible,
      })
      .from(authUsers)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(eq(authUsers.id, targetId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Member not found");
    if (!canActorAccessMemberByScope(resolved.actor, row.membershipTypeName)) {
      return denyResult("Member is outside your permission scope");
    }
    return okResult(
      await serializeMemberForAgent(
        {
          id: row.id,
          isActive: row.isActive,
          membershipTypeName: row.membershipTypeName ?? null,
          yearOfAdmission: row.yearOfAdmission ?? null,
          archiveAccessEligible: Boolean(row.archiveAccessEligible),
        },
        resolved.handleKey,
      ),
    );
  },

  members_member_activate: async ({ env, db, resolved, args }) => {
    const handle = typeof args.handle === "string" ? args.handle.trim() : "";
    if (!handle.startsWith("m_")) {
      return failResult("Missing or invalid member handle");
    }
    const targetId = await resolveAgentHandleForToken(
      db,
      resolved.tokenId,
      handle,
      "members",
      "member",
    );
    if (!targetId) return failResult("Member not found");
    const rows = await db
      .select({
        id: authUsers.id,
        isSuperuser: authUsers.isSuperuser,
        membershipTypeName: membershipTypes.name,
      })
      .from(authUsers)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(eq(authUsers.id, targetId))
      .limit(1);
    const target = rows[0];
    if (!target) return failResult("Member not found");
    if (!canActorAccessMemberByScope(resolved.actor, target.membershipTypeName)) {
      return denyResult("Member is outside your permission scope");
    }
    if (target.isSuperuser && !resolved.actor.isSuperuser) {
      return denyResult("Only superusers may modify superuser accounts");
    }
    try {
      await assertActorDominatesTargetMember(env, resolved.actor, target.id);
    } catch (err) {
      if (err instanceof PermissionGuardError) {
        return denyResult(err.message);
      }
      throw err;
    }
    await setMemberActiveStatus(env, target.id, true);
    return okResult({ activated: true, handle, is_active: true });
  },

  members_member_deactivate: async ({ env, db, resolved, args }) => {
    const handle = typeof args.handle === "string" ? args.handle.trim() : "";
    if (!handle.startsWith("m_")) {
      return failResult("Missing or invalid member handle");
    }
    const targetId = await resolveAgentHandleForToken(
      db,
      resolved.tokenId,
      handle,
      "members",
      "member",
    );
    if (!targetId) return failResult("Member not found");
    if (targetId === resolved.userId) {
      return denyResult("Cannot deactivate your own account");
    }
    const rows = await db
      .select({
        id: authUsers.id,
        isSuperuser: authUsers.isSuperuser,
        membershipTypeName: membershipTypes.name,
      })
      .from(authUsers)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(eq(authUsers.id, targetId))
      .limit(1);
    const target = rows[0];
    if (!target) return failResult("Member not found");
    if (!canActorAccessMemberByScope(resolved.actor, target.membershipTypeName)) {
      return denyResult("Member is outside your permission scope");
    }
    if (target.isSuperuser && !resolved.actor.isSuperuser) {
      return denyResult("Only superusers may modify superuser accounts");
    }
    try {
      await assertActorDominatesTargetMember(env, resolved.actor, target.id);
      await setMemberActiveStatus(env, target.id, false);
    } catch (err) {
      if (err instanceof PermissionGuardError) {
        return denyResult(err.message);
      }
      throw err;
    }
    return okResult({ deactivated: true, handle, is_active: false });
  },

  billing_config_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(eventBillingConfigurations.integrationType, searchPattern),
          like(eventBillingConfigurations.currency, searchPattern),
          like(eventBillingConfigurations.eventId, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: eventBillingConfigurations.id,
        eventId: eventBillingConfigurations.eventId,
        integrationType: eventBillingConfigurations.integrationType,
        dueDate: eventBillingConfigurations.dueDate,
        basePriceCents: eventBillingConfigurations.basePriceCents,
        priceSelector: eventBillingConfigurations.priceSelector,
        currency: eventBillingConfigurations.currency,
        createdAt: eventBillingConfigurations.createdAt,
      })
      .from(eventBillingConfigurations)
      .where(whereClause)
      .orderBy(desc(eventBillingConfigurations.createdAt), asc(eventBillingConfigurations.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        event_id: row.eventId,
        integration_type: row.integrationType,
        due_date: row.dueDate.toISOString(),
        base_price_cents: row.basePriceCents,
        price_selector: row.priceSelector,
        currency: row.currency,
        created_at: row.createdAt.toISOString(),
      })),
      nextCursor,
    });
  },

  billing_config_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const eventIdArg = typeof args.event_id === "string" ? args.event_id.trim() : "";
    if (!idArg && !eventIdArg) return failResult("Missing billing config id or event_id");
    const rows = await db
      .select({
        id: eventBillingConfigurations.id,
        eventId: eventBillingConfigurations.eventId,
        integrationType: eventBillingConfigurations.integrationType,
        dueDate: eventBillingConfigurations.dueDate,
        basePriceCents: eventBillingConfigurations.basePriceCents,
        priceSelector: eventBillingConfigurations.priceSelector,
        selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
        currency: eventBillingConfigurations.currency,
        createdAt: eventBillingConfigurations.createdAt,
      })
      .from(eventBillingConfigurations)
      .where(
        idArg
          ? eq(eventBillingConfigurations.id, idArg)
          : eq(eventBillingConfigurations.eventId, eventIdArg),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Billing configuration not found");
    let selectionPrices: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(row.selectionPricesJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        selectionPrices = parsed as Record<string, unknown>;
      }
    } catch {
      selectionPrices = {};
    }
    return okResult({
      id: row.id,
      event_id: row.eventId,
      integration_type: row.integrationType,
      due_date: row.dueDate.toISOString(),
      base_price_cents: row.basePriceCents,
      price_selector: row.priceSelector,
      selection_prices: selectionPrices,
      currency: row.currency,
      created_at: row.createdAt.toISOString(),
    });
  },

  billing_invoice_list: async ({ env, db, resolved, args, limit, offset, searchPattern }) => {
    const eventIdFilter = typeof args.event_id === "string" ? args.event_id.trim() : "";
    const conditions = [];
    if (eventIdFilter) conditions.push(eq(eventInvoices.eventId, eventIdFilter));
    if (searchPattern) {
      conditions.push(
        or(
          like(eventInvoices.invoiceNumber, searchPattern),
          like(eventInvoices.referenceNumber, searchPattern),
        ),
      );
    }
    const rows = await db
      .select({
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
      })
      .from(eventInvoices)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(eventInvoices.createdAt), asc(eventInvoices.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    const items = await Promise.all(
      pageRows.map((inv) => serializeBillingInvoiceForAgent(inv, resolved.handleKey)),
    );
    await recordAgentHandleMappings(
      env,
      resolved,
      pageRows.flatMap((row, index) => {
        const handle = items[index]?.attendee_handle;
        return handle
          ? [
              {
                handle,
                appLabel: "events",
                modelName: "attendee",
                targetId: row.attendeeId,
              },
            ]
          : [];
      }),
    );
    return okResult({ count: items.length, items, nextCursor });
  },
};
