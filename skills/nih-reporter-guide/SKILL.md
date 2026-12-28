---
name: nih-reporter-guide
description: Answer NIH funding questions with the nihreporter_* tools without double counting or mistaking one investigator for another. Covers where project numbers, profile ids, and canvas ids come from, and what to check before reporting a total, a comparison, or an absence. Use when a task asks what NIH funds, who holds a grant, what an institute or university received, or which papers a grant supported.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.3"
---

## Scope

Awards since fiscal year 1985 from NIH, CDC, FDA, AHRQ, ACF, HRSA, SAMHSA, and VA, one row per award per fiscal year, with the PubMed articles linked to each grant. Keyless and read-only.

Not here: applications that weren't funded, patents, clinical studies, and anything about an article beyond its PMID. Take a PMID to a literature tool for the title, authors, or text.

## Identifiers

| Identifier | Comes from | Goes to |
|:-----------|:-----------|:--------|
| Core project number (`R01CA240638`) | Search rows, publication links | nihreporter_get_project, nihreporter_get_publication_links, and the `project_nums` filter of nihreporter_search_projects and nihreporter_analyze_funding |
| `appl_id` | Search rows, a grant's funding history | nihreporter_get_project, for that exact award-year |
| Grant number from a paper (`P30 CA16042`, `CA240638`) | Acknowledgments, grant lists | The same places as a core project number. Read the `note` or `guidance` for digits filled in or letters corrected. Without the activity code several grants can share it: send the one meant, or all of them |
| Base contract number (`HHSN272201400008C`, `75N93019C00051`, `N01HC95160`) | `project_num` on search rows, contract citations | nihreporter_get_project, and the `project_nums` filter of nihreporter_search_projects and nihreporter_analyze_funding (full modification and non-family contract numbers go to nihreporter_get_project alone) |
| Full contract modification | `project_num` in `funding_history` | nihreporter_get_project matches that exact number. One line can be only part of a task order. |
| `profile_id` | `investigators` on search rows, nihreporter_get_pi_portfolio candidates and co-investigators | nihreporter_get_pi_portfolio as `pi_profile_id`, nihreporter_search_projects and nihreporter_analyze_funding in `pi_profile_ids` |
| PMID | nihreporter_get_publication_links, nihreporter_get_project | A literature tool, or `pmids` of nihreporter_get_publication_links for the article's other grants |
| Opportunity number (`PAR-18-560`) | `opportunity_number` on search rows | The `opportunity_numbers` filter of nihreporter_search_projects and nihreporter_analyze_funding. Matches case-insensitive substrings with `*` wildcards. Send one full number per entry. Check `code_resolution` when pasting a list or title |
| Study section code (`CIDH`) | `study_section.code` on search rows | The `study_sections` filter of the same two tools, for what a panel has funded |
| `canvas_id` | nihreporter_analyze_funding | The same tool again, then nihreporter_dataframe_describe and nihreporter_dataframe_query |

## Gates

### Before reporting a dollar figure

- **Never add up search rows.** A grant repeats in every year it was funded, and a center's subprojects sit inside their parent's amount. nihreporter_analyze_funding counts each dollar once.
- **Page the groups before ranking them.** Repeat the same filters and `group_by` with `group_offset` set to a non-null `next_offset`. Reuse `canvas_id` when returned. Each breakdown ends separately. Fiscal years page back from the latest year. Totals already cover the whole cohort.
- **Null is not zero.** Check `award_years_without_amount` before comparing agencies or decades. HRSA, SAMHSA, and VA awards never carry an amount, and neither do some awards of the earliest years.
- **Read the spread beside the median.** Totals and groups carry `award_amount_spread` (`p25`/`p75` and `min`/`max`) beside `median_award_amount`. Prefer quartiles over `min` alone, since about 0.4% of rows carry a $1 placeholder.
- **Don't compare the current fiscal year with a finished one.** It runs from October to September and is still being awarded.
- **One amount can pay for several years.** When `multiyear_award_years` is above zero, take `multiyear_award_amount` out of each group before you compare years. Null there means RePORTER doesn't say, as before FY2010. `is_multiyear` false is RePORTER's `N`, which some awards paid for several years carry too. Use `multiyear_only: true` in search or analysis to isolate the awards NIH flagged.
- **Some rows have no organization type.** NIH laboratories, organizations outside the US, and many contracts, university contracts included, sit under a null key in `organization_type`. Report that group beside a university share.
- **"What did NCI spend" is not "what does NCI administer".** For the first, set `agencies` to NCI with `agency_role` "funding", group by `funding_ic`, and read NCI's own row. The default filter follows the institute that administers an award, so it misses what NCI paid into other institutes' awards.
- **An investigator's total is the full amount of every award that names them.** RePORTER publishes no share per person. Say "awards naming", not "received". For a group, send their ids to nihreporter_analyze_funding in `pi_profile_ids`: adding up portfolios counts a shared award twice. Without `text` or `spending_categories`, the analysis leaves subprojects out, as a portfolio does, and says how many there are.
- **A center's subprojects can add up to more than its own award.** When `subprojects_counted` is above zero, say that the total follows the subprojects.
- **A split total needs proof.** When a set was too large and you split it, `staged.rows` must equal the `matched_rows` in the original `cohort_too_large` error, with nothing else on that canvas, before you quote the combined figure.

### Before naming a person, an organization, or a grant's history

