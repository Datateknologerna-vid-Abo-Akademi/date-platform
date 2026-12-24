import { createFileRoute } from "@tanstack/react-router";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/app";
import { handleUploadPresignRequest } from "@/api/routes/uploads";

export const Route = createFileRoute("/api/v1/uploads/presign")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiHandler(request, (env) => handleUploadPresignRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["POST"]),
    },
  },
});
