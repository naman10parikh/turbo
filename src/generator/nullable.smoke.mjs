#!/usr/bin/env node
/**
 * nullable verify (cold-runnable). A field that may be null accepts null and still checks its type, in both
 * spellings: 3.0 `nullable: true` and 3.1 `type: [T, "null"]`.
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
  process.stderr.write(`✗ nullable verify: ${msg}\n`);
  process.exit(1);
}

async function check(openapi, note, objectOrNull) {
  const schema = {
    type: "object",
    required: ["note", "title"],
    properties: { note, title: { type: "string" } },
  };
  const parsed = await parseOpenApi({
    openapi,
    info: { title: "Nullable", version: "1.0.0" },
    paths: {
      "/notes": {
        post: {
          requestBody: { content: { "application/json": { schema } } },
          responses: { 200: { description: "ok" } },
        },
      },
    },
    components: { schemas: { UpdateNote: { ...objectOrNull, properties: { title: { type: "string" } } } } },
  });
  if (!parsed.ok) fail(parsed.error);
  const files = emitService(parsed.value, "nullable");
  const app = files.get("src/app.ts");
  if (!app.includes('"note": z.string().nullable(),')) fail(`${openapi}: note must accept a string or null`);
  if (!app.includes('"title": z.string(),')) fail(`${openapi}: title must not accept null`);
  // `.partial()` does not exist on a nullable wrapper; the generated service would throw at import.
  if (!files.get("src/schemas.ts").includes("}).partial();")) fail(`${openapi}: UpdateNote must stay a partial object`);

  const match = /openApiDoc = ([\s\S]*?) as const;/.exec(files.get("src/openapi.ts"));
  if (!match) fail("openApiDoc not found in src/openapi.ts");
  const body = JSON.parse(match[1]).paths["/notes"].post.requestBody.content["application/json"].schema;
  if (JSON.stringify(body.properties.note) !== JSON.stringify({ type: ["string", "null"] })) {
    fail(`${openapi}: published note is wrong: ${JSON.stringify(body.properties.note)}`);
  }
}

await check("3.0.3", { type: "string", nullable: true }, { type: "object", nullable: true });
await check("3.1.0", { type: ["string", "null"] }, { type: ["object", "null"] });

process.stdout.write("✓ nullable verify PASS\n");
process.exit(0);
