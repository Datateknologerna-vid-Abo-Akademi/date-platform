import { createFileRoute } from "@tanstack/react-router";
import { handleNewsListRequest } from "@/api/routes/news";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/runtime";

export const Route = createFileRoute("/api/v1/news/")({
  server: {
    handlers: {
      GET: ({ request }) => runApiHandler(request, (env) => handleNewsListRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
