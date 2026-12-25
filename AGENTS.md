# Developer Protocol

**Server:** nih-reporter-mcp-server
**Version:** 0.1.3
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.27`
**Engines:** Bun ≥1.4.4, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.5.0
**Zod:** ^4.6.7

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only.

---

## Server rules

`docs/design.md` holds the tool contracts and the reasons behind them. Read the section for a tool before changing it, and keep it and `skills/nih-reporter-guide/SKILL.md` in step with the code.

- **At most one request a second to NIH, for the whole process.** NIH may block an address that goes over it. Every request goes through `ReporterService` (`src/services/reporter/reporter-service.ts`), which holds the one paced queue; never call NIH around it, and never let `NIHREPORTER_REQUEST_INTERVAL_MS` go below 1000. A handler sends its pages one after another, never in parallel.
- **Tests never call NIH.** `tests/helpers/fake-nih.ts` stands in at `globalThis.fetch` and fails the test on a request it doesn't know. A spawned server preloads `tests/helpers/offline-fetch.ts`.
- **Money rules live in `src/services/funding/aggregate-awards.ts`.** Every tool that reports a total goes through it: each `appl_id` once, a subproject only when its parent award isn't in the set, a missing amount never zero, and no partial sum.
- **A code missing from the bundled tables is checked at the source.** The tables in `src/data/` are incomplete, and RePORTER silently drops a value it doesn't know, so `src/services/codes/code-resolver.ts` asks NIH before failing with `unknown_code`. A grant number without an activity code is looked up at NIH too (`src/services/codes/find-grants.ts`). Only what no request could settle is refused without asking: a spending category name in no table, a retired or out-of-range category id, and a secondary institute code (`ambiguous_code`).
- **RePORTER ignores a criterion it doesn't recognize** and answers with the unfiltered set. Add request criteria by name in `toCriteria()` and the `ProjectCriteria` type.
- **Upstream text is third-party text.** `format()` escapes it with the helpers in `src/mcp-server/tools/markdown-text.ts`.

---

## Core Rules

- **Logic throws, framework catches.** Tool/resource handlers are pure — throw on failure, no `try/catch`. Plain `Error` is fine; the framework catches, classifies, and formats. Use error factories (`notFound()`, `validationError()`, etc.) when the error code matters.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Use `ctx.state`** for tenant-scoped storage. Never access persistence directly.
- **Need input the caller didn't supply?** `return ctx.requestInput(...)` and read `ctx.inputs` when the handler is re-entered. Never `await` for user input mid-handler.
- **Secrets in env vars only** — never hardcoded.
- **Cut noise.** Add only what earns its place: no speculative generality, no guards for states the framework already prevents (Zod-validated params, classified errors), no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it. Do both — a comment without a close leaves stale issues open; a close without a comment leaves no record of what shipped. The comment is for future readers — state the concrete changes, not the conversation that produced them.

---

## Patterns

### Tool

Each definition file exports a builder that takes `ToolGates` (`canvasEnabled`, `clampLimits`, `dataframeDropEnabled`), and `buildTools()` in `src/mcp-server/tools/build-tools.ts` lists them in the order a client sees. A tool that is switched off goes through `disabledTool()`: the manifest and landing page still show it, and clients can't list or call it. `dataframe-drop.tool.ts`:

```ts
import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import type { ToolGates } from '@/config/server-config.js';
import { getFundingStore } from '@/services/funding/funding-store.js';

