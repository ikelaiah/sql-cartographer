<p align="center">
  <img src="assets/sql-cartographer-logo.svg"
       alt="SQL Cartographer — SQL logic and dependency visualiser"
       width="820">
</p>

<p align="center"><strong>Understand complicated SQL without tracing every branch by hand.</strong></p>

<p align="center">
  <a href="https://github.com/ikelaiah/sql-cartographer/actions/workflows/correctness.yml"><img src="https://github.com/ikelaiah/sql-cartographer/actions/workflows/correctness.yml/badge.svg?branch=main" alt="Correctness workflow status"></a>
  <a href="https://github.com/ikelaiah/sql-cartographer/releases/latest"><img src="https://img.shields.io/github/v/release/ikelaiah/sql-cartographer?display_name=tag&amp;sort=semver" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ikelaiah/sql-cartographer?color=54c39b" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runtime-local--only-54c39b" alt="Runtime: local only">
</p>

SQL Cartographer turns SQL into diagrams for control flow, query structure, object
dependencies, column lineage, report dependencies, and entity relationship
diagrams from schema DDL. It runs locally in the browser: no backend, database
connection, sign-in, or installation is required.

The [v4.1.1 release](docs/releases/v4.1.1.md) keeps diagram controls clear
of your work and docks Query builder beside or below the ERD.
Both editors highlight SQL. Use the sun or moon in the header to switch
between light and dark, or choose **Use system theme** from the adjacent menu.

