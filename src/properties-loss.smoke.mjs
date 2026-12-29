#!/usr/bin/env node
/**
 * properties-loss smoke: two rules about lost data, each tried on 1,000 or more generated inputs with a fixed seed.
 * A broken rule prints its input. Run: node src/properties-loss.smoke.mjs (after a build)
 */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DETECTORS } from "../dist/audit/detectors/index.js";
import { emitService } from "../dist/generator/emit-service.js";
import { writeTree } from "../dist/generator/write-tree.js";

let seed = 20261228;
const below = (n) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
const pick = (list) => list[below(list.length)];

// 1) Writing a service again never deletes what a person added or changed in it, and works when nobody did.
const service = (title) => emitService({ title, version: "1", namedSchemas: [], operations: [] }, "service");
const [first, again] = [service("one"), service("two")];
const MACHINE = ["node_modules/hono/index.js", "dist/src/main.js", "package-lock.json", "logs/runs.jsonl", ".DS_Store", "src/.DS_Store"];
const PERSON = [".env", ".git/HEAD", "src/db.ts", "src/dist/a.ts", "notes/node_modules/a.md", "README.md", "logs/mine.txt", "src/routes/pets.ts"];
const base = mkdtempSync(join(tmpdir(), "turbo-properties-loss-"));
try {
  for (let i = 0; i < 1000; i++) {
    const out = join(base, String(i));
    assert.ok(writeTree(out, first).ok);
    const put = (rel, write) => (mkdirSync(dirname(join(out, rel)), { recursive: true }), write(join(out, rel), `// ${i}\n`));
    for (let n = below(3); n > 0; n--) put(pick(MACHINE), writeFileSync);
    const touched = pick([null, "add", "change", "package.json"]);
    let rel = "package.json";
    if (touched === "add") put((rel = pick(PERSON)), writeFileSync);
    if (touched === "change") put((rel = pick([...first.keys()].filter((f) => f !== "package.json"))), appendFileSync);
    if (touched === "package.json") {
      const pkg = JSON.parse(readFileSync(join(out, rel), "utf8"));
      pkg.dependencies.pg = `^${i}.0.0`;
      writeFileSync(join(out, rel), JSON.stringify(pkg));
    }
    const before = readFileSync(join(out, rel), "utf8");
    const result = writeTree(out, again);
    assert.equal(result.ok, touched === null, `${touched ?? "nothing touched"}: ${rel} ${result.error ?? "was deleted"}`);
    if (touched !== null) assert.ok(existsSync(join(out, rel)) && readFileSync(join(out, rel), "utf8") === before, `${rel} was lost`);
    if (touched !== null && i % 50 === 0) assert.ok(writeTree(out, again, { force: true }).ok, "--force must still replace the folder");
    rmSync(out, { recursive: true, force: true });
  }
  // --force deletes every change, so the refusal names them all.
  const two = join(base, "two");
  assert.ok(writeTree(two, first).ok);
  writeFileSync(join(two, ".env"), "x");
  appendFileSync(join(two, "src/app.ts"), "// mine\n");
  assert.match(String(writeTree(two, again).error), /\.env, src\/app\.ts/);
  // A folder from before turbo kept this record: it cannot be told from one a person worked in.
  const old = join(base, "old");
  assert.ok(writeTree(old, new Map([["package.json", '{ "_generatedBy": "turbo" }'], ["src/app.ts", "x"]])).ok);
  assert.equal(writeTree(old, again).ok, false, "a folder without a record was replaced");
} finally {
  rmSync(base, { recursive: true, force: true });
}

// 2) The audit names every .partial() of a schema whose own field has a default, whatever the schema and the file are
//    called, and none of a schema without one: such an update resets the fields that a caller left out.
const NAMES = ["createTask", "TaskSchema", "taskBody", "User", "x1", "insert_row", "defaults"];
const FIELD = ["a: z.string()", "b: z.number().int()", "c: z.array(z.object({ d: z.string().default('x') }))", "e: z.string().optional() /* .default(1) */"];
const p04 = DETECTORS.find((d) => d.id === "P-04");
for (let i = 0; i < 1000; i++) {
  const [name, wanted, apart, glue] = [pick(NAMES), below(2) === 1, below(2) === 1, pick(["\n  ", " "])];
  const fields = Array.from({ length: 1 + below(4) }, () => pick(FIELD));
  if (wanted) fields.splice(below(fields.length + 1), 0, pick(["f: z.string().default('open')", "g: z.enum(['a', 'b'])\n    .default('a')"]));
  // Only a name that says "create" is also flagged for a default inside a list; that older rule is left as it is.
  if (!wanted && name === "createTask" && fields.some((f) => f.startsWith("c:"))) continue;
  const schema = `export const ${name} = z.object({${glue}${fields.join(`,${glue}`)}\n})${pick(["", ".strict()"])};`;
  const use = `app.patch('/x', zValidator('json', ${name}${pick(["", "\n  "])}.partial()), save);`;
  const lines = Array.from({ length: below(4) }, () => pick(["const n = 1;", "// TaskSchema.partial()", "const other = z.object({ a: z.string() }).partial();"]));
  const files = apart
    ? [{ path: "src/schemas.ts", text: schema }, { path: "src/app.ts", text: [`import { ${name} } from './schemas.js';`, ...lines, use].join("\n") }]
    : [{ path: "src/app.ts", text: [schema, ...lines, use].join("\n") }];
  const { text } = files[files.length - 1];
  const line = text.slice(0, text.lastIndexOf(name)).split("\n").length;
  const found = p04.detect(files, undefined).map((f) => `${f.file}:${f.line}`);
  assert.deepEqual(found, wanted ? [`src/app.ts:${line}`] : [], JSON.stringify(files));
}
process.stdout.write("✓ properties-loss smoke PASS (2 rules)\n");
