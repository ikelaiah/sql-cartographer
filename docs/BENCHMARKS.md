# Browser benchmarks

## Database Estate Explorer

### What the fixtures establish

| Input | Expected evidence | Limits |
| --- | --- | --- |
| T-SQL | Bracketed procedure names, reciprocal EXEC calls, selecting the caller's statement | Temporary objects have no target definition |
| DB2 SQL PL | Quoted procedure names and reciprocal CALL statements | A missing callee keeps its use site only |
| PL/pgSQL | Dollar-quoted bodies with calls to quoted procedures | Dynamic SQL cannot establish a confirmed call |
| SQLite | Quoted views with reciprocal reads | Reads do not form a routine call cycle |
| Shared ERD parser | Bracketed, double-quoted and qualified FK targets, exact column pairs and declaration spans | Truncated DDL is diagnosed. Unverified references cannot establish order |
| Report dependencies | 25 embedded datasets with XML locations and distinct external reads | Reports have their own graph outside the Explorer |

The scale checks in `tests/scalability.ts` cover two components in each
schema. The larger schemas each have one cycle group of 498 or 998 tables.
The separate SQL fixture has N definitions, N links and N + 2 graph nodes.
It includes a reader hub, a mutual procedure call, a write, an isolated
view, a temporary table and an external target. The checks visit all
N − 5 readers once across pages, verify evidence and enforce the 60-object
and 120-link bounds. The clocks below are advisory.

### Reproduce the measurements

Build with `npm run build` and serve the checkout on loopback. Open
`/tests/estate-benchmark.html?build=c97e570&size=1000` in the foreground.
Use a fresh page per size (100, 500, 1000). The page prints JSON with
the individual observations. Run `node --max-old-space-size=2048 scripts/benchmark.mjs --estate`
for dependency analysis. To repeat on the previous builds, serve the
same benchmark page and compiled `dist/tests/impact-scale.js` with their
runtime files and use the same benchmark script. Set the build label to
match the checkout.

Measurements used Windows x64 build 26300, Core i7-11800H, 16 GB RAM,
Chrome 159.0.8154.113, Firefox 157 and Node 25.8.1. Browser timings used
headless HTTP sessions, light theme, a 1366 × 768 frame and seed 1729.
Each size has one cold run in a fresh frame or VM followed by 20 warm
runs. Cold starts with the runtime loaded. Cells give **cold / median /
p95 in ms**. The median averages warm observations 10 and 11 in sorted
order and p95 uses observation 19. Local machine load varied between runs.

### ERD interactions

#### UI polish recheck, 27 December 2026

The same harness ran on Windows with Chrome 159 and Firefox 157 after
the builder changes in `40a6342`. These are **warm p95 milliseconds** for
20 runs. Other checks ran concurrently during parts of the first pass.

| Browser | Tables | Overview | Broad search | One hop | Clear stale drawing on edit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome | 100 | 67.5 | 33.6 | 136.8 | 38.7 |
| Firefox | 100 | 83 | 34 | 269 | 45 |
| Chrome | 500 | 150.1 | 36.3 | 138.1 | 66.5 |
| Firefox | 500 | 133 | 47 | 200 | 42 |
| Chrome | 1,000 | 316.9 | 32.9 | 123.6 | 42 |
| Firefox | 1,000 | 430 | 53 | 336 | 78 |
| Firefox, isolated repeat | 1,000 | 233 | 50 | 182 | 40 |

Firefox exceeded the 250 ms one-hop target at 1,000 tables on the first
pass. A fresh run with no concurrent checks met it. The 100-table case
with expanded columns also warrants attention. Every size retained the
60-card, 118-route projection and passed the paging and replacement checks.
The Node 25.8.1 dependency benchmark recorded median analysis times of
50.9, 282.2 and 576.8 ms for 100, 750 and 2,000 definitions respectively.

#### Original Explorer measurements

