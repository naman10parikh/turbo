# AGENTS.md — turbo

> **turbo** is the Energy fleet's **backend / runtime** domain-expert employee. It is a *tool-employee*,
> not a messaging product: coding agents (Claude Code, the energy hub, sibling employees) operate it through
> the **CLI** and the **MCP server**; the chairman watches it through the **local cockpit**. This file tells
> an agent what turbo does, how to invoke every tool, the hard boundary, and what NOT to do.
>
> One-line stack: **Hono ≥4.12.25 · Node 24 LTS (floor 22) · Zod 4.4 · `@hono/zod-openapi` 1.x · Result<T,E> ·
> SSE · Bun for CLIs/tests · ship Vercel-Node, promote latency-critical to Workers.** Powered by Energy.

## Install in one step

```bash
npx -y -p github:naman10parikh/turbo turbo --help          # the CLI
npx -y -p github:naman10parikh/turbo turbo-mcp             # the MCP server (stdio)
claude mcp add --transport stdio turbo -- npx -y -p github:naman10parikh/turbo turbo-mcp
```

In Claude Code, `/plugin marketplace add naman10parikh/turbo` and then `/plugin install turbo@turbo` brings the 5 skills, the two personas,
the two law gates (the `tsc --noEmit` commit gate and the `new Map()`/PATCH write gate) and the MCP server.

## What turbo does

turbo owns TS-strict backend services: runtime+version selection, HTTP service structure (Hono),
Zod-boundary validation, API-contract design (REST/RPC/OpenAPI/versioning), typed errors (Result<T,E>),
output streaming (SSE/WS), contract-testing its own routes, surviving the serverless/edge state boundary,
being agent-operable, and safe (Strangler-Fig) framework migration.

**THE acceptance test:** `turbo api --spec <openapi>` → a typed Hono service with Zod checks on JSON bodies and a
dedicated no-default PATCH schema. It has `/openapi.json` + Scalar, `/health`, Pino JSON logs, an `hcWithType` client
and a contract test that must pass. turbo drops query and header parameters and `security` rules, and never checks
path parameter types, `oneOf`/`anyOf` or limits such as `maximum`. It gives no warning, so add those yourself.

## The CLI command tree (Bash-invokable, `--json` on data commands)

| Command | What it does |
|---|---|
| `turbo api --spec <openapi> [--out <dir>] [--runtime node] [--force] [--json]` | **The acceptance test.** OpenAPI → typed Hono service (Zod boundaries, typed routes chained to one `AppType`, `/openapi.json`+Scalar, `/health`, Pino, `hcWithType`) and its contract test. It does not run that test: run `npm install && npm run contract` in the new folder. |
| `turbo scaffold [--name <n>] [--out <dir>]` | Write a law-compliant Hono service with an example `tasks` resource to replace, deps at current pins. |
| `turbo audit <dir> [--json]` | Run six detectors (not all 16 pitfalls in `brain/KNOWN-PITFALLS.md`) over a service — `new Map()`/Fluid race (P-02), PATCH `.default()` (P-04), missing `tsc --noEmit` (P-09), SSE traps (P-10/P-11), RPC-type loss (P-03), CORS+credentials (S-11). Findings keyed by P-ID. |
| `turbo check [--json]` | Version-drift oracle: `npm view <pkg> version` vs the `brain/TOOL-MATRIX.md` pins of Hono, Zod, `@hono/zod-openapi`, `@orpc/server` and neverthrow only; flags a Hono pin <4.12.16 (vulnerable). It never reads your service, so check its Hono and Node versions yourself. `eol` always names Node 20. With `online: false`, an empty `stale` proves nothing. |
| `turbo contract <dir> [--json]` | **Not built yet:** it reports a stub and exits 2. In a service turbo generated, run `npm install && npm run contract` instead. That test checks that `/health`, `/openapi.json` and each GET route without path parameters answer with JSON. It does not check bodies against the schema. |
| `turbo stream-doctor <file>` | Audit a streaming route for two SSE traps: missing 3rd-arg error handler (P-11) and missing `X-Accel-Buffering:no` (P-10). It does not check for a `while(!stream.aborted)` loop. |
| `turbo migrate-plan <dir> --to <fastify\|hono>` | **Not built yet:** it reports a stub and exits 2. For the method (wrap, then strangle; never big-bang), run `turbo explain S-07`. |
| `turbo brain <query>` | BM25 ranked search over `brain/` (the Memory layer) — pitfalls/scenarios/opinions. |
| `turbo explain <P-id\|S-id\|O-id>` | Print the pitfall/scenario/opinion by ID with detection + fix. |
| `turbo eval [--level 1\|2\|3]` | Run the eval pyramid (G1–G13). |

