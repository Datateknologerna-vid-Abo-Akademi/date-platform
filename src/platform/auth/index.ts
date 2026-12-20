import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins/two-factor";
import { username } from "better-auth/plugins/username";
import { and, eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail, sendEmail } from "@/platform/email";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { isDjangoPbkdf2Sha256Hash, verifyDjangoPbkdf2Sha256 } from "./django-password";
import { canRemoveAuthAccountMethod, canRemovePasskeyMethod } from "./passkey";
import * as authSchema from "./schema";
import { resolveAuthSecurityOptions } from "./security-options";

/**
 * Per-request Better Auth factory bound to the request's D1 database and association config.
 * Never export a module-level singleton because Cloudflare D1 bindings are request-scoped.
 */
export function createAuth(env: PlatformEnv) {
  const db = createDb(env.DB);
  const association = getAssociationConfig(env);

  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error("BETTER_AUTH_SECRET must be configured via wrangler secret or .dev.vars");
  }

  const baseUrl = env.BETTER_AUTH_URL ?? association.siteUrl;
  return betterAuth({
    appName: association.name,
    secret,
    baseURL: baseUrl,
    ...resolveAuthSecurityOptions(env, association, baseUrl),
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: authSchema,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 8,
      password: {
        hash: (password) => hashPassword(password),
        verify: async ({ hash, password }) => {
          if (isDjangoPbkdf2Sha256Hash(hash)) {
            return verifyDjangoPbkdf2Sha256(password, hash);
          }
          return verifyPassword({ hash, password });
        },
      },
      sendResetPassword: async ({ user, url }) => {
        if (isPlaceholderEmail(user.email)) {
          return;
        }
        const [record] = await db
          .select({ isActive: authSchema.user.isActive })
          .from(authSchema.user)
          .where(eq(authSchema.user.id, user.id))
          .limit(1);
        if (!record?.isActive) {
          return;
        }
        const delivery = await sendEmail(env, {
          to: user.email,
          subject: `[${association.shortName}] Återställ ditt lösenord`,
          textBody: `Hej ${user.name},\n\nFölj länken för att välja ett nytt lösenord:\n\n${url}\n\nLänken upphör att gälla om en timme. Om du inte begärde detta kan du ignorera meddelandet.\n`,
        });
        if (!delivery.ok && delivery.reason !== "placeholder_email") {
          console.error(
            JSON.stringify({
              level: "error",
              event: "auth.password_reset_email_failed",
              association: env.ASSOCIATION_ID,
              reason: delivery.reason,
              provider: delivery.provider,
              status: delivery.status,
            }),
          );
        }
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
      },
    },
    socialProviders:
      env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
        ? {
            github: {
              clientId: env.GITHUB_CLIENT_ID,
              clientSecret: env.GITHUB_CLIENT_SECRET,
              disableImplicitSignUp: true,
              disableSignUp: true,
            },
          }
        : undefined,
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [record] = await db
              .select({ isActive: authSchema.user.isActive })
              .from(authSchema.user)
              .where(eq(authSchema.user.id, session.userId))
              .limit(1);
            if (!record?.isActive) {
              throw new APIError("FORBIDDEN", {
                message: "Account is not active.",
                code: "ACCOUNT_INACTIVE",
              });
            }
            return { data: session };
          },
        },
      },
    },
    plugins: [
      username({
        minUsernameLength: 2,
        maxUsernameLength: 150,
        // Preserve exact Django username casing (migrated member tables contain
        // mixed-case usernames and case-colliding pairs).
        usernameNormalization: false,
        // Accept legacy Django usernames (including Unicode letters and spaces);
        // new signups apply stricter character rules in MemberSignupSchema.
        usernameValidator: (value) => /^[^\p{Cc}\p{Cf}]+$/u.test(value),
      }),
      twoFactor({
        issuer: association.shortName,
      }),
      passkey({
        rpID: new URL(baseUrl).hostname,
        rpName: association.name,
        authentication: {
          afterVerification: async ({ clientData }) => {
            await db
              .update(authSchema.passkey)
              .set({ lastUsedAt: new Date() })
              .where(eq(authSchema.passkey.credentialID, clientData.id));
          },
        },
        origin: baseUrl.replace(/\/+$/, ""),
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/passkey/delete-passkey" && ctx.path !== "/unlink-account") {
          return;
        }
        const session = await getSessionFromCtx(ctx);
        if (!session?.user?.id) {
          return;
        }
        const userId = session.user.id;
        if (ctx.path === "/passkey/delete-passkey") {
          const body = ctx.body as { id?: unknown } | undefined;
          const passkeyId = typeof body?.id === "string" ? body.id : "";
          if (!passkeyId) return;
          const canRemove = await canRemovePasskeyMethod(env, userId, passkeyId);
          if (!canRemove) {
            throw new APIError("BAD_REQUEST", {
              code: "CANNOT_REMOVE_LAST_LOGIN_METHOD",
              message: "Cannot remove your last login method.",
            });
          }
          return;
        }
        if (ctx.path === "/unlink-account") {
          const body = ctx.body as { accountId?: unknown; providerId?: unknown } | undefined;
          const accountId = typeof body?.accountId === "string" ? body.accountId : undefined;
          const providerId = typeof body?.providerId === "string" ? body.providerId : undefined;
          const canRemove = await canRemoveAuthAccountMethod(env, userId, {
            accountId,
            providerId,
          });
          if (!canRemove) {
            throw new APIError("BAD_REQUEST", {
              code: "CANNOT_REMOVE_LAST_LOGIN_METHOD",
              message: "Cannot remove your last login method.",
            });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const newSession = ctx.context.newSession;
        if (newSession?.session?.id && newSession.user?.id) {
          let authMethod:
            | "password"
            | "password_trusted_device"
            | "totp"
            | "passkey"
            | "oauth"
            | null = null;
          let mfaVerified = false;
          if (
            ctx.path === "/two-factor/verify-totp" ||
            ctx.path === "/two-factor/verify-backup-code" ||
            ctx.path === "/two-factor/verify-otp"
          ) {
            authMethod = "totp";
            mfaVerified = true;
          } else if (ctx.path === "/passkey/verify-authentication") {
            authMethod = "passkey";
            mfaVerified = true;
          } else if (ctx.path.startsWith("/callback/")) {
            authMethod = "oauth";
            mfaVerified = false;
          } else if (ctx.path === "/sign-in/email" || ctx.path === "/sign-in/username") {
            const hasTwoFactor = Boolean(
              (newSession.user as { twoFactorEnabled?: boolean }).twoFactorEnabled,
            );
            authMethod = hasTwoFactor ? "password_trusted_device" : "password";
            mfaVerified = hasTwoFactor;
          }
          if (authMethod) {
            try {
              const now = new Date();
              const expiresAt =
                newSession.session.expiresAt instanceof Date
                  ? newSession.session.expiresAt
                  : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
              await db
                .insert(authSchema.verification)
                .values({
                  id: `session_amr:${newSession.session.id}`,
                  identifier: `session_amr:${newSession.user.id}`,
                  value: JSON.stringify({ authMethod, mfaVerified }),
                  expiresAt,
                  createdAt: now,
                  updatedAt: now,
                })
                .onConflictDoUpdate({
                  target: authSchema.verification.id,
                  set: {
                    value: JSON.stringify({ authMethod, mfaVerified }),
                    expiresAt,
                    updatedAt: now,
                  },
                });
            } catch (error) {
              console.error("Failed to record session auth method", error);
            }
          }
        }

        if (ctx.path !== "/sign-in/email" && ctx.path !== "/sign-in/username") {
          return;
        }
        const body = ctx.body as { password?: unknown } | undefined;
        const password = typeof body?.password === "string" ? body.password : null;
        if (!newSession?.user || !password) {
          return;
        }

        try {
          const db = createDb(env.DB);
          const credential = await db.query.account.findFirst({
            where: and(
              eq(authSchema.account.userId, newSession.user.id),
              eq(authSchema.account.providerId, "credential"),
            ),
          });
          if (!credential?.password) {
            return;
          }
          await upgradeDjangoPasswordHashIfNeeded(
            env,
            credential.id,
            credential.password,
            password,
          );
        } catch (error) {
          // A failed rehash must not turn a successful sign-in into an error.
          console.error("Legacy password rehash failed", error);
        }
      }),
    },
  });
}

/**
 * Upgrades an imported Django `pbkdf2_sha256` password hash to Better Auth's
 * native scrypt format after a verified login so legacy hashes phase out naturally.
 */
export async function upgradeDjangoPasswordHashIfNeeded(
  env: PlatformEnv,
  accountId: string,
  currentHash: string,
  plaintextPassword: string,
): Promise<boolean> {
  if (!isDjangoPbkdf2Sha256Hash(currentHash)) {
    return false;
  }

  const db = createDb(env.DB);
  const upgradedHash = await hashPassword(plaintextPassword);
  await db
    .update(authSchema.account)
    .set({
      password: upgradedHash,
      updatedAt: new Date(),
    })
    .where(eq(authSchema.account.id, accountId));
  return true;
}

export type AuthInstance = ReturnType<typeof createAuth>;