| Browser | Tables / FKs | Overview | Broad search | One hop | Clear stale drawing on edit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome | 100 / 200 | 233.5 / 49.8 / 50 | 25.6 / 33.2 / 33.6 | 384.3 / 182.3 / 196.2 | 57.6 / 27.8 / 31.5 |
| Firefox | 100 / 200 | 116 / 66.5 / 68 | 33 / 67 / 68 | 470 / 384 / 396 | 47 / 40.5 / 59 |
| Chrome | 500 / 1,500 | 145 / 83.1 / 83.7 | 33.1 / 33.2 / 33.7 | 158.5 / 106.4 / 115.6 | 30.6 / 23 / 29.9 |
| Firefox | 500 / 1,500 | 139 / 93.5 / 101 | 66 / 66 / 83 | 228 / 197 / 216 | 38 / 31 / 43 |
| Chrome | 1,000 / 4,000 | 242.9 / 166.5 / 186.3 | 32.9 / 32.9 / 34.9 | 163.3 / 107.8 / 117 | 22.4 / 26.4 / 31.3 |
| Firefox | 1,000 / 4,000 | 245 / 211 / 234 | 67 / 66 / 84 | 211 / 202.5 / 214 | 39 / 37.5 / 79 |

Timings run from dispatch through two animation frames, an approximation
of visible feedback. Overview starts at Refresh. Search matches K0 on
every child table. One hop starts at Enter on dbo.Student and includes
60 cards and 118 routes. Cancellation measures invalidating an existing
projection on a large edit. Synchronous parsing cannot be interrupted.
These measurements meet the proposed 1,000-table targets of 3 s for
overview and 100 / 250 / 100 ms for search, one hop and edit feedback.

| 1,000 tables | Chrome | Firefox |
| --- | ---: | ---: |
| Parse excluding resolution | 75.3 / 54.3 / 60.4 | 90 / 70.5 / 88 |
| Resolution | 10.3 / 9.9 / 11.3 | 14 / 11.5 / 14 |
| Model | 7 / 7 / 10.2 | 23 / 8 / 18 |
| Index | 4.4 / 2 / 2.7 | 6 / 4 / 9 |
| Grouping | 1.7 / 1.2 / 1.4 | 3 / 1 / 3 |
| Cycle analysis | 6.4 / 4 / 5.6 | 8 / 4 / 7 |
| One-hop layout | 3 / 0.6 / 0.7 | 3 / 1 / 2 |
| One-hop SVG routing estimate | 31.7 / 23.1 / 25.8 | 51 / 41.5 / 46 |
| No matches | 33.5 / 33.3 / 33.8 | 32 / 33 / 37 |
| Clear search | 33.1 / 33.2 / 33.4 | 33 / 33 / 34 |
| Last page | 120.2 / 88.3 / 95.8 | 129 / 144.5 / 180 |
| Replace with one table | 30.9 / 32.2 / 36.8 | 103 / 49.5 / 74 |
| Serialize full Mermaid | 71.6 / 71.5 / 75.7 | 121 / 79 / 92 |

The steps overlap. Routing sums time from setting overlay width to the
last SVG append in each pass. With columns expanded at 100 tables, Firefox
spent a median 272.5 ms routing versus 41.5 ms in compact mode at 1,000.
The smaller case exceeded 250 ms for one hop. Profile card geometry
reads and SVG updates together before changing layout.

At 1,000 tables both browsers had 554 DOM elements in the warm overview
and 2,166 after one hop. Chrome reported a median 41.5 MiB used JS heap
after export and no long-task entries for this run. The observer can
miss work inside frame callbacks. Firefox provided neither metric.

### Earlier builds

The first view changed from a full diagram to a grouped overview.
The comparison measures time to the first usable view. The two views
perform different amounts of drawing. Broad search uses the same K0 input.

