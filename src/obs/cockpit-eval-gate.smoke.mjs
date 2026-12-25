#!/usr/bin/env node
/**
 * cockpit eval gate smoke: an eval that could not start must never show PASS.
 * Runs web/app.js against a tiny DOM stub. No network, no browser.
 *   Run: node src/obs/cockpit-eval-gate.smoke.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function el() {
  return {
    dataset: {}, style: {}, value: "", textContent: "", html: "", children: [], handlers: {},
    classList: { add() {}, toggle() {}, contains: () => true },
    set innerHTML(v) { this.html = v; this.children = []; },
    get innerHTML() { return this.html + this.children.map((c) => c.innerHTML).join(""); },
    appendChild(c) { this.children.push(c); },
    addEventListener(type, fn) { this.handlers[type] = fn; },
  };
}
const nodes = {};
const document = {
  querySelector: (s) => (nodes[s] ??= el()),
  querySelectorAll: () => [],
  createElement: () => el(),
  addEventListener() {},
};

let result;
const fetchStub = async (url) => ({
  json: async () => (url === "/api/eval" ? { ok: true, asOf: "2026-01-01T00:00:00.000Z", result } : { ok: false }),
});
const counts = { ciBlockingTotal: 0, ciBlockingPassed: 0, tasks: [] };
result = { ok: false, total: 0, passed: 0, failed: 0, ...counts, error: "npm install in generated tree failed" };

const context = vm.createContext({ document, fetch: fetchStub, setTimeout, clearTimeout, console });
vm.runInContext(readFileSync(new URL("../../web/app.js", import.meta.url), "utf8"), context);

await context.loadEvals();
assert.doesNotMatch(nodes["#evals-summary"].innerHTML, /PASS/, "a failed eval setup must not show PASS");
assert.match(nodes["#evals-summary"].innerHTML, /RED/);
assert.match(nodes["#evals-grid"].innerHTML, /npm install in generated tree failed/);

result = { ok: true, total: 13, passed: 13, failed: 0, ...counts };
await context.loadEvals();
assert.match(nodes["#evals-summary"].innerHTML, /PASS/, "a full green run still shows PASS");

process.stdout.write("✓ cockpit eval gate smoke PASS\n");
