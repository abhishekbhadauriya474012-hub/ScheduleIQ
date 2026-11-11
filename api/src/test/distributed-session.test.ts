// Multi-Process Distributed Refresh-Token Rotation Tests
// Verifies cross-process concurrency, family isolation, replay revocation,
// envelope encryption, tamper resilience, and deadlock freedom across real OS forks.
import "dotenv/config";
import { fork } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../db/pool";
import {
  constructEnvelopeAad,
  decryptEnvelope,
  encryptEnvelope,
  issueSession,
  resolveEnvelopeKey,
  revokeAllUserSessions,
  rotateRefreshToken,
  sha256hex,
} from "../lib/session";
import { TEST_PASSWORD } from "./helpers";

const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const workerPath = join(__dirname, "helpers/refresh-worker.ts");

function forkRefreshWorker(token: string, ip: string = "127.0.0.1"): Promise<any> {
  return new Promise((resolve, reject) => {
    // tsx loader so TypeScript worker runs directly
    const child = fork(workerPath, [], {
      execArgv: ["--import", "tsx"],
      env: { ...process.env },
    });

    child.on("message", (msg) => {
      resolve(msg);
    });

    child.on("error", (err) => {
      reject(err);
    });

    child.on("exit", (code) => {
      if (code !== 0) {
        // Handled via message or error
      }
    });

    child.send({ token, ip });
  });
}

