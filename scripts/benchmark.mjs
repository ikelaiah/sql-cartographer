/* Repeatable, non-gating v2.0.0 benchmark. It measures the built runtime in a
   fresh VM without network access. Numbers are indicative; structural limits
   belong to tests/scalability.ts so ordinary correctness runs are not timing
   sensitive. */
import { existsSync, readFileSync } from "node:fs";
import { hrtime } from "node:process";
import { runInNewContext, createContext } from "node:vm";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceRoot = join(root, "dist", "src");
const context = createContext({ console });
const runtime = [
  "tokenizer.js", "catalogue.js", "dialects.js", "token-utils.js",
  "dialects-state.js", "lineage.js", "ir.js", "columns.js",
  "columnflow.js", "exporters.js", "analysis/confidence.js"
];
runtime.forEach((file) => {
  runInNewContext(readFileSync(join(sourceRoot, file), "utf8"), context,
    { filename: file });
});

function elapsed(fn) {
  const start = hrtime.bigint();
  const value = fn();
  const ms = Number(hrtime.bigint() - start) / 1e6;
  return { value, ms: Math.round(ms * 1000) / 1000 };
}

function repeatedSql(target) {
  const prefix = "SELECT id, status FROM dbo.benchmark_source WHERE id > 0 /* ";
  const suffix = " */;";
  return prefix + " ".repeat(Math.max(0, target - prefix.length - suffix.length)) + suffix;
}

function graphFor(count, cls = "stmt") {
  const nodes = [];
  const edges = [];
  for (let i = 0; i < count; i++) {
    nodes.push({ id: `bench-${cls}-${i}`, shape: "rect", text: `${cls} ${i}`,
      cls, source: null, provenance: "synthetic" });
  }
  for (let i = 1; i < count; i++) {
    edges.push({ from: nodes[i - 1].id, to: nodes[i].id, label: "next",
      style: "solid", kind: "dependency" });
  }
  return { nodes, edges, stats: { nodes: count, edges: edges.length } };
}

function measureSql(target) {
  const sql = repeatedSql(target);
  const tokens = elapsed(() => context.tokenize(sql));
  const analysis = elapsed(() => context.analyse(sql,
    { dialect: "tsql", mode: "auto", group: false, sources: true }));
  const graph = analysis.value.graph;
  const mermaid = elapsed(() => context.toMermaid(graph, "TD"));
  const layout = elapsed(() => context.layoutAnalysis(graph, "TD"));
  const drawio = elapsed(() => context.toDrawio(graph, { title: `sql-${target}` }));
  return {
    inputBytes: sql.length,
    tokens: tokens.value.length,
    tokenizationMs: tokens.ms,
    analysisMs: analysis.ms,
    graphNodes: graph.nodes.length,
    graphEdges: graph.edges.length,
    mermaidMs: mermaid.ms,
    drawioMs: drawio.ms,
    layoutMs: layout.ms,
    layoutOverlaps: layout.value.overlaps,
    layoutCrossings: layout.value.crossings
  };
}

function measureEstate() {
  const newline = String.fromCharCode(10);
  const text = Array.from({ length: 100 }, (_, i) =>
    `CREATE VIEW dbo.benchmark_view_${i} AS SELECT id FROM dbo.benchmark_source_${i};`)
    .join(newline);
  const estate = elapsed(() => context.analyseEstate(
    [{ name: "benchmark-100.sql", text }],
    { dialect: "tsql", mode: "auto", group: false, sources: true }));
  const mermaid = elapsed(() => context.toMermaid(estate.value.graph, "TD"));
  const drawio = elapsed(() => context.toDrawio(estate.value.graph,
    { title: "benchmark-estate" }));
  return {
    objects: estate.value.objects.length,
    graphNodes: estate.value.graph.nodes.length,
    graphEdges: estate.value.graph.edges.length,
    analysisMs: estate.ms,
    mermaidMs: mermaid.ms,
    drawioMs: drawio.ms
  };
}

function measureGraph(count, cls = "stmt") {
  const graph = graphFor(count, cls);
  const layout = elapsed(() => context.layoutAnalysis(graph, "TD"));
  const mermaid = elapsed(() => context.toMermaid(graph, "TD"));
  const drawio = elapsed(() => context.toDrawio(graph,
    { title: `benchmark-${cls}-${count}` }));
  return { nodes: count, edges: graph.edges.length, layoutMs: layout.ms,
    mermaidMs: mermaid.ms, drawioMs: drawio.ms,
    overlaps: layout.value.overlaps, crossings: layout.value.crossings };
}

