import { createFileRoute } from "@tanstack/react-router";
import { handleEventsListRequest } from "@/api/routes/events";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/events/")({
  server: {
    handlers: {
      GET: ({ request }) => runApiHandler(request, (env) => handleEventsListRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
