import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AuthorizedAdminAccess,
  clearAdminAccessCache,
  resolveAdminAccess,
} from "@/features/admin/access-cache";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

function makeAuthorized(overrides: Partial<AuthorizedAdminAccess> = {}): AuthorizedAdminAccess {
  return {
    status: "authorized",
    summary: {
      id: "u1",
      email: "admin@example.invalid",
      name: "Admin",
      username: "admin",
      isStaff: true,
      staffGroups: ["Styrelse"],
      membershipTypeName: "Ordinarie medlem",
      hasActiveSubscription: true,
      twoFactorEnabled: true,
    },
    permissions: ["events.event.view", "news.post.view"],
    initialTheme: "dark",
    enabledFeatures: ASSOCIATIONS.date.features,
    ...overrides,
  };
}

describe("resolveAdminAccess client cache", () => {
  afterEach(() => {
    clearAdminAccessCache();
    vi.unstubAllGlobals();
  });

  it("never caches on the server (when window is undefined)", async () => {
    const fetcher = vi.fn(async () => makeAuthorized());
    await resolveAdminAccess("/admin/events", fetcher);
    await resolveAdminAccess("/admin/news", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("reuses authorized access in the browser and enforces disabled features locally", async () => {
    vi.stubGlobal("window", {});
    const fetcher = vi.fn(async () => makeAuthorized());

    const first = await resolveAdminAccess("/admin/events", fetcher);
    const second = await resolveAdminAccess("/admin/news", fetcher);
    const disabled = await resolveAdminAccess("/admin/lucia", fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(first.status).toBe("authorized");
    expect(second.status).toBe("authorized");
    expect(disabled.status).toBe("feature_disabled");

    clearAdminAccessCache();
    await resolveAdminAccess("/admin/events", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
