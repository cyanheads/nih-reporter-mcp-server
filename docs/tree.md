# nih-reporter-mcp-server - Directory Structure

Generated on: 2026-12-25 04:57:10

```text
nih-reporter-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── prune-musl-packages.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── nih-reporter-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── data/
│   │   ├── activity-codes.ts
│   │   ├── agencies.ts
│   │   ├── award-types.ts
│   │   ├── countries.ts
│   │   ├── departments.ts
│   │   ├── funding-mechanisms.ts
│   │   ├── ics.ts
│   │   ├── organization-types.ts
│   │   ├── spending-categories.ts
│   │   └── us-states.ts
│   ├── mcp-server/
│   │   ├── tools/
│   │   │   ├── definitions/
│   │   │   │   ├── analyze-funding.tool.ts
│   │   │   │   ├── dataframe-describe.tool.ts
│   │   │   │   ├── dataframe-drop.tool.ts
│   │   │   │   ├── dataframe-query.tool.ts
│   │   │   │   ├── get-pi-portfolio.tool.ts
│   │   │   │   ├── get-project.tool.ts
│   │   │   │   ├── get-publication-links.tool.ts
│   │   │   │   ├── list-reference.tool.ts
│   │   │   │   └── search-projects.tool.ts
│   │   │   ├── build-tools.ts
│   │   │   ├── count-input.ts
│   │   │   ├── funding-output.ts
│   │   │   ├── input-notes.ts
│   │   │   ├── investigator-name.ts
│   │   │   ├── markdown-text.ts
│   │   │   ├── name-words.ts
│   │   │   ├── opportunity-numbers.ts
│   │   │   ├── optional-input.ts
│   │   │   ├── organization-names.ts
│   │   │   ├── project-filters.ts
│   │   │   ├── project-id.ts
│   │   │   ├── project-record.ts
│   │   │   ├── search-text.ts
│   │   │   └── upstream-errors.ts
│   │   └── server-instructions.ts
│   ├── services/
│   │   ├── codes/
│   │   │   ├── code-resolver.ts
│   │   │   └── find-grants.ts
│   │   ├── funding/
│   │   │   ├── aggregate-awards.ts
│   │   │   ├── award-row.ts
│   │   │   ├── caller-sql.ts
│   │   │   ├── cohort-reader.ts
│   │   │   ├── funding-store.ts
│   │   │   └── source-text.ts
│   │   ├── investigators/
│   │   │   ├── candidates.ts
│   │   │   └── portfolio.ts
│   │   ├── reporter/
│   │   │   ├── call-budget.ts
│   │   │   ├── read-all-links.ts
│   │   │   ├── reporter-schemas.ts
│   │   │   ├── reporter-service.ts
│   │   │   ├── response-cache.ts
│   │   │   └── types.ts
│   │   └── canvas-accessor.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── data/
│   │   └── bundled-tables.test.ts
│   ├── fixtures/
│   │   ├── full-project.ts
│   │   ├── funded-rows.ts
│   │   ├── hostile-rows.ts
│   │   ├── lookup-rows.ts
│   │   ├── source-rows.ts
│   │   └── tool-list.ts
│   ├── fuzz/
│   │   └── all-tools.fuzz.test.ts
│   ├── helpers/
│   │   ├── award-rows.ts
│   │   ├── calls.ts
│   │   ├── canvas.ts
│   │   ├── cpu.ts
│   │   ├── fake-clock.ts
│   │   ├── fake-nih.ts
│   │   ├── filters.ts
│   │   ├── funding-tools.ts
│   │   ├── leaves.ts
│   │   ├── lookup-tools.ts
│   │   ├── markdown.ts
│   │   ├── nih-source.ts
│   │   ├── offline-fetch.ts
│   │   ├── served-tools.ts
│   │   ├── staged-canvas.ts
│   │   └── stdio-server.ts
│   ├── integration/
│   │   └── stdio-startup.int.test.ts
│   ├── mcp-server/
│   │   ├── tools/
│   │   │   ├── definitions/
│   │   │   │   ├── analyze-funding-answer.test.ts
│   │   │   │   ├── analyze-funding-canvas.test.ts
│   │   │   │   ├── analyze-funding-contract.test.ts
│   │   │   │   ├── analyze-funding-investigators.test.ts
│   │   │   │   ├── analyze-funding-limits.test.ts
│   │   │   │   ├── analyze-funding-no-engine.test.ts
│   │   │   │   ├── analyze-funding-notices.test.ts
│   │   │   │   ├── analyze-funding-reading.test.ts
│   │   │   │   ├── canvas-off.test.ts
│   │   │   │   ├── dataframe-contract.test.ts
│   │   │   │   ├── dataframe-describe.test.ts
│   │   │   │   ├── dataframe-drop.test.ts
│   │   │   │   ├── dataframe-lowered-row-limit.test.ts
│   │   │   │   ├── dataframe-query-refusals.test.ts
│   │   │   │   ├── dataframe-query-timing.test.ts
│   │   │   │   ├── dataframe-query.test.ts
│   │   │   │   ├── get-pi-portfolio-resolution.test.ts
│   │   │   │   ├── get-pi-portfolio-totals.test.ts
│   │   │   │   ├── get-project-lists.test.ts
│   │   │   │   ├── get-project-lookup.test.ts
│   │   │   │   ├── get-publication-links-articles.test.ts
│   │   │   │   ├── get-publication-links-projects.test.ts
│   │   │   │   ├── list-reference.tool.test.ts
│   │   │   │   ├── lookup-tools-contract.test.ts
│   │   │   │   ├── lookup-tools-interrupted.test.ts
│   │   │   │   ├── search-projects-paging.test.ts
│   │   │   │   └── search-projects-request.test.ts
│   │   │   ├── build-tools.test.ts
│   │   │   ├── count-input-telemetry.test.ts
│   │   │   ├── count-input.test.ts
│   │   │   ├── funding-output.test.ts
│   │   │   ├── input-notes-notices.test.ts
│   │   │   ├── input-notes.test.ts
│   │   │   ├── investigator-name.test.ts
│   │   │   ├── markdown-text.test.ts
│   │   │   ├── opportunity-numbers.test.ts
│   │   │   ├── optional-input.test.ts
│   │   │   ├── organization-names.test.ts
│   │   │   ├── project-filters-criteria.test.ts
│   │   │   ├── project-filters-unmatched.test.ts
│   │   │   ├── project-filters-validation.test.ts
│   │   │   ├── project-id.test.ts
│   │   │   ├── project-record-mapping.test.ts
│   │   │   ├── project-record-rendering.test.ts
│   │   │   └── search-text.test.ts
│   │   └── server-instructions.test.ts
│   ├── services/
│   │   ├── codes/
│   │   │   ├── code-checks.test.ts
│   │   │   ├── code-readings.test.ts
│   │   │   └── find-grants.test.ts
│   │   ├── funding/
│   │   │   ├── aggregate-breakdowns.test.ts
│   │   │   ├── aggregate-properties.test.ts
│   │   │   ├── aggregate-totals.test.ts
│   │   │   ├── award-row.test.ts
│   │   │   ├── describing-awards.test.ts
│   │   │   ├── funding-store-failures.test.ts
│   │   │   ├── funding-store-limits.test.ts
│   │   │   └── funding-store-merge.test.ts
│   │   ├── investigators/
│   │   │   └── candidates.test.ts
│   │   ├── reporter/
│   │   │   ├── call-budget.test.ts
│   │   │   ├── read-all-links.test.ts
│   │   │   ├── read-all-projects.test.ts
│   │   │   ├── reporter-deadline.test.ts
│   │   │   ├── reporter-errors.test.ts
│   │   │   ├── reporter-queue.test.ts
│   │   │   ├── reporter-requests.test.ts
│   │   │   ├── reporter-sharing.test.ts
│   │   │   └── response-cache.test.ts
│   │   └── canvas-accessor.test.ts
│   └── smoke/
│       └── all-tools.smoke.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