// Opt-in raw samples. Keep expensive repetitions and wall-clock thresholds
// out of correctness CI. A separate VM per size isolates the first run.
function dependencySamples(count) {
  const api = createContext({});
  const modules = [...runtime, "workspace.js", "../tests/impact-scale.js"];
  if (existsSync(join(sourceRoot, "analysis/estate.js"))) {
    modules.push("analysis/estate.js", "analysis/neighbourhood.js");
  }
  for (const file of modules) {
    runInNewContext(readFileSync(join(sourceRoot, file), "utf8"), api, { filename: file });
  }
  const input = api.estateWorkload(count);
  const rows = [];
  for (let run = 0; run <= 20; run++) {
    const analysis = elapsed(() => api.analyseEstate(input.files, { dialect: "tsql" }));
    const { objects, graph } = analysis.value;
    const edges = graph.edges.length;
    if (objects.length !== count || graph.nodes.length !== count + 2 || edges !== count ||
        graph.nodes.filter(n => n.provenance === "source").length !== count ||
        !graph.nodes.some(n => n.provenance === "synthetic" && n.text === "#Pending") ||
        !graph.nodes.some(n => n.provenance === "external" && n.text === "dbo.ExternalSource")) {
      throw new Error("Unexpected dependency count or provenance at " + count);
    }
    const row = { run, analysis: analysis.ms };
    if (api.estateOrder) {
      const model = elapsed(() => api.dependencyEstate(graph, objects));
      const index = elapsed(() => api.indexEstate(model.value));
      const grouping = elapsed(() => index.value.groupBy("schema"));
      const order = elapsed(() => api.estateOrder(model.value, "calls"));
      const map = elapsed(() => api.estateNeighbourhood(graph.nodes.map(n => ({
        id: n.id, name: n.lines?.[0] || n.text
      })), graph.edges));
      const root = model.value.members.find(m => m.name === "dbo.Root");
      const cursor = { ...api.estateCursor(root.id), filter: "-reads" };
      const page = elapsed(() => map.value.project(cursor));
      if (index.value.confirmed !== count - 2 || index.value.uncertain !== 2 ||
          index.value.components !== 3 || grouping.value.groups.length !== 3 ||
          order.value.cycles !== 1 || order.value.missingSource || page.value.links !== input.readers ||
          page.value.ids.length !== 60 || page.value.edges.length !== 59) {
        throw new Error("Unexpected estate model at " + count);
      }
      Object.assign(row, { model: model.ms, index: index.ms, grouping: grouping.ms,
        order: order.ms, adjacency: map.ms, projection: page.ms });
    }
    row.export = elapsed(() => api.toMermaid(graph, "TD")).ms;
    rows.push(row);
  }
  const summary = {};
  for (const key of Object.keys(rows[0]).filter(k => k !== "run")) {
    const sorted = rows.slice(1).map(row => row[key]).sort((a, b) => a - b);
    summary[key] = { cold: rows[0][key], median: (sorted[9] + sorted[10]) / 2, p95: sorted[18] };
  }
  return { count, seed: input.seed, summary, rows };
}

if (process.argv.includes("--estate")) {
  console.log(JSON.stringify({ node: process.version, workloads: [100, 750, 2000].map(dependencySamples) }));
} else {
  runStandardBenchmark();
}

function runStandardBenchmark() {
  const reportGraph = graphFor(25, "dsembedded");
  reportGraph.nodes.unshift({ id: "report-1", shape: "rect", text: "Report 1",
    cls: "report", source: null, provenance: "synthetic" });
  const reportLayout = elapsed(() => context.layoutAnalysis(reportGraph, "TD"));
  const reportExport = elapsed(() => context.toDrawio(reportGraph,
    { title: "benchmark-report-25-datasets" }));

  const output = {
    version: "2.0.0",
    note: "Indicative local timings; no thresholds or telemetry.",
    sql: [measureSql(100_000), measureSql(500_000)],
    estate100: measureEstate(),
    graphs: [100, 250, 500].map((count) => measureGraph(count)),
    report25Datasets: {
      datasets: 25,
      graphNodes: reportGraph.nodes.length,
      layoutMs: reportLayout.ms,
      drawioMs: reportExport.ms,
      overlaps: reportLayout.value.overlaps,
      crossings: reportLayout.value.crossings
    }
  };
  console.log(JSON.stringify(output, null, 2));
}