| Build at 1,000 tables | Chrome first view | Firefox first view | Chrome search p95 | Firefox search p95 |
| --- | ---: | ---: | ---: | ---: |
| v3.2.2 | 1935.6 / 1753.8 / 2172.9 | 2662 / 2617.5 / 3183 | 386.9 | 451 |
| 99f0f7d (before Explorer) | 1680.6 / 1512.6 / 1723.6 | 2830 / 2768.5 / 3527 | 254.7 | 443 |
| c97e570 | 242.9 / 166.5 / 186.3 | 245 / 211 / 234 | 34.9 | 84 |

### SQL dependencies

Each Node VM analyses one T-SQL script, then builds the Explorer model
and serializes the complete graph to Mermaid. Analysis includes object
splitting, SQL analysis, resolution and graph construction. The metrics
below exclude UI rendering, clipboard and file I/O.

| Definitions | Analysis v3.2.2 | Analysis 99f0f7d | Analysis c97e570 | Full export c97e570 |
| --- | ---: | ---: | ---: | ---: |
| 100 | 88.4 / 28.5 / 37.2 | 71.4 / 30.6 / 37 | 72.4 / 30.9 / 44.6 | 2.9 / 1 / 1.8 |
| 750 | 855.5 / 848.6 / 992.9 | 853.7 / 904 / 1100.5 | 856.9 / 842.9 / 990.9 | 8.9 / 7.7 / 18.9 |
| 2,000 | 6249.2 / 6867.2 / 7978.4 | 6853.8 / 7023.5 / 7845.5 | 6698.4 / 6396.6 / 8137.3 | 21.7 / 20.6 / 582.1 |

#### Phase A SQL analysis follow-up

The previous analyser copied every earlier column definition and built
all corresponding diagram nodes for every unit. The estate now keeps
an ordered set of definitions for each analysis pass. A unit copies a
definition on first use, so an UPDATE or conditional write stays local.
Coverage, diagnostics and edges are computed during analysis. Reading a
unit's complete column object list or diagram nodes expands its snapshot
once, preserving the order and IDs used by exports.

The same Node command and seed above produced the following results on
the same machine. The baseline is the archived c97e570 run. Its runtime
is unchanged in 935bc18, the parent of this optimization. Analysis and
full dependency Mermaid export use cold / warm median / warm p95 in ms.

| Definitions | Phase A analysis | Phase A full export | Retained MiB before → after |
| --- | ---: | ---: | ---: |
| 100 | 87.4 / 23.8 / 38.8 | 2.3 / 1.2 / 2.0 | 3.3 → 2.0 |
| 750 | 247.6 / 168.2 / 201.5 | 11.6 / 9.0 / 12.6 | 102.3 → 9.3 |
| 2,000 | 568.7 / 444.5 / 469.5 | 22.5 / 21.8 / 31.9 | 701.1 → 23.0 |

Heap figures are single observations from separate Node processes with
`--expose-gc` and a 2 GiB heap limit. They measure the change in used JS
heap after forced collection around `analyseEstate`, with its result live
and before opening any column diagram. At 2,000 definitions, first access
to the final unit's complete column list and nodes took 7.4 ms versus
0.6 ms previously. Requesting every unit's complete column model can
still require quadratic space. The normal overview avoids that work.

The 2,000-definition median fell from 6,396.6 ms to 444.5 ms. The small
100-definition cold run was slower than the earlier 72.4 ms observation.
These measurements cover the synthetic reader hub. Scripts with wide
tables, many references per unit or duplicate definitions can cost more.

The separate ERD benchmark repeated all three sizes in both browsers.
At 1,000 tables, Chrome and Firefox respectively recorded p95 values of
269 / 248 ms for overview, 36 / 78 ms for search, 172 / 233 ms for one
hop and 42 / 106 ms for edit feedback. Firefox exceeded the 100 ms edit
target in two warm runs. At 100 tables, one hop took 252 / 550 ms at p95
and Chrome had four slow edits (354 ms p95). The ERD renderer was unchanged.

