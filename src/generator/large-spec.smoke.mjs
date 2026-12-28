#!/usr/bin/env node
/**
 * large-spec smoke: tsc overflows its stack on one chain of a thousand calls, so a large spec becomes several chains.
 * Every route must still answer, in the order of the spec. Run: node src/generator/large-spec.smoke.mjs (after a build)
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { emitService } from "../../dist/generator/emit-service.js";
import { parseOpenApi } from "../../dist/generator/parse-openapi.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const sdk = createRequire(realpathSync(`${root}/node_modules/@modelcontextprotocol/sdk/package.json`));
async function appSource(count) {
  const content = (i) => ({ "application/json": { schema: { type: "object", properties: { n: { type: "integer", enum: [i] } } } } });
  const paths = Object.fromEntries(Array.from({ length: count }, (_, i) => [`/r${i}`, { get: { responses: { 200: { description: "ok", content: content(i) } } } }]));
  const parsed = await parseOpenApi({ openapi: "3.1.0", info: { title: "T", version: "1" }, paths });
  assert.ok(parsed.ok, parsed.error);
  return emitService(parsed.value, "large");
}

const files = await appSource(1000);
const chains = files.get("src/app.ts").split(/^(?=(?:export )?const )/m);
const longest = Math.max(...chains.map((chain) => (chain.match(/^ {2}\./gm) ?? []).length));
assert.ok(longest <= 101, `one chain holds ${longest} calls`);
assert.ok(!(await appSource(100)).get("src/app.ts").includes("routes1"), "a small spec must stay one chain");

const load = (name, modules) => {
  const { outputText } = ts.transpileModule(files.get(name), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 } });
  const exports = {};
  new Function("exports", "require", outputText)(exports, (id) => modules[id]);
  return exports;
};
const [hono, zod] = [sdk("hono"), sdk("zod")];
const { app } = load("src/app.ts", { hono, zod, "@hono/zod-validator": {}, "./schemas.js": {}, "./sample.js": load("src/sample.ts", { zod }), "./logger.js": { logger: { info() {} } } });
for (const i of [0, 99, 100, 555, 999]) assert.deepEqual(await (await app.request(`/r${i}`)).json(), { n: i });
assert.equal((await app.request("/r1000")).status, 404);
process.stdout.write("✓ large-spec smoke PASS\n");
