#!/usr/bin/env node
/**
 * templates smoke: the generated contract test expects the success status the spec declares.
 * Run: node src/generator/contract-test-status.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { contractTestSource } from "../../dist/generator/templates.js";

/** The generated test block for one GET route with this success status. */
function routeTest(responseStatus) {
  const source = contractTestSource({
    title: "demo",
    version: "1.0.0",
    namedSchemas: [],
    operations: [
      {
        operationId: "getReport",
        method: "get",
        honoPath: "/report",
        rawPath: "/report",
        summary: "Get the report",
        pathParams: [],
        isPartialUpdate: false,
        responseStatus,
      },
    ],
  });
  const start = source.indexOf('it("GET /report');
  assert.ok(start >= 0, "the route must get a contract test");
  return source.slice(start);
}

assert.match(routeTest(202), /expect\(res\.status\)\.toBe\(202\)/, "a 202 route must be tested for 202");
assert.match(routeTest(200), /expect\(res\.status\)\.toBe\(200\)/, "a 200 route must still be tested for 200");
process.stdout.write("✓ generated contract test expects the declared success status\n");