#### ERD rendering follow-up

Find could draw six times while opening a neighbourhood, restoring
zoom and selecting a column. Each pass inserted SVG elements between
reads of card and column coordinates. The renderer now collects paths,
labels and rings off the page and replaces the overlay in one operation
after the final camera and selection changes. An edit cancels pending
drawing work. A regression test checks that Find publishes all routes
and labels together before returning.

The same browser protocol produced the following warm p95 results in ms.
The baseline is the Phase A run above. The before and after runs were
separate sessions on the same machine. Edit feedback includes clearing
the projection after a large edit and waiting two animation frames.

| Browser | Tables | Overview | Broad search | One hop before → after | Edit feedback |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome | 100 | 74.1 | 36 | 251.8 → 108.4 | 33.8 |
| Chrome | 500 | 107.8 | 35.8 | 160.9 → 73 | 45.4 |
| Chrome | 1,000 | 220.7 | 36.4 | 172.1 → 75.1 | 38.4 |
| Firefox | 100 | 144 | 93 | 550 → 213 | 56 |
| Firefox | 500 | 115 | 79 | 237 → 177 | 50 |
| Firefox | 1,000 | 247 | 93 | 233 → 176 | 54 |

Both browsers met the four reference targets on this run. In light and
dark themes, the final SVG matched the previous runtime across Find,
zoom, fit, compact and expanded boxes, column selection, Back,
self-references and query mode. The separate hosted and offline checks
covered 2,000 SQL definitions, navigating 118 displayed relationships,
clearing a pending drawing and replacing the schema.
The 2,000-definition SQL rerun took 529.9 / 408.7 / 492.5 ms for analysis.

Chrome occasionally took longer to display a replacement schema. At 1,000
tables replacement p95 was 360 ms. A separate repeat measured 69 ms with
batching and 297 ms on the previous renderer. Synchronous replacement
work stayed below 10 ms at p95 in both repeat runs. The remaining delay
occurred while waiting for the next two frames. Its cause is unresolved.

### Workflow checks and open questions

Chrome and Firefox exercised both themes over loopback and from an
extracted runtime ZIP. The Flowchart exercise imported 250 definitions,
inspected a closed call path, opened SQL and returned, found a late reader,
checked SVG and draw.io scope and restored an opt-in workspace. ERD
covered import, Find, layout restore and saved query restore. The runs
also loaded all four Flowchart samples and both ERD samples. Exploration
left storage and the page URL unchanged. No external requests were seen.

Layout checks covered 1366 × 768, 1920 × 1080 and 768 × 1024. Keyboard
checks included a 683 × 384 viewport at device scale 2, equivalent in
available CSS pixels to 200% zoom at 1366 × 768. Native browser zoom
remains unverified. The path's **View SQL** button had text contrast of
12.79:1 in light and 12.34:1 in dark. The focus outline against the
panel measured 7.59:1 and 6.40:1 respectively.

Before a release decision, have two developers new to Explorer locate
an object, explain one link using its source and return to their starting
view. These independent walkthroughs remain pending.

## Schema comparison

Build and serve the checkout as described below. Open
`http://127.0.0.1:8000/tests/comparison-benchmark.html` in the foreground.
The page prints raw JSON. Measurements below used headless Chrome
159.0.8154.113 on Windows x64 build 26300. Each cell gives the first
run in a fresh frame, then the median and p95 of 20 warm runs, in ms.
The diagram was already parsed. Overview includes both comparison parses,
matching and layout of the first results. Standalone steps overlap it.

