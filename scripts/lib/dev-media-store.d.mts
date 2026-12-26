import type { IncomingMessage, ServerResponse } from "node:http";

export const DEV_MEDIA_PREFIX: string;

export function resolveDevMediaPaths(
  mediaRoot: string,
  urlPathname: string,
): { visibility: "public" | "private"; filePath: string; metaPath: string } | null;

export function handleDevMediaRequest(options: {
  req: IncomingMessage;
  res: ServerResponse;
  mediaRoot: string;
}): boolean;
