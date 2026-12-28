import { describe, it, expect } from "vitest";
import { runTx, RUNS_STORE } from "@/adapters/outbound/idb.ts";

// Regression for the reported "I/O got stuck". Proven via Chrome MCP: a run put
// the tab into a state where renderer + GPU CPU were flat at 0% for 10s while
// fully unresponsive — an IndexedDB NATIVE DEADLOCK, not a compute freeze. Cause:
// the old design held ONE long-lived connection, which deadlocks when a
// delete/upgrade/clear needs exclusive access while a transaction is in flight.
// Fix: a fresh short-lived connection per transaction (closed on tx complete),
// so there is never an open connection to block those operations.
describe("IndexedDB: short-lived per-tx connections (deadlock-free)", () => {
  it("many concurrent transactions all settle (no hang)", async () => {
    const writes = Array.from({ length: 40 }, (_, i) =>
      runTx(RUNS_STORE, "readwrite", (s) => s.put({ i }, `k${i}`)),
    );
    await expect(Promise.all(writes)).resolves.toBeDefined();

    const reads = Array.from({ length: 40 }, (_, i) =>
      runTx(RUNS_STORE, "readonly", (s) => s.get(`k${i}`) as IDBRequest<{ i: number }>),
    );
    const results = await Promise.all(reads);
    expect(results.map((r) => r.i).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 40 }, (_, i) => i),
    );
  });

  it("deleteDatabase is NOT blocked while our code runs transactions", async () => {
    await runTx(RUNS_STORE, "readwrite", (s) => s.put({ x: 1 }, "pre-delete"));
    const outcome = await new Promise<string>((resolve) => {
      const req = indexedDB.deleteDatabase("phantomatte");
      req.onsuccess = () => resolve("deleted");
      req.onerror = () => resolve("error");
      req.onblocked = () => resolve("BLOCKED");
      setTimeout(() => resolve("TIMEOUT"), 2000);
    });
    expect(outcome).toBe("deleted");
  });
});
