import { and, eq, lte, sql } from "drizzle-orm";
import { membershipTypes } from "@/features/members/schema";
import {
  buildSessionMembershipActorBatchQuery,
  parseSessionMembershipActor,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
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
    ? buildSessionMembershipActorBatchQuery(db, sessionToken, now)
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
  const { actor, membershipTypeId } = parseSessionMembershipActor(actorRow);

  const decision = evaluatePublicationCollectionAccess({
    actor,
    actorMembershipTypeId: membershipTypeId,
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
