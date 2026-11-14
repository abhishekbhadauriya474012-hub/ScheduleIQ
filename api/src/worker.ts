import "dotenv/config";
import { pool } from "./db/pool";
import { claimJob, finishJob, reclaimStale, PermanentError } from "./lib/jobs";
import { handleParseUpload } from "./lib/handleParseUpload";
import { log } from "./lib/logger";

const HANDLERS: Record<string, (payload: { uploadId: string }) => Promise<void>> = {
  parse_upload: handleParseUpload,
};

async function tick(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;
  const handler = HANDLERS[job.type];
  if (!handler) {
    // an unknown job type must never be marked done — that would silently
    // drop work; fail it permanently so it shows up in the jobs table
    log.error("no handler for job type", { type: job.type, jobId: job.id });
    await finishJob(job, false, `no handler for job type '${job.type}'`, true);
    return true;
  }
  try {
    await handler(job.payload);
    await finishJob(job, true);
    log.info("job processed", { type: job.type, jobId: job.id });
  } catch (e: any) {
    // log the error server-side only; job error text lands in jobs.last_error
    log.warn("job failed", { type: job.type, jobId: job.id, attempt: job.attempts, error: String(e?.message ?? e) });
    await finishJob(job, false, String(e), e instanceof PermanentError);
  }
  return true;
}

// Claim + run every pending job. Returns how many jobs were processed.
export async function runOnce(): Promise<number> {
  await reclaimStale();
  let n = 0;
  while (await tick()) n++;
  return n;
}

// Run only when executed directly (npm run worker), not when imported by tests.
const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("worker.ts");
if (invokedDirectly) {
  const poll = setInterval(async () => {
    try {
      await runOnce();
    } catch (e) {
      log.error("worker tick failed", { error: String((e as Error)?.message ?? e) });
    }
  }, 1_000);
  process.stdout.write("worker polling every 1s\n");
  const shutdown = () => {
    clearInterval(poll);
    pool.end().then(() => process.exit(0)).catch(() => process.exit(1));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
