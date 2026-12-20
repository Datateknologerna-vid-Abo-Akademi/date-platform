import { describe, expect, it, vi } from "vitest";
import {
  type AdminActionStateHandlers,
  type AdminNoticeState,
  runAdminAction,
} from "@/components/admin/use-admin-form-action";

function createTestHarness() {
  let busy = false;
  let notice: AdminNoticeState = { tone: "success", message: "Stale notice" };
  let error: string | null = "Stale error";
  const events: string[] = [];

  const handlers: AdminActionStateHandlers = {
    setBusy: (next) => {
      busy = next;
      events.push(`busy:${next}`);
    },
    setNotice: (next) => {
      notice = next;
      events.push(`notice:${next ? `${next.tone}:${next.message}` : "null"}`);
    },
    setError: (next) => {
      error = next;
      events.push(`error:${next ?? "null"}`);
    },
  };

  return {
    handlers,
    events,
    getState: () => ({ busy, notice, error }),
  };
}

describe("runAdminAction", () => {
  it("clears prior messages, tracks busy, runs invalidate and onSuccess, and sets a static success notice", async () => {
    const harness = createTestHarness();
    const invalidate = vi.fn(async () => {
      harness.events.push("invalidate");
    });
    const onSuccess = vi.fn(async (result: { id: string }) => {
      harness.events.push(`onSuccess:${result.id}`);
    });

    const result = await runAdminAction(
      harness.handlers,
      async () => {
        harness.events.push("fn");
        expect(harness.getState().busy).toBe(true);
        return { id: "rec-1" };
      },
      {
        invalidate,
        onSuccess,
        successMessage: "Record saved.",
      },
    );

    expect(result).toEqual({ id: "rec-1" });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith({ id: "rec-1" });
    expect(harness.getState()).toEqual({
      busy: false,
      notice: { tone: "success", message: "Record saved." },
      error: null,
    });
    expect(harness.events).toEqual([
      "notice:null",
      "error:null",
      "busy:true",
      "fn",
      "invalidate",
      "onSuccess:rec-1",
      "notice:success:Record saved.",
      "busy:false",
    ]);
  });

  it("supports a dynamic successMessage callback and skips setting notice when it returns null", async () => {
    const harness = createTestHarness();

    await runAdminAction(
      harness.handlers,
      async () => ({ ok: true as const, label: "Published." }),
      {
        successMessage: (res) => res.label,
      },
    );
    expect(harness.getState().notice).toEqual({ tone: "success", message: "Published." });

    await runAdminAction(harness.handlers, async () => ({ ok: false as const }), {
      successMessage: (res) => (res.ok ? "Saved." : null),
    });
    expect(harness.getState().notice).toBeNull();
  });

  it("handles thrown errors with a custom fallback message and resets busy in finally", async () => {
    const harness = createTestHarness();

    const result = await runAdminAction(
      harness.handlers,
      async () => {
        throw new Error("Network timeout");
      },
      {
        errorMessage: "Could not save record.",
      },
    );

    expect(result).toBeUndefined();
    expect(harness.getState()).toEqual({
      busy: false,
      notice: null,
      error: "Could not save record.",
    });
  });

  it("uses the thrown Error message or generic fallback when no errorMessage option is given", async () => {
    const harness = createTestHarness();

    await runAdminAction(harness.handlers, async () => {
      throw new Error("Server rejected request");
    });
    expect(harness.getState().error).toBe("Server rejected request");
    expect(harness.getState().busy).toBe(false);

    await runAdminAction(harness.handlers, async () => {
      throw "non-error-value";
    });
    expect(harness.getState().error).toBe("Something went wrong. Please try again.");
    expect(harness.getState().busy).toBe(false);
  });

  it("supports errorMessage resolver functions, errorTarget notice, and rethrow", async () => {
    const harness = createTestHarness();

    await runAdminAction(
      harness.handlers,
      async () => {
        throw new Error("boom");
      },
      {
        errorTarget: "notice",
        errorMessage: (err) => `Failed: ${err instanceof Error ? err.message : "unknown"}`,
      },
    );

    expect(harness.getState()).toEqual({
      busy: false,
      notice: { tone: "error", message: "Failed: boom" },
      error: null,
    });

    await expect(
      runAdminAction(
        harness.handlers,
        async () => {
          throw new Error("fatal");
        },
        {
          errorMessage: "Fatal failure.",
          rethrow: true,
        },
      ),
    ).rejects.toThrow("fatal");

    expect(harness.getState()).toEqual({
      busy: false,
      notice: null,
      error: "Fatal failure.",
    });
  });

  it("runs onBefore and onAfter callbacks on both success and failure, and respects trackBusy: false", async () => {
    const harness = createTestHarness();
    const order: string[] = [];

    await runAdminAction(
      harness.handlers,
      async () => {
        order.push("fn-ok");
        expect(harness.getState().busy).toBe(false);
        return "done";
      },
      {
        trackBusy: false,
        onBefore: () => order.push("before-ok"),
        onAfter: () => order.push("after-ok"),
      },
    );

    await runAdminAction(
      harness.handlers,
      async () => {
        order.push("fn-err");
        throw new Error("fail");
      },
      {
        trackBusy: false,
        errorMessage: "Failed.",
        onBefore: () => order.push("before-err"),
        onAfter: () => order.push("after-err"),
      },
    );

    expect(order).toEqual(["before-ok", "fn-ok", "after-ok", "before-err", "fn-err", "after-err"]);
    expect(harness.events.filter((entry) => entry.startsWith("busy:"))).toEqual([]);
  });

  it("resets busy before calling onAfter even if onBefore throws", async () => {
    const harness = createTestHarness();
    const afterSpy = vi.fn(() => {
      expect(harness.getState().busy).toBe(false);
    });

    await runAdminAction(harness.handlers, async () => "unreachable", {
      onBefore: () => {
        throw new Error("Setup failed");
      },
      onAfter: afterSpy,
      errorMessage: "Action failed before start.",
    });

    expect(afterSpy).toHaveBeenCalledTimes(1);
    expect(harness.getState()).toEqual({
      busy: false,
      notice: null,
      error: "Action failed before start.",
    });
  });
});
