# Development

## Prerequisites

- Node.js 22 (the CI baseline) and npm.
- A current Chromium, Firefox, or Edge browser for browser suites.
- Python 3 for the simple static server used by headless checks.

## Build and tests

```text
npm ci
npm run typecheck
npm run build
npm test
node scripts/verify-join-examples.mjs
npm run test:file
npm run benchmark
npm run metrics
```

`npm test` starts a local static server and runs every browser suite
(golden, fuzz, ui, erd-ui, security) through a headless Chromium, so a
contributor can gate a change with one command. It honours `CHROME_PATH`; if
no browser is found it exits with a clear message.

The separate Join Detective check uses Node's built-in SQLite on current
Node 22 or newer. It compares synthetic results against fixed queries in
disposable in-memory databases with foreign keys enabled. The browser
runtime includes neither the verifier nor a database engine.
The same command runs the hand-labelled rail holdout from
`scripts/join-qualification.mjs`. Review profile counts separately from
the historical release metrics. The [pasted join matrix](ACCURACY.md#pasted-join-qualification)
documents the assumptions and blocked cases.

The generated `dist/` tree is the browser runtime. Serve the repository root
and open these pages:

- `tests/index.html` — golden, parity, layout, workspace, catalogue, report,
  scale, realistic-corpus, and the query-builder engine checks.
- `erd.html` — the schema DDL / entity relationship diagram page.
- `tests/join-benchmark.html` — first check and 20 warm samples for
  results, scrolling, evidence and cancelling a pending example.
- `tests/fuzz.html` — 400 deterministic mutation cases.
- `tests/ui.html` — browser interaction and large-input responsiveness.
- `tests/erd-ui.html` — ERD query-builder interaction: query mode, on-card
  picking, join and problem cards, teaching by clicks, self joins, SQL options,
  highlighting, resize, Find, and the only-used filter.
- `tests/security.html` — hostile-input and strict-rendering checks.
- `tests/metrics.html` — the current metrics snapshot.
- `tests/firefox-smoke.html` loads both `index.html` and `erd.html`.
  Run `node scripts/firefox-smoke.mjs` with Node 22 or newer and Firefox
  on PATH, or set `FIREFOX_PATH` to the executable. CI retains the screenshot
  check and requires explicit passing results from the smoke and ERD UI
  pages, including impact interactions, in a temporary Firefox profile.
- `tests/impact-scale.ts` supplies deterministic counts to the golden suite.
  [Impact timings](BENCHMARKS.md#change-impact-analysis) run separately.
  The [schema comparison benchmark](BENCHMARKS.md#schema-comparison)
  measures paired snapshots, review actions and impact handoff.

### Follow one lesson through the code

Use **Follow a decision** to trace the feature from data to exported output:

1. Its local SQL and three inspection prompts live in
   `SQL_CARTOGRAPHER_LESSONS.branch` in `src/samples.ts`.
2. `src/app.ts`'s `run()` calls `analyse()` / `analyseEstate()` and retains the
   result graph, diagnostics, and source spans.
3. `src/ui/flow-diagram.ts` renders that graph, reads the selected
   `GraphNode`'s provenance and connections, and exposes explicit navigation
   callbacks. It does not analyse or alter graph facts.
4. `src/exporters.ts`'s `toMermaid()` and `toDrawio()` serialize that graph and
   provenance. The controller saves the rendered SVG from the same view.
5. Extend the corresponding flow interaction in `tests/ui-tests.ts`; run
   `npm test -- --suite ui` and `npm run build`.

For schema cards and their selection inspector, start at `src/ui/erd-view.ts`;
`src/ui/erd-page.ts` owns their state and layout callbacks. The ordered script
lists in `index.html`, `erd.html`, and the runtime allowlist define how both
views load.

For a local run:

```text
python -m http.server 8000 --bind 127.0.0.1
```

### Adding a browser suite

1. Add `tests/<name>.html` with a summary paragraph, a results `<pre>`, and a
   hidden iframe pointed at the page under test.
2. Add `tests/<name>.ts` that waits for the iframe load, records
   `{name, pass, detail}` entries, sets `document.body.className` to `pass` or
   `fail`, and writes the summary. It compiles to `dist/tests/<name>.js`.
3. Register the script in the HTML shell and add a
   `run_suite <name> http://127.0.0.1:8000/tests/<name>.html` line to the
   correctness workflow.
4. Prefer deterministic waits (`setTimeout`, `requestAnimationFrame`); the CI
   runner uses Chromium's virtual time budget, not wall-clock sleeps.

The benchmark is indicative rather than a timing gate. It covers 100 KB and
500 KB source inputs, a 100-object estate, 100/250/500-node graphs, and 25
report datasets. Reference observations are recorded in
[BENCHMARKS.md](BENCHMARKS.md).

## Packaging

```text
npm run package:runtime
npm run package:smoke
```

The package script creates `.release/sql-cartographer-v<package.json version>.zip`
from an explicit allowlist and writes its SHA-256 to `.release/SHA256SUMS.txt`.
The package smoke validates archive paths, required runtime files, exclusion of
development files, and local-file startup. Do not change the package version
or overwrite a historical release checksum until the corresponding release
contract and qualification evidence are complete.

## TypeScript and change discipline

For the full change process — fixtures before fixes, the review axes, and the
pre-PR checklist — see [CONTRIBUTING.md](../CONTRIBUTING.md). This section
covers only the technical conventions.

The application intentionally retains global-script compatibility for the
runtime. A strict pilot covers the extracted confidence and large-input policy
modules with `tsconfig.strict.json`; the legacy global code still has a
documented strictness debt. Keep changes incremental, add deterministic tests
for behavior changes, and rebuild `dist/` before committing.

Module headers follow one convention for new and materially changed modules:
`/* sql-cartographer vX.Y.Z — <role>. … */`, where `vX.Y.Z` is the release that last
changed the module. Update the header in the same commit as the change;
historical headers are migrated when the file is next touched. New
browser-facing scripts must also be added to `scripts/package-runtime.mjs` and,
where the page needs them, to the page's ordered `<script>` list.

Before merging, run the full browser pages, packaging smoke, metrics check, and
the code review checklist. Keep fixtures anonymised and avoid network calls in
runtime code.
