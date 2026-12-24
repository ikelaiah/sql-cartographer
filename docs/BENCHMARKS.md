# Browser benchmarks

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