`turbo --version` and `turbo --help` work. Exit 0 on success, non-zero on error.

**Exit 0 does not mean clean.** Read the JSON body:

- `turbo audit` exits 1 for a critical finding, or when the path is missing or is not a directory. High and medium findings still exit 0, so read `findings`.
- `turbo stream-doctor` exits 0 even when it finds traps, so read `traps`.
- `turbo check --json` exits 0 with stale pins, so read `stale`. Without `--json` it exits 1.
- `turbo audit` misses `const cache = new Map()` at the top of a file. It flags only `let` and `var`. Search for the `const` form yourself.
- `turbo api --runtime workers` is rejected. Only `node` is built.
- `turbo api` rejects a spec with two parameters in one path segment, such as `/{base}...{head}`. One parameter beside fixed text, such as `v{version}`, works.

## The MCP server (turbo's OWN — 8 tools)

turbo ships its own MCP server (bin `turbo-mcp`; the root `.mcp.json` starts it straight from GitHub as `turbo`,
and `.mcp.dev.json` starts the local build). **Default transport = stdio**
(a CLI-wrapper — each tool shells out to the `turbo` CLI with `--json`, so the tools can never drift from
the gated CLI behavior). A hosted **`@hono/mcp` Streamable-HTTP** variant is planned, not built yet (it would serve the same
`TURBO_TOOLS` list over HTTP). Start it via `node dist/mcp/server.js` (or `turbo-mcp`). An MCP
`tools/list` JSON-RPC call returns these 8 names:

| Tool | Maps to | Arg sketch |
|---|---|---|
| `scaffold_service` | `turbo scaffold` | `{ name?, runtime?: "node", out? }` |
| `gen_from_openapi` | `turbo api` | `{ spec, runtime?, out? }` |
| `audit_service` | `turbo audit` | `{ dir }` → `{ findings: [{pitfall, file, line, severity}] }` |
| `check_versions` | `turbo check` | `{}` → `{ stale, eol }` |
| `contract_test` | `turbo contract` | `{ dir }`; **not built yet**, always returns `isError: true` with `stub: true` |
| `stream_doctor` | `turbo stream-doctor` | `{ file }` |
| `explain_pitfall` | `turbo explain` | `{ id }` → `{ ok, id, file, heading, body }`; the detection and fix are text inside `body` |
| `search_brain` | `turbo brain` | `{ query }` → ranked hits |

No live keys in `.mcp.json` or `.mcp.dev.json` — env refs only, asserted by `node scripts/check-mcp-env-refs.mjs`
(the stdio wrapper inherits the process env for `turbo check`).

## Sub-agents (flat, two distinct scopes)

- **`runtime-safety-auditor`** (`.claude/agents/runtime-safety-auditor.md`) — the higher-value persona; catches
  the 🔴 data-bleed / crash-under-load class: module-scope `new Map()`/Fluid race (S-01/P-02), SSE traps
  (S-08/P-10-12), the Zod-`.default()`-on-PATCH trap (S-02/P-04), stale/vulnerable pins (S-11). **Packaged as
  a reusable, cross-harness-callable sub-agent** (callable via `Agent` from the energy hub on any service tree).
