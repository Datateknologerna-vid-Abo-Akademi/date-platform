import { createFileRoute } from "@tanstack/react-router";
import { handleOauthTokenRequest } from "@/api/routes/agentaccess";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/oauth/token")({
  server: {
    handlers: {
      POST: ({ request }) => runApiHandler(request, (env) => handleOauthTokenRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
