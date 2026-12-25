#!/usr/bin/env node
/**
 * P-02 generics smoke — a module-scope Map with nested type arguments is still a shared cache.
 * Run: node src/audit/p02-generics.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { DETECTORS } from "../../dist/audit/detectors/index.js";

function lines(text) {
  const detector = DETECTORS.find((d) => d.id === "P-02");
  return detector.detect([{ path: "src/x.ts", text }], undefined).map((f) => f.line);
}

assert.deepEqual(lines("let cache = new Map<string, string>();"), [1], "P-02 missed a flat type list");
assert.deepEqual(lines("let cache = new Map<string, Array<string>>();"), [1], "P-02 missed nested type arguments");
assert.deepEqual(lines("  let local = new Map<string, Array<string>>();"), [], "P-02 flagged a local Map");

process.stdout.write("✓ P-02 generics smoke PASS\n");
