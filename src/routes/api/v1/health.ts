import { createFileRoute } from "@tanstack/react-router";
import { apiMethodNotAllowedResponse, handleHealthRequest, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/health")({
  server: {
    handlers: {
      GET: ({ request }) => runApiHandler(request, (env) => handleHealthRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