In ERD, [review a pasted join](docs/USER_GUIDE.md#review-a-pasted-join)
with **Join Detective** to see how a query can lose or repeat rows.
**Compare schemas** reviews Before and After DDL, then lets you
[investigate a selected change](docs/USER_GUIDE.md#investigate-a-selected-change)
and download the review.

Select a table in ERD and choose **Investigate
impact** to trace reads, writes and dependent views before a drop or rename.
The [school walkthrough](docs/USER_GUIDE.md#trace-a-column-to-a-report)
follows a fee column through a view to a report. Review unknown dependencies
alongside the graph before sharing a JSON or Markdown assessment. See
[dialect coverage](docs/ACCURACY.md#manual-rename-and-dialect-coverage).

> **Accuracy warning:** SQL Cartographer is a deterministic heuristic analyser, not a
> database compiler. Treat diagrams as investigation aids and verify important
> findings against the source SQL and target database.

> **Trust model:** SQL Cartographer asserts semantic relationships only
> where static evidence supports them. Dynamic and ambiguous regions stay explicit.
> See [Accuracy](docs/ACCURACY.md) and the [v2 accuracy contract](docs/V2_ACCURACY_CONTRACT.md).

> **Upgrading from ProcFlow:** The project was renamed from *ProcFlow* to
> *SQL Cartographer*. Browser-stored queries, ERD layouts, and workspace
> exports created before the rename are not read by this version — see the
> [CHANGELOG](CHANGELOG.md) for the full identifier mapping and what to
> export before upgrading.

## Use cases

- **DBAs:** review procedures, functions, triggers, views, transactions,
  exception paths, reads, writes, and calls.
- **SQL/report engineers:** import SSRS/RDL definitions, connect datasets to
  their queries, and trace report → dataset → object → column dependencies.
- **Application teams:** inspect multi-object scripts, temporary-table flow,
  catalogue-backed object resolution, and conservative column lineage.
- **Schema reviewers:** open `erd.html`, paste or import `CREATE TABLE` /
  `ALTER TABLE` DDL, and see declared tables, views, keys, and foreign keys as
  an entity relationship diagram.
- **Reviewers:** export deterministic Mermaid, SVG, or editable draw.io
  diagrams with source provenance.

## Quick start

1. Download and extract the runtime ZIP from the
   [v4.1.1 release](https://github.com/ikelaiah/sql-cartographer/releases/tag/v4.1.1) or clone this repository.
2. Open `index.html` in a current Chromium, Firefox, or Edge browser.
3. Paste SQL or import local files, select a dialect or **Auto**, and choose
   **Refresh**.
4. Choose an object and scope, then inspect the source spans and diagnostics
   before relying on a relationship.

![SQL Cartographer analysing a T-SQL procedure: the source editor on the left, the control-flow diagram on the right, and the confidence, coverage, diagnostics, and cyclomatic-complexity strip below](docs/assets/flow-analysis.png)

### Find and follow a definition

**Find** searches the visible Flowchart graph
after filtering. Choose **Object dependencies** to search across the loaded
SQL units. A result identifies its owning file and unit when available.
Conflicting definitions remain separate. An ambiguous reference lists the
candidates in its inspector and cannot open an arbitrary definition.

On either page, type a literal name or part of a label. Press **Enter** or
**Shift+Enter** to move between hits, or use the arrow keys to browse the
result list and Enter to select. The list shows up to 25 items at once.
**Go to source** selects the verified range in the owning editor. **Back**
returns to the previous view. **Escape** in Find clears the search.
Editing the input invalidates navigation immediately. Refresh large inputs
to search again. Searches stay in the current page and are never saved.

### Estate overview

Open **Estate overview** on the ERD page or in Flowchart’s **Object
dependencies** scope. Group the supplied definitions by database, schema or
connected component. The list search spans all groups. **Unverified only**
shows objects with unresolved outgoing references. Both controls leave the
underlying graph and the scope totals intact. Flowchart respects its existing
dependency filters. **Show in diagram** explicitly selects an object.

A component contains objects connected by confirmed links in either
direction, including single objects with no neighbours. Each cross-group
link counts once in the total and appears as outgoing in one group and
incoming in another. Self-references count as links without adding neighbours.
Two equivalent named foreign keys can give one neighbour, one link and two
declarations. Follow **References** from child to parent, **Referenced by**
in reverse, or **View SQL** to check the individual declaration. In Flowchart,
reads, writes and calls remain distinct and can open the acting statement
when its source range is available.

Counts describe the supplied input. A name-only match, missing definition
or ambiguous target stays unverified and cannot join two components.

#### Inspect cycles and dependency order

Choose **Cycles & order** inside **Estate overview**. ERD follows exact
foreign keys from child to parent. In **Object dependencies**, Flowchart
follows calls from caller to callee within the active filters. Only local
procedures and functions qualify as call targets. Reads, writes, unresolved
targets and name-only matches cannot close a confirmed cycle. The check
uses every supplied definition in scope, including objects on other pages.

A cycle group contains members that can all reach one another. A single
member needs a self-loop to qualify. The closed path shows one example,
which can cover a subset of the group. **View SQL** selects the declaration
or calling statement. Use **Esc** or **Back to path** to resume inspection.

Clear **Cycles only** to see all groups, including isolated objects. Each
group follows its prerequisites. Members of a cycle share a position.
Missing definitions, dynamic SQL, filters and parser gaps can hide cycles.
The order describes dependencies and cannot establish a safe migration
or deployment sequence.

#### Follow neighbours in large diagrams

ERD and Object dependencies start with the grouped overview when the
drawing would exceed 60 objects or 120 links. Smaller diagrams open as
usual. Choose **Show in diagram** to explore one hop. **Find** can reach
any object in the current input or filtered graph, including later pages.

- Choose a relationship and direction. **Previous** and **Next** page
  through neighbours in qualified name order. Parallel links stay together
  when they fit. The status line counts matching links separately from
  unique neighbours and shows how much of the graph is omitted.
- Pick a link and choose **Pin & follow** to keep it on the trail. The
  diagram reserves room for up to 30 trail steps, including their connecting
  links, even when you change direction. Choose an earlier step in the
  trail to move the visible section. **Back** restores the preceding view
  and zoom. **Overview** returns to the groups.
- The inspector, Fit, Mermaid tab and SVG show the current diagram.
  **Copy full Mermaid** and draw.io use the complete input within the
  active dependency filters. Query builder, impact analysis and comparison
  still use the full schema. Layout files record positions for visited or
  imported cards. Unvisited cards are arranged when first opened.

The diagram limits apply after SQL analysis. Importing a script with
thousands of dependent views can still pause the page. If you split it
into smaller inputs, references to omitted definitions stay unverified.
See the [Estate Explorer checks and timings](docs/BENCHMARKS.md#database-estate-explorer)
for tested SQL profiles, workload sizes and browser results.

### Explore schema DDL

For schema DDL, open `erd.html`, paste or import `CREATE TABLE` / `ALTER TABLE`
statements (T-SQL, PostgreSQL, DB2, or SQLite), and review the declared
entities and foreign keys. Highlights:

![The ERD page: declared tables and a view as entity cards with primary, foreign, unique, and not-null key badges, joined by orthogonally routed relationship lines](docs/assets/erd-diagram.png)

- **Explore:** drag the canvas to pan, drag cards to declutter relationship
  lines, and select a table to highlight and list its declared foreign keys
  with column mappings and cardinality (**Clear** or Escape deselects).
  **Find** locates tables, views and individual columns. Search for
  `dbo.Student.Email` to distinguish it from `archive.Student.Email`.
  Compact boxes keep the column declaration available in the inspector.
  For a declared table column, choose **Investigate impact** to review it.
- **Arrange:** a freshly parsed schema auto-arranges; edges anchor at the
  referenced column row and route orthogonally through card-free gutters.
  **Layout** offers Auto arrange, declaration order, LR/TB/Auto direction,
  Compact/Normal/Roomy spacing, position pinning, opt-in save/restore in this
  browser, and versioned layout files keyed by a schema fingerprint.
- **Navigate large estates:** zoom controls or **Fit** frame the displayed
  diagram. With a table selected, **Fit** frames it and its visible neighbours.
  Auto-draw pauses above the shared large-input threshold until **Refresh**,
  and large estates switch to compact boxes automatically.
- **Query:** toggle **Query builder** to tick columns on the table cards. A
  collapsible panel beside or below the diagram shows the generated
  `SELECT`, a join plan with INNER/LEFT controls and plain-language row notes,
  and any tables the declared graph cannot reach — each with an explicit
  resolution: teach the join by hand, add a `CROSS JOIN`, or leave the table
  out. **Teach join** defines a join by clicking two columns, including self
  joins with a second table alias. Aggregate any picked column (COUNT,
  COUNT DISTINCT, SUM, AVG, MIN, MAX) and the remaining picks become the
  `GROUP BY` list. The **Query** menu saves one query in this
  browser (explicit Save/Restore/Forget), exports and imports a versioned
  query file, and downloads the `.sql`. Joins are highlighted on the diagram,
  and the dialect-quoted SQL is ready to paste into a client such as DBeaver.

  ![The ERD query builder floating window: picked-column chips, a join plan with a tagged bridge table and plain-language row policy, and the generated dialect-quoted SELECT](docs/assets/erd-query-builder.png)
- **Honesty:** the ERD asserts declared constraints only. It never infers a
  relationship from query text, and unresolved references stay explicit.

For development, see [Development](docs/DEVELOPMENT.md). For a simple served
run, use `python -m http.server 8000` from the runtime directory and open
`http://127.0.0.1:8000/`.

## Demo

Open the app and choose **Load sample** to explore a representative procedure,
query, report-shaped dependency, or SQLite trigger without preparing any input.
The logo above is the bundled project mark; all sample and user analysis stays
in the browser.

## What it shows

- `IF`/`ELSE`/`CASE`, loops, exits, labels, `GOTO`, cursors, transactions,
  savepoints, returns, and exception handling;
- statement and result-set structure, CTEs, joins, unions, subqueries, table
  reads/writes, `MERGE`, `APPLY`, derived tables, and query references;
- procedure/function calls and object dependencies;
- temporary-table producer → consumer data flow;
- conservative column lineage with explicit ambiguity;
- report and dataset dependency chains;
- declared entity relationships from DDL: tables, views, columns, primary,
  unique, and foreign keys (composite keys grouped), exported as Mermaid
  `erDiagram`;
- a query builder that turns declared DDL evidence into dialect-quoted SQL,
  with explicit resolutions for tables the declared keys cannot reach;
- dynamic SQL as an explicit opaque step rather than an invented dependency.

## Supported dialects

SQL Cartographer v4.1.1 supports Microsoft T-SQL, IBM DB2 SQL PL, PostgreSQL
PL/pgSQL, and SQLite. Detection is automatic but can be overridden. Vendor
extensions outside these tested constructs may produce diagnostics or reduced
coverage; see [Accuracy](docs/ACCURACY.md).

## Privacy and security

**Your SQL never leaves the browser tab.** SQL Cartographer is static files with
no backend, so there is nothing to send it to.

| Question | Answer |
| --- | --- |
| Does it connect to my database? | No. It reads SQL text you paste or import. It has no driver, connection string or credentials. |
| Does it send SQL anywhere? | No. After the page loads it makes no network requests. Parsing, diagrams and exports run in the tab. |
| What stops it from sending? | A Content Security Policy in `index.html` and `erd.html`: `default-src 'none'; script-src 'self'; connect-src 'none'; form-action 'none'`. The browser blocks network requests, form posts and scripts from any other origin, even if code tried. |
| Third-party code? | Only Mermaid, vendored in `vendor/mermaid/` and served from the same origin. No CDN, fonts, analytics or trackers. |
| Accounts, cookies, telemetry? | None. |
| What is stored? | Nothing by default. **Save to this browser** writes a workspace to `localStorage` only when you click it. **Forget saved workspace** removes it. |
| What can leave the tab? | Only what you click: copy, export, download. |
| Who sees the page load? | The host (GitHub Pages, or your own server) logs a normal file request. It never sees your SQL. |

### Verify it yourself

1. Open DevTools (**F12**) → **Network**, reload, then clear the list.
2. Paste or import SQL and explore. The list stays empty.
3. Go offline (DevTools **Offline** or airplane mode). Everything still works.
4. View source: the CSP `<meta>` tag is near the top of each page.
5. Search the shipped code: `grep -rnE "fetch\(|XMLHttpRequest|WebSocket|sendBeacon" index.html erd.html dist/src`
   returns nothing.

For zero contact with any host, download a release archive, check its
SHA-256 against `.release/SHA256SUMS.txt`, and open `index.html` from disk.

### Hostile input

SQL is treated as untrusted. Labels are escaped before Mermaid and Draw.io XML
output, Mermaid runs with `securityLevel: 'strict'`, and checked-in
fixtures cover `<script>`, event-handler, `javascript:` and `foreignObject`
payloads.

### Limits

- Browser extensions with page access can read any page, this one included.
- Copied text and exported files are then governed by where you put them.
- On a shared browser profile, use **Forget saved workspace** when done.

Details: [Security and privacy](docs/SECURITY.md).

## Documentation

Start at [docs/README.md](docs/README.md) — the documentation map, with a
learning path for users, contributors, and reviewers.

- [User guide](docs/USER_GUIDE.md) — first run, reading a diagram, workflows,
  imports, filters, workspaces, large inputs, and exports.
- [Query builder](docs/QUERY_BUILDER.md) — declared-evidence joins, bridge
  tables, taught and self joins, SQL options, and limits.
- [Glossary](docs/GLOSSARY.md) — the vocabulary the docs and the UI share.
- [Accuracy](docs/ACCURACY.md) — confidence, coverage, diagnostics, and limits.
- [Architecture](docs/ARCHITECTURE.md) — pipeline, modules, and invariants.
- [Security](docs/SECURITY.md) — data handling and hostile-input boundaries.
- [Development](docs/DEVELOPMENT.md) — build, browser suites, benchmarks, and
  packaging.
- [Benchmarks](docs/BENCHMARKS.md) — scale fixtures and indicative observations.
- [Release history](docs/RELEASES.md) — versioning and release notes.
- [Changelog](CHANGELOG.md) — concise release history and current qualification
  status.
- [v2 accuracy contract](docs/V2_ACCURACY_CONTRACT.md) — stable guarantees,
  semantics, compatibility, and qualification evidence.
- [ADR-001](docs/decisions/ADR-001-declared-evidence-query-builder.md) — why
  the query builder only uses declared keys.
- [ADR-002](docs/decisions/ADR-002-query-persistence.md) — why saved queries
  are explicit, versioned, and fingerprint-pruned.
- [ADR-003](docs/decisions/ADR-003-aggregates-derive-group-by.md) — why
  aggregates derive their `GROUP BY` from the remaining picks.
- [v4.1.1 release note](docs/releases/v4.1.1.md) — diagram navigation and Query builder fixes.
- [v4.1.0 release note](docs/releases/v4.1.0.md) — themes and responsive workspaces.
- [v4.0.0 release note](docs/releases/v4.0.0.md) — new workflows and compatibility.
- [v3.2.2 release note](docs/releases/v3.2.2.md) — theme fixes and Data Sources.
- [v3.2.0 release note](docs/releases/v3.2.0.md) and
  [browser review](docs/plans/v3.2.0-review.md) — the minor release baseline.
- [v3.2.0 specification](docs/plans/v3.2.0.md) and
  [implementation checklist](tasks/todo.md) — scope and delivery record.
- [Original release roadmap](docs/plans/v3.3.0-to-v5.0.0.md) — proposed scope,
  sequencing and release criteria.
- [Historical roadmap](ROADMAP.md) — the v1.x / v2.0 accuracy workstreams,
  all shipped.

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) — the
non-negotiables, how to write a fixture before a fix, and the checklist a
change must pass — then [Development](docs/DEVELOPMENT.md) for the commands.
Use the issue forms for anonymised parser reports, bugs, and feature requests;
never include confidential SQL.

## License

SQL Cartographer is released under the [MIT License](LICENSE). Mermaid is vendored under
its own MIT license in `vendor/mermaid/LICENSE`.



