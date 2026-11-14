import { useRef, useState } from "react";
import { ApiError, uploadSchedule } from "../api";
import { FieldError, Upload } from "../api";
import { FieldMessage } from "./form";

const ACCEPTED = [".xer", ".xml"];

export function UploadSchedule({ projectId, onUploaded }: { projectId: string; onUploaded(u: Upload): void }) {
  const [progress, setProgress] = useState<number | null>(null); // 0–100 while uploading
  const [phase, setPhase] = useState<"idle" | "uploading" | "done" | "error">("idle");
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);
  const [lastUploaded, setLastUploaded] = useState<Upload | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function send(file: File) {
    if (phase === "uploading") return;
    // client-side mirror of the API's extension whitelist — rejects before a byte leaves the browser
    if (!ACCEPTED.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      setErrors([{ field: "file", message: `Unsupported file type — allowed: ${ACCEPTED.join(", ")}` }]);
      setPhase("error");
      return;
    }
    setErrors([]);
    setMessage("");
    setPhase("uploading");
    setProgress(0);
    try {
      const upload = await uploadSchedule(projectId, file, setProgress);
      // Upload is HTTP-complete here. The parse itself runs in the background
      // worker and is tracked separately via the status polling. Explicitly
      // distinguished in the UI: "stored" ≠ "parsed".
      setLastUploaded(upload);
      setPhase("done");
      setProgress(null);
      onUploaded(upload);
    } catch (e) {
      setProgress(null);
      setPhase("error");
      if (e instanceof ApiError) {
        setErrors(e.fieldErrors);
        setMessage(e.kind === "validation" ? e.message : e.message);
      } else setMessage("Unexpected error during upload.");
    }
  }

  function reset() {
    setPhase("idle");
    setLastUploaded(null);
    setErrors([]);
    setMessage("");
  }

  return (
    <section className="card upload-panel">
      <h2>Upload schedule</h2>
      <p className="muted">Primavera P6 files (.xer or .xml). Files are validated before anything is stored.</p>

      <div
        className={`dropzone ${dragging ? "dropzone-active" : ""}`}
        role="button"
        tabIndex={0}
        aria-label="Choose a schedule file to upload"
        aria-disabled={phase === "uploading"}
        onClick={() => phase !== "uploading" && inputRef.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (phase !== "uploading") inputRef.current?.click(); } }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file && phase !== "uploading") void send(file);
        }}
      >
        {phase === "uploading" ? (
          <div>
            <div className="progress" role="progressbar" aria-valuenow={progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
              <div className="progress-fill" style={{ width: `${progress ?? 0}%` }} />
            </div>
            <p className="muted">Uploading… {progress ?? 0}%</p>
          </div>
        ) : (
          <div><span className="upload-symbol" aria-hidden="true">↥</span><p>
            Drop a file here, or <span className="link">choose a file</span>
          </p><span className="small muted">Primavera P6 · XER or XML</span></div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(",")}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void send(file);
            e.target.value = ""; // allow re-uploading the same file
          }}
        />
      </div>

      <FieldMessage name="file" errors={errors} fallbackError={message} />

      {phase === "done" && lastUploaded && (
        <div className="state state-ok" role="status">
          <p>
            Upload complete — <strong>{lastUploaded.filename}</strong> is stored and queued. Parsing continues in the
            background; progress updates appear in the table below when the worker finishes.{" "}
            <button className="btn btn-ghost" onClick={reset} type="button">
              Upload another file
            </button>
          </p>
        </div>
      )}
    </section>
  );
}
