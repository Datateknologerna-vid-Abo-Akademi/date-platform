import { createFileRoute } from "@tanstack/react-router";
import { handleOauthRevokeRequest } from "@/api/routes/agentaccess";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/oauth/revoke")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiHandler(request, (env) => handleOauthRevokeRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