- **A name is not a person.** Match organization and years before you choose a profile. A row's organization is the contact investigator's, which can be someone else. One person can have several profiles, and then a portfolio covers only part of their awards; say so when candidates look alike. `name_match` "partial" includes people who only fit the initials given or lack a suffix such as Jr, so check them. To see more candidates without narrowing the name search, pass `next_candidate_offset` as `candidate_offset`. A last page with `candidates_complete: false` still covers only part of the search.
- **A university can be filed under another name.** Read `unmatched_values`, and check `organization` on a few rows, before comparing institutions. Null there means the names weren't checked, not that they all matched: a search checks only when one page holds every match, and an analysis only once it is complete. A campus may sit under its system's name, and `&` doesn't match `AND`.
- **One full name can total several universities.** `Washington University` also finds the University of Washington. Read the `notice` that lists what a name matched, and set `org_match` "exact" with names copied from rows to keep only some.
- **A grant can change activity code and keep its serial number.** Read `related_projects` before saying when a grant began or what it received in all. K99 to R00 is the common case.
- **RePORTER carries no termination mark.** A `project_end` earlier than a prior award-year planned can also mean a transfer to another institution, an early renewal, or a relinquished grant, and `award_amount` can stay as first awarded.

### Before calling awards new

- **Choose the date that answers the question.** `award_notice_date` is the date of the notice. `date_added` tells you when the record entered RePORTER. Filter on `award_notice` or `date_added` respectively. Both ends include the whole day.
- **Type 1 means new only outside NIH's own labs.** Intramural projects (`ZIA`, `ZIC`, and the older `Z01`) carry it in every year. No filter excludes a code, so list the `activity_codes` you want, leave the `Z` codes out in SQL, or compare the project numbers of two years.

### Before reporting an absence

- **"No record" never means "never funded".** RePORTER gives the same answer for a mistyped number, an unfunded application, and a number that never existed.
- **A missing link isn't evidence of no NIH support**, and a link isn't proof that the grant paid for the work. Center grants carry thousands of links, of which only the newest 10,000 can be read.
- **An award can hold every word and still not match.** All the words have to meet in one place: its title, its abstract, or its indexed terms. Before calling a topic unfunded, try fewer words or `text_operator` "or". For exclusions, use `text_operator: "advanced"` with uppercase `NOT`. Read the notice before relying on a lowercase `not` or `or`.
- **Spelling counts in `text`.** Singular and plural, accents, and a final `'s` are different words: `Guillain-Barré` misses about half of what `Guillain-Barre` finds, and `Parkinson's` doesn't find `Parkinson`. There are no `*` or `?` wildcards, and a leading `-` or `!` does not exclude a word (use `NOT` with `text_operator` "advanced"). Search word forms together, as in `(Parkinson's OR Parkinson)` with `text_operator` "advanced". Straight and curly apostrophes are both searched for you.
- **Spending categories have gaps.** NIH assigns them to its own awards only, from FY2008, and only after a year closes. A year with no categorized award can mean missing data, not zero funding.
- **A center usually matches a category or a topic through its subprojects.** Set `include_subprojects` when listing what a category or topic funds. nihreporter_analyze_funding already accounts for this.

## Workflows

| Question | Route |
|:---------|:------|
| What is funded on a topic, and what came of it? | nihreporter_search_projects, then nihreporter_get_publication_links with the core numbers, which reads 10 grants a call and returns the rest in `deferred` |
| Who paid for this paper, and how much have those grants received? | nihreporter_get_publication_links with the PMID, then nihreporter_analyze_funding with the grants in `project_nums` |
| Who paid for the papers in a long reference list? | nihreporter_get_publication_links with up to 1,000 `pmids`, sending `deferred` back as `pmids` until it is empty, then nihreporter_analyze_funding with the distinct core numbers in `project_nums`, at most 50 |
| What has this investigator been awarded? | nihreporter_get_pi_portfolio with the name, then pass the chosen candidate’s `profile_id` as `pi_profile_id` if several people match |
| What has this group of investigators been awarded? | A `profile_id` for each, then nihreporter_analyze_funding with all of them in `pi_profile_ids` |
| Which panel or announcement fits my work? | nihreporter_search_projects on the topic, read `study_section` and `opportunity_number`, then nihreporter_analyze_funding on that code |
| How do these institutions or institutes compare over time? | nihreporter_analyze_funding with all of them in `org_names` (names copied from rows, `org_match` "exact") or `agencies`, `fiscal_years`, and `fact_limit` 0 so that the rows are staged, then SQL for the cross-tab |

**A large set.** nihreporter_analyze_funding reads up to 15,000 rows a call. If `cohort.complete` is false, it ran out of time: repeat the same call with the `canvas_id` it returned until it is true. Above 15,000 rows, split by fiscal year, then by agency. Send every slice with `fact_limit` 0, the first without a `canvas_id` and the rest with the one it returned: a slice with no more rows than `fact_limit` starts no canvas. Overlapping slices are safe: a row is counted once however often it is read. Totals for the union are in `staged.combined_totals` once every slice is complete. A server whose nihreporter_analyze_funding takes no `canvas_id` has no SQL either: it totals at most 15,000 rows, so split by fiscal year or agency and report each total by itself.

**SQL.** The `canvas_id` is in the `staged` block. Call nihreporter_dataframe_describe with it for tables and columns before writing a query, then nihreporter_dataframe_query. `award_years` holds only rows that count, so a plain `SUM(award_amount)` is right for everything on the canvas together. For one of several cohorts, call nihreporter_analyze_funding again with its filters and the `canvas_id`. Use `award_year_ics` for what each institute paid. Rows carry the project title and no investigator names. Reuse the `canvas_id` to put more cohorts beside the first. SQL runs in UTC. Give histogram functions a staged table name directly, as in `SELECT * FROM histogram_values(award_years, fiscal_year)`. On a full shared server the canvas can disappear before `expires_at`. If you get `canvas_not_found`, stage the rows again without `canvas_id`.
