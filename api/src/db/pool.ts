import { Pool } from "pg";

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

pool.on("error", (err) => (process.stderr.write(`pg pool error: ${err}\n`), 0));
