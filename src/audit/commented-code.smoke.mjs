#!/usr/bin/env node
/**
 * commented-code smoke — the audit must judge code, not comments.
 * Run: node src/audit/commented-code.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { DETECTORS } from "../../dist/audit/detectors/index.js";

function count(detectorId, pitfall, path, text) {
  const detector = DETECTORS.find((d) => d.id === detectorId);
  return detector.detect([{ path, text }], undefined).filter((f) => f.pitfall === pitfall).length;
}

// P-09: a commented-out gate is no gate; a live one is, also with a trailing comment.
const yml = ".github/workflows/ci.yml";
assert.equal(count("P-09", "P-09", yml, "steps:\n  # - run: tsc --noEmit\n"), 1, "P-09 passed a disabled gate");
assert.equal(count("P-09", "P-09", yml, "steps:\n  - run: tsc --noEmit # types\n"), 0, "P-09 missed a live gate");

// P-10: a commented-out header is not set; both live forms are.
const route = (header) => `app.get("/s", (c) => {\n  ${header}\n  return streamSSE(c, body, onError);\n});`;
const p10 = (header) => count("P-10/P-11", "P-10", "src/x.ts", route(header));
assert.equal(p10('// c.header("X-Accel-Buffering", "no");'), 1, "P-10 passed a disabled header");
assert.equal(p10('c.header("X-Accel-Buffering", "no");'), 0, "P-10 missed a live header call");
assert.equal(p10('const headers = { "X-Accel-Buffering": "no" };'), 0, "P-10 missed a live header entry");

// P-04: a comment that warns about the trap is not the trap.
const p04 = (text) => count("P-04", "P-04", "src/x.ts", text);
assert.equal(p04("// never use .default() with .partial()"), 0, "P-04 flagged a comment");
assert.equal(p04('const p = z.object({ a: z.string().default("x") }).partial();'), 1, "P-04 missed a live one-liner");

// P-02, S-11: a sample inside a comment or a template string is not code; an origin that is commented out is no leak.
assert.equal(count("P-02", "P-02", "src/x.ts", "/*\nlet cache = new Map();\n*/"), 0, "P-02 flagged a comment");
assert.equal(count("P-02", "P-02", "src/x.ts", "const doc = `\nlet cache = new Map();\n`;"), 0, "P-02 flagged a string");
const pinned = 'cors({\n  // origin: "*",\n  origin: "https://app.example.com",\n  credentials: true,\n})';
assert.equal(count("S-11", "S-11", "src/x.ts", pinned), 0, "S-11 flagged an origin that is commented out");

process.stdout.write("✓ commented-code smoke PASS\n");
