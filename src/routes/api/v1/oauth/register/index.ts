import { createFileRoute } from "@tanstack/react-router";
import { handleOauthRegisterRequest } from "@/api/routes/agentaccess";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/oauth/register/")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiHandler(request, (env) => handleOauthRegisterRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
