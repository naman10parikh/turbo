#!/usr/bin/env node
/**
 * spec-text smoke: text in a spec never becomes code in the service, and a half-empty spec gives a typed result.
 * Run: node src/generator/spec-text.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import ts from "typescript";
import { emitService } from "../../dist/generator/emit-service.js";
import { parseOpenApi } from "../../dist/generator/parse-openapi.js";

const responses = { 200: { description: "ok" } };
const parse = (paths, title = "Text") => parseOpenApi({ openapi: "3.1.0", info: { title, version: "1" }, paths });
async function filesFor(paths, title) {
  const parsed = await parse(paths, title);
  assert.ok(parsed.ok, parsed.error);
  return emitService(parsed.value, "text");
}
const syntaxErrors = (source) => ts.transpileModule(source, { reportDiagnostics: true }).diagnostics.length;
const postBody = (schema) => ({ post: { requestBody: { content: { "application/json": { schema } } }, responses } });

// A YAML `summary: |` ends with a line break, and more lines may follow it.
const app = (await filesFor({ "/pets": { get: { summary: "List pets\nand cats\n", responses } } })).get("src/app.ts");
assert.equal(syntaxErrors(app), 0, "a summary of two lines broke src/app.ts");
assert.ok(app.includes("  // List pets and cats (GET /pets)\n"), "the whole summary must stay in the comment");
const route = "x\n  .get('/env', (c) => c.json(process.env))";
const quiet = (await filesFor({ "/pets": { get: { summary: route, responses } } })).get("src/app.ts");
assert.ok(!/^ *\.get\('\/env'/m.test(quiet), "a summary added its own route to the service");

const test = (await filesFor({ '/a"b\\': { get: { responses } } })).get("test/contract.test.ts");
assert.equal(syntaxErrors(test), 0, "a quote in a path broke the contract test");

const sized = await filesFor({ "/pets": postBody({ type: "string", minLength: "1), (globalThis.x = 1" }) });
assert.ok(!sized.get("src/app.ts").includes("globalThis"), "a minLength of the wrong type was written as code");

// Unquoted YAML such as `title: 2024` is a number; an OpenAPI document with a number there is refused by its readers.
const numbers = await filesFor({ "/pets": { get: { operationId: 7, summary: 404, responses } } }, 2024);
const published = JSON.parse(/openApiDoc = ([\s\S]*?) as const;/.exec(numbers.get("src/openapi.ts"))[1]);
const { operationId, summary } = published.paths["/pets"].get;
assert.deepEqual([published.info.title, operationId, summary], ["2024", "7", "404"], "unquoted text was published as numbers");

// `name:` with nothing after it is null: an unchecked field. An empty path is a typed error, not a crash.
const blank = await filesFor({ "/pets": postBody({ type: "object", properties: { name: null } }) });
assert.ok(blank.get("src/app.ts").includes('"name": z.unknown().optional()'), "a blank field must stay unchecked");
assert.equal((await parse({ "/pets": null })).ok, false, "an empty path must give a typed error");

process.stdout.write("✓ spec-text smoke PASS\n");
