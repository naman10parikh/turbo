#!/usr/bin/env node
/**
 * response-status verify (cold-runnable). Every generated route answers with a status and body that a
 * standard Response accepts: `2XX` becomes 200, and 204 has no body.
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
  process.stderr.write(`✗ response-status verify: ${msg}\n`);
  process.exit(1);
}

const parsed = await parseOpenApi({
  openapi: "3.1.0",
  info: { title: "Status", version: "1.0.0" },
  paths: {
    "/pets": {
      get: { responses: { "2XX": { description: "ok" } } },
      post: { responses: { 201: { description: "created" } } },
    },
    "/pets/{petId}": {
      delete: {
        parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string" } }],
        responses: { 204: { description: "gone" } },
      },
    },
  },
});
if (!parsed.ok) fail(parsed.error);

const app = emitService(parsed.value, "status").get("src/app.ts");
if (app.includes("c.json(body, 2 as 200)")) fail("2XX must not become status 2");
if (!app.includes("c.json(body, 200 as 200)")) fail("2XX must answer 200");
if (!app.includes("c.json(body, 201 as 200)")) fail("201 must stay 201");
if (app.includes("c.json(body, 204")) fail("204 must not carry a body");
if (!app.includes("(c) => c.body(null, 204))")) fail("204 must answer with an empty body");

process.stdout.write("✓ response-status verify PASS\n");
process.exit(0);
