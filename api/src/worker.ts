import "dotenv/config";
import { pool } from "./db/pool";
import { claimJob, finishJob, reclaimStale, PermanentError } from "./lib/jobs";
import { handleParseUpload } from "./lib/handleParseUpload";

const HANDLERS: Record<string, (payload: { uploadId: string }) => Promise<void>> = {
  parse_upload: handleParseUpload,
};

async function tick(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;
  try {
    await HANDLERS[job.type]?.(job.payload);
    await finishJob(job, true);
  } catch (e: any) {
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
      console.error("worker tick failed:", e);
    }
  }, 1_000);
  process.stdout.write("worker polling every 1s\n");
  process.on("SIGINT", () => { clearInterval(poll); pool.end().then(() => process.exit(0)); });
}
