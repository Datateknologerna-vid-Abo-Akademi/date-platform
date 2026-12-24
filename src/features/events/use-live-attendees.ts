import * as React from "react";

export interface PublicAttendeeItem {
  id: string;
  attendeeNr: number;
  displayName: string;
  anonymous?: boolean;
  publicPreferences: Record<string, string | boolean>;
  createdAt: Date | string;
}

interface RegistrationBroadcastMessage {
  type: "attendee.registered";
  eventSlug: string;
  displayName: string;
  anonymous?: boolean;
  attendeeNr: number;
  publicPreferences?: Record<string, string | boolean>;
  totalCount: number;
  timestamp: string;
}

interface RoomSnapshotMessage {
  type: "room.snapshot";
  attendeeCount: number;
  activeViewers?: number;
}

interface RoomInvalidateMessage {
  type: "room.invalidate";
  eventSlug?: string;
  timestamp?: string;
}

type LiveEventSocketMessage =
  | Partial<RegistrationBroadcastMessage>
  | Partial<RoomSnapshotMessage>
  | Partial<RoomInvalidateMessage>;

export interface LiveAttendeesResyncResult {
  attendees: PublicAttendeeItem[];
  attendeeCount: number;
}

export interface UseLiveAttendeesOptions {
  initialAttendeeCount?: number;
  onResync?: () => Promise<LiveAttendeesResyncResult | null>;
}

export const INITIAL_BACKOFF_MS = 1_000;
export const MIN_RECONNECT_DELAY_MS = 500;
export const MAX_BACKOFF_MS = 30_000;

/**
 * Computes a jittered reconnect delay using equal jitter (`[0.5x, 1.0x]` of the
 * current backoff window, bounded within `[MIN_RECONNECT_DELAY_MS, MAX_BACKOFF_MS]`)
 * so mass disconnects do not trigger a synchronized reconnect storm.
 */
export function computeReconnectDelayMs(backoffMs: number, randomValue = Math.random()): number {
  const safeBackoff = Number.isFinite(backoffMs)
    ? Math.min(MAX_BACKOFF_MS, Math.max(MIN_RECONNECT_DELAY_MS, backoffMs))
    : INITIAL_BACKOFF_MS;
  const clampedRand = Number.isFinite(randomValue) ? Math.min(1, Math.max(0, randomValue)) : 0.5;
  const jittered = Math.round(safeBackoff * (0.5 + clampedRand * 0.5));
  return Math.min(MAX_BACKOFF_MS, Math.max(MIN_RECONNECT_DELAY_MS, jittered));
}

/**
 * Inserts a live attendee into a list ordered ascending by `attendeeNr`:
 * - Suppresses duplicates (returning `prev` unchanged to avoid wasted re-renders)
 * - O(1) append fast path when empty or strictly greater than the tail
 * - Binary-search ordered splice for out-of-order arrivals (no full `.sort()`)
 */
export function insertLiveAttendeeSorted(
  prev: PublicAttendeeItem[],
  incoming: PublicAttendeeItem,
): PublicAttendeeItem[] {
  if (prev.length === 0) {
    return [incoming];
  }
  const last = prev[prev.length - 1];
  if (last) {
    if (incoming.attendeeNr > last.attendeeNr) {
      return [...prev, incoming];
    }
    if (incoming.attendeeNr === last.attendeeNr) {
      return prev;
    }
  }

  let lo = 0;
  let hi = prev.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = prev[mid];
    if (!item || item.attendeeNr < incoming.attendeeNr) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (prev[lo]?.attendeeNr === incoming.attendeeNr) {
    return prev;
  }
  const next = prev.slice();
  next.splice(lo, 0, incoming);
  return next;
}

/**
 * Subscribes to `/ws/events/:eventId` (backed by `EventRegistrationRoom` DO),
 * appends incoming registrations in real time, and resynchronizes from D1 on
 * reconnect, initial snapshot mismatch, or `room.invalidate` broadcasts.
 *
 * Parity with DaTe 2.0 `live-attendee-list.js`: reconnects with capped exponential
 * backoff (1s doubling to 30s, reset once a connection stays open).
 */
