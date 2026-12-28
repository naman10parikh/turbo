#!/usr/bin/env node
/**
 * enum-types verify (cold-runnable). Enum members keep their JSON type in the generated Zod schema and
 * in the published OpenAPI document; string enums stay `z.enum`.
 *
 * Exit 0 on pass, non-zero on any failure.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // src/generator
const dist = join(here, "..", "..", "dist", "generator");
const { parseOpenApi } = await import(join(dist, "parse-openapi.js"));
const { emitService } = await import(join(dist, "emit-service.js"));

function fail(msg) {
  process.stderr.write(`✗ enum-types verify: ${msg}\n`);
  process.exit(1);
}

const schema = {
  type: "object",
  required: ["priority", "state", "release"],
  properties: {
    priority: { type: "integer", enum: [1, 2, 3], default: 1 },
    state: { type: "string", enum: ["open", "done"] },
    release: { type: "string", enum: [1, 2], default: 1 },
  },
};
const parsed = await parseOpenApi({
  openapi: "3.1.0",
  info: { title: "Enums", version: "1.0.0" },
  paths: {
    "/tasks": {
      post: {
        requestBody: { content: { "application/json": { schema } } },
        responses: { 201: { description: "ok" } },
      },
    },
  },
});
if (!parsed.ok) fail(parsed.error);

const files = emitService(parsed.value, "enums");
const app = files.get("src/app.ts");
if (!app.includes('"priority": z.literal([1, 2, 3]).default(1)')) fail("integer enum members must stay numbers");
if (!app.includes('"state": z.enum(["open", "done"])')) fail("a string enum must stay z.enum");
if (!app.includes('"release": z.enum(["1", "2"]).default("1")')) fail("a string-typed enum and its default must stay strings");

const match = /openApiDoc = ([\s\S]*?) as const;/.exec(files.get("src/openapi.ts"));
if (!match) fail("openApiDoc not found in src/openapi.ts");
const body = JSON.parse(match[1]).paths["/tasks"].post.requestBody.content["application/json"].schema;
if (JSON.stringify(body.properties.priority) !== JSON.stringify({ enum: [1, 2, 3] })) {
  fail(`published enum is wrong: ${JSON.stringify(body.properties.priority)}`);
}

process.stdout.write("✓ enum-types verify PASS\n");
process.exit(0);
