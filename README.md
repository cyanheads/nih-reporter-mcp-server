<div align="center">
  <h1>@cyanheads/nih-reporter-mcp-server</h1>
  <p><b>Search NIH RePORTER for funded research grants, profile investigators, total funding by institute and year, and trace grants to PubMed articles via MCP. STDIO or Streamable HTTP.</b>
  <div>8 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.2.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/nih-reporter-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/nih-reporter-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/nih-reporter-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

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

Research grants funded by NIH and seven other US agencies since 1985, from [NIH RePORTER](https://reporter.nih.gov). Find who is funded to study pancreatic cancer, total what a university received year by year, or list the grants linked to a paper. No API key needed.

### Tools

| Tool | Description |
|:---|:---|
| `nihreporter_search_projects` | Find funded awards by topic, investigator, organization, agency, code, amount, or date |
| `nihreporter_get_project` | Read one grant or contract in full, with every year of funding and the PubMed IDs linked to it |
| `nihreporter_get_publication_links` | List the PubMed articles linked to a grant, or the grants linked to an article |
| `nihreporter_get_pi_portfolio` | Total an investigator's awards by year and institute, with people of the same name kept apart |
| `nihreporter_analyze_funding` | Total any set of awards by year, institute, organization, state, and more, counting each dollar once |
| `nihreporter_list_reference` | Look up codes, search syntax, identifier formats, and limits |
| `nihreporter_dataframe_describe` | Show the SQL tables a funding analysis produced, with their columns |
| `nihreporter_dataframe_query` | Run a read-only SQL `SELECT` over those tables |
| `nihreporter_dataframe_drop` | Delete those tables before they expire; not listed unless `NIHREPORTER_DATAFRAME_DROP_ENABLED=true` |

Ships the [`nih-reporter-guide`](./skills/nih-reporter-guide/SKILL.md) agent skill (`skill://nih-reporter-guide/SKILL.md`): where each identifier comes from, and what to check before reporting a total or an absence.

## Capability reference

`nihreporter_search_projects` and `nihreporter_analyze_funding` share these filters:

| Narrow by | Filters |
|:---|:---|
| Topic | `text`, `text_operator`, `text_fields`, `spending_categories`, `match_all_categories` |
| Time | `fiscal_years` or `active_only`, not both; `date_filters` |
| Agency | `agencies` (`NCI`, `CDC`, `VA`), `agency_role` |
| Kind of award | `activity_codes` (`R01`, `K99`), `award_types`, `funding_mechanisms`, `multiyear_only` |
| Amount | `award_amount_min`, `award_amount_max` |
| Review | `study_sections` (`CIDH`), `opportunity_numbers` (`PA-20-185`) |
| Organization | `org_names`, `org_match`, `organization_types`, `departments`, `org_states`, `org_countries` |
| Known grants, base contracts, or people | `project_nums`, `pi_profile_ids` |

- `text` looks in titles, abstracts, and NIH's indexed terms. By default all its words have to be in the same one. Double quotes make a phrase, and `text_operator` is `and` (default), `or`, or `advanced` for AND, OR, NOT, and parentheses. If a lowercase or mixed-case `not` or `or` would change the query, a notice explains which word was ignored
- Singular and plural, accents, and a final `'s` are different words: `Parkinson's` doesn't find `Parkinson`. `*` and `?` aren't wildcards, and a leading `-` or `!` doesn't exclude a word (use `NOT` with `text_operator: "advanced"`)
- `org_names` matches words of a name, so `Washington University` also finds the University of Washington. `org_match: "exact"` needs the whole name
- `opportunity_numbers` matches case-insensitive substrings with `*` wildcards. Send full numbers in separate entries. The server also reads `PAR 21-035` and `RFA-CA-21-001 and RFA-CA-21-002`. Check `code_resolution` for what went to NIH
- `date_filters` includes the entire last day. Use `award_notice` for the notice date or `date_added` for when a record entered RePORTER
- `agencies` matches the institute that runs an award. With `agency_role: "funding"` it matches any that paid into it

### `nihreporter_search_projects` <sub>tool</sub>

- Takes the filters above and `pi_name`, at least one of them. A row is one award in one fiscal year, so a grant has a row for each year it was funded and another for each supplement
- Rows carry the title, investigators with their `profile_id`, organization, institute, amount, `award_notice_date`, `date_added`, project and budget dates, study section, and RePORTER link. `include` adds `abstract`, `spending_categories`, or `program_officers`
- `limit` up to 500 (default 10), paged with `offset` through the first 15,000 rows. `sort: "appl_id"` pages a full set without repeats or gaps
- Subprojects of multi-project centers are left out unless `include_subprojects` is true. Set it with `spending_categories`, which NIH assigns to the subprojects and not to the center
- Active R01 grants on base editing: `{ "text": "\"base editing\"", "activity_codes": ["R01"], "active_only": true }`

---

### `nihreporter_get_project` <sub>tool</sub>

- `project` is a core project number (`R01CA240638`) for the latest award, an award number (`5R01CA240638-03`) for that one, an `appl_id` or its RePORTER page address, a base contract number (`HHSN272201400008C`, `75N93019C00051`, or `N01HC95160`) to total every modification and year, or a whole contract number. A full modification number selects only the rows filed under that number. One task order can span several modifications
- Grant numbers work the way papers cite them: `NIH R01 CA-240638`, `P30 CA16042`, or `CA240638`. If several grants share a number that has no activity code, all are listed and none is picked
- Returns the abstract, investigators, program officers, study section, and costs, then `funding_history` (newest first, `history_limit` default 50, 0–500, with `project_end` per year), `history_total`, and `totals` across every year
- `related_projects` lists grants with the same institute and serial number, such as the K99 before an R00
- Lists linked PMIDs (`publication_limit`) and, with `include_subprojects`, a center's subprojects (`subproject_limit`), each 25 by default and up to 500
- `found: false` means the lookup found no single matching record. Check `guidance` for an incomplete search or several possible grants. A miss doesn't say whether the application was turned down or the number is mistyped

---

### `nihreporter_get_publication_links` <sub>tool</sub>

- Send `projects` (up to 500) or `pmids` (up to 1,000), not both. One call reads 10 projects or 100 articles and returns the rest in `deferred`: send that back until it is empty
- `projects` lists each grant's PMIDs, newest first: `limit` up to 500 (default 100), paged with `offset` through the newest 10,000
- `pmids` lists each article's grants with title, contact investigator, organization, and institute. Articles with none are in `unlinked_pmids`
- Articles are PMIDs only, without titles or authors, and a missing link doesn't show that NIH didn't fund the work
- Grants linked to the 2013 *Science* paper on CRISPR/Cas genome engineering: `{ "pmids": ["23287718"] }`

---

### `nihreporter_get_pi_portfolio` <sub>tool</sub>

- Send `pi_name` or `pi_profile_id`. A name can be `Last, First`, `First Last`, a last name, or a last name with initials (`Doudna JA`). `org_name` and `fiscal_years` narrow the search for the person, not the portfolio
- `status` is `resolved`, `ambiguous`, or `not_found`. Page through the same name search by passing `next_candidate_offset` as `candidate_offset` (`candidate_limit` defaults to 10, up to 100). Check organizations and years, then call again with the candidate’s `profile_id` as `pi_profile_id`
- A resolved portfolio has totals, projects (`project_limit`, default 25, up to 500), breakdowns by institute and year, co-investigators, and a count of linked articles
- Amounts are whole awards that name the person, since RePORTER publishes no share per investigator
- Above 2,500 award-years nothing is totalled here; use `nihreporter_analyze_funding` with `pi_profile_ids`

---

### `nihreporter_analyze_funding` <sub>tool</sub>

- Takes at least one of the filters above. For a group of investigators send `pi_profile_ids`; an award they share counts once
- `group_by` takes up to 3 of 13 breakdowns, among them `fiscal_year` (default), `administering_ic`, `funding_ic`, `activity_code`, `organization`, `organization_type`, and `org_state`. `group_limit` is 25 by default, up to 500
- For the next group page, repeat the filters and `group_by` with a breakdown's `next_offset` as `group_offset`. Reuse `staged.canvas_id` as `canvas_id` when present. A null offset ends just that breakdown. Fiscal years page backward, oldest to newest within each page
- `administering_ic` credits an award's full amount to the institute that runs it; `funding_ic` splits it by what each institute paid
- A center's subproject counts only when its parent award isn't in the set. `multiyear_award_amount` sets apart awards whose one amount pays for several years. Set `multiyear_only: true` to select flagged awards before paging. NIH can leave the flag blank, even on a multi-year budget
- Totals and each breakdown group report `median_award_amount` alongside `award_amount_spread` (25th/75th percentiles and min/max per award-year)
- A call reads up to 15,000 rows. If it runs out of time, `totals` is null: repeat it with the same filters and the returned `canvas_id` until `cohort.complete` is true
- A larger set fails as `cohort_too_large`. Split it by fiscal year or agency, send each part with `fact_limit: 0` and the `canvas_id` the first one returned, and read `staged.combined_totals`
- `fact_limit` (default 10, up to 500) sets how many award-years are listed. A set with more rows is also kept as [SQL tables](#features); `0` always keeps it
- NCI awards that mention pancreatic cancer, by year and organization: `{ "text": "\"pancreatic cancer\"", "agencies": ["NCI"], "fiscal_years": [2023, 2024, 2025], "group_by": ["fiscal_year", "organization"] }`

---

### `nihreporter_list_reference` <sub>tool</sub>

- Code topics: `ics`, `agencies`, `activity_codes`, `award_types`, `funding_mechanisms`, `spending_categories`, `organization_types`, `departments`, `states`, `countries`
- Text topics: `text_search`, `identifiers`, `amounts`, `limits`
- `filter` finds words in a code or name. A dashed name like `New-York` also matches `New York` if the original search has no hits. Code topics require a letter or digit in a nonblank filter. `limit` defaults to 50, up to 500
- Answers from bundled tables, so it works while NIH doesn't

---

### `nihreporter_dataframe_describe` <sub>tool</sub>

- Takes the `canvas_id` from `nihreporter_analyze_funding`, found in `staged`
- Returns each table's columns, types, and row count, the filters behind its rows, and when the tables expire

---

### `nihreporter_dataframe_query` <sub>tool</sub>

- One read-only DuckDB `SELECT` on a `canvas_id`; `row_limit` up to 10,000 (default 100). `COUNT(*)` and other 64-bit integers come back as text
- `award_years` holds each counted award-year once, with `award_notice_date` and `date_added` as nullable SQL dates, so `SUM(award_amount)` doesn't double-count. `award_year_ics` holds what each institute paid
- SQL runs in UTC. Pass a staged table name directly to histogram functions, as in `SELECT * FROM histogram_values(award_years, fiscal_year)`
- Project titles are in the tables; abstracts and investigator names are not
- Funding by organization and year: `SELECT org_name, fiscal_year, SUM(award_amount) AS total FROM award_years GROUP BY org_name, fiscal_year ORDER BY total DESC`

---

### `nihreporter_dataframe_drop` <sub>tool</sub>

- Takes a `canvas_id` and deletes its tables; `dropped` is false when they were already gone
- Needs `NIHREPORTER_DATAFRAME_DROP_ENABLED=true`; tables also expire on their own

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

RePORTER-specific:

- Covers awards from NIH, CDC, FDA, AHRQ, ACF, HRSA, SAMHSA, and VA since fiscal year 1985, refreshed weekly by NIH. Applications that weren't funded, patents, and clinical studies aren't included
- HRSA, SAMHSA, and VA awards have no published amounts, and neither do some early ones. Totals count those in `award_years_without_amount` and never read them as zero. Amounts are nominal dollars
- NIH asks for at most one request a second. Each instance keeps to that with one queue, which users of the hosted endpoint share and a local install has to itself. Answers are cached for an hour
- NIH also asks that large jobs run on weekends, or between 9 PM and 5 AM Eastern on weekdays
- RePORTER silently ignores a code it doesn't know. The server looks up any code missing from its bundled tables and fails with `unknown_code` if no award has ever carried it
- SQL tables hold up to 100,000 award-years per `canvas_id`. They expire after 24 hours without use (one hour in the Docker image), and after 7 days at most
- Over HTTP without authentication, a full server can reclaim the least recently used canvas after 10 idle minutes. If that happens, run the analysis again without `canvas_id`

Agent-friendly output:

- `code_resolution` shows each code or grant number that was rewritten or looked up, and `clamped` each count above its cap, which is served at the cap
- `unmatched_values` lists the organizations, opportunity numbers, grant or contract numbers, and profile ids that matched nothing. It is null when they weren't checked, as when a search has more matches than one page holds
- `notice` and `guidance` name what is easy to misread, such as a fiscal year still being awarded or a name that matched several universities
- Failures carry a recovery step and a stable `reason`. `queue_full` and `upstream_refused` say how many seconds to wait; repeat a `deadline_exceeded` call as it is, because what was already read is kept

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

It runs without any configuration. The `.mcpb` bundle for Claude Desktop has no SQL tables: the `nihreporter_dataframe_*` tools are not listed, and the parts of a set above 15,000 rows can't be totalled together. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `NIHREPORTER_REQUEST_INTERVAL_MS` | Minimum gap between NIH request starts, in ms (1000–60000). Raise it if other software on the same IP address also calls NIH. | `1100` |
| `NIHREPORTER_CALL_DEADLINE_MS` | Total time one tool call may take, queue wait and retries included, in ms (10000–300000). Keep it below the client's own timeout. | `45000` |
| `NIHREPORTER_CLAMP_LIMITS` | Serve a count above its cap at the cap, with a notice. `false` rejects it. | `true` |
| `NIHREPORTER_DATAFRAME_DROP_ENABLED` | Set to `true` to list `nihreporter_dataframe_drop`. | `false` |
| `CANVAS_PROVIDER_TYPE` | SQL tables and the `nihreporter_dataframe_*` tools. `none` turns them off. | `duckdb` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). A relative path resolves against the application root, which for an installed server is the server package's own directory. | `<app-root>/logs` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for every server setting, the limits on SQL tables, and the common framework overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).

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

The image defaults to HTTP transport on port 3010, stateless session mode, SQL tables that expire after an hour without use, and logs to `/var/log/nih-reporter-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/nih-reporter-mcp-server:latest"]`. To build locally, `docker build -t nih-reporter-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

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

This project is not affiliated with or endorsed by NIH.
