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

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

/**
 * Subscribes to `/ws/events/:storageEventId` (backed by `EventRegistrationRoom` DO)
 * and appends incoming registrations in real time.
 *
 * Parity with DaTe 2.0 `live-attendee-list.js`: reconnects with capped exponential
 * backoff (1s doubling to 30s, reset once a connection stays open).
 */
export function useLiveAttendees(
  storageEventId: string,
  initialAttendees: PublicAttendeeItem[],
): { attendees: PublicAttendeeItem[]; connected: boolean } {
  const [attendees, setAttendees] = React.useState<PublicAttendeeItem[]>(initialAttendees);
  const [connected, setConnected] = React.useState(false);

  React.useEffect(() => {
    setAttendees(initialAttendees);
  }, [initialAttendees]);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let closed = false;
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
      });

      socket.addEventListener("message", (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as Partial<RegistrationBroadcastMessage>;
          if (payload.type === "attendee.registered" && typeof payload.attendeeNr === "number") {
            const incomingNr = payload.attendeeNr;
            const incomingName = payload.displayName ?? "Anonym";
            const incomingAnonymous =
              Boolean(payload.anonymous) || payload.displayName === "Anonym";
            const incomingTime = payload.timestamp ?? new Date().toISOString();

            setAttendees((prev) => {
              if (prev.some((item) => item.attendeeNr === incomingNr)) {
                return prev;
              }
              return [
                ...prev,
                {
                  id: `live_${incomingNr}`,
                  attendeeNr: incomingNr,
                  displayName: incomingName,
                  anonymous: incomingAnonymous,
                  publicPreferences: payload.publicPreferences ?? {},
                  createdAt: incomingTime,
                },
              ].sort((a, b) => a.attendeeNr - b.attendeeNr);
            });
          }
        } catch {
          // Ignore non-JSON control frames such as pong.
        }
      });

      socket.addEventListener("close", () => {
        setConnected(false);
        if (closed) return;
        reconnectTimer = setTimeout(() => {
          backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
          connect();
        }, backoffMs);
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
  }, [storageEventId]);

  return { attendees, connected };
}
