// Phase 2 will fill this in: claim jobs (FOR UPDATE SKIP LOCKED), run parsers,
// retries with backoff, stale-lock reclaim. Placeholder so `npm run worker` boots.
setInterval(() => process.stdout.write("worker: no job types registered yet\n"), 60_000);
