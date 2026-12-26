/* Build the self-contained runtime archive from an explicit allowlist.
   The archive is local-file compatible and contains no tests, source TypeScript,
   node_modules, maps, or development tooling. */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { writeStoreZip } from "./zip-runtime.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = packageJson.version;
const outputDir = join(root, ".release");
const archive = join(outputDir, `sql-cartographer-v${version}.zip`);
const checksumFile = join(outputDir, "SHA256SUMS.txt");
const runtimeReadme = [
  `SQL Cartographer v${version}`,
  "",
  "Open index.html in a current Chrome, Edge, Firefox, or Chromium browser.",
  "Open erd.html for the entity relationship diagram page built from schema DDL.",
  "Keep index.html, erd.html, styles.css, dist/, and vendor/ together after extracting.",
  "The application runs locally in the browser; it does not upload or execute SQL.",
  "Analysis is heuristic. Verify important findings against the source SQL and database.",
  ""
].join("\n");
const paths = [
  "index.html", "erd.html", "styles.css", "LICENSE", "vendor/mermaid/mermaid.min.js",
  "vendor/mermaid/LICENSE"
];
const distFiles = [
  "app.js", "ui/theme.js", "catalogue.js", "columnflow.js", "columns.js", "dialects.js",
  "exporters.js", "ir.js", "lineage.js", "report.js", "schema.js", "query.js",
  "analysis/join-review.js", "analysis/join-example.js", "ui/join-example-view.js",
  "analysis/join-select.js", "ui/join-select.js",
  "analysis/uses.js", "analysis/impact-names.js", "analysis/impact-graph.js", "analysis/impact.js",
  "analysis/assessment.js", "ui/impact-view.js",
  "analysis/column-facts.js", "analysis/key-facts.js", "analysis/key-diff.js",
  "analysis/schema-renames.js", "analysis/schema-diff.js", "analysis/schema-assessment.js",
  "analysis/key-impact.js",
  "ui/rename-review.js", "ui/schema-compare.js",
  "query-store.js", "token-utils.js", "dialects-state.js", "samples.js",
  "tokenizer.js", "ui/sql-highlight.js", "workspace.js", "erd.js", "analysis/confidence.js",
  "ui/large-input.js", "ui/diagram-find.js", "analysis/estate.js", "analysis/neighbourhood.js", "ui/neighbourhood.js", "ui/estate-view.js", "ui/splitter.js", "ui/flow-diagram.js", "ui/diagnostics.js", "ui/lesson-picker.js", "ui/clipboard.js",
  "ui/erd-query-view.js", "ui/erd-query.js", "ui/erd-view.js", "ui/erd-page.js"
];
for (const file of distFiles) paths.push(`dist/src/${file}`);
const missing = paths.filter((path) => !existsSync(join(root, path)));
if (missing.length) throw new Error(`Missing runtime files: ${missing.join(", ")}`);
/* Git checks out text files with platform-native line endings in some local
   configurations. Canonicalize the archive bytes so a release ZIP has the
   same checksum on Windows and Linux. */
function runtimeBytes(path) {
  return Buffer.from(readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n"), "utf8");
}
const entries = paths.map((path) => ({ name: path, data: runtimeBytes(path) }));
entries.push({ name: "README.txt", data: Buffer.from(runtimeReadme, "utf8") });
const hash = writeStoreZip(archive, entries);
mkdirSync(outputDir, { recursive: true });
writeFileSync(checksumFile, `${hash}  ${relative(outputDir, archive).replaceAll("\\", "/")}\n`, "utf8");
console.log(`package: wrote ${archive}`);
console.log(`package: wrote ${checksumFile}`);
console.log(`package: SHA256 ${hash}`);
