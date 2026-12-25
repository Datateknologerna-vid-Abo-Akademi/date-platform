import type { getAdminAccessFn } from "@/platform/auth/server-fns";
import { getAdminFeatureForPath } from "@/platform/features";

export type AdminAccessResult = Awaited<ReturnType<typeof getAdminAccessFn>>;
export type AuthorizedAdminAccess = Extract<AdminAccessResult, { status: "authorized" }>;

const ADMIN_ACCESS_TTL_MS = 60_000;

// Browser-only in-memory cache so intra-admin tab switches and hover preloads
// do not block on a serial `getAdminAccessFn` D1 round-trip before the child
// route loader can start. Every child server function still enforces
// `requirePermission` directly on the D1 primary on every request.
let browserCache: { access: AuthorizedAdminAccess; expiresAt: number } | null = null;
let browserInFlight: Promise<AdminAccessResult> | null = null;

export function clearAdminAccessCache(): void {
  if (typeof window === "undefined") return;
  browserCache = null;
  browserInFlight = null;
}

export function markAdminHelpSeenInCache(): void {
  if (typeof window === "undefined" || !browserCache?.access.summary) return;
  browserCache = {
    ...browserCache,
    access: {
      ...browserCache.access,
      summary: {
        ...browserCache.access.summary,
        adminHelpSeen: true,
      },
    },
  };
}

function applyFeatureGate(access: AuthorizedAdminAccess, pathname: string): AdminAccessResult {
  const feature = getAdminFeatureForPath(pathname);
  if (feature && access.enabledFeatures && !access.enabledFeatures[feature]) {
    return {
      status: "feature_disabled",
      summary: access.summary,
      permissions: [],
    };
  }
  return access;
}

export async function resolveAdminAccess(
  pathname: string,
  fetcher: () => Promise<AdminAccessResult>,
): Promise<AdminAccessResult> {
  if (typeof window === "undefined") {
    return fetcher();
  }

  const now = Date.now();
  if (browserCache && browserCache.expiresAt > now) {
    return applyFeatureGate(browserCache.access, pathname);
  }

  if (!browserInFlight) {
    browserInFlight = fetcher()
      .then((result) => {
        if (result.status === "authorized") {
          browserCache = {
            access: result,
            expiresAt: Date.now() + ADMIN_ACCESS_TTL_MS,
          };
        } else if (result.status !== "feature_disabled") {
          browserCache = null;
        }
        return result;
      })
      .finally(() => {
        browserInFlight = null;
      });
  }

  const result = await browserInFlight;
  if (result.status === "authorized") {
    return applyFeatureGate(result, pathname);
  }
  return result;
}
