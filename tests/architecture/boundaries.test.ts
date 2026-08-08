// Hexagon boundary guard (§7.9): the domain must stay pure — no DOM, no fetch,
// no SDK, no UI, and it must import only from domain. This is a correctness test
// on the architecture itself (complements the eslint boundary rule).

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const DOMAIN = join(__dirname, "../../src/domain");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
  });
}

const FORBIDDEN_IMPORTS = [
  /from\s+["']openai["']/,
  /from\s+["']@google\/genai["']/,
  /from\s+["']react/,
  /from\s+["']@\/(adapters|application|ui|events)\//,
];
const FORBIDDEN_GLOBALS = [/\bdocument\./, /\bwindow\./, /\bfetch\s*\(/, /\bindexedDB\b/, /\blocalStorage\b/];

describe("hexagon boundary — domain purity", () => {
  const files = walk(DOMAIN);

  it("has domain files", () => expect(files.length).toBeGreaterThan(0));

  for (const f of files) {
    it(`${f.split("/domain/")[1]} imports only domain & uses no DOM/SDK`, () => {
      const src = readFileSync(f, "utf8");
      for (const re of FORBIDDEN_IMPORTS) expect(re.test(src), `forbidden import ${re}`).toBe(false);
      for (const re of FORBIDDEN_GLOBALS) expect(re.test(src), `forbidden global ${re}`).toBe(false);
    });
  }
});
