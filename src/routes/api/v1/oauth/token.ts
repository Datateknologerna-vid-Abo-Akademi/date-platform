import { createFileRoute } from "@tanstack/react-router";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/app";
import { handleOauthTokenRequest } from "@/api/routes/agentaccess";

export const Route = createFileRoute("/api/v1/oauth/token")({
  server: {
    handlers: {
      POST: ({ request }) => runApiHandler(request, (env) => handleOauthTokenRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
