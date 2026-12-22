<div align="center">
  <h1>@cyanheads/nih-reporter-mcp-server</h1>
  <p><b>Search NIH RePORTER grants, profile investigators, sum funding by institute and year, and link grants to PubMed articles via MCP. STDIO or Streamable HTTP.</b>
  <div>8 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![npm](https://img.shields.io/npm/v/@cyanheads/nih-reporter-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/nih-reporter-mcp-server) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/nih-reporter-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/nih-reporter-mcp-server/releases/latest/download/nih-reporter-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22nih-reporter-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fnih-reporter-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

The Claude Desktop bundle (`.mcpb`) runs without DuckDB: `nihreporter_analyze_funding` totals up to 5,000 rows a call, and there is no SQL. The `npx` and Docker installs include both.

---

## Overview

Research funding records from [NIH RePORTER](https://reporter.nih.gov): awards since fiscal year 1985 from NIH, CDC, FDA, AHRQ, ACF, HRSA, SAMHSA, and VA, one row per award per fiscal year, with the PubMed articles linked to each grant. Use it to find who is funded to study a topic, read one grant's history, profile an investigator, total what an institute or university received, or trace a paper to its grants. No API key required.

It does not cover applications that weren't funded, patents, or clinical studies, and it knows an article only by its PMID.

This is an unofficial client. NIH allows about one request a second, and everyone using one running instance shares that queue. NIH asks that large jobs run on weekends or between 9 PM and 5 AM Eastern on weekdays.

### Tools

| Tool | Description |
|:---|:---|
| `nihreporter_search_projects` | Find funded award-years by text, investigator, organization, agency, code, amount, or date |
| `nihreporter_get_project` | Read one grant or contract in full, with its funding history and linked PMIDs |
| `nihreporter_get_publication_links` | Follow the links between grants and PubMed articles in either direction |
| `nihreporter_get_pi_portfolio` | Find the right investigator and total the awards that name them |
| `nihreporter_analyze_funding` | Total a set of awards by year, institute, organization, and more, and stage its rows for SQL |
| `nihreporter_list_reference` | Decode codes and look up search syntax, identifier formats, amount rules, and limits |
| `nihreporter_dataframe_describe` | List the staged tables and their columns |
| `nihreporter_dataframe_query` | Run a read-only `SELECT` over the staged tables |
| `nihreporter_dataframe_drop` | Delete a canvas before it expires; opt-in with `NIHREPORTER_DATAFRAME_DROP_ENABLED=true` |

### Skills

| Skill | Description |
|:---|:---|
| `nih-reporter-guide` | Where project numbers, profile ids, and canvas ids come from, and what to check before reporting a total, a comparison, or an absence |

The skill ships in [`skills/nih-reporter-guide/SKILL.md`](./skills/nih-reporter-guide/SKILL.md). Plugin hosts load it from the package, and MCP clients that support the Skills extension read it from the server as `skill://nih-reporter-guide/SKILL.md`.

## Capability reference

### `nihreporter_search_projects` <sub>tool</sub>

- Filters include `text` (with `text_operator` `and` / `or` / `advanced`), `fiscal_years` or `active_only`, `agencies`, `activity_codes`, `org_names`, `org_states`, `study_sections`, `opportunity_numbers`, `project_nums`, amounts, and dates, plus `pi_name` or `pi_profile_ids`; at least one is required
- `limit` up to 500 (default 10), paged with `offset` through the first 15,000 rows; `sort: "appl_id"` is the order that pages a full set without repeats or gaps
- Subprojects are left out unless `include_subprojects` is true; `include` adds `abstract`, `spending_categories`, or `program_officers`; values that matched nothing come back in `unmatched_values`

---

### `nihreporter_get_project` <sub>tool</sub>

- `project` takes a core project number (`R01CA240638`), an award number (`5R01CA240638-03`), an `appl_id` or its RePORTER page address, or a whole contract number
- Returns the abstract, investigators, program officers, study section, costs, `funding_history` with `totals`, and `related_projects` that share the serial number (a K99 that became an R00); a number RePORTER doesn't hold returns `found: false` with `guidance`
- Linked PMIDs are included by default (`publication_limit`, default 25, up to 500), and `include_subprojects` lists a center's subprojects (`subproject_limit`, default 25, up to 500)

---

### `nihreporter_get_publication_links` <sub>tool</sub>

- Send `projects` (up to 50, of which the first 10 distinct ones are read and the rest come back in `deferred`) or `pmids` (up to 100), not both
- `projects` returns PMIDs per grant, `limit` up to 500 (default 100), paged with `offset` through the newest 10,000; `pmids` returns each article's grants with title, contact investigator, organization, and institute, and lists `unlinked_pmids`
- A missing link doesn't show that NIH didn't fund the work

---

### `nihreporter_get_pi_portfolio` <sub>tool</sub>

- Send exactly one of `pi_profile_id` or `pi_name`; `org_name` and `fiscal_years` narrow a name search only
- `status` is `resolved`, `ambiguous`, or `not_found`; a name that fits several people returns `candidates` (`candidate_limit`, default 10, up to 100) and never merges them
- A resolved portfolio has totals, projects (`project_limit`, default 25, up to 500), breakdowns by institute and year, co-investigators, and a count of linked articles; above 2,500 award-years nothing is totalled. Amounts are whole awards, since RePORTER publishes no share per investigator

---

### `nihreporter_analyze_funding` <sub>tool</sub>

- Takes the search filters except `pi_name` and `pi_profile_ids`; `group_by` picks up to 3 of `fiscal_year` (default), `administering_ic`, `funding_ic`, `activity_code`, `award_type`, `funding_mechanism`, `study_section`, `opportunity_number`, `organization`, `department`, `org_state`, and `org_country`; `group_limit` default 25, `fact_limit` default 10, both up to 500
- Each dollar is counted once: a subproject counts only when its parent award isn't in the set
- A call reads up to 5,000 rows. Larger sets, up to 15,000 rows, take several calls with the returned `canvas_id` until `cohort.complete` is true, and `totals` is null until then. Above that the call fails as `cohort_too_large`: split by fiscal year or agency on one canvas

---

### `nihreporter_list_reference` <sub>tool</sub>

- Code topics: `ics`, `agencies`, `activity_codes`, `award_types`, `funding_mechanisms`, `spending_categories`, `organization_types`, `departments`, `states`; text topics: `text_search`, `identifiers`, `amounts`, `limits`
- `filter` finds words in a code or name; `limit` up to 500 (default 50)
- Answers from bundled tables, so it works while NIH doesn't

---

### `nihreporter_dataframe_describe` <sub>tool</sub>

- Takes the `canvas_id` from `nihreporter_analyze_funding` and returns each table's columns and row count, the cohorts staged on it, and when it expires

---

### `nihreporter_dataframe_query` <sub>tool</sub>

- One read-only DuckDB `SELECT` with `canvas_id`; `row_limit` default 100, up to 10,000
- `award_years` holds each counted award-year once, so `SUM(award_amount)` doesn't double-count; `award_year_ics` holds what each institute paid. No investigator names or abstracts are staged

---

### `nihreporter_dataframe_drop` <sub>tool</sub>

- Deletes a canvas and everything on it; turned on with `NIHREPORTER_DATAFRAME_DROP_ENABLED=true`

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

RePORTER-specific:

- One paced queue per process, an hour of response caching, and a deadline on every tool call; a refusal from NIH stops all requests for a minute or more
- Codes RePORTER would silently ignore are checked: a code in none of the bundled tables is looked up at NIH and rejected as `unknown_code` if no award has ever carried it
- Totals follow one set of rules in every tool: subprojects aren't counted on top of their parent, and a missing amount is never read as zero
- Grant numbers, award numbers, and `appl_id`s are read into one grant with its year-by-year history
- Investigators are told apart by `profile_id`, so namesakes aren't merged

Agent-friendly output:

- SQL over large sets: `nihreporter_analyze_funding` stages rows on a canvas that expires after 24 hours without use (one hour in the Docker image), and at most 7 days after it was made
- What was changed or missed is in the answer: `code_resolution`, `unmatched_values`, `clamped` (a count above its cap is served at the cap), and `notice`
- Typed failures with a recovery hint, including `queue_full`, `upstream_refused`, `deadline_exceeded`, and `upstream_unavailable`

## Getting started

Add it to Claude Code:

```sh
claude mcp add nih-reporter-mcp-server -- npx -y @cyanheads/nih-reporter-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "nih-reporter-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/nih-reporter-mcp-server"]
    }
  }
}
```

No account or key is needed. If other software on the same IP address also calls NIH, raise `NIHREPORTER_REQUEST_INTERVAL_MS`. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `NIHREPORTER_REQUEST_INTERVAL_MS` | Milliseconds between requests to NIH (1000–60000). | `1100` |
| `NIHREPORTER_CALL_DEADLINE_MS` | Total milliseconds one tool call may take (10000–300000). Keep it below the client's own timeout. | `45000` |
| `NIHREPORTER_CLAMP_LIMITS` | Serve a count above its cap at the cap, with a notice. `false` rejects it. | `true` |
| `NIHREPORTER_DATAFRAME_DROP_ENABLED` | Set `true` to register `nihreporter_dataframe_drop`. | `false` |
| `CANVAS_PROVIDER_TYPE` | Canvas engine; `none` turns off staging and the dataframe tools. | `duckdb` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_HOST` | HTTP server host. | `127.0.0.1` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP endpoint path. | `/mcp` |
| `MCP_PUBLIC_URL` | Public origin behind a TLS-terminating proxy. | — |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry) (spans, metrics, completion logs). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install:**

  ```sh
  git clone https://github.com/cyanheads/nih-reporter-mcp-server.git
  cd nih-reporter-mcp-server && bun install
  cp .env.example .env   # optional overrides
  ```

- **Build and run:**

  ```sh
  bun run rebuild
  bun run start:http   # or start:stdio; HTTP listens at http://localhost:3010/mcp
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck     # Lint, format, typecheck, security
  bun run test         # Vitest test suite
  bun run lint:mcp     # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -p 127.0.0.1:3010:3010 ghcr.io/cyanheads/nih-reporter-mcp-server:latest
```

The image defaults to HTTP transport on port 3010, stateless session mode, at most 200 live canvases that expire after an hour without use, and logs to `/var/log/nih-reporter-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/nih-reporter-mcp-server:latest"]`. To build locally, `docker build -t nih-reporter-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers the tools and skill, starts the RePORTER client and canvas. |
| `src/config` | Server environment variable parsing and validation with Zod. |
| `src/data` | Bundled code tables: institutes, activity codes, spending categories, and the rest. |
| `src/mcp-server/tools` | Tool definitions (`definitions/*.tool.ts`), the schemas and renderers they share, and `build-tools.ts`, the registration list. |
| `src/services/reporter` | Paced, cached RePORTER API client. |
| `src/services/codes` | Code normalization and the check of codes no table lists. |
| `src/services/funding` | Totals, cohort reading, and the canvas tables. |
| `src/services/investigators` | Telling apart the people a name can mean. |
| `skills` | The agent skill the server publishes. |
| `scripts` | Build, devcheck, and lint tooling. |
| `tests` | Unit and integration tests; none of them calls NIH. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) and [`AGENTS.md`](./AGENTS.md) for development guidelines and architectural rules, and [`docs/design.md`](./docs/design.md) for the tool contracts. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging
- Register new tools in `buildTools()` (`src/mcp-server/tools/build-tools.ts`)
- Money is totalled only by `aggregateAwards`; never fabricate a missing amount

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) for details. The data comes from [NIH RePORTER](https://reporter.nih.gov); abstracts are written by applicants.