suite("Distributed Refresh-Token Rotation (Multi-Process & Security)", () => {
  let testUserId: string;
  const stamp = Date.now();
  const testEmail = `dist-test-${stamp}@test.dev`;

  beforeAll(async () => {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, 'hash')
       RETURNING id`,
      [testEmail],
    );
    testUserId = res.rows[0].id;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [testUserId]);
  });

  async function createTestSession(ip: string = "127.0.0.1"): Promise<{
    refresh: string;
    familyId: string;
    tokenId: string;
  }> {
    const mockRes: any = {
      cookies: {} as Record<string, string>,
      cookie(name: string, value: string) {
        this.cookies[name] = value;
      },
      clearCookie() {},
    };

    await issueSession(mockRes, testUserId, ip);
    const rawRefresh = mockRes.cookies["siq_refresh"];
    const hash = sha256hex(rawRefresh);

    const { rows } = await pool.query<{ id: string; family_id: string }>(
      `SELECT id, family_id FROM refresh_tokens WHERE token_hash = $1`,
      [hash],
    );

    return {
      refresh: rawRefresh,
      familyId: rows[0].family_id,
      tokenId: rows[0].id,
    };
  }

  it("T-MP-01: 2 concurrent refresh requests across 2 separate OS processes both succeed without replay lockout", async () => {
    const session = await createTestSession();

    // Spawn 2 child processes simultaneously presenting the exact same refresh token
    const [p1, p2] = await Promise.all([
      forkRefreshWorker(session.refresh, "10.0.0.1"),
      forkRefreshWorker(session.refresh, "10.0.0.2"),
    ]);

    expect(p1.success).toBe(true);
    expect(p2.success).toBe(true);
    expect(p1.result).toBe("ok");
    expect(p2.result).toBe("ok");

    // Both processes must return valid cookies
    expect(p1.cookies.refresh).toBeTruthy();
    expect(p2.cookies.refresh).toBeTruthy();

    // Both processes return the exact same replacement token (one minted, one recovered from envelope)
    expect(p1.cookies.refresh).toBe(p2.cookies.refresh);

    // Database verification: exactly 1 new active token in the family
    const { rows } = await pool.query<{ count: string }>(
      `SELECT count(*) FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL`,
      [session.familyId],
    );
    expect(Number(rows[0].count)).toBe(1);
  });

  it("T-MP-02: 3 concurrent refresh requests across 3 separate OS processes all resolve cleanly", async () => {
    const session = await createTestSession();

    const [p1, p2, p3] = await Promise.all([
      forkRefreshWorker(session.refresh, "10.0.0.1"),
      forkRefreshWorker(session.refresh, "10.0.0.2"),
      forkRefreshWorker(session.refresh, "10.0.0.3"),
    ]);

    expect(p1.result).toBe("ok");
    expect(p2.result).toBe("ok");
    expect(p3.result).toBe("ok");

    expect(p1.cookies.refresh).toBe(p2.cookies.refresh);
    expect(p2.cookies.refresh).toBe(p3.cookies.refresh);

    const { rows } = await pool.query<{ count: string }>(
      `SELECT count(*) FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL`,
      [session.familyId],
    );
    expect(Number(rows[0].count)).toBe(1);
  });

  it("T-MP-03: Replay after leeway expiration revokes the family and replacement token", async () => {
    const session = await createTestSession();

    // 1. Initial rotation
    const r1 = await forkRefreshWorker(session.refresh);
    expect(r1.result).toBe("ok");
    const replacementToken = r1.cookies.refresh;

    // 2. Simulate expiration of the leeway window in the database
    await pool.query(
      `UPDATE refresh_tokens SET envelope_expires_at = now() - interval '1 second' WHERE family_id = $1`,
      [session.familyId],
    );

    // 3. Attacker presents the original token past leeway window
    const replayRes = await forkRefreshWorker(session.refresh);
    expect(replayRes.result).toBe("replay");

    // 4. Verification: family is revoked, and replacement token is also now revoked
    const fam = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM refresh_token_families WHERE id = $1`,
      [session.familyId],
    );
    expect(fam.rows[0].revoked_at).not.toBeNull();

    const tokens = await pool.query<{ count: string }>(
      `SELECT count(*) FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL`,
      [session.familyId],
    );
    expect(Number(tokens.rows[0].count)).toBe(0);

    // 5. Presenting the replacement token also fails
    const replacementAttempt = await forkRefreshWorker(replacementToken);
    expect(replacementAttempt.result).toBe("replay");
  });

  it("T-MP-04: Historical replay (3 generations back) revokes all descendant tokens", async () => {
    // Create chain: R1 -> R2 -> R3 -> R4
    const s1 = await createTestSession();

    const r2Res = await forkRefreshWorker(s1.refresh);
    expect(r2Res.result).toBe("ok");
    const r2 = r2Res.cookies.refresh;

    const r3Res = await forkRefreshWorker(r2);
    expect(r3Res.result).toBe("ok");
    const r3 = r3Res.cookies.refresh;

    const r4Res = await forkRefreshWorker(r3);
    expect(r4Res.result).toBe("ok");
    const r4 = r4Res.cookies.refresh;

    // Expire leeway windows on all prior tokens
    await pool.query(
      `UPDATE refresh_tokens SET envelope_expires_at = now() - interval '5 seconds' WHERE family_id = $1`,
      [s1.familyId],
    );

    // Replay R1 (root token from 3 generations ago)
    const replay = await forkRefreshWorker(s1.refresh);
    expect(replay.result).toBe("replay");

    // R4 (current active leaf) must now be revoked
    const r4Attempt = await forkRefreshWorker(r4);
    expect(r4Attempt.result).toBe("replay");

    const activeCount = await pool.query<{ count: string }>(
      `SELECT count(*) FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL`,
      [s1.familyId],
    );
    expect(Number(activeCount.rows[0].count)).toBe(0);
  });

  it("T-MP-05: Multi-device session isolation: replay on device 1 does not affect device 2", async () => {
    // Device 1 (Family 1)
    const dev1 = await createTestSession();
    // Device 2 (Family 2)
    const dev2 = await createTestSession();

    expect(dev1.familyId).not.toBe(dev2.familyId);

    // Rotate dev1
    const rotDev1 = await forkRefreshWorker(dev1.refresh);
    expect(rotDev1.result).toBe("ok");

    // Expire leeway on dev1
    await pool.query(
      `UPDATE refresh_tokens SET envelope_expires_at = now() - interval '1 second' WHERE family_id = $1`,
      [dev1.familyId],
    );

    // Trigger replay on dev1
    const dev1Replay = await forkRefreshWorker(dev1.refresh);
    expect(dev1Replay.result).toBe("replay");

    // Dev2 must remain completely intact and active
    const dev2Rotate = await forkRefreshWorker(dev2.refresh);
    expect(dev2Rotate.result).toBe("ok");
    expect(dev2Rotate.cookies.refresh).toBeTruthy();

    const dev2Family = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM refresh_token_families WHERE id = $1`,
      [dev2.familyId],
    );
    expect(dev2Family.rows[0].revoked_at).toBeNull();
  });

  it("T-MP-06: Concurrent revokeAllUserSessions vs refresh maintains lock hierarchy", async () => {
    const s = await createTestSession();

    // Concurrently trigger account-wide logout and token refresh
    const [logoutRes, refreshRes] = await Promise.all([
      revokeAllUserSessions(testUserId),
      forkRefreshWorker(s.refresh),
    ]);

    // Either refresh squeezed in first and was immediately wiped, or logout ran first and refresh saw revoked family
    const activeTokens = await pool.query<{ count: string }>(
      `SELECT count(*) FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`,
      [testUserId],
    );
    expect(Number(activeTokens.rows[0].count)).toBe(0);
  });

  it("T-MP-07: AES-256-GCM envelope tampering fails closed", async () => {
    const s = await createTestSession();
    const rot = await forkRefreshWorker(s.refresh);
    expect(rot.result).toBe("ok");

    // Tamper with the replacement envelope in the database
    await pool.query(
      `UPDATE refresh_tokens
       SET replacement_envelope = 'bad_iv:bad_tag:bad_cipher'
       WHERE family_id = $1 AND rotated_to IS NOT NULL`,
      [s.familyId],
    );

    // Presenting within leeway encounters decryption error -> fails closed (invalid)
    const tampered = await forkRefreshWorker(s.refresh);
    expect(tampered.result).toBe("invalid");
  });

  it("T-MP-08: AAD transposition across different rows fails closed", () => {
    const bundle = { access: "acc", refresh: "ref", csrf: "csrf" };
    const expiresAt = new Date(Date.now() + 3000);

    const { envelope, kid } = encryptEnvelope(
      bundle,
      "hashA",
      "tokenA",
      "userA",
      "familyA",
      expiresAt,
    );

    // Attempting to decrypt using a different token id or family id (transposition attack)
    expect(() => {
      decryptEnvelope(envelope, kid, "hashA", "tokenB", "userA", "familyA", expiresAt);
    }).toThrow();

    expect(() => {
      decryptEnvelope(envelope, kid, "hashA", "tokenA", "userA", "familyB", expiresAt);
    }).toThrow();
  });

  it("T-MP-09: Key rotation key-ring decrypts older envelope versions seamlessly", () => {
    const bundle = { access: "acc", refresh: "ref", csrf: "csrf" };
    const expiresAt = new Date(Date.now() + 3000);

    // Encrypt with v1
    const { envelope } = encryptEnvelope(
      bundle,
      "hash1",
      "token1",
      "user1",
      "family1",
      expiresAt,
      "v1",
    );

    // Decrypt specifying kid v1
    const decrypted = decryptEnvelope(
      envelope,
      "v1",
      "hash1",
      "token1",
      "user1",
      "family1",
      expiresAt,
    );
    expect(decrypted.refresh).toBe("ref");
  });
});
