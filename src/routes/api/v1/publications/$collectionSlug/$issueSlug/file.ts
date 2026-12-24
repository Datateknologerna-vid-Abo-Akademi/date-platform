import { createFileRoute } from "@tanstack/react-router";
import { handlePublicationFileRequest } from "@/api/routes/publications";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/publications/$collectionSlug/$issueSlug/file")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runApiHandler(request, (env) =>
          handlePublicationFileRequest(request, env, params.collectionSlug, params.issueSlug),
        ),
      HEAD: ({ request, params }) =>
        runApiHandler(request, (env) =>
          handlePublicationFileRequest(request, env, params.collectionSlug, params.issueSlug),
        ),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
