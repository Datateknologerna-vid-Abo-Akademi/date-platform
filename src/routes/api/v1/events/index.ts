import { createFileRoute } from "@tanstack/react-router";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/app";
import { handleEventsListRequest } from "@/api/routes/events";

export const Route = createFileRoute("/api/v1/events/")({
  server: {
    handlers: {
      GET: ({ request }) => runApiHandler(request, (env) => handleEventsListRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
