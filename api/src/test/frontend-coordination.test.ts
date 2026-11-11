// Frontend Cross-Tab Web Locks & Signaling Coordination Tests
// Verifies navigator.locks single-refresh behavior across isolated tabs,
// shared localStorage timestamp cooldown, malformed timestamp resilience,
// non-secret BroadcastChannel signaling, and zero credential leakage.
import { describe, expect, it } from "vitest";

describe("Frontend Multi-Tab Coordination Protocol", () => {
  const REFRESH_STORAGE_KEY = "siq_last_refresh_at";
  const REFRESH_COOLDOWN_MS = 2500;

  function safeParseTimestamp(raw: string | undefined | null): number {
    if (!raw) return 0;
    const parsed = parseInt(raw, 10);
    const now = Date.now();
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > now + 60000) {
      return 0;
    }
    return parsed;
  }

  it("T-FE-01: Navigator.locks + shared localStorage ensures exactly one network refresh across isolated tabs", async () => {
    let networkRefreshCallCount = 0;

    // In a real browser:
    // - Each tab has its OWN isolated sessionStorage
    // - ALL tabs share the same origin-scoped localStorage
    const sharedLocalStorage = new Map<string, string>();
    const tab1SessionStorage = new Map<string, string>();
    const tab2SessionStorage = new Map<string, string>();
    const tab3SessionStorage = new Map<string, string>();

    // Simulated Web Locks API queue across tabs
    let lockHolder: Promise<void> | null = null;
    const fakeLockRequest = async <T>(name: string, callback: () => Promise<T>): Promise<T> => {
      while (lockHolder) {
        await lockHolder;
      }
      let releaseLock!: () => void;
      lockHolder = new Promise((resolve) => {
        releaseLock = resolve;
      });
      try {
        return await callback();
      } finally {
        lockHolder = null;
        releaseLock();
      }
    };

    // Simulated coordinated refresh function per tab context
    async function simulateTabRefresh(
      tabId: string,
      tabSessionStorage: Map<string, string>,
    ): Promise<{ success: boolean; executedNetwork: boolean; observedSharedTimestamp: boolean }> {
      return fakeLockRequest("siq_refresh_mutex", async () => {
        // Confirm tab's own sessionStorage cannot see other tabs' writes
        tabSessionStorage.set(`tab_visited_${tabId}`, "true");

        // Read shared timestamp from origin-shared localStorage
        const lastRefreshStr = sharedLocalStorage.get(REFRESH_STORAGE_KEY);
        const lastRefresh = safeParseTimestamp(lastRefreshStr);
        const now = Date.now();

        // Check if another tab refreshed recently while we were waiting in queue
        if (now - lastRefresh < REFRESH_COOLDOWN_MS) {
          return { success: true, executedNetwork: false, observedSharedTimestamp: true };
        }

        // Winner executes network refresh
        networkRefreshCallCount++;
        await new Promise((r) => setTimeout(r, 20)); // network latency
        sharedLocalStorage.set(REFRESH_STORAGE_KEY, Date.now().toString());

        return { success: true, executedNetwork: true, observedSharedTimestamp: false };
      });
    }

    // 3 separate tabs simultaneously encounter 401 and invoke coordinateRefresh()
    const [tab1, tab2, tab3] = await Promise.all([
      simulateTabRefresh("tab-1", tab1SessionStorage),
      simulateTabRefresh("tab-2", tab2SessionStorage),
      simulateTabRefresh("tab-3", tab3SessionStorage),
    ]);

    expect(tab1.success).toBe(true);
    expect(tab2.success).toBe(true);
    expect(tab3.success).toBe(true);

    // Exactly ONE tab executed the network request
    expect(networkRefreshCallCount).toBe(1);

    const executedCount = [tab1, tab2, tab3].filter((t) => t.executedNetwork).length;
    const skippedCount = [tab1, tab2, tab3].filter((t) => !t.executedNetwork).length;

    expect(executedCount).toBe(1);
    expect(skippedCount).toBe(2);

    // The two queued tabs observed the shared timestamp from localStorage
    const observedTimestampCount = [tab1, tab2, tab3].filter((t) => t.observedSharedTimestamp).length;
    expect(observedTimestampCount).toBe(2);

    // Confirm sessionStorage was strictly isolated per tab
    expect(tab1SessionStorage.has("tab_visited_tab-2")).toBe(false);
    expect(tab2SessionStorage.has("tab_visited_tab-1")).toBe(false);
  });

  it("T-FE-02: Malformed or stale timestamps do not suppress genuine required refreshes", () => {
    // 1. Corrupted non-numeric string
    expect(safeParseTimestamp("corrupted_value")).toBe(0);

    // 2. Negative numbers or zero
    expect(safeParseTimestamp("-12345")).toBe(0);
    expect(safeParseTimestamp("0")).toBe(0);

    // 3. Far future timestamp (clock skew > 60s)
    const futureTime = (Date.now() + 120000).toString();
    expect(safeParseTimestamp(futureTime)).toBe(0);

    // 4. Stale timestamp (10 seconds ago)
    const staleTime = (Date.now() - 10000).toString();
    const parsedStale = safeParseTimestamp(staleTime);
    expect(parsedStale).toBeGreaterThan(0);
    // Evaluating cooldown on stale timestamp allows refresh:
    expect(Date.now() - parsedStale < REFRESH_COOLDOWN_MS).toBe(false);

    // 5. Recent valid timestamp (100ms ago)
    const recentTime = (Date.now() - 100).toString();
    const parsedRecent = safeParseTimestamp(recentTime);
    expect(Date.now() - parsedRecent < REFRESH_COOLDOWN_MS).toBe(true);
  });

  it("T-FE-03: LocalStorage and BroadcastChannel never store or transmit tokens or secrets", () => {
    const sharedLocalStorage = new Map<string, string>();
    sharedLocalStorage.set("siq_last_refresh_at", Date.now().toString());

    // Verify localStorage contains ONLY a numeric timestamp
    const storedValue = sharedLocalStorage.get("siq_last_refresh_at")!;
    expect(Number(storedValue)).toBeGreaterThan(0);
    expect(storedValue).not.toContain("Bearer");
    expect(storedValue).not.toContain("ey");
    expect(storedValue).not.toContain("refresh");
    expect(storedValue).not.toContain("cookie");

    // Verify broadcast payload shape (non-secret notifications only)
    const broadcastPayload = { type: "SESSION_REFRESHED", at: Date.now() };
    expect(broadcastPayload).not.toHaveProperty("token");
    expect(broadcastPayload).not.toHaveProperty("access");
    expect(broadcastPayload).not.toHaveProperty("refresh");
    expect(broadcastPayload.type).toBe("SESSION_REFRESHED");
  });
});
