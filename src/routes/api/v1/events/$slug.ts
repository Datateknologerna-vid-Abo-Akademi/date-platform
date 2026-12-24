import { createFileRoute } from "@tanstack/react-router";
import { handleEventDetailRequest } from "@/api/routes/events";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/events/$slug")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runApiHandler(request, (env) => handleEventDetailRequest(request, env, params.slug)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
