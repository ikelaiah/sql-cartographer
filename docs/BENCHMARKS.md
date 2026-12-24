# Browser benchmarks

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