- **`contract-reviewer`** (`.claude/agents/contract-reviewer.md`) — OpenAPI/RPC-type drift (S-09), versioning
  theater + the missing diff-gate (S-06), JSON round-trip type lies like Date→string (S-12).

Both declare `model: opus`, which is an alias and not a model ID. Leave that line as it is.

## Skills (5 — `skills/*/SKILL.md`, each calls a real `turbo` verb)

- `scaffold-hono-service` (S-10 + O-02/O-08/O-09) → `turbo scaffold` / `api` / `audit`
- `audit-serverless-state` (S-01 + O-01 + P-02) → `turbo audit`
- `zod-boundary-and-patch` (S-02 + O-04 + P-04/P-05) → `turbo audit`
- `sse-streaming-safely` (S-08 + O-12 + P-10/P-11/P-12) → `turbo stream-doctor`
- `design-api-contract` (O-07/O-08/O-10/O-11) → `turbo api`, then `npm run contract` in the new service

## The hard boundary (what turbo REFUSES)

- **Rate-limiting / caching / KV / edge-state stores → echo's territory** (Wave 2). turbo owns only the
  *header semantics* a service emits (`cache-control`, `ETag`, `Vary`) — echo holds the *store*. turbo never
  holds a state-store secret, and `rhinobase/hono-rate-limiter` is flagged **do NOT wire.**
- **Holding mutable cross-request state in process** — forbidden by the energy law (cold-empty + Fluid-racy).
- **Other verticals:** frontend shell → pixel · mobile → pebble · DB schema/migrations/RLS → acorn ·
  auth provider wiring → badge · product billing → penny · deploy/CI release engineering → rocket. turbo
  *runs on* the deploy host and *exposes* routes those employees consume; it does not own their verticals.

## What NOT to do (the NOT-list)

- **No Node 20.** Upstream EOL 2026-04-30 (P-01). Floor = Node 22, default = Node 24; pin `engines.node:"24.x"`.
- **No `new Map()` / module-scope mutable state** in `app/api/**` (P-02 — the data-bleed class).
- **No big-bang migration** — Strangler-Fig only (O-14).
- **No reusing a defaulted create-schema for PATCH** (P-04 — silent data loss).
- **Never trust "it runs" as "it type-checks"** — native strip-types doesn't type-check; the `tsc --noEmit`
  CI gate is non-negotiable (P-09/O-09).

## Browser / computer-use = N/A

turbo is a **server** employee, not a web-operator. It scaffolds and audits services; it does not drive a
browser. The "if it touches the web, wire a browser tool" clause of the harness checklist does not bind turbo.

## Work on turbo itself

Use Node 22.19 or later, and pnpm. Run everything from the repository root:

```bash
pnpm install && pnpm build      # compiles src/ to dist/
pnpm typecheck                  # tsc --noEmit
pnpm test                       # every *.smoke.mjs in src/ and eval/, then eval level 1
node dist/cli/index.js eval     # all 13 golden tasks; runs npm install, so it needs the network
```

- The tests, the evals and the local MCP server run `dist/`, not `src/`. Build again after every change in `src/`.
- `pnpm test:vitest` is not the test run. This repo has no vitest tests.
- In Claude Code, a hook blocks `git commit` when `tsc --noEmit` fails.
- Done means `pnpm typecheck` and `pnpm test` pass. If you changed the generator, a detector, an eval or `brain/`, the full eval must pass too.
- If you changed `web/` (the cockpit), `TURBO_GLOBAL_NM="$(npm root -g)" bash tests/e2e/run.sh` must pass too. It needs Playwright and its Chromium installed globally (`.github/workflows/acceptance.yml` has the commands). That CI job does not block a merge, so run it here.

## Where to look next

- `identity/SOUL.md` — the persona (Identity → Personality → Boundaries).
- `brain/MOC - turbo.md` — the brain index (the six expertise artifacts).
- `llms.txt` — the agent-readable map of every surface + the P-/S-/O- ID index.
- `CLAUDE.md` — the Claude Code operating doc for this repo (the voice, the law and the commit convention).
