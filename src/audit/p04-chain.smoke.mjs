#!/usr/bin/env node
/**
 * P-04 chain smoke — a defaulted z.object over several lines with a chained .partial() is flagged.
 * Run: node src/audit/p04-chain.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { DETECTORS } from "../../dist/audit/detectors/index.js";

function lines(text) {
  const detector = DETECTORS.find((d) => d.id === "P-04");
  return detector.detect([{ path: "src/x.ts", text }], undefined).map((f) => f.line);
}

const bad = ["const patchUser = z.object({", '  role: z.string().default("user"),', "}).partial();"].join("\n");
assert.deepEqual(lines(bad), [3], "P-04 missed a multi-line defaulted schema with .partial()");

// Control: the generator's no-default PATCH base, with a default only inside an array item.
const good = [
  "const patchUser = z.object({",
  "  tags: z.array(z.object({",
  '  name: z.string().default("x"),',
  "})).optional(),",
  "}).partial();",
].join("\n");
assert.deepEqual(lines(good), [], "P-04 flagged a PATCH schema with no default of its own");

process.stdout.write("✓ P-04 chain smoke PASS\n");