| Operation | 100 tables | 500 tables | 1,000 tables |
| --- | ---: | ---: | ---: |
| Parse Before | 13 / 3.3 / 5.7 | 36.3 / 23.1 / 37.7 | 77.8 / 70.3 / 79.2 |
| Parse After | 10 / 3 / 6.1 | 26.9 / 23.4 / 38.5 | 71.2 / 65.6 / 91.8 |
| Match | 6.7 / 1.3 / 2.3 | 21.1 / 8.2 / 12.1 | 27.8 / 16.6 / 22.5 |
| Overview | 92 / 27.3 / 38.5 | 128.6 / 88.7 / 107.3 | 320.4 / 242.8 / 280.1 |
| Search | 8.9 / 5.3 / 6.8 | 8.8 / 7 / 9.5 | 10 / 9.6 / 13.8 |
| Expand candidate | 5.3 / 2.3 / 3.8 | 2.8 / 2.1 / 3 | 3.4 / 2.3 / 3.7 |
| Confirm | 32.2 / 17.4 / 24.2 | 85.4 / 74.6 / 87.1 | 222.2 / 206.8 / 223.5 |
| Open impact | 28.1 / 7 / 9.6 | 9.6 / 8.9 / 11.2 | 11.1 / 10.7 / 12.8 |
| Undo | 28.1 / 29.4 / 34.8 | 93.8 / 89.2 / 110.6 | 227.1 / 226.2 / 284 |
| Prepare both exports | 12.9 / 6.2 / 8 | 42.5 / 31.7 / 35.5 | 77.8 / 67.4 / 79.6 |
| Cancel after first yield | 11.7 / 21.6 / 28.4 | 24.9 / 36.2 / 50 | 48.9 / 50.9 / 60.6 |

All sizes showed 40 result buttons and 243 dialog descendants. Peak
sampled browser JS heap was 54.2, 93.2 and 160.7 MiB respectively,
including the harness and retained snapshots. These samples depend on
garbage collection. Undo reruns comparison and reached 290.4 ms at
1,000 tables. Opening impact excludes the consumer scan. Export excludes
disk I/O. Timing is advisory and varies by browser and workload.

## Change impact analysis

Run `npm run build`, serve this checkout on loopback with
`python -m http.server 8000 --bind 127.0.0.1` and open
`http://127.0.0.1:8000/tests/impact-benchmark.html`. Keep the page in
the foreground. It displays the raw samples as JSON when finished.
Timing is advisory. The golden suite checks the generated workloads
against independently derived counts and ordering.

Measured on 24 December 2026 with headless Chrome 159.0.8154.113,
Windows 11, Intel Core i7-11800H and 16 GB RAM. Both the Phase E working
build and merged Phase D (`460bfea`) used the same harness and seed
1729. The baseline used the new benchmark page and compiled fixture
with its original runtime. Each size starts in a new ERD frame with one
cold run followed by 20 measured repetitions. Warm figures are nearest-rank
p95 in milliseconds. The first run warms code and data, so the cold
overview is the first dialog run after a separate analysis pass.

| Tables | FK edges | Consumers | Findings | References | Unknowns | Cold parse | Cold overview | Warm overview | Phase D warm overview |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 200 | 100 | 294 | 295 | 1 | 18.2 | 59.9 | 19.4 | 90.2 |
| 500 | 1,500 | 750 | 1,744 | 1,752 | 1 | 47.8 | 143.9 | 58.2 | 660.1 |
| 1,000 | 4,000 | 2,000 | 3,994 | 4,003 | 2 | 104.3 | 211.7 | 162.9 | 1,736.4 |

| Tables | Parse | Bind and walk | Index | Traverse | Search | Expand | Invalidate | Cancel | Both exports |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 7.5 | 12.1 | 0.2 | 0.2 | 2.5 | 2.7 | 2.1 | 17.7 | 4.4 |
| 500 | 32.5 | 51.7 | 0.6 | 0.7 | 1.5 | 1.5 | 1.1 | 34.0 | 15.8 |
| 1,000 | 86.1 | 139.9 | 2.2 | 1.0 | 2.4 | 1.8 | 1.8 | 60.4 | 40.9 |

