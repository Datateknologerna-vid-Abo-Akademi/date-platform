import { createFileRoute } from "@tanstack/react-router";
import { handleEventsIcsFeedRequest } from "@/api/routes/events";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/events/feed.ics")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runApiHandler(request, (env) => handleEventsIcsFeedRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
