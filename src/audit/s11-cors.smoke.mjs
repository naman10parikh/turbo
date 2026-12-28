#!/usr/bin/env node
/**
 * S-11 CORS smoke — wildcard and credentials must be in the same cors() call to be a leak.
 * Run: node src/audit/s11-cors.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { DETECTORS } from "../../dist/audit/detectors/index.js";

function lines(text) {
  const detector = DETECTORS.find((d) => d.id === "S-11");
  return detector.detect([{ path: "src/x.ts", text }], undefined).map((f) => f.line);
}

const open = 'app.use("/public/*", cors({ origin: "*" }));';
const pinned = 'app.use("/api/*", cors({ origin: "https://app.example.com", credentials: true }));';
assert.deepEqual(lines([open, pinned].join("\n")), [], "S-11 joined two separate cors() calls");

const leak = 'app.use("/x/*", cors({ allowHeaders: ["A"], credentials: true, origin: "*" }));';
assert.deepEqual(lines([open, leak].join("\n")), [2], "S-11 missed the leak or named the wrong line");
assert.deepEqual(lines('app.use(cors({\n  origin: "*",\n  credentials: true,\n}));'), [1], "S-11 missed a multi-line leak");

// Without an origin Hono allows "*". An origin given in any way, or a spread that may hold one, is not that leak.
assert.deepEqual(lines("app.use(cors({ credentials: true }));"), [1], "S-11 missed the default origin");
assert.deepEqual(lines("app.use(cors({\n  // origin: allowed,\n  credentials: true,\n}));"), [1], "S-11 took a comment for an origin");
for (const options of ["{ origin, credentials: true }", '{ "origin": allowed, credentials: true }', "{ ...base, credentials: true }", "{ credentials: false }", "options", ""]) {
  assert.deepEqual(lines(`app.use(cors(${options}));`), [], `S-11 flagged cors(${options})`);
}

process.stdout.write("✓ S-11 CORS smoke PASS\n");