Overview measures **Check impact** through first results layout, with
DDL already parsed and files loaded. It excludes drawing the ERD. The
binding measurement includes scope checks, FK resolution and propagation.
Traversal visits the indexed links from the target. Search and expansion
filter for `dbo.vFees` and open its graph branch. Cancellation includes
waiting behind the first scheduled analysis slice. Exports cover building
and formatting the full JSON and Markdown in memory, excluding disk I/O.

The initial results contained 74 descendant elements at every size,
compared with 1,381, 8,491 and 19,999 in Phase D. The largest sampled
JavaScript heap sizes were 28, 84 and 80 MiB with precise memory reporting.
These samples were taken after each iteration and can miss transient
peaks. The observer recorded 1, 21 and 22 long tasks respectively across
the whole harness, including synchronous measurement work. The longest
was 376 ms. Individual SQL tokenization passes and exports can
still block the main thread. The measurements are specific to these
fixtures and hardware.

### Extended change impact

Use the same loopback server and open `tests/impact-benchmark.html?numeric`
for a selected T-SQL change from `Fee INT` to `Fee SMALLINT`. Open
`tests/impact-benchmark.html` for the column drop control. Both modes
use the same Before schema, seed, FK edges, SQL and reports. The golden
suite requires the same 294, 1,744 and 3,994 findings respectively and
checks the writer warning for the numeric operation.

Measured on 25 December 2026 in headless Chrome 159.0.8154.113 and
Firefox 157.0 on Windows x64 build 26300, Core i7-11800H, 16 GB RAM.
Each size used a fresh frame. Values are first run / nearest-rank p95
of 20 subsequent runs, in milliseconds. The drop control was rerun on
the same build. Timing is indicative and does not gate CI.

| Browser | Tables | Numeric comparison | Numeric overview | Drop overview | Numeric search | Numeric cancellation | Both numeric exports |
|---|---:|---:|---:|---:|---:|---:|---:|
| Chrome | 100 | 21.9 / 9.4 | 25.9 / 13.0 | 27.2 / 12.7 | 2.0 / 1.0 | 11.8 / 13.3 | 4.7 / 2.7 |
| Chrome | 500 | 68.6 / 55.6 | 62.3 / 48.8 | 68.6 / 51.1 | 2.0 / 1.2 | 16.6 / 27.1 | 14.8 / 12.4 |
| Chrome | 1,000 | 160.1 / 151.3 | 139.7 / 143.0 | 141.8 / 137.6 | 1.9 / 1.8 | 45.9 / 50.7 | 30.5 / 28.4 |
| Firefox | 100 | 57 / 18 | 30 / 26 | 50 / 37 | 1 / 2 | 14 / 17 | 7 / 5 |
| Firefox | 500 | 243 / 110 | 110 / 111 | 113 / 99 | 3 / 2 | 28 / 36 | 22 / 24 |
| Firefox | 1,000 | 237 / 209 | 202 / 226 | 197 / 201 | 2 / 3 | 56 / 67 | 65 / 53 |

Comparison measures reading both snapshots and selecting the difference
after parsing the Before diagram. Overview starts at **Check impact** with
files already loaded, after the separate engine pass described above.
These are separate first-use measurements, not a page-load total.
Cancellation includes the first scheduled analysis slice and checks
that results and downloads are cleared. At 1,000 tables a warm p95
cancellation took 50.7 ms in Chrome and 67 ms in Firefox. Synchronous
tokenization and export can still delay input. The workload exercises
one numeric change and does not measure every key or profile combination.

## v1.14.0 scalability evidence

> **Historical baseline.** These figures were recorded at v1.14.0. The
> benchmark still runs (`npm run benchmark`), and this remains a useful
> reference, but it is not re-measured every release.

Run the repeatable benchmark after compiling the checked-in runtime:

```text
npm run build
npm run benchmark
```

