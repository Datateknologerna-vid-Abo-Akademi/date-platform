import { createFileRoute } from "@tanstack/react-router";
import { handleUploadFinalizeRequest } from "@/api/routes/uploads";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/uploads/finalize")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiHandler(request, (env) => handleUploadFinalizeRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
