#!/usr/bin/env node
/**
 * cockpit slug hit smoke: a brain section without a P-/S-/O- id must still be answered.
 * Runs web/app.js against a tiny DOM stub. No network, no browser.
 *   Run: node src/obs/cockpit-slug-hit.smoke.mjs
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

const hit = {
  id: "6-edge-deploy-host-deploy-seam-turbo-mus",
  file: "TOOL-MATRIX.md",
  heading: "6 — Edge / Deploy host",
  score: 3,
  snippet: "Fly.io long-running Node container",
};
const calls = [];
const fetchStub = async (url) => {
  calls.push(url);
  return {
    json: async () => {
      if (url.startsWith("/api/brain?")) return { ok: true, hits: [hit] };
      // The same reply web/server.mjs gives for an id that is not P-/S-/O- shaped.
      if (url.startsWith("/api/explain")) return { ok: false, error: "id must look like P-04 / S-02 / O-07 / G1" };
      return { ok: false };
    },
  };
};

const context = vm.createContext({ document, fetch: fetchStub, setTimeout, clearTimeout, console });
vm.runInContext(readFileSync(new URL("../../web/app.js", import.meta.url), "utf8"), context);

await context.askQuery("Fly.io");
assert.match(nodes["#ask-answer"].innerHTML, /Fly\.io long-running Node container/, "the matching text must be shown");
assert.doesNotMatch(nodes["#ask-answer"].innerHTML, /id must look like/);

await context.searchBrain("Fly.io");
nodes["#brain-body"].children[0].handlers.click();
await new Promise((r) => setTimeout(r, 5));
assert.ok(!calls.some((u) => u.startsWith("/api/explain")), "a slug id must never be sent to /api/explain");
assert.ok(calls.includes("/api/brain-doc?file=TOOL-MATRIX.md"), "clicking the hit opens its file");

process.stdout.write("✓ cockpit slug hit smoke PASS\n");
