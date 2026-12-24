import { createFileRoute } from "@tanstack/react-router";
import { apiMethodNotAllowedResponse, runApiHandler } from "@/api/app";
import { handleNewsAtomFeedRequest } from "@/api/routes/news";

export const Route = createFileRoute("/api/v1/news/feed.xml")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runApiHandler(request, (env) => handleNewsAtomFeedRequest(request, env)),
      ANY: () => apiMethodNotAllowedResponse(["GET", "HEAD"]),
    },
  },
});
