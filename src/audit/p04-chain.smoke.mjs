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

// The ways people write an update schema from a create schema, and three that are fine.
const schema = "export const Task = z.object({\n  id: z.string(),\n  status: z.string().default('open'),\n});";
const forms = [
  [1, "import * as S from './s.js';", "S.Task.partial()"],
  [1, "import { Task as T } from './s.js';", "T.partial()"],
  [1, "import { Task } from './s.js';", "Task.omit({ id: true }).partial()"],
  [1, "import { Task } from './s.js';", "Task.extend({ note: z.string() }).strict().partial()"],
  [0, "import { Task } from './s.js';", "Task.omit({ status: true }).partial()"],
  [0, "import { Task } from './s.js';", "Task.pick({ id: true }).partial()"],
  [0, "import { Task } from './other.js';", "Task.partial()"],
];
for (const [wanted, line, use] of forms) {
  const files = [{ path: "src/s.ts", text: schema }, { path: "src/other.ts", text: "export const Task = z.object({ id: z.string() });" }, { path: "src/app.ts", text: `${line}\nconst U = ${use};` }];
  assert.equal(DETECTORS.find((d) => d.id === "P-04").detect(files, undefined).length, wanted, use);
}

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
