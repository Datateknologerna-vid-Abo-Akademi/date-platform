import { and, asc, count, desc, eq, like, or } from "drizzle-orm";
import { ctfEvents, ctfFlags } from "@/features/ctf/schema";
import { addCtfFlag, createCtfEvent, deleteCtfFlag, updateCtfEvent } from "@/features/ctf/service";
import { functionaryAssignments, functionaryRoles } from "@/features/functionaries/schema";
import {
  addFunctionaryAssignmentAdmin,
  createFunctionaryRoleAdmin,
  updateFunctionaryRoleAdmin,
} from "@/features/functionaries/service";
import { luciaCandidates } from "@/features/lucia/schema";
import { saveLuciaCandidate } from "@/features/lucia/service";
import { isSafeOptionalHttpOrRelativeUrl } from "@/features/pages/validation";
import { deriveOpaqueHandle, serializeCtfFlagForAgent } from "../../policy";
import { paginateRows, recordAgentHandleMappings, resolveAgentHandleForToken } from "../shared";
import { failResult, type McpToolHandler, okResult } from "./context";

export const activitiesToolHandlers: Record<string, McpToolHandler> = {
  ctf_event_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(like(ctfEvents.titleSv, searchPattern), like(ctfEvents.slug, searchPattern))
      : undefined;
    const rows = await db
      .select({
        id: ctfEvents.id,
        slug: ctfEvents.slug,
        titleSv: ctfEvents.titleSv,
        startDate: ctfEvents.startDate,
        endDate: ctfEvents.endDate,
        publishedAt: ctfEvents.publishedAt,
      })
      .from(ctfEvents)
      .where(whereClause)
      .orderBy(desc(ctfEvents.startDate), asc(ctfEvents.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.titleSv,
        start_date: row.startDate.toISOString(),
        end_date: row.endDate.toISOString(),
        published: row.publishedAt !== null,
      })),
      nextCursor,
    });
  },

  ctf_event_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing CTF event id or slug");
    const rows = await db
      .select({
        id: ctfEvents.id,
        slug: ctfEvents.slug,
        titleSv: ctfEvents.titleSv,
        titleEn: ctfEvents.titleEn,
        titleFi: ctfEvents.titleFi,
        contentSv: ctfEvents.contentSv,
        contentEn: ctfEvents.contentEn,
        contentFi: ctfEvents.contentFi,
        startDate: ctfEvents.startDate,
        endDate: ctfEvents.endDate,
        publishedAt: ctfEvents.publishedAt,
      })
      .from(ctfEvents)
      .where(idArg ? eq(ctfEvents.id, idArg) : eq(ctfEvents.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("CTF event not found");
    const flags = await db
      .select({
        id: ctfFlags.id,
        ctfId: ctfFlags.ctfId,
        slug: ctfFlags.slug,
        title: ctfFlags.title,
        solvedAt: ctfFlags.solvedAt,
      })
      .from(ctfFlags)
      .where(eq(ctfFlags.ctfId, row.id))
      .orderBy(asc(ctfFlags.slug), asc(ctfFlags.id));
    return okResult({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      content_sv: row.contentSv,
      content_en: row.contentEn,
      content_fi: row.contentFi,
      start_date: row.startDate.toISOString(),
      end_date: row.endDate.toISOString(),
      published: row.publishedAt !== null,
      published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
      flags: flags.map(serializeCtfFlagForAgent),
    });
  },

  ctf_flag_list: async ({ db, args, limit, offset, searchPattern }) => {
    const ctfIdFilter = typeof args.ctf_id === "string" ? args.ctf_id.trim() : "";
    const conditions = [];
    if (ctfIdFilter) conditions.push(eq(ctfFlags.ctfId, ctfIdFilter));
    if (searchPattern) {
      conditions.push(or(like(ctfFlags.title, searchPattern), like(ctfFlags.slug, searchPattern)));
    }
    const rows = await db
      .select({
        id: ctfFlags.id,
        ctfId: ctfFlags.ctfId,
        slug: ctfFlags.slug,
        title: ctfFlags.title,
        solvedAt: ctfFlags.solvedAt,
      })
      .from(ctfFlags)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(ctfFlags.slug), asc(ctfFlags.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map(serializeCtfFlagForAgent),
      nextCursor,
    });
  },

  ctf_event_create: async ({ env, args }) => {
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    const titleSv = typeof args.title_sv === "string" ? args.title_sv.trim() : "";
    const contentSv = typeof args.content_sv === "string" ? args.content_sv : "";
    const startDate =
      typeof args.start_date === "string" ? new Date(args.start_date) : new Date(Number.NaN);
    const endDate =
      typeof args.end_date === "string" ? new Date(args.end_date) : new Date(Number.NaN);
    if (
      !slug ||
      !titleSv ||
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      endDate.getTime() <= startDate.getTime()
    ) {
      return failResult("Invalid CTF event arguments");
    }
    const created = await createCtfEvent(env, {
      slug,
      titleSv,
      contentSv,
      startDate,
      endDate,
      publishImmediately: args.publish === true,
    });
    return okResult({ created: true, id: created.id, slug: created.slug });
  },

  ctf_event_update: async ({ env, args }) => {
    const eventId = typeof args.id === "string" ? args.id.trim() : "";
    if (!eventId) return failResult("Missing CTF event id");
    const patch: Parameters<typeof updateCtfEvent>[2] = {};
    if (typeof args.title_sv === "string" && args.title_sv.trim()) {
      patch.titleSv = args.title_sv.trim();
    }
    if (typeof args.content_sv === "string") {
      patch.contentSv = args.content_sv;
    }
    if (typeof args.start_date === "string") {
      const d = new Date(args.start_date);
      if (Number.isNaN(d.getTime())) return failResult("Invalid start_date");
      patch.startDate = d;
    }
    if (typeof args.end_date === "string") {
      const d = new Date(args.end_date);
      if (Number.isNaN(d.getTime())) return failResult("Invalid end_date");
      patch.endDate = d;
    }
    if (typeof args.published === "boolean") {
      patch.published = args.published;
    }
    const ok = await updateCtfEvent(env, eventId, patch);
    if (!ok) return failResult("CTF event not found or invalid date range");
    return okResult({ updated: true, id: eventId });
  },

  ctf_flag_create: async ({ env, args }) => {
    const ctfId = typeof args.ctf_id === "string" ? args.ctf_id.trim() : "";
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";
    const flagValue = typeof args.flag_value === "string" ? args.flag_value.trim() : "";
    const clues = typeof args.clues === "string" ? args.clues : "";
    const solution = typeof args.solution === "string" ? args.solution : "";
    if (!ctfId || !slug || !title || !flagValue) {
      return failResult("Missing required CTF flag arguments");
    }
    const created = await addCtfFlag(env, {
      ctfId,
      slug,
      title,
      flagValue,
      clues,
      solution,
    });
    if (!created.ok) {
      const msg =
        created.code === "duplicate_flag_slug"
          ? "Duplicate CTF flag slug"
          : created.code === "ctf_not_found"
            ? "CTF event not found"
            : "Could not create CTF flag";
      return failResult(msg);
    }
    return okResult({ created: true, ctf_id: ctfId, slug });
  },

  ctf_flag_delete: async ({ env, args }) => {
    const flagId = typeof args.id === "string" ? args.id.trim() : "";
    if (!flagId) return failResult("Missing CTF flag id");
    const deleted = await deleteCtfFlag(env, flagId);
    if (!deleted) return failResult("CTF flag not found");
    return okResult({ deleted: true, id: flagId });
  },

  functionaries_role_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(functionaryRoles.titleSv, searchPattern),
          like(functionaryRoles.titleEn, searchPattern),
          like(functionaryRoles.titleFi, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: functionaryRoles.id,
        titleSv: functionaryRoles.titleSv,
        titleEn: functionaryRoles.titleEn,
        titleFi: functionaryRoles.titleFi,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
        sortOrder: functionaryRoles.sortOrder,
      })
      .from(functionaryRoles)
      .where(whereClause)
      .orderBy(
        asc(functionaryRoles.sortOrder),
        asc(functionaryRoles.titleSv),
        asc(functionaryRoles.id),
      )
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        title_sv: row.titleSv,
        title_en: row.titleEn,
        title_fi: row.titleFi,
        is_board: row.isBoard,
        is_tutor: row.isTutor,
        sort_order: row.sortOrder,
      })),
      nextCursor,
    });
  },

  functionaries_role_get: async ({ db, args }) => {
    const roleId = typeof args.id === "string" ? args.id.trim() : "";
    if (!roleId) return failResult("Missing functionary role id");
    const rows = await db
      .select({
        id: functionaryRoles.id,
        titleSv: functionaryRoles.titleSv,
        titleEn: functionaryRoles.titleEn,
        titleFi: functionaryRoles.titleFi,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
        sortOrder: functionaryRoles.sortOrder,
      })
      .from(functionaryRoles)
      .where(eq(functionaryRoles.id, roleId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Functionary role not found");
    const [assignCountRow] = await db
      .select({ total: count() })
      .from(functionaryAssignments)
      .where(eq(functionaryAssignments.roleId, row.id));
    return okResult({
      id: row.id,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      is_board: row.isBoard,
      is_tutor: row.isTutor,
      sort_order: row.sortOrder,
      assignment_count: Number(assignCountRow?.total ?? 0),
    });
  },

  functionaries_assignment_list: async ({
    env,
    db,
    resolved,
    args,
    limit,
    offset,
    searchPattern,
  }) => {
    const yearFilter =
      typeof args.year === "number" && Number.isInteger(args.year) ? args.year : null;
    const roleIdFilter = typeof args.role_id === "string" ? args.role_id.trim() : "";
    const conditions = [];
    if (yearFilter !== null) conditions.push(eq(functionaryAssignments.year, yearFilter));
    if (roleIdFilter) conditions.push(eq(functionaryAssignments.roleId, roleIdFilter));
    if (searchPattern) {
      conditions.push(like(functionaryAssignments.displayName, searchPattern));
    }
    const rows = await db
      .select({
        id: functionaryAssignments.id,
        roleId: functionaryAssignments.roleId,
        userId: functionaryAssignments.userId,
        displayName: functionaryAssignments.displayName,
        year: functionaryAssignments.year,
        createdAt: functionaryAssignments.createdAt,
      })
      .from(functionaryAssignments)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(
        desc(functionaryAssignments.year),
        asc(functionaryAssignments.displayName),
        asc(functionaryAssignments.id),
      )
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    const items = await Promise.all(
      pageRows.map(async (row) => ({
        id: row.id,
        role_id: row.roleId,
        // Use a functionaries-scoped namespace so plaintext display_name cannot be joined
        // against pseudonymous `members.member` handles in expenses, booking, or members tools.
        member_handle: row.userId
          ? await deriveOpaqueHandle(resolved.handleKey, "functionaries.member", row.userId)
          : null,
        display_name: row.displayName,
        year: row.year,
        created_at: row.createdAt.toISOString(),
      })),
    );
    await recordAgentHandleMappings(
      env,
      resolved,
      pageRows.flatMap((row, index) => {
        const handle = items[index]?.member_handle;
        return handle && row.userId
          ? [
              {
                handle,
                appLabel: "functionaries",
                modelName: "member",
                targetId: row.userId,
              },
            ]
          : [];
      }),
    );
    return okResult({ count: items.length, items, nextCursor });
  },

  functionaries_role_create: async ({ env, args }) => {
    const titleSv = typeof args.title_sv === "string" ? args.title_sv.trim() : "";
    if (!titleSv) return failResult("Missing functionary role title_sv");
    const created = await createFunctionaryRoleAdmin(env, {
      titleSv,
      titleEn: typeof args.title_en === "string" ? args.title_en : undefined,
      titleFi: typeof args.title_fi === "string" ? args.title_fi : undefined,
      isBoard: args.is_board === true,
      isTutor: args.is_tutor === true,
      sortOrder:
        typeof args.sort_order === "number" && Number.isInteger(args.sort_order)
          ? args.sort_order
          : 0,
    });
    return okResult({ created: true, id: created.id });
  },

  functionaries_role_update: async ({ env, args }) => {
    const roleId = typeof args.id === "string" ? args.id.trim() : "";
    if (!roleId) return failResult("Missing functionary role id");
    const updated = await updateFunctionaryRoleAdmin(env, roleId, {
      ...(typeof args.title_sv === "string" ? { titleSv: args.title_sv } : {}),
      ...(typeof args.title_en === "string" ? { titleEn: args.title_en } : {}),
      ...(typeof args.title_fi === "string" ? { titleFi: args.title_fi } : {}),
      ...(typeof args.is_board === "boolean" ? { isBoard: args.is_board } : {}),
      ...(typeof args.is_tutor === "boolean" ? { isTutor: args.is_tutor } : {}),
      ...(typeof args.sort_order === "number" && Number.isInteger(args.sort_order)
        ? { sortOrder: args.sort_order }
        : {}),
    });
    if (!updated.ok) return failResult("Functionary role not found");
    return okResult({ updated: true, id: roleId });
  },

  functionaries_assignment_create: async ({ env, db, resolved, args }) => {
    const roleId = typeof args.role_id === "string" ? args.role_id.trim() : "";
    const displayName = typeof args.display_name === "string" ? args.display_name.trim() : "";
    const year = typeof args.year === "number" && Number.isInteger(args.year) ? args.year : null;
    if (!roleId || !displayName || year === null || year < 1900 || year > 2200) {
      return failResult("Invalid functionary assignment arguments");
    }
    let userId: string | null = null;
    if (typeof args.member_handle === "string" && args.member_handle.trim()) {
      const resolvedMember = await resolveAgentHandleForToken(
        db,
        resolved.tokenId,
        args.member_handle.trim(),
        "members",
        "member",
      );
      if (!resolvedMember) return failResult("Member handle not found");
      userId = resolvedMember;
    }
    const created = await addFunctionaryAssignmentAdmin(env, {
      roleId,
      userId,
      displayName,
      year,
    });
    if (!created.ok) {
      return failResult(
        created.code === "duplicate_assignment"
          ? "Duplicate functionary assignment"
          : "Invalid role reference",
      );
    }
    return okResult({ created: true, id: created.id });
  },

  lucia_candidate_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(like(luciaCandidates.title, searchPattern), like(luciaCandidates.slug, searchPattern))
      : undefined;
    const rows = await db
      .select({
        id: luciaCandidates.id,
        slug: luciaCandidates.slug,
        title: luciaCandidates.title,
        imgUrl: luciaCandidates.imgUrl,
        pollUrl: luciaCandidates.pollUrl,
        publishedAt: luciaCandidates.publishedAt,
        createdAt: luciaCandidates.createdAt,
      })
      .from(luciaCandidates)
      .where(whereClause)
      .orderBy(desc(luciaCandidates.createdAt), asc(luciaCandidates.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        img_url: row.imgUrl,
        poll_url: row.pollUrl,
        published: row.publishedAt !== null,
        published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
        created_at: row.createdAt.toISOString(),
      })),
      nextCursor,
    });
  },

  lucia_candidate_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing Lucia candidate id or slug");
    const rows = await db
      .select({
        id: luciaCandidates.id,
        slug: luciaCandidates.slug,
        title: luciaCandidates.title,
        content: luciaCandidates.content,
        imgUrl: luciaCandidates.imgUrl,
        pollUrl: luciaCandidates.pollUrl,
        publishedAt: luciaCandidates.publishedAt,
        createdAt: luciaCandidates.createdAt,
      })
      .from(luciaCandidates)
      .where(idArg ? eq(luciaCandidates.id, idArg) : eq(luciaCandidates.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Lucia candidate not found");
    return okResult({
      id: row.id,
      slug: row.slug,
      title: row.title,
      content: row.content,
      img_url: row.imgUrl,
      poll_url: row.pollUrl,
      published: row.publishedAt !== null,
      published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
      created_at: row.createdAt.toISOString(),
    });
  },

  lucia_candidate_create: async ({ env, args }) => {
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";
    const content = typeof args.content === "string" ? args.content : "";
    const imgUrl = typeof args.img_url === "string" ? args.img_url.trim() : "";
    const pollUrl = typeof args.poll_url === "string" ? args.poll_url.trim() : "";
    if (
      !slug ||
      !title ||
      !isSafeOptionalHttpOrRelativeUrl(imgUrl) ||
      !isSafeOptionalHttpOrRelativeUrl(pollUrl)
    ) {
      return failResult("Invalid Lucia candidate arguments");
    }
    const saved = await saveLuciaCandidate(env, {
      slug,
      title,
      content,
      imgUrl,
      pollUrl,
      published: args.published === true,
    });
    if (!saved.ok) {
      return failResult(
        saved.code === "reserved_slug"
          ? "Reserved Lucia slug"
          : saved.code === "duplicate_slug"
            ? "Duplicate Lucia candidate slug"
            : "Could not create Lucia candidate",
      );
    }
    return okResult({ created: true, id: saved.id, slug });
  },

  lucia_candidate_update: async ({ env, args }) => {
    const candidateId = typeof args.id === "string" ? args.id.trim() : "";
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";
    const content = typeof args.content === "string" ? args.content : "";
    const imgUrl = typeof args.img_url === "string" ? args.img_url.trim() : "";
    const pollUrl = typeof args.poll_url === "string" ? args.poll_url.trim() : "";
    if (
      !candidateId ||
      !slug ||
      !title ||
      !isSafeOptionalHttpOrRelativeUrl(imgUrl) ||
      !isSafeOptionalHttpOrRelativeUrl(pollUrl)
    ) {
      return failResult("Invalid Lucia candidate arguments");
    }
    const saved = await saveLuciaCandidate(env, {
      id: candidateId,
      slug,
      title,
      content,
      imgUrl,
      pollUrl,
      published: args.published === true,
    });
    if (!saved.ok) {
      return failResult(
        saved.code === "not_found"
          ? "Lucia candidate not found"
          : saved.code === "reserved_slug"
            ? "Reserved Lucia slug"
            : "Duplicate Lucia candidate slug",
      );
    }
    return okResult({ updated: true, id: saved.id, slug });
  },
};
