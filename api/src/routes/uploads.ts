import { Router } from "express";
import multer from "multer";
import { pool } from "../db/pool";
import { requireAuth } from "../middleware/auth";
import { enqueue } from "../lib/jobs";
import { removeStored, safeStoredKey, uploadRoot } from "../lib/storage";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const ALLOWED = new Set(["xer", "xml"]);
const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

// Common rule: every row is checked against the owner via project join —
// cross-account access is a plain 404 (no existence leak).
async function ownedProject(req: any): Promise<string | null> {
  const { rows } = await pool.query(`SELECT id FROM projects WHERE id=$1 AND user_id=$2`, [req.params.id, (req as any).userId]);
  return rows[0]?.id ?? null;
}

async function ownedUpload(req: any): Promise<Record<string, any> | null> {
  const { rows } = await pool.query(
    `SELECT u.id, u.filename, u.size_bytes, u.ext, u.status, u.error_log, u.created_at
     FROM uploads u JOIN projects p ON p.id = u.project_id
     WHERE u.id=$1 AND p.user_id=$2`,
    [req.params.id, (req as any).userId],
  );
  return rows[0] ?? null;
}

// Scoped to /api/projects (in app.ts)
export const projectUploadsRouter = Router();
projectUploadsRouter.use(requireAuth);

projectUploadsRouter.post(
  "/:id/uploads",
  wrap(async (req, res) => {
    if (!(await ownedProject(req))) return badReq(res, "project", "not found", 404);
    // shortcut: content validation (magic bytes / header check) lands with the
    // real parsers; today we enforce extension, emptiness, and size only
    const maxBytes = Number(process.env.UPLOAD_MAX_MB ?? 50) * 1024 * 1024;
    const storedKey = safeStoredKey((req as any).userId);

    const uploader = multer({
      storage: multer.diskStorage({ destination: uploadRoot(), filename: (_r, _f, cb) => cb(null, storedKey) }),
      limits: { fileSize: maxBytes, files: 1 },
      fileFilter: (_r, file, cb) => {
        const ext = /\.([a-z0-9]+)$/i.exec(file.originalname)?.[1]?.toLowerCase();
        if (!ext || !ALLOWED.has(ext)) return cb(new Error("unsupported-extension"));
        cb(null, true);
      },
    });

    uploader.single("file")(req, res, async (err: any) => {
      const file = (req as any).file as { originalname: string; size: number } | undefined;
      if (err)
        return badReq(
          res,
          "file",
          err.message === "unsupported-extension"
            ? `unsupported file type — allowed: ${[...ALLOWED].map((e) => "." + e).join(", ")}`
            : err.code === "LIMIT_FILE_SIZE"
              ? `file exceeds the ${process.env.UPLOAD_MAX_MB ?? 50} MB limit`
              : "upload rejected",
          400,
        );
      if (!file)
        return badReq(res, "file", `missing file — send multipart field "file" (.xer or .xml)`);
      if (file.size === 0) {
        await removeStored(storedKey);
        return badReq(res, "file", "empty files are not accepted");
      }

      const client = await pool.connect();
      try {
        // File row + parse job commit atomically: a stored file always has
        // exactly one job, enqueued only after this commit.
        await client.query("BEGIN");
        const { rows } = await client.query(
          `INSERT INTO uploads (project_id, filename, stored_key, size_bytes, ext)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, filename, status, created_at`,
          [req.params.id, file.originalname.slice(Math.max(file.originalname.lastIndexOf("/"), file.originalname.lastIndexOf("\\")) + 1), storedKey, file.size, /\.([a-z0-9]+)$/i.exec(file.originalname)![1].toLowerCase()],
        );
        await enqueue(client, "parse_upload", rows[0].id);
        await client.query("COMMIT");
        res.status(201).json(rows[0]);
      } catch (e) {
        await client.query("ROLLBACK");
        await removeStored(storedKey);
        throw e;
      } finally {
        client.release();
      }
    });
  }),
);

projectUploadsRouter.get(
  "/:id/uploads",
  wrap(async (req, res) => {
    if (!(await ownedProject(req))) return badReq(res, "project", "not found", 404);
    const { rows } = await pool.query(
      `SELECT id, filename, size_bytes, ext, status, created_at
       FROM uploads WHERE project_id=$1 ORDER BY created_at DESC`,
      [req.params.id],
    );
    res.json(rows);
  }),
);

// Scoped to /api/uploads (in app.ts)
export const uploadRouter = Router();
uploadRouter.use(requireAuth);

uploadRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const upload = await ownedUpload(req);
    if (!upload) return badReq(res, "upload", "not found", 404);
    const { error_log, ...rest } = upload;
    res.json(rest);
  }),
);

uploadRouter.get(
  "/:id/metrics",
  wrap(async (req, res) => {
    const upload = await ownedUpload(req);
    if (!upload) return badReq(res, "upload", "not found", 404);
    if (upload.status === "parse_failed")
      return res.status(422).json({ status: upload.status, error_log: upload.error_log });
    if (upload.status !== "parsed") return res.status(409).json({ status: upload.status });
    res.status(409).json({ status: "parsed" }); // metrics land with the engine (Phase 3)
  }),
);