export function buildDataframeDropTool({ canvasEnabled, dataframeDropEnabled }: ToolGates) {
  const definition = tool('nihreporter_dataframe_drop', {
    description:
      'Delete a canvas before it expires, with every table and cohort on it. This frees its place for another one.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      canvas_id: CanvasIdSchema.describe('Canvas that nihreporter_analyze_funding returned.'),
    }),
    output: z.object({
      dropped: z
        .boolean()
        .describe('True when the canvas was deleted, false when it was already gone.'),
    }),
    async handler({ canvas_id }, ctx) {
      return { dropped: (await getFundingStore()?.drop(canvas_id, ctx)) ?? false };
    },
    // format() populates content[] and carries the same data as structuredContent.
    format: ({ dropped }) => [
      { type: 'text', text: `**Dropped:** ${dropped ? 'yes' : 'no, the canvas was already gone'}` },
    ],
  });

  if (!canvasEnabled) {
    return disabledTool(definition, {
      reason: 'This deployment runs without a canvas, so there is nothing to delete.',
      hint: 'CANVAS_PROVIDER_TYPE=duckdb',
    });
  }
  return dataframeDropEnabled
    ? definition
    : disabledTool(definition, {
        reason: 'Deleting a canvas is turned off. Canvases expire by themselves.',
        hint: 'NIHREPORTER_DATAFRAME_DROP_ENABLED=true',
      });
}
```

A tool that calls NIH makes one `createCallBudget(ctx)` first in its handler and passes it to every service call, so queue time, retries, and pages share one deadline. Count inputs come from `countInput()`, which serves a value above its cap at the cap.

### Server config

`src/config/server-config.ts` parses these lazily with `parseEnvConfig`, so an invalid value is reported by its variable name:

| Field | Variable | Default |
|:------|:---------|:--------|
| `requestIntervalMs` | `NIHREPORTER_REQUEST_INTERVAL_MS` | `1100` (1000–60000) |
| `callDeadlineMs` | `NIHREPORTER_CALL_DEADLINE_MS` | `45000` (10000–300000) |
| `clampLimits` | `NIHREPORTER_CLAMP_LIMITS` | `true` |
| `dataframeDropEnabled` | `NIHREPORTER_DATAFRAME_DROP_ENABLED` | `false` |

`readToolGates()` reads the switches that shape the tool list and never throws. `applyCanvasDefaults()` turns the canvas on and gives each one 256 MB unless `CANVAS_PROVIDER_TYPE` and `CANVAS_DEFAULT_MEMORY_LIMIT_MB` say otherwise, and runs before `createApp()`. Env booleans use `z.stringbool()`, never `z.coerce.boolean()`, which reads `"false"` as true.

### Entry point

`src/index.ts` passes `name` and `title` (both `nih-reporter-mcp-server`), the built tool list, `skills: 'skills'`, `sessionMode: 'stateless'` (no tool asks for input mid-call), `usageReporting` (off unless the user sets `MCP_USAGE_REPORTING=true`), and the instructions from `src/mcp-server/server-instructions.ts`. `setup()` starts the RePORTER service and stores `core.canvas`; `teardown()` disposes the request queue.

---

## Context

What this server uses of the handler's `ctx`:

| Property | Use here |
|:---------|:---------|
| `ctx.enrich` | `applied_filters`, `code_resolution`, `unmatched_values`, `clamped`, and `notice`, which reach both `structuredContent` and `content[]`. Lands only when the definition declares an `enrichment` block. |
| `ctx.fail` | Throws a reason from the tool's `errors` contract. |
| `ctx.log` | Request-scoped logging, visible to the client. |
| `ctx.signal` | The caller's cancellation. Joined with the deadline in `CallBudget.signal`. |

---

## Errors

Handlers throw — the framework catches, classifies, and formats.

**Recommended: typed error contract.** Declare `errors: [{ reason, code, when, recovery, retryable?, severity?, thrownBy? }]` on `tool()` / `resource()` to receive `ctx.fail(reason, …)` typed against the reason union. TypeScript catches typos at compile time, `data.reason` is auto-populated for observability, linter enforces conformance against the handler body. `recovery` is required (≥ 5 words, lint-validated) — the single source of truth for the agent's next move. The framework puts it on the wire whenever a failure carrying that `reason` arrives without a hint — a bare `ctx.fail('reason')` or a service throw with `data: { reason }` — as `data.recovery.hint`, mirrored into `content[]` text unless the message already contains it verbatim; override with an explicit `{ recovery: { hint: '...' } }` when dynamic runtime context matters. A declared `retryable` reaches the same failures the same way, as `data.retryable`, unless the throw sets its own. Every error envelope also carries `data.requestId`, the id the server's log records for that call carry, and `content[]` closes with `(reason … · request <id>)`. Mark an entry the service layer throws with `thrownBy: 'service'` so `error-contract-unthrown` skips it — lint-only metadata, nothing at runtime reads it. Baseline codes (`InternalError`, `ServiceUnavailable`, `Timeout`, `ValidationError`, `SerializationError`, `RequestCancelled`) bubble freely and don't need declaring.

```ts
errors: [
  {
    reason: 'invalid_identifier',
    code: JsonRpcErrorCode.ValidationError,
    when: 'The value is not an award number, a core project number, a contract number, or an appl_id.',
    recovery:
      'Send a full core number such as R01CA240638, an award number such as 5R01CA240638-03, an appl_id, or a contract number copied whole from project_num. Find one with nihreporter_search_projects.',
  },
  ...UPSTREAM_ERRORS,
],
// in the handler
throw ctx.fail('invalid_identifier', `"${given}" can't be read as a project number or an appl_id.`);
```

The failures every NIH-calling tool shares are in `src/mcp-server/tools/upstream-errors.ts`. Services and helpers throw with `data.reason`, and the tool declares that reason with `thrownBy: 'service'`. A lookup that finds nothing is a result (`found: false`, or an empty list with a notice), not an error.

**Declare a tool's own contracts inline.** The contract is part of the tool's public surface. `UPSTREAM_ERRORS` is the one list shared between tools.

**Fallback (no contract entry fits):** throw via factories or plain `Error`.

```ts
// Error factories — explicit code
import { notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
throw notFound('Item not found', { itemId });
throw serviceUnavailable('API unavailable', { url }, { cause: err });

// Plain Error — framework auto-classifies from message patterns
throw new Error('Item not found');           // → NotFound
throw new Error('Invalid query format');     // → ValidationError

// McpError — when no factory exists for the code
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
throw new McpError(JsonRpcErrorCode.InitializationFailed, 'Connection failed', { pool: 'primary' });
```

See framework CLAUDE.md and the `api-errors` skill for the full auto-classification table, all available factories, and the contract reference.

---

## Structure

```text
src/
  index.ts                          # createApp() entry point
  config/server-config.ts           # Server env vars and tool gates
  data/                             # Bundled code tables
  mcp-server/
    server-instructions.ts          # Orientation sent at initialize
    tools/
      definitions/*.tool.ts         # One tool per file
      build-tools.ts                # Registration list
      *.ts                          # Shared input schemas, output schemas, and renderers
  services/
    reporter/                       # Paced, cached NIH API client
    codes/                          # Code normalization and source checks
    funding/                        # Totals, cohort reading, canvas tables
    investigators/                  # Telling namesakes apart
    canvas-accessor.ts              # Holds the DataCanvas from setup()
skills/nih-reporter-guide/          # Skill published to agents that use the server
tests/                              # Mirrors src/, with fixtures and helpers
```

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `search-projects.tool.ts` |
| Tool names | snake_case with the `nihreporter_` prefix | `nihreporter_search_projects` |
| Directories | kebab-case | `src/services/reporter/` |
| Descriptions | Single string or template literal, no `+` concatenation | `'List the staged tables and their columns.'` |

---

## Skills

Two skill trees live at the project root, written for different readers:

| Tree | For | Written by |
|:-----|:----|:-----------|
| `framework-skills/` | The agent developing this server — framework skills (`metadata.audience: external`) plus any development-time skills of the server's own | `init` and the `maintenance` sync (framework skills); you (your own) |
| `skills/` | The agents that install the server and call its tools — tool chains, identifier sources, gates | You, deliberately, with the `add-skill` skill. `nih-reporter-guide` |

Development skills are modular instructions. Read them directly when a task matches — e.g., `framework-skills/add-tool/SKILL.md` when adding a tool. `bun run list-skills` prints the full registry. Their directory is deliberately not `skills/`: Claude Code and Codex auto-load a plugin's root `skills/`, so a server that ships `.claude-plugin/` or `.codex-plugin/` would hand them to every agent that installs it.

This server publishes one, `skills/nih-reporter-guide/SKILL.md`. Its gates and identifier chains describe live tool behavior, so a change to a tool updates it.

A published skill in root `skills/` reaches plugin installs and the `.mcpb` bundle as-is, ships in the npm package and the Docker image, and reaches MCP clients when the server opts in with `createApp({ skills: 'skills' })`. `lint:packaging` validates the tree.

**Agent skill directory:** Copy `framework-skills/` into the directory your agent discovers (Claude Code: `.claude/skills/`, others: equivalent). Skills then load as context without referencing `framework-skills/` paths. After framework updates, run the `maintenance` skill — Phase B re-syncs the agent directory.

Available skills:

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services for a new server |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` for the agents that use it — when one earns its place, structure, validation, delivery |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools/resources/prompts with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of MCP definition language across the surface — voice, leaks, defaults, recovery hints, output descriptions |
| `security-pass` | Audit server for MCP-flavored security gaps: output injection, scope blast radius, input sinks, tenant isolation |
| `code-simplifier` | Post-session cleanup against `git diff` — modernize syntax, consolidate duplication, align with the codebase |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack — version bump, changelog, verify, commit by concern, release commit on top. No tag, no push to main; opens the release PR when the project declares release PR mode |
| `release-pr-review` | Review pass on an open release PR — simplifier + correctness review, fixes as ordinary commits on top of the stack, PR body kept in sync. Release PR mode only |
| `release-and-publish` | Fast-forward merge (release PR mode) + tag + push + npm + MCP Registry + GH Release + Docker. Picks up from `git-wrapup` |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills to agent dirs |
| `orchestrations` | Chain task skills into a gated multi-phase pipeline — build-out, QA-fix, update-ship — when you can spawn sub-agents |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `techniques` | Catalog of response/data-shaping techniques — overflow handling, payload shaping, retrieval patterns |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export, plus the `spillover()` helper for big result sets — Tier 3 opt-in |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog — invoked by `bun run lint:mcp` and `devcheck` |
| `api-mirror` | MirrorService: persistent self-refreshing local mirror (embedded SQLite + FTS5) of a bulk upstream dataset — Tier 3 opt-in |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config, cardinality rules |
| `api-workers` | Cloudflare Workers runtime |

**Chaining skills into pipelines.** When the user wants a multi-phase effort — build this server out, QA-and-fix the surface, update-and-ship — *and you can spawn sub-agents*, `framework-skills/orchestrations/SKILL.md` sequences the task skills above into a gated pipeline with verification at each step. Read it to drive the run. Optional: skip it if you can't orchestrate sub-agents, and ignore it entirely if you were *spawned* as one — you've already been scoped to a single phase.

When you complete a skill's checklist, check the boxes and add a completion timestamp at the end (e.g., `Completed: 2026-03-11`).

---

## Commands

**Runtime:** Scripts use Bun's native TypeScript execution — `bun run <cmd>` is the standard invocation. `npm run <cmd>` also works (npm delegates to bun).

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run lint:mcp` | Run the MCP definition linter standalone (rule catalog: `api-linter` skill) |
| `bun run lint:packaging` | Packaging surface checks — `package.json` `author`, `server.json`/`manifest.json` env-var parity, `.mcpbignore` coverage, plugin manifests, the published `skills/` tree (run by devcheck) |
| `bun run list-skills` | Print the skill registry |
| `bun run tree` | Generate directory structure doc |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff; they can change behavior |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run test:coverage` | Tests with coverage |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run release:github` | Create the GitHub Release for the current tag |
| `bun run publish-mcp` | Publish `server.json` to the MCP Registry |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |

**CI is one file.** `.github/workflows/codeql.yml` (scaffolded) is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`npm run bundle` produces a `.mcpb` extension bundle for one-click install in Claude Desktop. `mcpb pack` reads `.mcpbignore`, not `.gitignore`, so every root path the bundle must not ship — source, tests, docs, caches, logs, agent docs, plugin manifests, gitignored local files — needs a root-anchored line there (`/docs/`, never `docs/`, which also strips `node_modules/*/docs/`); `lint:packaging` names each missing or unanchored line. Root `skills/` ships on purpose. The pack step is followed by `scripts/clean-mcpb.ts`, which prunes dev dependencies (`mcpb clean`) and strips five classes of `node_modules/**` content that root-anchored `.mcpbignore` patterns cannot reach: dependency-shipped agent docs — `framework-skills/`, `skills/`, `.claude/`, `.agents/`, `AGENTS.md`, and `CLAUDE.md` at a package's root, and `SKILL.md` anywhere (a `skills/` deeper in a package is runtime code and stays); platform-specific native bindings, which would otherwise lock the bundle to the platform it was packed on; node-gyp build output beside a `binding.gyp` (`config.gypi`, Makefiles, `obj.target/`, `.deps/`, object files and debug symbols), which records the packing machine's paths — compiled `*.node` addons stay; build-only package files — the framework's `changelog/`, `scripts/`, `templates/`, and config bases (`biome.json`, `vitest.config.base.mjs`, `config/tsconfig.base.json`), and `better-sqlite3`'s `deps/` and `src/` C sources; and dependency test suites — a `test/`, `tests/`, or `__tests__/` directory at a package's root, and `*.test.*` and `*.spec.*` scripts anywhere (a `tests/` deeper in a package can be runtime code and stays). This server's bundle therefore ships without the DuckDB native, and `manifest.json` sets `CANVAS_PROVIDER_TYPE=none`: the dataframe tools are off and `nihreporter_analyze_funding` totals at most 15,000 rows. MCPB is stdio-only — HTTP and Docker deployments are unaffected. Cloudflare Workers is not a target, since DuckDB has no build for it.

**Adding an env var touches both files:** `server.json` (registry discovery, `environmentVariables[]`) always, and `manifest.json` (bundle install UX, `mcp_config.env` + `user_config`) when a bundle user should set it or it is required. `lint:packaging` (run by `devcheck`) verifies that each `manifest.json` variable is in `server.json` and each required one without a default is in `manifest.json`, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"` (the host substitutes nothing else — `"${X}"` reaches the server as that literal string), and that an optional string option carries `"default": ""`.

**README install badges** (Claude Desktop `.mcpb`, Codex, GitHub Copilot) and the `encodeURIComponent` config-generation command are ship-time concerns — run the `polish-docs-meta` skill, which carries the badge format, layout, and generation snippets in `framework-skills/polish-docs-meta/references/readme.md`.

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.1.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `npm run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `npm run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

Each per-version file opens with YAML frontmatter:

```markdown
---
summary: "One-line headline, ≤350 chars"  # required — powers the rollup index
breaking: false                            # optional — true flags breaking changes
security: false                            # optional — true ONLY for a source-code security fix, never a dependency CVE bump
---

# 0.1.0 — YYYY-MM-DD
...
```

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`). When both are set, badges render `· ⚠️ Breaking · 🛡️ Security`.

`agent-notes` is an optional free-form field for maintenance agents processing the release downstream. Content here won't appear in the rendered CHANGELOG — it's consumed by agents running the `maintenance` skill. Use it for adoption instructions that don't fit the human-facing sections: new files to create, fields to populate, one-time migration steps. Omit entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries — don't ship empty headers.

**Tag annotations** render as GitHub Release bodies via `--notes-from-tag`. They must be structured markdown — never a flat comma-separated string. Subject omits the version number (GitHub prepends it). See `changelog/template.md` for the full format reference.

---

## Publishing

**Every release goes through a release PR, straight-through** — `git-wrapup`'s "Release PR mode", mode `straight-through`. One run: `git-wrapup` lands the commit stack on `release/<version>`, pushes it, and opens the PR (title = the release commit subject, body = the release digest: theme line, `## Changes`, `## Gates`, changelog link last); `release-and-publish` then fast-forwards `main` locally with `git merge --ff-only`, creates the tag on `main`'s tip, pushes `main` and the tag, deletes the branch, and publishes. A caller's brief may run a given release as `gated` instead — a `release-pr-review` pass on the open PR before `release-and-publish`. **Never merge through the GitHub UI or `gh pr merge`**: squash and rebase-merge are disabled in the repo settings because both rewrite the stack (rebase-merge also strips the SSH signatures), and a merge commit breaks the linear history.

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — via path alias
import { getReporterService } from '@/services/reporter/reporter-service.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types (no `z.custom()`, `z.date()`, `z.bigint()`, `z.symbol()`, `z.void()`, `z.map()`, `z.set()`, `z.function()`, `z.nan()`; no `.transform()` in `output`, though one in `input` lists as its input type)
- [ ] Optional strings and lists use the helpers in `optional-input.ts`, so a blank counts as unset
- [ ] JSDoc `@fileoverview` + `@module` on every file
- [ ] Handlers throw on failure — `ctx.fail`, error factories, or plain `Error`, no try/catch
- [ ] `format()` renders every field `structuredContent` carries
- [ ] Upstream fields stay nullable where NIH omits them, a missing value is never filled in, and tests include a sparse row
- [ ] Money is totalled by `aggregateAwards` only
- [ ] Every NIH request goes through `ReporterService` with a `CallBudget`; no test reaches NIH
- [ ] New tools are added to `buildTools()`
- [ ] A changed tool behavior is carried into `docs/design.md`, `skills/nih-reporter-guide/SKILL.md`, `server-instructions.ts`, and `README.md`
- [ ] A new env var is in `server-config.ts`, `server.json`, `manifest.json` if a bundle user should set it, `.env.example`, and the README table
- [ ] A changed `package.json` description is carried into the README tagline, `manifest.json`, `plugin.json`, both plugin manifests, the Dockerfile label, and `server.json` (100 characters at most)
- [ ] `bun run devcheck` and `bun run test` pass
