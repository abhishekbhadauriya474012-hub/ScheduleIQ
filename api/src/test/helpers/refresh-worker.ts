// Helper child process worker for multi-process distributed concurrency tests
import "dotenv/config";
import { rotateRefreshToken, RefreshResult } from "../../lib/session";
import { pool } from "../../db/pool";

interface WorkerMessage {
  token: string;
  ip: string | null;
}

process.on("message", async (msg: WorkerMessage) => {
  const cookiesWritten: Record<string, { value: string; options: any }> = {};

  const mockRes: any = {
    cookie(name: string, value: string, options: any) {
      cookiesWritten[name] = { value, options };
    },
    clearCookie(name: string, options: any) {
      delete cookiesWritten[name];
    },
  };

  try {
    const result: RefreshResult = await rotateRefreshToken(msg.token, mockRes, msg.ip);
    if (process.send) {
      process.send({
        success: true,
        result,
        cookies: {
          access: cookiesWritten["siq_access"]?.value,
          refresh: cookiesWritten["siq_refresh"]?.value,
          csrf: cookiesWritten["siq_csrf"]?.value,
        },
      });
    }
  } catch (err: any) {
    if (process.send) {
      process.send({
        success: false,
        error: err?.message || String(err),
        code: err?.code,
      });
    }
  } finally {
    await pool.end();
    process.exit(0);
  }
});
