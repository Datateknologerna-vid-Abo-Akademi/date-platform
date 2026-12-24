import { createFileRoute } from "@tanstack/react-router";
import { handleAuthRequest, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      ANY: ({ request }) => runApiHandler(request, (env) => handleAuthRequest(request, env)),
    },
  },
});
