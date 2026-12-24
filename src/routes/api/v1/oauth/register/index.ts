import { createFileRoute } from "@tanstack/react-router";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/app";
import { handleOauthRegisterRequest } from "@/api/routes/agentaccess";

export const Route = createFileRoute("/api/v1/oauth/register/")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiHandler(request, (env) => handleOauthRegisterRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
