import { and, eq, gte, lte, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { session, user } from "@/platform/auth/schema";
import { verifyBetterAuthSessionCookieToken } from "@/platform/auth/session";
import { normalizePermissionProfile } from "@/platform/auth/session-preload";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { publicationCollectionAllowedTypes, publicationCollections, publications } from "../schema";
import { evaluatePublicationCollectionAccess, isSafePublicationFileKey } from "../validation";

export type PublicationIssueFileAccessResult =
  | { status: "not_found" | "login_required" | "password_required" | "forbidden" }
  | {
      status: "ok";
      storageKey: string | null;
      redirectUrl: string | null;
      issueSlug: string;
      isRestricted: boolean;
    };

/**
 * Single-round-trip authorization check for publication file streaming (`GET`/`HEAD`
 * including PDF.js `Range` 206 chunks). Verifies the Better Auth signed cookie locally
 * and fetches collection, issue, membership allowlist, and optional active actor in one batch.
 */
export async function resolvePublicationIssueFileAccessForRequest(
  env: PlatformEnv,
  headers: Headers,
  collectionSlug: string,
  issueSlug: string,
  sessionPasswordHash?: string | null,
): Promise<PublicationIssueFileAccessResult> {
  if (!getAssociationConfig(env).features.publications) return { status: "not_found" };
  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  const db = createDb(env.DB);
  const now = new Date();
  const collectionIdSubquery = sql`(SELECT ${publicationCollections.id} FROM ${publicationCollections} WHERE ${publicationCollections.slug} = ${collectionSlug} LIMIT 1)`;

  const collectionQuery = db
    .select()
    .from(publicationCollections)
    .where(eq(publicationCollections.slug, collectionSlug))
    .limit(1);
  const issueQuery = db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.collectionId, collectionIdSubquery),
        eq(publications.slug, issueSlug),
        lte(publications.publishedAt, now),
      ),
    )
    .limit(1);
  const allowRowsQuery = db
    .select({
      id: sql<string>`${membershipTypes.id}`.as("allowed_mt_id"),
      permissionProfile: sql<string>`${membershipTypes.permissionProfile}`.as(
        "allowed_mt_permission_profile",
      ),
    })
    .from(publicationCollectionAllowedTypes)
    .innerJoin(
      membershipTypes,
      eq(membershipTypes.id, publicationCollectionAllowedTypes.membershipTypeId),
    )
    .where(eq(publicationCollectionAllowedTypes.collectionId, collectionIdSubquery));
  const actorQuery = sessionToken
    ? db
        .select({
          id: sql<string>`${user.id}`.as("pub_actor_user_id"),
          isActive: sql<number | boolean>`${user.isActive}`.as("pub_actor_is_active"),
          isSuperuser: sql<number | boolean>`${user.isSuperuser}`.as("pub_actor_is_superuser"),
          permissionProfile: sql<string | null>`${membershipTypes.permissionProfile}`.as(
            "pub_actor_permission_profile",
          ),
          membershipTypeId: sql<string | null>`${memberProfiles.membershipTypeId}`.as(
            "pub_actor_membership_type_id",
          ),
        })
        .from(session)
        .innerJoin(user, eq(user.id, session.userId))
        .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
        .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
        .where(
          and(
            eq(session.token, sessionToken),
            gte(session.expiresAt, now),
            eq(user.isActive, true),
          ),
        )
        .limit(1)
    : null;

  const batchResults = await db.batch([
    collectionQuery,
    issueQuery,
    allowRowsQuery,
    ...(actorQuery ? [actorQuery] : []),
  ]);
  const collection = (batchResults[0] as Awaited<typeof collectionQuery>)[0];
  if (!collection) return { status: "not_found" };

  const item = (batchResults[1] as Awaited<typeof issueQuery>)[0];
  const allowRows = batchResults[2] as Awaited<typeof allowRowsQuery>;
  const actorRow = actorQuery
    ? (batchResults[3] as Awaited<NonNullable<typeof actorQuery>>)[0]
    : undefined;
  const actor: AuthActor | null = actorRow?.id
    ? {
        id: actorRow.id,
        isActive: Boolean(actorRow.isActive),
        isSuperuser: Boolean(actorRow.isSuperuser),
        staffGroups: [],
        permissionProfile: normalizePermissionProfile(actorRow.permissionProfile),
        hasActiveSubscription: false,
        archiveAccessEligible: false,
        twoFactorVerified: false,
      }
    : null;

  const decision = evaluatePublicationCollectionAccess({
    actor,
    actorMembershipTypeId: actorRow?.membershipTypeId ?? null,
    accessMode: collection.accessMode,
    isActive: collection.isActive,
    passwordHash: collection.passwordHash,
    sessionPasswordHash,
    allowedMembershipTypes: allowRows,
  });
  if (!decision.allowed) return { status: decision.reason };
  if (!item?.isPublic) return { status: "not_found" };
  if (item.requiresLogin && !actor?.isActive) return { status: "login_required" };

  const safeStorageKey =
    item.storageKey && isSafePublicationFileKey(item.storageKey) ? item.storageKey : null;
  return {
    status: "ok",
    storageKey: safeStorageKey,
    redirectUrl: item.redirectUrl,
    issueSlug: item.slug,
    isRestricted: collection.accessMode !== "public" || item.requiresLogin,
  };
}
