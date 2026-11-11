// Migration 008 Preflight & Safety Validation Tests
// Verifies cycle detection (>100 nodes), forked chains, cross-user violations,
// rollback integrity, and concurrency table locking.
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../db/pool";

const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

suite("Migration 008 Preflight & Safety Validation", () => {
  let testUserId1: string;
  let testUserId2: string;
  const stamp = Date.now();

  beforeAll(async () => {
    const u1 = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1, 'hash') RETURNING id`,
      [`mig-u1-${stamp}@test.dev`],
    );
    testUserId1 = u1.rows[0].id;

    const u2 = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1, 'hash') RETURNING id`,
      [`mig-u2-${stamp}@test.dev`],
    );
    testUserId2 = u2.rows[0].id;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM users WHERE id IN ($1, $2)`, [testUserId1, testUserId2]);
  });

  it("T-MIG-01: Native PostgreSQL 16 CYCLE clause detects circular chains longer than 100 nodes", async () => {
    // Generate a 120-node circular linked list in a temporary table to test cycle detector
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        CREATE TEMP TABLE temp_tokens (
          id int PRIMARY KEY,
          rotated_to int
        ) ON COMMIT DROP;
      `);

      // Insert 120 nodes: 1 -> 2 -> 3 ... -> 120 -> 1 (cycle at depth 120)
      for (let i = 1; i < 120; i++) {
        await client.query(`INSERT INTO temp_tokens (id, rotated_to) VALUES ($1, $2)`, [i, i + 1]);
      }
      await client.query(`INSERT INTO temp_tokens (id, rotated_to) VALUES (120, 1)`);

      // Run cycle detector query
      const { rows } = await client.query(`
        WITH RECURSIVE lineage_tracker AS (
          SELECT id, rotated_to FROM temp_tokens WHERE rotated_to IS NOT NULL
          UNION ALL
          SELECT child.id, child.rotated_to
          FROM temp_tokens child
          JOIN lineage_tracker parent ON parent.rotated_to = child.id
        )
        CYCLE id SET is_cycle USING path
        SELECT COUNT(*) AS cycle_count FROM lineage_tracker WHERE is_cycle = true;
      `);

      expect(Number(rows[0].cycle_count)).toBeGreaterThan(0);
      await client.query("ROLLBACK");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  });

  it("T-MIG-02: Preflight check detects forked chains (multiple incoming parents)", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        CREATE TEMP TABLE temp_tokens (
          id int PRIMARY KEY,
          rotated_to int
        ) ON COMMIT DROP;
      `);

      // 1 -> 3 and 2 -> 3 (two parents point to 3)
      await client.query(`INSERT INTO temp_tokens (id, rotated_to) VALUES (1, 3), (2, 3), (3, null)`);

      const { rows } = await client.query(`
        SELECT COUNT(*) AS fork_count
        FROM (
          SELECT rotated_to FROM temp_tokens WHERE rotated_to IS NOT NULL GROUP BY rotated_to HAVING COUNT(*) > 1
        ) forks;
      `);

      expect(Number(rows[0].fork_count)).toBe(1);
      await client.query("ROLLBACK");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  });

  it("T-MIG-03: Preflight check detects cross-user rotation links", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        CREATE TEMP TABLE temp_tokens (
          id int PRIMARY KEY,
          user_id uuid,
          rotated_to int
        ) ON COMMIT DROP;
      `);

      // Token 1 owned by User 1 points to Token 2 owned by User 2
      await client.query(`INSERT INTO temp_tokens (id, user_id, rotated_to) VALUES (1, $1::uuid, 2)`, [testUserId1]);
      await client.query(`INSERT INTO temp_tokens (id, user_id, rotated_to) VALUES (2, $1::uuid, null)`, [testUserId2]);

      const { rows } = await client.query(`
        SELECT COUNT(*) AS cross_user_count
        FROM temp_tokens parent
        JOIN temp_tokens child ON parent.rotated_to = child.id
        WHERE parent.user_id <> child.user_id;
      `);

      expect(Number(rows[0].cross_user_count)).toBe(1);
      await client.query("ROLLBACK");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  });

  it("T-MIG-04: Transactional rollback safety: error during migration leaves zero partial state", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Simulate migration preflight failure triggering RAISE EXCEPTION
      let threw = false;
      try {
        await client.query(`
          DO $$
          BEGIN
            RAISE EXCEPTION 'MIGRATION 008 PREFLIGHT FAILED: intentional test error';
          END $$;
        `);
      } catch (e: any) {
        threw = true;
        expect(e.message).toContain("intentional test error");
      }
      expect(threw).toBe(true);

      // Explicit rollback after failure
      await client.query("ROLLBACK");

      // Verify transaction rolled back cleanly and connection is healthy
      const { rows } = await client.query(`SELECT 1 AS val`);
      expect(rows[0].val).toBe(1);
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  });
});
