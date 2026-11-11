// DB-gated suites share the dev Postgres/Redis instance; parallel files steal
// each other's jobs through the shared queue (runOnce claims ANY pending job),
// so test files must run sequentially. Measured cost: ~35s vs ~24s.
export default { test: { fileParallelism: false } };
