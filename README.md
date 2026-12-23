<div align="center">
  <h1>@cyanheads/nih-reporter-mcp-server</h1>
  <p><b>Search NIH RePORTER for funded research grants, profile investigators, total funding by institute and year, and trace grants to PubMed articles via MCP. STDIO or Streamable HTTP.</b>
  <div>8 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.1.2-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/nih-reporter-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/nih-reporter-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/nih-reporter-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/nih-reporter-mcp-server/releases/latest/download/nih-reporter-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22nih-reporter-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fnih-reporter-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://nih-reporter.caseyjhand.com/mcp](https://nih-reporter.caseyjhand.com/mcp)

</div>

---

## Overview

Research funding records from [NIH RePORTER](https://reporter.nih.gov): awards since fiscal year 1985 from NIH, CDC, FDA, AHRQ, ACF, HRSA, SAMHSA, and VA, with the PubMed articles linked to each grant. Find who is funded to study a topic, read one grant's history, profile an investigator, total what an institute or university received, or trace a paper to its grants. Runs as a stdio process, a local Streamable HTTP server, or the public hosted endpoint above, with no API key. Ships the `nih-reporter-guide` agent skill (`skill://nih-reporter-guide/SKILL.md`), which MCP clients read for where project numbers and profile ids come from, and for what to check before reporting a total, a comparison, or an absence.

Each record is one award in one fiscal year, so a grant has a row for every year it was funded and another for each supplement. HRSA, SAMHSA, and VA awards carry no dollar amounts, and neither do some from the early years. Applications that weren't funded, patents, and clinical studies aren't covered, and an article is known only by its PMID.

This is an unofficial client. NIH asks for at most one request a second, which the server keeps to, and for large jobs to run on weekends or between 9 PM and 5 AM Eastern on weekdays.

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
| `nihreporter_dataframe_drop` | Delete a set of staged tables before it expires; opt-in with `NIHREPORTER_DATAFRAME_DROP_ENABLED=true` |

## Capability reference

### `nihreporter_search_projects` <sub>tool</sub>

- Filters include `text` (with `text_operator` `and` / `or` / `advanced`), `fiscal_years` or `active_only` (not both), `pi_name`, `pi_profile_ids`, `agencies`, `activity_codes`, `org_names`, `org_states`, `study_sections`, `opportunity_numbers`, `project_nums`, amounts, and dates; at least one is required
- `pi_name` also reads a last name with initials (`Doudna JA`) and leaves titles and degrees out. `org_match: "exact"` keeps a full organization name from also finding others, and a notice lists the organizations a value matched when there are several
- `text` has to match accents and a final `'s`; both apostrophes are searched
- `limit` up to 500 (default 10), paged with `offset` through the first 15,000 rows; `sort: "appl_id"` is the order that pages a full set without repeats or gaps
- Subprojects are left out unless `include_subprojects` is true; `include` adds `abstract`, `spending_categories`, or `program_officers`
- `unmatched_values` lists the organizations, countries, opportunity numbers, grant numbers, and profile ids that matched nothing. It is null, meaning not checked, unless one page holds every match

---

### `nihreporter_get_project` <sub>tool</sub>

- `project` takes a core project number (`R01CA240638`), an award number (`5R01CA240638-03`), an `appl_id` or its RePORTER page address, or a whole contract number
- Grant numbers can be written as papers cite them (`NIH R01 CA-240638`, `P30 CA16042`), or without the activity code (`CA240638`). If several grants share such a number, they are all listed and none is picked
- Returns the abstract, investigators, program officers, study section, costs, `funding_history` with `totals`, and `related_projects` with the same institute and serial number (a K99 that became an R00); a number RePORTER doesn't hold returns `found: false` with `guidance`
- Linked PMIDs are included by default (`publication_limit`, default 25, up to 500), and `include_subprojects` lists a center's subprojects (`subproject_limit`, default 25, up to 500)

---

### `nihreporter_get_publication_links` <sub>tool</sub>

- Send `projects` (up to 500, of which the first 10 distinct ones are read) or `pmids` (up to 1,000, of which the first 100 distinct ones are looked up), not both. The rest come back in `deferred`: send it back until it is empty
- `projects` returns PMIDs per grant, `limit` up to 500 (default 100), paged with `offset` through the newest 10,000; `pmids` returns each article's grants with title, contact investigator, organization, and institute, and lists `unlinked_pmids`
- A missing link doesn't show that NIH didn't fund the work

---

### `nihreporter_get_pi_portfolio` <sub>tool</sub>

- Send exactly one of `pi_profile_id` or `pi_name`; `org_name` and `fiscal_years` narrow a name search only
- A name can be `Last, First`, `First Last`, a last name, or a last name with initials (`Doudna JA`); titles, degrees, and suffixes are left out of the search
- `status` is `resolved`, `ambiguous`, or `not_found`; a name that fits several people returns `candidates` (`candidate_limit`, default 10, up to 100) and never merges them
- A resolved portfolio has totals, projects (`project_limit`, default 25, up to 500), breakdowns by institute and year, co-investigators, and a count of linked articles; above 2,500 award-years nothing is totalled. Amounts are whole awards, since RePORTER publishes no share per investigator

---

### `nihreporter_analyze_funding` <sub>tool</sub>

- Takes the search filters except `pi_name`. `pi_profile_ids` totals a group of investigators, counting an award they share once; `group_by` picks up to 3 of `fiscal_year` (default), `administering_ic`, `funding_ic`, `activity_code`, `award_type`, `funding_mechanism`, `study_section`, `opportunity_number`, `organization`, `organization_type`, `department`, `org_state`, and `org_country`; `group_limit` default 25, `fact_limit` default 10, both up to 500
- Returns `totals` and one breakdown per `group_by` entry. Each dollar is counted once: a subproject counts only when its parent award isn't in the set
- Multi-year awards, whose one amount pays for several years, are counted apart in `multiyear_award_amount`
- A call reads up to 15,000 rows. If it runs out of time first, repeat it with the same filters and the returned `canvas_id` until `cohort.complete` is true; `totals` is null until then. Above 15,000 rows the call fails as `cohort_too_large`: split by fiscal year or agency on one canvas
- A set with more rows than `fact_limit` is also staged on a canvas for SQL, so `fact_limit: 0` always stages it

---

### `nihreporter_list_reference` <sub>tool</sub>

- Code topics: `ics`, `agencies`, `activity_codes`, `award_types`, `funding_mechanisms`, `spending_categories`, `organization_types`, `departments`, `states`; text topics: `text_search`, `identifiers`, `amounts`, `limits`
- `filter` finds words in a code or name; `limit` up to 500 (default 50)
- Answers from bundled tables, so it works while NIH doesn't

---

### `nihreporter_dataframe_describe` <sub>tool</sub>

- Takes the `canvas_id` from `nihreporter_analyze_funding` and returns each table's columns and row count, the cohorts (sets of filters) staged on it, and when it expires
- Not registered when `CANVAS_PROVIDER_TYPE=none`

---

### `nihreporter_dataframe_query` <sub>tool</sub>

- One read-only DuckDB `SELECT` with `canvas_id`; `row_limit` default 100, up to 10,000
- `award_years` holds each counted award-year once, so `SUM(award_amount)` doesn't double-count; `award_year_ics` holds what each institute paid. No investigator names or abstracts are staged
- Not registered when `CANVAS_PROVIDER_TYPE=none`

---

### `nihreporter_dataframe_drop` <sub>tool</sub>

- Takes a `canvas_id` and deletes everything on that canvas; `dropped` is false when it was already gone
- Not registered unless `NIHREPORTER_DATAFRAME_DROP_ENABLED=true`

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

RePORTER-specific:

- One paced request queue per process, shared by everyone using that instance, with answers cached for an hour and a deadline on each call that reaches NIH; a refusal from NIH stops all requests for a minute or more
- Codes RePORTER would silently ignore are checked: a code in none of the bundled tables is looked up at NIH and rejected as `unknown_code` if no award has ever carried it
- Totals follow one set of rules in every tool: subprojects aren't counted on top of their parent, and a missing amount is never read as zero
- Grant numbers, award numbers, and `appl_id`s are read into one grant with its year-by-year history
- Investigators are told apart by `profile_id`, so namesakes aren't merged

Agent-friendly output:

- SQL over large sets: `nihreporter_analyze_funding` stages rows on a canvas that expires after 24 hours without use (one hour in the Docker image), and at most 7 days after it was made
- What was changed or missed is in the answer: `code_resolution`, `unmatched_values`, `clamped` (a count above its cap is served at the cap), and `notice`
- Typed failures with a recovery hint: `queue_full` and `upstream_refused` say how many seconds to wait, and `deadline_exceeded` and `upstream_unavailable` can be repeated as they are

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http nih-reporter-mcp-server https://nih-reporter.caseyjhand.com/mcp
```

Or run it locally:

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

No account or key is needed. The Claude Desktop bundle leaves out DuckDB, so it has no dataframe tools and can't combine the parts of a set above 15,000 rows; the `npx` and Docker installs include it. If other software on the same IP address also calls NIH, raise `NIHREPORTER_REQUEST_INTERVAL_MS`. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `NIHREPORTER_REQUEST_INTERVAL_MS` | Minimum gap between NIH request starts, in ms (1000–60000). | `1100` |
| `NIHREPORTER_CALL_DEADLINE_MS` | Total time one tool call may take, queue wait and retries included, in ms (10000–300000). Keep it below the client's own timeout. | `45000` |
| `NIHREPORTER_CLAMP_LIMITS` | Serve a count above its cap at the cap, with a notice. `false` rejects it. | `true` |
| `NIHREPORTER_DATAFRAME_DROP_ENABLED` | Set `true` to register `nihreporter_dataframe_drop`. | `false` |
| `CANVAS_PROVIDER_TYPE` | Canvas engine. `none` turns off staging and the dataframe tools, so the parts of a set above 15,000 rows can't be combined. | `duckdb` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). A relative path resolves against the application root, which for an installed server is the server package's own directory. | `<app-root>/logs` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for every server setting, the canvas limits, and the common framework overrides.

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
| `src/services/funding` | Totals, cohort reading, the canvas tables, and the SQL callers run over them. |
| `src/services/investigators` | Telling apart the people a name can mean, and totalling one person's awards. |
| `skills` | The agent skill the server publishes. |
| `scripts` | Build, devcheck, and lint tooling. |
| `tests` | Unit and integration tests; none of them calls NIH. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) and [`AGENTS.md`](./AGENTS.md) for development guidelines and architectural rules, and [`docs/design.md`](./docs/design.md) for the tool contracts. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging
- Register new tools in `buildTools()` (`src/mcp-server/tools/build-tools.ts`)
- Send every NIH request through `ReporterService`: validate raw → normalize to domain type → return output schema; never fabricate missing fields
- Total money only with `aggregateAwards`

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
