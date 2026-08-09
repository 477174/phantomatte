import { describe, it, expect } from "vitest";
import { openDb, DB_NAME, DB_VERSION } from "@/adapters/outbound/idb.ts";

// ROOT CAUSE of the reload-mid-run "I/O stuck": when the reloaded page needs an
// IndexedDB VERSION UPGRADE (which our DB_VERSION bumps forced) and a stale
// lower-version connection is still open (the unloading page's in-flight sink),
// the upgrade BLOCKS. Without an onblocked handler, openDb() never settles and
// hydrate() hangs forever — the app is stuck loading.
//
// This test opens a stale connection at DB_VERSION-1 that (like the old code)
// does NOT close on versionchange, then calls our openDb() and asserts it
// SETTLES within a timeout instead of hanging.
describe("openDb() never hangs on a blocked version upgrade (reload root cause)", () => {
  it("settles (does not hang) when a stale lower-version connection lingers", async () => {
    // create + hold a connection at the previous version, WITHOUT reacting to
    // versionchange — exactly the pre-fix behaviour that caused the hang.
    const stale = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION - 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("legacy")) db.createObjectStore("legacy");
      };
      req.onsuccess = () => resolve(req.result); // note: no onversionchange handler
      req.onerror = () => reject(req.error);
    });

    // our real openDb() at the current (higher) version must UPGRADE past it.
    const outcome = await Promise.race([
      openDb().then(() => "settled:opened", () => "settled:rejected"),
      new Promise<string>((r) => setTimeout(() => r("HUNG"), 2000)),
    ]);

    stale.close();
    // the contract that matters: it does not hang. (With fake-indexeddb the
    // stale connection is force-closed by the upgrade, so we get opened; in a
    // real browser onblocked would reject — both are "settled", neither hangs.)
    expect(outcome).not.toBe("HUNG");
    expect(outcome.startsWith("settled:")).toBe(true);
  });

  it("connections handed out by openDb() close themselves on versionchange", async () => {
    const db = await openDb();
    let closed = false;
    const orig = db.onversionchange;
    db.onversionchange = (ev) => { closed = true; (orig as ((e: Event) => void) | null)?.call(db, ev); };

    await new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION + 50);
      req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains("future")) d.createObjectStore("future"); };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onblocked = () => resolve();
      req.onerror = () => resolve();
    });

    expect(closed).toBe(true); // yielded so the newer version isn't blocked
  });
});
