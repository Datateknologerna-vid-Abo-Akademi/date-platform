import * as React from "react";

export type AdminNoticeState = {
  tone: "success" | "error";
  message: string;
} | null;

export interface AdminActionStateHandlers {
  setBusy: (busy: boolean) => void;
  setNotice: (notice: AdminNoticeState) => void;
  setError: (error: string | null) => void;
}

export interface RunAdminActionOptions<TResult> {
  /** Message shown when `fn` throws. Defaults to the thrown Error message or a generic fallback. */
  errorMessage?: string | ((error: unknown) => string);
  /** Target banner for caught errors: `"error"` (default) or `"notice"`. */
  errorTarget?: "error" | "notice";
  /** Optional success notice shown after `fn`, `invalidate`, and `onSuccess` complete. */
  successMessage?: string | ((result: TResult) => string | null | undefined);
  /** Optional invalidation step (for example `() => router.invalidate()`) run after `fn` resolves. */
  invalidate?: () => unknown;
  /** Optional callback run after `fn` (and `invalidate`, if provided) resolves. */
  onSuccess?: (result: TResult) => Promise<void> | void;
  /** Optional callback invoked right before `fn` runs (after messages are cleared and `busy` is set). */
  onBefore?: () => void;
  /** Optional callback invoked in `finally` after `busy` is reset. */
  onAfter?: () => void;
  /** Whether to toggle the shared `busy` flag around the action. Defaults to `true`. */
  trackBusy?: boolean;
  /** Whether to rethrow caught errors after recording the error message. Defaults to `false`. */
  rethrow?: boolean;
}

function resolveErrorMessage(
  error: unknown,
  errorMessage?: string | ((error: unknown) => string),
): string {
  if (typeof errorMessage === "function") {
    return errorMessage(error);
  }
  if (typeof errorMessage === "string" && errorMessage.length > 0) {
    return errorMessage;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

/**
 * Pure async runner backing `useAdminFormAction`. Clears prior messages, tracks
 * busy state safely in `finally`, supports optional invalidation and success
 * callbacks, and never swallows errors silently.
 */
export async function runAdminAction<TResult>(
  handlers: AdminActionStateHandlers,
  fn: () => Promise<TResult>,
  options: RunAdminActionOptions<TResult> = {},
): Promise<TResult | undefined> {
  const {
    errorMessage,
    errorTarget = "error",
    successMessage,
    invalidate,
    onSuccess,
    onBefore,
    onAfter,
    trackBusy = true,
    rethrow = false,
  } = options;

  handlers.setNotice(null);
  handlers.setError(null);
  if (trackBusy) {
    handlers.setBusy(true);
  }

  try {
    onBefore?.();
    const result = await fn();
    if (invalidate) {
      await invalidate();
    }
    if (onSuccess) {
      await onSuccess(result);
    }
    const resolvedNotice =
      typeof successMessage === "function" ? successMessage(result) : successMessage;
    if (resolvedNotice) {
      handlers.setNotice({ tone: "success", message: resolvedNotice });
    }
    return result;
  } catch (err) {
    const message = resolveErrorMessage(err, errorMessage);
    if (errorTarget === "notice") {
      handlers.setNotice({ tone: "error", message });
    } else {
      handlers.setError(message);
    }
    if (rethrow) {
      throw err;
    }
    return undefined;
  } finally {
    if (trackBusy) {
      handlers.setBusy(false);
    }
    onAfter?.();
  }
}

export interface UseAdminFormActionOptions {
  /** Default invalidation callback (for example `() => router.invalidate()`) used when `run` passes `invalidate: true`. */
  invalidate?: () => unknown;
}

export interface UseAdminFormActionRunOptions<TResult>
  extends Omit<RunAdminActionOptions<TResult>, "invalidate"> {
  /** Pass `true` to call the hook's `invalidate` callback, or provide a custom callback. */
  invalidate?: boolean | (() => unknown);
}

/**
 * Composable form/action state helper for admin CRUD routes.
 * Manages `busy`, `notice`, and `error` state alongside a `run` helper.
 */
export function useAdminFormAction(config: UseAdminFormActionOptions = {}) {
  const [notice, setNotice] = React.useState<AdminNoticeState>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const invalidateRef = React.useRef(config.invalidate);
  invalidateRef.current = config.invalidate;

  const clearMessages = React.useCallback(() => {
    setNotice(null);
    setError(null);
  }, []);

  const run = React.useCallback(
    <TResult>(
      fn: () => Promise<TResult>,
      options: UseAdminFormActionRunOptions<TResult> = {},
    ): Promise<TResult | undefined> => {
      const { invalidate, ...rest } = options;
      const resolvedInvalidate =
        invalidate === true
          ? invalidateRef.current
          : typeof invalidate === "function"
            ? invalidate
            : undefined;
      return runAdminAction({ setBusy, setNotice, setError }, fn, {
        ...rest,
        invalidate: resolvedInvalidate,
      });
    },
    [],
  );

  return {
    notice,
    setNotice,
    error,
    setError,
    busy,
    setBusy,
    clearMessages,
    run,
  };
}