export function useLiveAttendees(
  storageEventId: string,
  initialAttendees: PublicAttendeeItem[],
  options?: UseLiveAttendeesOptions,
): {
  attendees: PublicAttendeeItem[];
  attendeeCount: number;
  connected: boolean;
  resync: () => Promise<void>;
} {
  const initialCount = options?.initialAttendeeCount ?? initialAttendees.length;
  const [attendees, setAttendees] = React.useState<PublicAttendeeItem[]>(initialAttendees);
  const [attendeeCount, setAttendeeCount] = React.useState<number>(initialCount);
  const [connected, setConnected] = React.useState(false);

  const attendeesRef = React.useRef<PublicAttendeeItem[]>(initialAttendees);
  const attendeeCountRef = React.useRef<number>(initialCount);
  const onResyncRef = React.useRef(options?.onResync);
  const resyncInFlightRef = React.useRef(false);
  const resyncQueuedRef = React.useRef(false);
  const mountedRef = React.useRef(true);

  onResyncRef.current = options?.onResync;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    attendeesRef.current = initialAttendees;
    attendeeCountRef.current = initialCount;
    setAttendees(initialAttendees);
    setAttendeeCount(initialCount);
  }, [initialAttendees, initialCount]);

  const resync = React.useCallback(async () => {
    const fetcher = onResyncRef.current;
    if (!fetcher) return;
    if (resyncInFlightRef.current) {
      resyncQueuedRef.current = true;
      return;
    }
    resyncInFlightRef.current = true;
    try {
      do {
        resyncQueuedRef.current = false;
        const fresh = await fetcher();
        if (fresh && mountedRef.current) {
          attendeesRef.current = fresh.attendees;
          attendeeCountRef.current = fresh.attendeeCount;
          setAttendees(fresh.attendees);
          setAttendeeCount(fresh.attendeeCount);
        }
      } while (resyncQueuedRef.current && mountedRef.current);
    } catch {
      // Transient resync failures leave the current list intact; next reconnect or event retries.
    } finally {
      resyncInFlightRef.current = false;
    }
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let closed = false;
    let hasConnectedOnce = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = INITIAL_BACKOFF_MS;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws/events/${encodeURIComponent(storageEventId)}`;

    function connect() {
      if (closed) return;
      socket = new WebSocket(wsUrl);

      socket.addEventListener("open", () => {
        setConnected(true);
        backoffMs = INITIAL_BACKOFF_MS;
        if (hasConnectedOnce) {
          void resync();
        }
        hasConnectedOnce = true;
      });

      socket.addEventListener("message", (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as LiveEventSocketMessage;
          if (payload.type === "attendee.registered" && typeof payload.attendeeNr === "number") {
            const incomingNr = payload.attendeeNr;
            const incomingName = payload.displayName ?? "Anonym";
            const incomingAnonymous =
              Boolean(payload.anonymous) || payload.displayName === "Anonym";
            const incomingTime = payload.timestamp ?? new Date().toISOString();

            setAttendees((prev) => {
              const next = insertLiveAttendeeSorted(prev, {
                id: `live_${incomingNr}`,
                attendeeNr: incomingNr,
                displayName: incomingName,
                anonymous: incomingAnonymous,
                publicPreferences: payload.publicPreferences ?? {},
                createdAt: incomingTime,
              });
              if (next !== prev) {
                attendeesRef.current = next;
              }
              return next;
            });

            if (typeof payload.totalCount === "number") {
              attendeeCountRef.current = payload.totalCount;
              setAttendeeCount(payload.totalCount);
            } else {
              setAttendeeCount((prev) => {
                const next = Math.max(prev + 1, attendeesRef.current.length);
                attendeeCountRef.current = next;
                return next;
              });
            }
            return;
          }

          if (payload.type === "room.snapshot" && typeof payload.attendeeCount === "number") {
            const snapshotCount = payload.attendeeCount;
            const localCount = attendeeCountRef.current;
            attendeeCountRef.current = snapshotCount;
            setAttendeeCount(snapshotCount);
            if (snapshotCount !== localCount) {
              void resync();
            }
            return;
          }

          if (payload.type === "room.invalidate") {
            void resync();
          }
        } catch {
          // Ignore non-JSON control frames such as pong.
        }
      });

      socket.addEventListener("close", () => {
        setConnected(false);
        if (closed) return;
        const delayMs = computeReconnectDelayMs(backoffMs);
        backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
        reconnectTimer = setTimeout(() => {
          connect();
        }, delayMs);
      });

      socket.addEventListener("error", () => {
        socket?.close();
      });
    }

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      socket?.close();
    };
  }, [storageEventId, resync]);

  return { attendees, attendeeCount, connected, resync };
}
