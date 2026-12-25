import { asc, desc, eq } from "drizzle-orm";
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
import { recordAgentHandleMappings, resolveAgentHandleForToken } from "../shared";
import {
  combineWhere,
  countWhere,
  createDeleteByIdHandler,
  createTableGetHandler,
  createTableListHandler,
  failResult,
  type McpToolHandler,
  okResult,
  optBoolArg,
  optIntArg,
  optStrArg,
  rawStrArg,
  strArg,
  toIsoOrNull,
} from "./context";

const CTF_EVENT_SELECT = {
  id: ctfEvents.id,
  slug: ctfEvents.slug,
  titleSv: ctfEvents.titleSv,
  startDate: ctfEvents.startDate,
  endDate: ctfEvents.endDate,
  publishedAt: ctfEvents.publishedAt,
};

const CTF_FLAG_SELECT = {
  id: ctfFlags.id,
  ctfId: ctfFlags.ctfId,
  slug: ctfFlags.slug,
  title: ctfFlags.title,
  solvedAt: ctfFlags.solvedAt,
};

const ROLE_SELECT = {
  id: functionaryRoles.id,
  titleSv: functionaryRoles.titleSv,
  titleEn: functionaryRoles.titleEn,
  titleFi: functionaryRoles.titleFi,
  isBoard: functionaryRoles.isBoard,
  isTutor: functionaryRoles.isTutor,
  isActive: functionaryRoles.isActive,
  sortOrder: functionaryRoles.sortOrder,
};

const LUCIA_SELECT = {
  id: luciaCandidates.id,
  slug: luciaCandidates.slug,
  title: luciaCandidates.title,
  imgUrl: luciaCandidates.imgUrl,
  pollUrl: luciaCandidates.pollUrl,
  publishedAt: luciaCandidates.publishedAt,
  createdAt: luciaCandidates.createdAt,
};

function serializeRole(row: {
  id: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  isBoard: boolean;
  isTutor: boolean;
  isActive: boolean;
  sortOrder: number;
}) {
  return {
    id: row.id,
    title_sv: row.titleSv,
    title_en: row.titleEn,
    title_fi: row.titleFi,
    is_board: row.isBoard,
    is_tutor: row.isTutor,
    is_active: row.isActive,
    sort_order: row.sortOrder,
  };
}

function serializeLucia(row: {
  id: string;
  slug: string;
  title: string;
  imgUrl: string;
  pollUrl: string;
  publishedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    img_url: row.imgUrl,
    poll_url: row.pollUrl,
    published: row.publishedAt !== null,
    published_at: toIsoOrNull(row.publishedAt),
    created_at: row.createdAt.toISOString(),
  };
}

function parseLuciaCandidateArgs(args: Record<string, unknown>) {
  const slug = strArg(args, "slug");
  const title = strArg(args, "title");
  const imgUrl = strArg(args, "img_url");
  const pollUrl = strArg(args, "poll_url");
  if (
    !slug ||
    !title ||
    !isSafeOptionalHttpOrRelativeUrl(imgUrl) ||
    !isSafeOptionalHttpOrRelativeUrl(pollUrl)
  ) {
    return null;
  }
  return {
    slug,
    title,
    content: rawStrArg(args, "content"),
    imgUrl,
    pollUrl,
    published: args.published === true,
  };
}

