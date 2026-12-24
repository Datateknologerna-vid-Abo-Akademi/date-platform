import { createFileRoute } from "@tanstack/react-router";
import {
  handleOauthRegisterClientDeleteRequest,
  handleOauthRegisterClientGetRequest,
} from "@/api/routes/agentaccess";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/oauth/register/$clientId")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runApiHandler(request, (env) =>
          handleOauthRegisterClientGetRequest(request, env, params.clientId),
        ),
      DELETE: ({ request, params }) =>
        runApiHandler(request, (env) =>
          handleOauthRegisterClientDeleteRequest(request, env, params.clientId),
        ),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD", "DELETE"]),
    },
  },
});
