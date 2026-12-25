#!/usr/bin/env node
/**
 * cockpit stale reply smoke: a slow older reply must not replace a newer one.
 * Runs web/app.js against a tiny DOM stub. No network, no browser.
 *   Run: node src/obs/cockpit-stale-reply.smoke.mjs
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

// Every request waits until the test answers it, so the test picks the order of the replies.
const pending = new Map();
const fetchStub = (url) => new Promise((resolve) => pending.set(url, (body) => resolve({ json: async () => body })));
const tick = () => new Promise((r) => setTimeout(r, 5));
async function reply(url, body) {
  assert.ok(pending.has(url), `no request for ${url}`);
  pending.get(url)(body);
  await tick();
}

const context = vm.createContext({ document, fetch: fetchStub, setTimeout, clearTimeout, console });
vm.runInContext(readFileSync(new URL("../../web/app.js", import.meta.url), "utf8"), context);

// 1) Search, then open a file. The search returns last.
context.searchBrain("slow");
context.loadBrainDoc("OPINIONS.md");
await reply("/api/brain-doc?file=OPINIONS.md", { ok: true, markdown: "the opened file" });
await reply("/api/brain?q=slow", { ok: true, hits: [{ id: "P-01", file: "KNOWN-PITFALLS.md", score: 1, snippet: "old hit" }] });
assert.match(nodes["#brain-body"].innerHTML, /the opened file/, "the file opened last must stay on screen");

// 2) Two questions. The first one is answered last.
const hits = (id) => ({ ok: true, hits: [{ id, file: "OPINIONS.md", score: 1, snippet: id }] });
const detail = (id, body) => ({ ok: true, id, file: "OPINIONS.md", body });
context.askQuery("first");
context.askQuery("second");
await reply("/api/brain?q=second", hits("O-02"));
await reply("/api/explain?id=O-02", detail("O-02", "second answer"));
await reply("/api/brain?q=first", hits("O-01"));
await reply("/api/explain?id=O-01", detail("O-01", "first answer"));
assert.match(nodes["#ask-answer"].innerHTML, /second answer/, "the newest question keeps its answer");
assert.doesNotMatch(nodes["#ask-answer"].innerHTML, /first answer/);

process.stdout.write("✓ cockpit stale reply smoke PASS\n");
