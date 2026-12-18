import type { PlatformEnv } from "@/platform/env";
import { type PlatformJob, PlatformJobSchema } from "./types";

/**
 * Enqueues a typed background job onto Cloudflare Queues.
 * Only call AFTER the originating D1 write has succeeded (matching DaTe's
 * `enqueue_task_on_commit` safety invariant so consumers never read missing rows).
 */
export async function enqueueJob(env: Pick<PlatformEnv, "JOBS">, job: PlatformJob): Promise<void> {
  const validated = PlatformJobSchema.parse(job);
  await env.JOBS.send(validated);
}