The command measures tokenization, semantic analysis, Mermaid generation,
draw.io generation, and deterministic layout for 100 KB and 500 KB SQL input;
a 100-object estate; 100-, 250-, and 500-node dependency graphs; and a
25-dataset report-shaped graph. It prints indicative wall-clock timings and
does not submit input or write telemetry. Timing is intentionally not part of
the normal correctness gate because browser and runner variation is expected.

The v1.14.0 reference run on the release development machine was:

| Case | Result |
|---|---:|
| 100 KB tokenization / analysis | 3.5 ms / 14.3 ms |
| 500 KB tokenization / analysis | 5.8 ms / 8.3 ms |
| 100-object estate analysis | 59.1 ms |
| 500-node layout / draw.io export | 148.0 ms / 155.9 ms |
| 25-dataset-shaped layout / draw.io export | 4.6 ms / 2.8 ms |

These numbers are indicative rather than a compatibility promise. The
structural regression suite in `tests/scalability.ts` is the release guard: it
asserts input is not truncated, output is deterministic, layouts have no node
overlaps on the bounded fixtures, and every realistic-corpus dialect remains
attributed and visible when unresolved.

The editor safeguard uses a documented 100,000-character threshold. Below it,
the existing 350 ms automatic refresh remains unchanged. At or above it,
editing pauses automatic analysis and shows a notice; **Refresh** still runs
the analysis explicitly and never discards the source.

## Pasted join review

Serve the repository and open [the benchmark](../tests/join-benchmark.html).
It uses a parsed ERD as the editor does after Refresh. The three-table
case is also embedded in the 100, 500 and 1,000 table impact workloads by
replacing three declarations. Diagram parsing and drawing are excluded.
The two-child check includes binding, choosing an expectation and forcing
layout. Each size runs once, then 20 more times in the same page.

Measurements on Windows with an Intel Core i7-11800H, 16 logical processors
and 16 GiB RAM. Values are milliseconds. Each cell gives the first sample,
warm median and warm 95th percentile, in that order.

| Browser | Tables | Check | Scroll | Evidence | Cancel |
|---|---:|---|---|---|---|
| Chrome 159 | 3 | 21.9 / 3.45 / 5.3 | 0 / 0 / 0.1 | 3 / 0.6 / 0.8 | 2.2 / 1.6 / 1.8 |
| Chrome 159 | 100 | 13.3 / 9.3 / 13.6 | 0 / 0 / 0.1 | 0.9 / 0.6 / 0.7 | 1.4 / 1.35 / 1.8 |
| Chrome 159 | 500 | 67.7 / 50.65 / 64.4 | 0 / 0 / 0.1 | 0.5 / 0.6 / 0.8 | 1.7 / 1.65 / 2 |
| Chrome 159 | 1,000 | 117.2 / 126.85 / 148.7 | 0.1 / 0 / 0.1 | 0.5 / 0.6 / 0.9 | 2 / 1.7 / 2.1 |
| Firefox 157 | 3 | 10 / 4 / 6 | 0 / 0 / 0 | 1 / 1 / 2 | 2 / 2 / 2 |
| Firefox 157 | 100 | 17 / 13 / 16 | 0 / 0 / 1 | 2 / 1 / 2 | 2 / 2 / 2 |
| Firefox 157 | 500 | 73 / 65.5 / 72 | 1 / 0 / 0 | 1 / 1 / 2 | 2 / 2 / 2 |
| Firefox 157 | 1,000 | 158 / 155.5 / 167 | 0 / 0 / 0 | 2 / 1 / 2 | 2 / 2 / 2 |

Scroll measures setting and reading the dialog position. Evidence selects
the second FK and forces layout. Zero means below timer resolution.
Cancellation invalidates a yielded synthetic search and clears the view.
The explicit schema check itself is synchronous and can briefly block the
UI. The two largest fixtures exceed the automatic refresh threshold.
Timing is advisory. The harness also checks result size, determinism,
evidence visibility and rejection of stale results.
