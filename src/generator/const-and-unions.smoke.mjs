#!/usr/bin/env node
/**
 * const-and-unions smoke: a fixed value, several types at once and an object without named fields are checked too,
 * and the published document says the same. Run: node src/generator/const-and-unions.smoke.mjs (after a build)
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { emitService } from "../../dist/generator/emit-service.js";
import { emitSchema } from "../../dist/generator/emit-zod.js";
import { parseOpenApi } from "../../dist/generator/parse-openapi.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const { z } = createRequire(realpathSync(`${root}/node_modules/@modelcontextprotocol/sdk/package.json`))("zod");
const free = { k: 1, nested: { deep: true } };
const CASES = [
  [{ const: "cat" }, ["cat"], ["dog", 1, null]],
  [{ type: "string", const: 1 }, ["1"], [1]],
  [{ const: null }, [null], [0, ""]],
  [{ type: ["string", "integer"], minLength: 2 }, ["ab", 7], ["a", 1.5, true, null]],
  [{ type: ["string", "integer", "null"] }, ["a", 7, null], [true, {}]],
  [{ type: ["object", "array"], properties: { a: { type: "string" } }, items: { type: "integer" } }, [{ a: "x" }, [1]], ["x", ["x"], { a: 1 }]],
  [{ type: "object" }, [{}, free], ["x", 1, [1], null]],
  [{ type: "object", properties: {} }, [free], ["x", null]],
  [{ type: "object", nullable: true }, [null, free], ["x"]],
  [{ type: "object", oneOf: [{ required: ["k"] }] }, [free], ["x"]],
  [{}, ["x", 1, null, free], []],
];
const properties = Object.fromEntries(CASES.map(([schema], i) => [`p${i}`, schema]));
const media = { content: { "application/json": { schema: { type: "object", required: Object.keys(properties), properties } } } };
const paths = { "/a": { post: { requestBody: media, responses: { 200: { description: "ok", ...media } } } } };
const parsed = await parseOpenApi({ openapi: "3.1.0", info: { title: "T", version: "1" }, paths });
assert.ok(parsed.ok, parsed.error);
for (const [i, [schema, good, bad]] of CASES.entries()) {
  const check = new Function("z", `return ${emitSchema(parsed.value.operations[0].requestSchema.properties[i].schema, false)}`)(z);
  for (const value of good) assert.deepEqual(check.safeParse(value).data, value, `${JSON.stringify(schema)} refused or changed ${JSON.stringify(value)}`);
  for (const value of bad) assert.equal(check.safeParse(value).success, false, `${JSON.stringify(schema)} accepted ${JSON.stringify(value)}`);
}
const doc = JSON.parse(/openApiDoc = ([\s\S]*?) as const;/.exec(emitService(parsed.value, "s").get("src/openapi.ts"))[1]);
const published = doc.paths["/a"].post.requestBody.content["application/json"].schema.properties;
assert.deepEqual(published.p4, { anyOf: [{ type: "string" }, { type: "integer" }, { type: "null" }] });
assert.deepEqual([published.p0.enum, published.p6], [["cat"], { type: "object" }]);
process.stdout.write("✓ const-and-unions smoke PASS\n");
