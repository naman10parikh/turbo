#!/usr/bin/env node
/**
 * path-params smoke: a parameter that shares its path segment with fixed text is routed and read without that text,
 * and a parameter declared for the whole path is checked like one declared on the operation.
 * Run: node src/generator/path-params.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { emitService } from "../../dist/generator/emit-service.js";
import { parseOpenApi } from "../../dist/generator/parse-openapi.js";

const sdkFile = fileURLToPath(new URL("../../node_modules/@modelcontextprotocol/sdk/package.json", import.meta.url));
const { Hono } = createRequire(realpathSync(sdkFile))("hono"); // the version the MCP SDK brings
const responses = { 200: { description: "ok" } };
const parse = (path, item) => parseOpenApi({ openapi: "3.1.0", info: { title: "Paths", version: "1" }, paths: { [path]: item } });
async function filesFor(path, item = { get: { responses } }) {
  const parsed = await parse(path, item);
  assert.ok(parsed.ok, parsed.error);
  return emitService(parsed.value, "paths");
}
const routeFor = async (path) => /^ {2}\.get\((.*), \(c\) => \{$/m.exec((await filesFor(path)).get("src/app.ts"))[1];

const checked = (name, cut = "") => `zValidator("param", z.object({ "${name}": z.string()${cut} }))`;
assert.equal(await routeFor("/pets/{petId}"), `"/pets/:petId", ${checked("petId")}`);
assert.equal(
  await routeFor("/api/v{version}/users"),
  String.raw`"/api/:version{v[^\\x2F]+}/users", ` + checked("version", ".transform((s) => s.slice(1))"),
);
assert.equal(
  await routeFor("/Accounts/{Sid}.json"),
  String.raw`"/Accounts/:Sid{[^\\x2F]+\\.json}", ` + checked("Sid", ".transform((s) => s.slice(0, -5))"),
);

// Fixed text after a parameter stays text: Hono alone reads `x:delete` as `x` plus anything.
const app = new Hono();
for (const verb of ["delete", "archive"]) app.get((await parse(`/items/{id}/x:${verb}`, { get: { responses } })).value.operations[0].honoPath, (c) => c.text(verb));
for (const verb of ["delete", "archive"]) assert.equal(await (await app.request(`/items/1/x:${verb}`)).text(), verb);
assert.equal((await app.request("/items/1/xy")).status, 404, "another address reached an operation");
assert.match(await routeFor("/items/{id}/x:delete"), /"fixed3": z\.literal\("x:delete"\)/);

const shared = { parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string" } }], get: { responses } };
const published = /openApiDoc = ([\s\S]*?) as const;/.exec((await filesFor("/pets/{petId}", shared)).get("src/openapi.ts"));
assert.equal(JSON.parse(published[1]).paths["/pets/{petId}"].get.parameters[0].name, "petId", "a shared parameter was lost");

const two = await parse("/compare/{base}...{head}", { get: { responses } });
assert.equal(two.ok, false, "two parameters in one segment cannot be routed and must be refused");
assert.match(two.error, /\{base\}\.\.\.\{head\}: two parameters in one path segment/);

process.stdout.write("✓ path-params smoke PASS\n");
