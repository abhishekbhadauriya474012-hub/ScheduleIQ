import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, Upload, UploadStatus, listUploads } from "../api";

const ACTIVE: UploadStatus[] = ["uploaded", "processing"];
const POLL_MS = 2000;

/**
 * Fetches a project's uploads and polls while any upload still needs
 * background work. Guarantees:
 * - interval always cleared on unmount (effect re-run replaces it atomically)
 * - never two requests in flight at once (in-flight ref guard)
 * - polling auto-stops when every upload reaches a terminal state
 */
export function useUploads(projectId: string | undefined) {
  const [uploads, setUploads] = useState<Upload[] | null>(null);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  const needsPoll = (list: Upload[] | null) => !!list?.some((u) => ACTIVE.includes(u.status));

  const refresh = useCallback(async () => {
    if (!projectId || inFlight.current) return;
    inFlight.current = true;
    try {
      const list = await listUploads(projectId);
      setError("");
      setUploads(list);
      // schedule or cancel polling based on what came back
      if (needsPoll(list)) {
        if (!timer.current) timer.current = setInterval(() => void refresh(), POLL_MS);
      } else stop();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error while loading uploads.");
      setUploads((prev) => prev); // keep stale list; polling continues for active rows
    } finally {
      inFlight.current = false;
    }
  }, [projectId]);

  useEffect(() => {
    stop(); // clear any timer from a previous project/unmount cycle
    setUploads(null);
    void refresh();
    return stop;
  }, [refresh]);

  // append a just-uploaded file so the table shows it instantly
  const append = useCallback(
    (u: Upload) => {
      setUploads((prev) => [u, ...(prev ?? [])]);
      if (!timer.current) void refresh();
    },
    [refresh],
  );

  return { uploads, error, refresh, append };
}
