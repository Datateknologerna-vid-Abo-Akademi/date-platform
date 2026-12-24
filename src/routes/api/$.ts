import { createFileRoute } from "@tanstack/react-router";
import { apiNotFoundResponse } from "@/api/runtime";

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: {
      ANY: () => apiNotFoundResponse(),
    },
  },
});
