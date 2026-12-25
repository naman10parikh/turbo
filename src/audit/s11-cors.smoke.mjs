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

process.stdout.write("✓ S-11 CORS smoke PASS\n");