export const activitiesToolHandlers: Record<string, McpToolHandler> = {
  ctf_event_list: createTableListHandler({
    table: ctfEvents,
    select: CTF_EVENT_SELECT,
    searchCols: [ctfEvents.titleSv, ctfEvents.slug],
    orderBy: [desc(ctfEvents.startDate), asc(ctfEvents.id)],
    mapRow: (row) => ({
      id: row.id,
      slug: row.slug,
      title: row.titleSv,
      start_date: row.startDate.toISOString(),
      end_date: row.endDate.toISOString(),
      published: row.publishedAt !== null,
    }),
  }),

  ctf_event_get: createTableGetHandler({
    table: ctfEvents,
    select: {
      ...CTF_EVENT_SELECT,
      titleEn: ctfEvents.titleEn,
      titleFi: ctfEvents.titleFi,
      contentSv: ctfEvents.contentSv,
      contentEn: ctfEvents.contentEn,
      contentFi: ctfEvents.contentFi,
    },
    idCol: ctfEvents.id,
    secondary: { col: ctfEvents.slug },
    missingMessage: "Missing CTF event id or slug",
    notFoundMessage: "CTF event not found",
    serialize: async (row, { db }) => {
      const flags = await db
        .select(CTF_FLAG_SELECT)
        .from(ctfFlags)
        .where(eq(ctfFlags.ctfId, row.id))
        .orderBy(asc(ctfFlags.slug), asc(ctfFlags.id));
      return {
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
        published_at: toIsoOrNull(row.publishedAt),
        flags: flags.map(serializeCtfFlagForAgent),
      };
    },
  }),

  ctf_flag_list: createTableListHandler({
    table: ctfFlags,
    select: CTF_FLAG_SELECT,
    extraWhere: ({ args }) => {
      const id = strArg(args, "ctf_id");
      return id ? eq(ctfFlags.ctfId, id) : undefined;
    },
    searchCols: [ctfFlags.title, ctfFlags.slug],
    orderBy: [asc(ctfFlags.slug), asc(ctfFlags.id)],
    mapRow: serializeCtfFlagForAgent,
  }),

  ctf_event_create: async ({ env, args }) => {
    const slug = strArg(args, "slug");
    const titleSv = strArg(args, "title_sv");
    const startRaw = optStrArg(args, "start_date");
    const endRaw = optStrArg(args, "end_date");
    const startDate = startRaw ? new Date(startRaw) : new Date(Number.NaN);
    const endDate = endRaw ? new Date(endRaw) : new Date(Number.NaN);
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
      contentSv: rawStrArg(args, "content_sv"),
      startDate,
      endDate,
      publishImmediately: args.publish === true,
    });
    return okResult({ created: true, id: created.id, slug: created.slug });
  },

  ctf_event_update: async ({ env, args }) => {
    const eventId = strArg(args, "id");
    if (!eventId) return failResult("Missing CTF event id");
    const patch: Parameters<typeof updateCtfEvent>[2] = {};
    const titleSv = strArg(args, "title_sv");
    if (titleSv) patch.titleSv = titleSv;
    const contentSv = optStrArg(args, "content_sv");
    if (contentSv !== undefined) patch.contentSv = contentSv;
    for (const [argKey, patchKey] of [
      ["start_date", "startDate"],
      ["end_date", "endDate"],
    ] as const) {
      const raw = optStrArg(args, argKey);
      if (raw !== undefined) {
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) return failResult(`Invalid ${argKey}`);
        patch[patchKey] = d;
      }
    }
    const published = optBoolArg(args, "published");
    if (published !== undefined) patch.published = published;
    const ok = await updateCtfEvent(env, eventId, patch);
    if (!ok) return failResult("CTF event not found or invalid date range");
    return okResult({ updated: true, id: eventId });
  },

  ctf_flag_create: async ({ env, args }) => {
    const ctfId = strArg(args, "ctf_id");
    const slug = strArg(args, "slug");
    const title = strArg(args, "title");
    const flagValue = strArg(args, "flag_value");
    if (!ctfId || !slug || !title || !flagValue) {
      return failResult("Missing required CTF flag arguments");
    }
    const created = await addCtfFlag(env, {
      ctfId,
      slug,
      title,
      flagValue,
      clues: rawStrArg(args, "clues"),
      solution: rawStrArg(args, "solution"),
    });
    if (!created.ok) {
      return failResult(
        created.code === "duplicate_flag_slug"
          ? "Duplicate CTF flag slug"
          : created.code === "ctf_not_found"
            ? "CTF event not found"
            : "Could not create CTF flag",
      );
    }
    return okResult({ created: true, ctf_id: ctfId, slug });
  },

  ctf_flag_delete: createDeleteByIdHandler(
    deleteCtfFlag,
    "Missing CTF flag id",
    "CTF flag not found",
  ),

  functionaries_role_list: createTableListHandler({
    table: functionaryRoles,
    select: ROLE_SELECT,
    searchCols: [functionaryRoles.titleSv, functionaryRoles.titleEn, functionaryRoles.titleFi],
    orderBy: [
      asc(functionaryRoles.sortOrder),
      asc(functionaryRoles.titleSv),
      asc(functionaryRoles.id),
    ],
    mapRow: serializeRole,
  }),

  functionaries_role_get: createTableGetHandler({
    table: functionaryRoles,
    select: ROLE_SELECT,
    idCol: functionaryRoles.id,
    missingMessage: "Missing functionary role id",
    notFoundMessage: "Functionary role not found",
    serialize: async (row, { db }) => ({
      ...serializeRole(row),
      assignment_count: await countWhere(
        db,
        functionaryAssignments,
        functionaryAssignments.roleId,
        row.id,
      ),
    }),
  }),

  functionaries_assignment_list: createTableListHandler({
    table: functionaryAssignments,
    select: {
      id: functionaryAssignments.id,
      roleId: functionaryAssignments.roleId,
      userId: functionaryAssignments.userId,
      displayName: functionaryAssignments.displayName,
      year: functionaryAssignments.year,
      createdAt: functionaryAssignments.createdAt,
    },
    extraWhere: ({ args }) => {
      const year = optIntArg(args, "year");
      const roleId = strArg(args, "role_id");
      return combineWhere(
        year !== undefined ? eq(functionaryAssignments.year, year) : undefined,
        roleId ? eq(functionaryAssignments.roleId, roleId) : undefined,
      );
    },
    searchCols: [functionaryAssignments.displayName],
    orderBy: [
      desc(functionaryAssignments.year),
      asc(functionaryAssignments.displayName),
      asc(functionaryAssignments.id),
    ],
    mapRow: async (row, { resolved }) => ({
      id: row.id,
      role_id: row.roleId,
      // Functionaries-scoped namespace prevents joining plaintext display_name against
      // pseudonymous `members.member` handles in expenses, booking, or members tools.
      member_handle: row.userId
        ? await deriveOpaqueHandle(resolved.handleKey, "functionaries.member", row.userId)
        : null,
      display_name: row.displayName,
      year: row.year,
      created_at: row.createdAt.toISOString(),
    }),
    afterMap: async (pageRows, items, { env, resolved }) => {
      await recordAgentHandleMappings(
        env,
        resolved,
        pageRows.flatMap((row, index) => {
          const handle = items[index]?.member_handle;
          return handle && row.userId
            ? [{ handle, appLabel: "functionaries", modelName: "member", targetId: row.userId }]
            : [];
        }),
      );
    },
  }),

  functionaries_role_create: async ({ env, args }) => {
    const titleSv = strArg(args, "title_sv");
    if (!titleSv) return failResult("Missing functionary role title_sv");
    const created = await createFunctionaryRoleAdmin(env, {
      titleSv,
      titleEn: optStrArg(args, "title_en"),
      titleFi: optStrArg(args, "title_fi"),
      isBoard: args.is_board === true,
      isTutor: args.is_tutor === true,
      isActive: optBoolArg(args, "is_active") ?? true,
      sortOrder: optIntArg(args, "sort_order") ?? 0,
    });
    return okResult({ created: true, id: created.id });
  },

  functionaries_role_update: async ({ env, args }) => {
    const roleId = strArg(args, "id");
    if (!roleId) return failResult("Missing functionary role id");
    const updated = await updateFunctionaryRoleAdmin(env, roleId, {
      ...(optStrArg(args, "title_sv") !== undefined
        ? { titleSv: optStrArg(args, "title_sv") }
        : {}),
      ...(optStrArg(args, "title_en") !== undefined
        ? { titleEn: optStrArg(args, "title_en") }
        : {}),
      ...(optStrArg(args, "title_fi") !== undefined
        ? { titleFi: optStrArg(args, "title_fi") }
        : {}),
      ...(optBoolArg(args, "is_board") !== undefined
        ? { isBoard: optBoolArg(args, "is_board") }
        : {}),
      ...(optBoolArg(args, "is_tutor") !== undefined
        ? { isTutor: optBoolArg(args, "is_tutor") }
        : {}),
      ...(optBoolArg(args, "is_active") !== undefined
        ? { isActive: optBoolArg(args, "is_active") }
        : {}),
      ...(optIntArg(args, "sort_order") !== undefined
        ? { sortOrder: optIntArg(args, "sort_order") }
        : {}),
    });
    if (!updated.ok) return failResult("Functionary role not found");
    return okResult({ updated: true, id: roleId });
  },

  functionaries_assignment_create: async ({ env, db, resolved, args }) => {
    const roleId = strArg(args, "role_id");
    const displayName = strArg(args, "display_name");
    const year = optIntArg(args, "year");
    if (!roleId || !displayName || year === undefined || year < 1900 || year > 2200) {
      return failResult("Invalid functionary assignment arguments");
    }
    let userId: string | null = null;
    const memberHandle = strArg(args, "member_handle");
    if (memberHandle) {
      const resolvedMember = await resolveAgentHandleForToken(
        db,
        resolved.tokenId,
        memberHandle,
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

  lucia_candidate_list: createTableListHandler({
    table: luciaCandidates,
    select: LUCIA_SELECT,
    searchCols: [luciaCandidates.title, luciaCandidates.slug],
    orderBy: [desc(luciaCandidates.createdAt), asc(luciaCandidates.id)],
    mapRow: serializeLucia,
  }),

  lucia_candidate_get: createTableGetHandler({
    table: luciaCandidates,
    select: { ...LUCIA_SELECT, content: luciaCandidates.content },
    idCol: luciaCandidates.id,
    secondary: { col: luciaCandidates.slug },
    missingMessage: "Missing Lucia candidate id or slug",
    notFoundMessage: "Lucia candidate not found",
    serialize: (row) => ({ ...serializeLucia(row), content: row.content }),
  }),

  lucia_candidate_create: async ({ env, args }) => {
    const parsed = parseLuciaCandidateArgs(args);
    if (!parsed) return failResult("Invalid Lucia candidate arguments");
    const saved = await saveLuciaCandidate(env, parsed);
    if (!saved.ok) {
      return failResult(
        saved.code === "reserved_slug"
          ? "Reserved Lucia slug"
          : saved.code === "duplicate_slug"
            ? "Duplicate Lucia candidate slug"
            : "Could not create Lucia candidate",
      );
    }
    return okResult({ created: true, id: saved.id, slug: parsed.slug });
  },

  lucia_candidate_update: async ({ env, args }) => {
    const id = strArg(args, "id");
    const parsed = parseLuciaCandidateArgs(args);
    if (!id || !parsed) return failResult("Invalid Lucia candidate arguments");
    const saved = await saveLuciaCandidate(env, { id, ...parsed });
    if (!saved.ok) {
      return failResult(
        saved.code === "not_found"
          ? "Lucia candidate not found"
          : saved.code === "reserved_slug"
            ? "Reserved Lucia slug"
            : "Duplicate Lucia candidate slug",
      );
    }
    return okResult({ updated: true, id: saved.id, slug: parsed.slug });
  },
};
