#!/usr/bin/env node
/**
 * openapi-required verify (cold-runnable). The published /openapi.json must keep the `required` lists
 * of the source spec, because the generated Zod validators enforce them (O-08).
 *
 * Exit 0 on pass, non-zero on any failure.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // src/generator
const root = join(here, "..", "..");
const { parseOpenApi } = await import(join(root, "dist", "generator", "parse-openapi.js"));
const { emitService } = await import(join(root, "dist", "generator", "emit-service.js"));

function fail(msg) {
  process.stderr.write(`✗ openapi-required verify: ${msg}\n`);
  process.exit(1);
}

const parsed = await parseOpenApi(join(root, "eval", "fixtures", "petstore.openapi.json"));
if (!parsed.ok) fail(parsed.error);

const source = emitService(parsed.value, "petstore").get("src/openapi.ts");
const match = /openApiDoc = ([\s\S]*?) as const;/.exec(source);
if (!match) fail("openApiDoc not found in src/openapi.ts");
const doc = JSON.parse(match[1]);

const create = doc.paths["/pets"].post.requestBody.content["application/json"].schema;
if (JSON.stringify(create.required) !== JSON.stringify(["name"])) {
  fail(`POST /pets must require name, got ${JSON.stringify(create.required)}`);
}
const pet = doc.paths["/pets"].get.responses["200"].content["application/json"].schema.items;
if (JSON.stringify(pet.required) !== JSON.stringify(["id", "name", "status"])) {
  fail(`Pet must require id, name and status, got ${JSON.stringify(pet.required)}`);
}
const update = doc.paths["/pets/{petId}"].patch.requestBody.content["application/json"].schema;
if ("required" in update) fail("PATCH body has no required fields in the spec");

process.stdout.write("✓ openapi-required verify PASS\n");
process.exit(0);
