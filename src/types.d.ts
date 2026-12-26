/* Shared compile-time model for SQL Cartographer's ordered browser scripts. */

type Dialect = 'tsql' | 'db2' | 'plpgsql' | 'sqlite';
type DialectChoice = Dialect | 'auto';
type DiagramDirection = 'TD' | 'LR';
type DiagramMode = 'auto' | 'flow' | 'query';
type GuidedLessonView = 'flow' | 'query' | 'erd';
interface GuidedLesson {
  id: string;
  title: string;
  goal: string;
  dialect: Dialect;
  view: GuidedLessonView;
  source: string;
  steps: string[];
  showPanel?: boolean;
}
type DiagnosticSeverity = 'error' | 'warning' | 'info';
type DiagnosticScope = 'document' | 'region';

/* Every diagnostic code the analyser can emit. This is a closed vocabulary:
   adding a code is a deliberate, reviewable act, and a typo is a compile error
   rather than a message that silently never matches a test.

   Codes are stable identifiers — see the v2 accuracy contract. Removing or
   changing the meaning of a code needs a compatibility mapping or a major
   version notice. Grouped by the module that owns the concept. */
type DiagnosticCode =
  /* tokenizer — lexical boundaries that do not close */
  | 'unterminated_comment'
  | 'unterminated_dollar_quote'
  | 'unterminated_string'
  | 'unterminated_identifier'
  | 'unexpected_closing_parenthesis'
  | 'unclosed_parenthesis'
  /* dialects — batch and statement structure */
  | 'unexpected_end'
  | 'missing_end'
  | 'unconsumed_input'
  | 'parser_guard_exhausted'
  | 'goto_unresolved'
  | 'dialect_ambiguous'
  | 'ambiguous_definition'
  | 'dialect_low_confidence'
  | 'dynamic_sql'
  /* dialects-state — transaction and error-state modelling */
  | 'plpgsql_savepoint_unsupported'
  | 'plpgsql_transaction_context'
  | 'plpgsql_transaction_context_required'
  | 'plpgsql_transaction_in_exception_scope'
  | 'plpgsql_transaction_start_unsupported'
  /* ir and lineage — graph construction and query structure */
  | 'source_opaque'
  | 'temp_flow_ambiguous'
  | 'cte_recursive'
  | 'cte_recursion_approx'
  | 'apply_heuristic'
  /* columns and columnflow — column resolution */
  | 'column_opaque'
  | 'column_ambiguous'
  | 'column_flow_opaque'
  | 'column_flow_analysis_error'
  /* catalogue */
  | 'catalogue_parse_error'
  | 'catalogue_empty'
  | 'catalogue_partial'
  | 'catalogue_conflict'
  /* report import */
  | 'report_parse_error'
  | 'report_not_report'
  | 'report_empty'
  | 'report_dataset_unresolved'
  | 'report_dataset_analysis_error'
  /* schema and ERD */
  | 'schema_empty'
  | 'schema_duplicate_entity'
  | 'schema_duplicate_column'
  | 'schema_unparsed_statement'
  | 'schema_limited_unique_index'
  | 'schema_ignored_statement'
  | 'schema_columns_unknown'
  | 'schema_alter_unknown_table'
  | 'schema_unresolved_reference'
  | 'schema_ambiguous_reference'
  | 'erd_layout_parse_error'
  | 'erd_layout_format_error'
  | 'erd_layout_version_error'
  | 'erd_query_parse_error'
  | 'erd_query_format_error'
  | 'erd_query_version_error'
  | 'erd_query_entries_ignored'
  /* query builder */
  | 'disconnected';

type NodeProvenance = 'source' | 'external' | 'synthetic';
type EdgeKind = 'control' | 'exception' | 'data' | 'dependency' | 'call';
type QueryReferenceRole = 'read' | 'write' | 'call' | 'produce';
type QueryResolution = 'exact' | 'heuristic' | 'opaque';

interface SourceSpan {
  start: number;
  end: number;
}

interface Diagnostic {
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  message: string;
  span: SourceSpan | null;
  scope?: DiagnosticScope;
}

declare function renderDiagnosticPanel(summary: HTMLElement,
                                       details: HTMLDetailsElement,
                                       list: HTMLElement,
                                       diagnostics: Diagnostic[],
                                       onSource: ((span: SourceSpan, diagnostic: Diagnostic) => void) | null,
                                       sourceAvailable?: (diagnostic: Diagnostic) => boolean): void;

type TokenType = 'word' | 'op' | 'str' | 'num' | 'dollar';

interface Token {
  type: TokenType;
  v: string;
  u: string;
  nl: boolean;
  pos: number;
  end: number;
}

interface TokenList extends Array<Token> {
  diagnostics?: Diagnostic[];
}

type StringSet = Record<string, 1 | undefined>;

interface DialectScores {
  tsql: number;
  db2: number;
  plpgsql: number;
  sqlite: number;
}

interface DialectDetection {
  dialect: Dialect;
  scores: DialectScores;
  score: number;
  confident: boolean;
  tied?: boolean;
}

interface ParserState {
  t: TokenList;
  i: number;
  d: Dialect;
  hard: StringSet;
  diagnostics: Diagnostic[];
  exhausted: boolean;
}

interface AstBase {
  label?: string;
}

interface BlockNode extends AstBase {
  type: 'block';
  body: AstNode[];
  atomic?: boolean;
}

interface StatementNode extends AstBase {
  type: 'stmt';
  toks: TokenList;
}

interface DynamicSqlNode extends AstBase {
  type: 'dynamic';
  toks: TokenList;
}

interface IfNode extends AstBase {
  type: 'if';
  cond: TokenList;
  then: AstNode | null;
  else: AstNode | null;
}

interface CaseNode extends AstBase {
  type: 'case';
  sel: TokenList;
  branches: Array<{cond: TokenList; body: AstNode[]}>;
  else: AstNode[] | null;
}

interface LoopNode extends AstBase {
  type: 'while' | 'for' | 'loop' | 'repeat';
  body: AstNode | null;
  cond?: TokenList;
  head?: TokenList;
}

interface ExceptionHandler {
  cond: TokenList | null;
  body: AstNode[];
}

interface TryNode extends AstBase {
  type: 'try';
  body: AstNode[];
  handlers: ExceptionHandler[];
}

type Db2HandlerKind = 'CONTINUE' | 'EXIT' | 'UNDO';

interface Db2HandlerNode extends AstBase {
  type: 'handler';
  kind: Db2HandlerKind;
  conds: TokenList;
  body: AstNode | null;
}

interface ReturnNode extends AstBase {
  type: 'return';
  toks: TokenList;
}

interface ThrowNode extends AstBase {
  type: 'throw';
  toks: TokenList;
}

type SqliteRaiseAction = 'IGNORE' | 'FAIL' | 'ABORT' | 'ROLLBACK';

interface SqliteRaiseNode extends AstBase {
  type: 'sqlite_raise';
  action: SqliteRaiseAction;
  toks: TokenList;
}

interface LoopControlNode extends AstBase {
  type: 'break' | 'continue';
  target: string | null;
  when: TokenList | null;
  word: string;
  span: SourceSpan;
  toks: TokenList;
}

interface LabelNode extends AstBase {
  type: 'label';
  label: string;
  span: SourceSpan;
  toks: TokenList;
}

interface GotoNode extends AstBase {
  type: 'goto';
  label: string;
  span: SourceSpan;
  toks: TokenList;
}

interface BatchSeparatorNode extends AstBase {
  type: 'go';
}

interface UnknownNode extends AstBase {
  type: 'unknown';
  toks: TokenList;
  reason: string;
}

type AstNode =
  | BlockNode
  | StatementNode
  | DynamicSqlNode
  | IfNode
  | CaseNode
  | LoopNode
  | TryNode
  | Db2HandlerNode
  | ReturnNode
  | ThrowNode
  | SqliteRaiseNode
  | LoopControlNode
  | LabelNode
  | GotoNode
  | BatchSeparatorNode
  | UnknownNode;

interface FlowExit {
  id: string;
  label?: string;
}

interface LoopFlowContext {
  cond: string;
  breaks: FlowExit[];
  label: string | null;
}

interface Db2HandlerFlow {
  id: string;
  kind: Db2HandlerKind;
  label: string;
  conditionKey: string;
  scopeExit: string | null;
  summarySource: string | null;
  terminal: string;
  resumeSources: string[];
}

interface PgErrorCondition {
  name: string;
  code: string;
}

interface PgTransactionAssessment {
  invalid: boolean;
  label: string;
  code: DiagnosticCode | null;
  severity: DiagnosticSeverity | null;
  message: string;
}

interface TsqlTransactionDepth {
  min: number;
  max: number | null;
}

interface TempTableDef {
  id: string;
  name: string;
  multi: boolean;
}

interface FlowContext {
  parent: FlowContext | null;
  loop?: LoopFlowContext | null;
  handlers: Db2HandlerFlow[];
  handlerExits: FlowExit[];
  xactStates?: number;
  tranDepth?: TsqlTransactionDepth;
  xactAbort?: boolean;
  savepoints?: StringSet;
  pgSubtransaction?: boolean;
  temps?: Record<string, TempTableDef>;
  inCatch?: boolean;
}

interface EmitResult {
  entry: string | null;
  exits: FlowExit[];
  endTemps?: Record<string, TempTableDef> | null;
  endSavepoints?: StringSet | null;
}

interface SqlHeader {
  name: string;
  kind?: string;
  index?: number;
  gate?: TokenList;
  inner?: string;
  innerOffset?: number;
  [property: string]: any;
}

interface GraphNode {
  ambiguous?:boolean;
  id: string;
  shape: string;
  text: string;
  cls: string;
  source: SourceSpan | null;
  objectId?: string | null;
  provenance?: NodeProvenance;
  reason?: string;
  sources?: SourceSpan[];
  /* v1.9.0 — catalogue resolution on external/source nodes. `resolution` is
     'verified' when the catalogue proves the object identity, 'conflict' when
     catalogue evidence is ambiguous, and 'external' (default) when it is not
     present. `resolvedName` is the canonical catalogue name a synonym or
     cross-database reference resolves to. */
  resolution?: CatalogueResolution;
  resolvedName?: string;
  /* Structured label lines (v1.7.0): multi-line labels are carried as an
     explicit array instead of an embedded \u0001 sentinel. When present,
     `text` is lines.join('\n') and exporters render from `lines`. */
  lines?: string[];
}

interface GraphEdge {
  from: string;
  to: string;
  label: string;
  style: string;
  kind?: EdgeKind;
}

interface GraphStats {
  [metric: string]: number;
}

interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: GraphStats;
  empty?: boolean;
}

interface StructuredQueryReference {
  name: string;
  span: SourceSpan | null;
  role: QueryReferenceRole;
  resolution: QueryResolution;
  apply?: boolean;
}

interface QueryReferenceInfo {
  refs: string[];
  structuredRefs?: StructuredQueryReference[];
  joins: number;
  unions: number;
  subs: number;
  filtered: boolean;
  agg: boolean;
}

interface CteDefinition {
  name: string;
  body: Token[];
  info?: QueryReferenceInfo;
  /* Present when the CTE declares an explicit column list (`WITH r(n) AS …`):
     the tokens inside the list, so column scopes can carry provable columns.
     `bodySpan` is the body's source span, shared by lineage and column flow. */
  colToks?: Token[];
  bodySpan?: SourceSpan | null;
}

interface CteSplit {
  ctes: CteDefinition[];
  finalStart: number;
  recursive?: boolean;
}

interface AnalyseOptions {
  dialect?: DialectChoice;
  mode?: DiagramMode;
  dir?: DiagramDirection;
  detail?: 'summary' | 'full';
  group?: boolean;
  sources?: boolean;
  fanIn?: boolean;
  number?: boolean;
  finalLabel?: string;
  /* v1.9.0 — resolve by catalogue. When a parsed catalogue is present, unmatched
     object references that the catalogue proves are 'verified' instead of the
     conservative v1.5.0 'external' label; partial or conflicting catalogue
     evidence stays conservative and attaches a region-scoped diagnostic. */
  catalogue?: Catalogue;
  /* Document-scoped catalogue parse diagnostics surfaced alongside the
     analysis (set by the caller after parseCatalogue). */
  catalogueDiagnostics?: Diagnostic[];
  /* v1.11.0 — same-script column definitions. Object definitions (view/table
     column lists) collected from objects analysed earlier in the same script
     so column flow can cross object boundaries within the workspace. Read-only
     references resolved by the catalogue are seeded automatically. */
  define?: Record<string, ColumnFlowObject>;
  /* v1.12.0 — report import. A parsed report definition (SSRS/RDL) whose
     report- and dataset-parsing diagnostics are surfaced alongside the SQL
     analysis and whose parsed reports are attached to the result. The dataset
     SQL itself is analysed through the normal pipeline; this option links the
     report model to the current object's analysis. */
  reports?: ReportParseResult;
}

interface DrawioOptions {
  title?: string;
  dir?: DiagramDirection;
}

interface DrawioPosition {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DrawioWaypoint {
  x: number;
  y: number;
}

/* Deterministic layered-layout report (v1.7.0 workstream F). Exposed so layout
   fixtures can assert the overlap, monotonic-spine, label-bound, and crossing
   budgets against one canonical measurement. */
interface LayoutAnalysis {
  ranks: Record<string, number>;
  order: Record<string, number>;
  layers: string[][];
  backEdges: Array<{from: string; to: string}>;
  positions: Record<string, DrawioPosition>;
  crossings: number;
  overlaps: number;
  backboneEdges: number;
  monotonicEdges: number;
  pathEdges: number;
  warnings: string[];
}

interface TokenAttribution {
  total: number;
  resolved: number;
  ignored: number;
  unresolved: number;
  opaque: number;
  ignoredCategories: Record<string, number>;
}

interface ConstructCoverage {
  constructs: number;
  resolved: number;
  opaque: number;
  byKind: Record<string, {detected: number; resolved: number; opaque: number}>;
}

/* v1.6.0 per-region confidence signals. Every statement region is scored by
   its resolution state so the headline number is honest about what was
   verified versus estimated. */
interface ConfidenceRegionBreakdown {
  total: number;
  resolved: number;
  approx: number;
  opaque: number;
  error: number;
}

interface ConfidenceSignals {
  dialect: number;
  coverage: number;
  regionQuality: number;
  regionBreakdown: ConfidenceRegionBreakdown;
}

interface AnalysisResult {
  dialect: Dialect;
  detected: DialectDetection;
  confidence: number;
  confidenceFormulaVersion: string;
  confidenceSignals: ConfidenceSignals;
  dialectConfidence: number;
  coverage: number;
  consumedTokens: number;
  totalTokens: number;
  diagnostics: Diagnostic[];
  header: SqlHeader;
  ast: AstNode[];
  mode: Exclude<DiagramMode, 'auto'>;
  graph: Graph;
  stats: GraphStats;
  mermaid: string;
  attribution?: TokenAttribution;
  constructCoverage?: ConstructCoverage;
  /* v1.10.0 — column lineage foundations: one entry per query-bearing
     statement that was column-analysed (single-statement scope). */
  columns?: ColumnLineage[];
  /* v1.11.0 — column lineage pipelines: cross-statement column flow through
     temp tables, transformations, views, CTEs, and catalogue-resolved object
     boundaries, plus the exported column-flow graph (its own layout class). */
  columnFlow?: ColumnFlow;
  columnFlowGraph?: Graph;
  /* v1.12.0 — report import. The parsed report definition linked to this
     analysis plus its report- and dataset-parsing diagnostics (merged into
     `diagnostics`). `reportDiagnostics` keeps the report-scoped findings
     separate so the UI can show them with their own source scope. */
  reportParse?: ReportParseResult;
  reportDiagnostics?: Diagnostic[];
}

interface WorkspaceFile {
  name: string;
  text: string;
}

interface SqlUnit {
  id?: string;
  name: string;
  kind: string;
  file: string;
  sql: string;
  start: number;
  end: number;
}

interface ObjectIR {
  id: string;
  name: string;
  kind: string;
  file: string;
  source: string;
  dialect: Dialect;
  sql: string;
  span: SourceSpan;
  statements: Array<{span:SourceSpan|null;reads:string[];writes:string[];calls:string[]}>;
  reads: string[];
  writes: string[];
  calls: string[];
  resultSets: unknown[];
  branches: unknown[];
  diagnostics: Diagnostic[];
  result?: AnalysisResult;
}

// Shared by the neighbourhood projection and both diagram views.
interface EstatePeer {id:string;edge:number;direction:string}
interface EstateSlice {
  anchor:string;
  trailIds:Set<string>;
  trailEdges:Set<number>;
  ids:string[];
  edges:number[];
  peers:EstatePeer[];
  pages:number;
  neighbours:number;
  links:number;
  start:number;
  end:number;
  scope:string;
}

interface EstateResult {
  objects: ObjectIR[];
  graph: Graph;
  stats: GraphStats;
  diagnostics: Diagnostic[];
}

/* v1.8.0 — usable local workspace (README post-v1.0.0 item 7).
   Persistence is opt-in, versioned, and exportable. A snapshot captures every
   input needed to reproduce an identical analysis: the workspace files plus
   the analysis/UI options. The schema is versioned so future releases can
   migrate stored workspaces instead of dropping them. */
interface WorkspaceSnapshot {
  version: number;
  savedAt: string;
  files: WorkspaceFile[];
  options: {
    dialect: string;
    scope: string;
    view: string;
    detail: string;
    dir: string;
    group: boolean;
    number: boolean;
    fanIn: boolean;
    sources: boolean;
  };
  /* v1.9.0 — the raw catalogue text (JSON or the simple line format). It is an
     analysis input, so it is captured with the snapshot so Restore reproduces
     an identical analysis. Null/absent means no catalogue. */
  catalogue?: string | null;
  /* v1.12.0 — the raw SSRS/RDL report definition text. It is an analysis input
     (its dataset SQL and diagnostics feed the analysis), so it is captured with
     the snapshot so Restore reproduces an identical analysis. Null/absent means
     no report definition. */
  report?: string | null;
  activeObjectId: string | null;
}

/* v1.8.0 — presentation-only dependency filtering. Filters derive a filtered
   graph at render time and must never mutate the underlying estate graph:
   disabling a filter affects the view only, never the analysis result. */
interface WorkspaceFilter {
  reads?: boolean;
  writes?: boolean;
  calls?: boolean;
  external?: boolean;
  temp?: boolean;
  focus?: string;
}

/* v1.9.0 — resolve by catalogue (README post-v1.0.0 item 5).
   A catalogue carries table/view/column metadata so unmatched object
   references can be resolved to their exact identity instead of a conservative
   'external' label. Only full-name and explicit-synonym matches count as
   'verified'; partial (suffix-only) or conflicting evidence stays conservative
   and is reported with a region-scoped diagnostic. Column metadata is accepted
   and validated now, and used for lineage in a later release. */
type CatalogueKind =
  | 'TABLE' | 'VIEW' | 'PROC' | 'FUNCTION' | 'TRIGGER' | 'SYNONYM'
  | 'TYPE' | 'SEQUENCE' | 'OTHER';

type CatalogueResolution = 'verified' | 'external' | 'conflict';

interface CatalogueObject {
  name: string;          /* canonical object name (possibly multi-part) */
  kind: CatalogueKind;
  synonyms: string[];    /* alternative names that resolve to this object */
}

interface CatalogueColumn {
  table: string;         /* owning object name (matches a CatalogueObject.name) */
  name: string;
  kind?: CatalogueKind;
}

interface Catalogue {
  objects: CatalogueObject[];
  columns: CatalogueColumn[];
  /* Normalized lookup indexes, filled by buildCatalogueIndex so resolution is
     O(1). byName maps normalized full names to objects; bySynonym maps
     normalized synonym names to their owning object. */
  byName: Record<string, CatalogueObject>;
  bySynonym: Record<string, CatalogueObject>;
  /* Normalized names with conflicting catalogue entries (duplicate objects or
     a synonym colliding with an object name). */
  conflicts: StringSet;
}

interface CatalogueParseResult {
  catalogue: Catalogue;
  diagnostics: Diagnostic[];
  format: 'json' | 'text';
  objectCount: number;
  columnCount: number;
}

/* v1.10.0 — column lineage foundations.
   Column scopes and bindings for qualified references, aliases, projections,
   CTEs, derived tables, and catalogue-backed wildcard expansion; expression-
   level provenance within one query statement; explicit ambiguous and opaque
   column references. Inter-object column flow (v1.11.0) and the final column
   export contract are deferred. */
type ColumnResolution = 'exact' | 'ambiguous' | 'opaque';
type ColumnSourceKind = 'table' | 'cte' | 'derived' | 'tabfunc' | 'opaque';

/* One source (table, CTE, derived table, or tabular function) visible in a
   query's scope. `columns` is authoritative only when `columnsKnown` is true:
   for plain tables it is true only with catalogue evidence. */
interface ColumnSource {
  key: string;
  name: string;
  alias: string | null;
  kind: ColumnSourceKind;
  columns: string[];
  columnsKnown: boolean;
  span: SourceSpan | null;
}

/* One input column a projection output derives from. */
interface ColumnBinding {
  source: string;
  column: string;
  span: SourceSpan | null;
}

/* One projection item mapped to the input columns it reads. `resolution` is
   'exact' when every reference bound; 'ambiguous' when at least one reference
   matched several sources (no edge is invented); 'opaque' when an expression
   or reference could not be resolved statically. */
interface ColumnOutput {
  name: string;
  label: string;
  span: SourceSpan | null;
  bindings: ColumnBinding[];
  resolution: ColumnResolution;
  reason?: string;
}

/* A wildcard reference (`*` or `alias.*`). It expands to concrete columns
   only when the catalogue proves every contributing source's columns;
   otherwise it is recorded unexpanded and never invents columns. */
interface ColumnWildcard {
  source: string | null;
  span: SourceSpan | null;
  expanded: boolean;
  columns: string[];
}

/* One column reference inside a statement with its binding verdict. */
interface ColumnReference {
  qualifier: string | null;
  name: string;
  span: SourceSpan;
  resolution: ColumnResolution;
}

/* The full column-lineage analysis of one query statement. */
interface ColumnLineage {
  sources: ColumnSource[];
  outputs: ColumnOutput[];
  wildcards: ColumnWildcard[];
  references: ColumnReference[];
  tokensConsumed: number;
  tokensOpaque: number;
  opaqueCount: number;
  diagnostics: Diagnostic[];
}

/* v1.11.0 — column lineage pipelines.
   Column-flow edges through CTEs, views, temporary tables, transformations, and
   catalogue-resolved object boundaries; column metadata and column-flow export
   styles; column-resolution signals (E). Interactive column views are deferred
   to v1.13.0; this release ships the model, exports, layout class, and
   fixtures. No edge or binding is ever invented: an ambiguous reaching
   definition or an unresolvable transformation stays opaque. */

/* One produced column on a column-carrying object, traced end-to-end to its
   origin. `source`/`sourceColumn` name the ultimate resolvable origin object
   and column: when the origin is itself a column of a tracked object (temp
   table, local view) the trace is flattened to the original source, so
   `SELECT a FROM #stage INTO #out` reports the same origin as `#stage` did.
   Ambiguous reaching definitions and opaque transformations carry no source. */
interface ColumnFlowOutput {
  name: string;                /* column name on the object */
  span: SourceSpan | null;     /* span of the name in the defining statement */
  resolution: ColumnResolution;/* 'exact' | 'ambiguous' | 'opaque' */
  source: string | null;       /* ultimate origin object, or null when opaque */
  sourceColumn: string | null; /* ultimate origin column, or null */
  sourceSpan: SourceSpan | null;
  reason?: string;
}

/* Reaching-definition state of one column-carrying object (temp table, local
   view, or catalogue-resolved external object). `multi` records that more than
   one producer statement reaches readers without a provable unique definition
   (conditional write or branch merge); its columns are then opaque. */
interface ColumnFlowObject {
  name: string;
  multi: boolean;
  span: SourceSpan | null;
  columns: ColumnFlowOutput[];
}

/* Columns one statement consumes from a column-carrying object. `resolution`
   is 'exact' when every consumed column resolves to a provable definition,
   'opaque' when the object's reaching definition is ambiguous or unknown. */
interface ColumnFlowConsume {
  object: string;
  names: string[];
  resolution: ColumnResolution;
  span: SourceSpan | null;
}

/* One statement's column-flow involvement, keyed by its flow-node id so the
   column graph stays traceable to the source diagram. */
interface ColumnFlowStep {
  id: string;                  /* 's1', 's2', … mirroring the flow node id */
  text: string;                /* summarised statement label */
  span: SourceSpan | null;
  produces: Array<{object: string; columns: ColumnFlowOutput[]; multi: boolean}>;
  consumes: ColumnFlowConsume[];
  resolution: ColumnResolution;
  opaque?: boolean;            /* statement is outside column analysis (dynamic) */
}

/* A producer→consumer column-flow edge through a shared object. `columns`
   lists the object columns carried between the two steps. */
interface ColumnFlowEdge {
  fromStep: string;
  toStep: string;
  object: string;
  columns: Array<{name: string; resolution: ColumnResolution;
                  span: SourceSpan | null}>;
  resolution: ColumnResolution; /* opaque when the reaching definition is not unique */
}

/* Cross-statement column-flow analysis of one object. `objects` is the final
   reaching-definition state; `steps` is the ordered statement walk; `edges`
   are the end-to-end producer→consumer pairs through shared objects. */
interface ColumnFlow {
  steps: ColumnFlowStep[];
  edges: ColumnFlowEdge[];
  objects: Record<string, ColumnFlowObject>;
  opaqueCount: number;
  diagnostics: Diagnostic[];
  stats: {
    objects: number;
    objectsResolved: number;
    objectsOpaque: number;
    edges: number;
    edgesResolved: number;
    edgesOpaque: number;
  };
}

/* v1.12.0 — report import (README post-v1.0.0 item 4).
   SSRS/RDL import: parse report definitions and link reports to datasets and
   each dataset to its SQL analysis. Combined report dependency views and report
   export were delivered in v1.13.0; this release ships the parser, the
   report→dataset linkage, XML source locations where available, and E
   diagnostics for report- and dataset-parsing uncertainty. */
type ReportDatasetSource = 'embedded' | 'shared' | 'unresolved';

/* One report data source: embedded (connection properties are in the RDL) or
   shared (a reference to an external shared data source definition). */
interface ReportDataSource {
  name: string;
  kind: 'embedded' | 'shared';
  provider?: string | null;
  xmlSpan: SourceSpan | null;
}

/* One dataset inside a report. `source` distinguishes an embedded dataset
   (its command text is in the report and is analysed), a shared dataset (a
   reference to an external shared dataset definition, so there is no SQL to
   analyse here), and an unresolved dataset (no command text and no shared
   reference, so it cannot be linked to any SQL analysis). `analysis` holds the
   SQL analysis of an embedded dataset's command text. */
interface ReportDataset {
  commandType?: string | null;
  name: string;
  source: ReportDatasetSource;
  dataSourceName?: string | null;
  sql?: string | null;
  sqlSpan?: SourceSpan | null;
  sharedReference?: string | null;
  xmlSpan: SourceSpan | null;
  analysis?: AnalysisResult | null;
}

interface ReportDefinition {
  name: string;
  dataSources: ReportDataSource[];
  datasets: ReportDataset[];
  xmlSpan: SourceSpan | null;
}

declare function parseReport(text: string,analyseCommands?: boolean): ReportParseResult;
interface ReportParseResult {
  reports: ReportDefinition[];
  datasets: ReportDataset[];
  diagnostics: Diagnostic[];
  reportCount: number;
  datasetCount: number;
  embeddedCount: number;
  sharedCount: number;
  unresolvedCount: number;
}

/* v1.13.0 — report intelligence (report → dataset → object → column dependency
   views built on the v1.9.0 catalogue and the v1.11.0 column contract, plus F
   export fidelity for report graphs). A presentation-only filter over the
   report graph: it derives a filtered view at render time and never mutates
   the underlying graph, so toggling a filter never changes the analysis.
   Large-graph convergence stays deferred to v1.14.0. */
interface ReportGraphFilter {
  /* Show/hide the object→column layer (columns referenced by each dataset's
     query, from the column contract). Default true. */
  columns?: boolean;
  /* Show/hide datasets by source kind. Defaults true for each present kind. */
  embedded?: boolean;
  shared?: boolean;
  unresolved?: boolean;
  /* Show/hide external (unproven) object nodes. Default true. */
  external?: boolean;
  /* Keep a report, dataset, or object and its direct neighbours. */
  focus?: string;
}

interface FixtureExpectation {
  mode?: 'flow' | 'query';
  branch?: number;
  loop?: number;
  cat?: number;
  exit?: number;
  opaque?: number;
  ctes?: number;
  tables?: number;
  resultSets?: number;
  call?: string;
  write?: string;
  write2?: string;
  read?: string;
  read2?: string;
  object?: string;
  diagnostic?: string;
  noErrors?: boolean;
  coverageMin?: number;
}

interface Fixture {
  name: string;
  dialect: Dialect;
  sql: string;
  expect: FixtureExpectation;
}

interface ExpectedGraphWire {
  fromText: string;
  toText: string;
  fromOccurrence?: number;
  toOccurrence?: number;
  label?: string;
  style?: 'solid' | 'dotted';
  kind?: EdgeKind;
}

interface ExpectedGraphNode {
  text: string;
  occurrence?: number;
}

interface GraphFixture extends Fixture {
  graphExpect: {
    required: ExpectedGraphWire[];
    forbidden: ExpectedGraphWire[];
    sourced?: Array<string | ExpectedGraphNode>;
  };
}

interface RangeFixture {
  name: string;
  dialect: Dialect;
  sql: string;
  statements: string[];
  diagnostic?: string;
}

interface Db2GraphFixture extends GraphFixture {}

/* v2.1.0 — ERD / schema foundation. DDL is parsed into a conservative schema
   model: declared constraints only, raw type text preserved per dialect, and
   every entity, column, and key carrying a source span. Relationship edges
   assert declared foreign keys; nothing is inferred from query text. */
type SchemaObjectKind = 'table' | 'view';
type SchemaKeyKind = 'pk' | 'unique' | 'fk';
type SchemaLinkResolution = 'exact' | 'heuristic' | 'opaque';
type SchemaCardinality = 'one-to-one' | 'one-to-many';

interface ErdQueryPanelOptions {
  focusEntity?: (id: string) => void;
  showDeclaration?: (schema: SchemaResult, span: SourceSpan, trigger: HTMLElement) => void;
}

interface SchemaColumn {
  explicitNotNull?: boolean;
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  unique: boolean;
  identity: boolean;
  generated: boolean;
  computed: boolean;
  ordinal: number;
  span: SourceSpan;
}

interface SchemaReference {
  name: string;
  norm: string;
  columns: string[];
  entityId?: string;
  resolution: SchemaLinkResolution;
}

interface SchemaKey {
  kind: SchemaKeyKind;
  columns: string[];
  name?: string;
  referenced?: SchemaReference;
  onDelete?: string;
  onUpdate?: string;
  deferrable?: boolean;
  span: SourceSpan;
}

interface SchemaEntity {
  /** Retain identifier boundaries when a quoted name contains a literal dot. */
  nameParts?:string[];
  /* Preserve distinct declaration spans even when the relationship diagram
     groups repeated foreign keys on the same local columns. */
  additionalForeignKeys?: SchemaKey[];
  /* Constraints outside the row review subset cannot justify a match bound. */
  reviewLimit?: SourceSpan;
  id: string;
  name: string;
  schema: string | null;
  kind: SchemaObjectKind;
  columns: SchemaColumn[];
  keys: SchemaKey[];
  unresolved: boolean;
  span: SourceSpan;
  /* v2.2.0 — normalized object names referenced by a view body (FROM/JOIN),
     used only as a layout hint. Declared evidence, never inferred edges. */
  sources?: string[];
}

interface SchemaRelationship {
  id: string;
  fromId: string;
  toId: string;
  fromColumns: string[];
  toColumns: string[];
  cardinality: SchemaCardinality;
  optional: boolean;
  unique: boolean;
  name?: string;
  resolution: SchemaLinkResolution;
  span: SourceSpan;
}

interface SchemaStats {
  tables: number;
  views: number;
  columns: number;
  relationships: number;
  unresolved: number;
}

interface SchemaResult {
  text: string;
  entities: SchemaEntity[];
  relationships: SchemaRelationship[];
  diagnostics: Diagnostic[];
  stats: SchemaStats;
}

/* v2.2.0 — deterministic ERD layout. Positions are logical canvas pixels at
   100% zoom; sizes come from measured cards so layout never overlaps. */
interface ErdLayoutPosition {
  x: number;
  y: number;
}

interface ErdLayoutSize {
  w: number;
  h: number;
}

interface ErdLayoutResult {
  positions: Record<string, ErdLayoutPosition>;
  columns: string[][];
  width: number;
  height: number;
  orientation?: 'LR' | 'TB';
  crossings?: number;
  /* Bands of columns, in reading order; used by the structured router to keep
     edge paths inside card-free gutters. */
  bands?: string[][][];
}

interface ErdLayoutFile {
  format: string;
  version: number;
  fingerprint: string;
  positions: Record<string, ErdLayoutPosition>;
}

interface ErdLayoutParseResult {
  file: ErdLayoutFile | null;
  diagnostics: Diagnostic[];
}

/* v2.4.0 — ERD query builder. Assembles a SELECT from picked columns by
   traversing declared foreign-key evidence only. Tables the declared graph
   cannot reach are reported as problems with explicit resolutions: teach the
   join by hand, opt into a cartesian product, or leave the columns out. */
type QueryDialect = 'tsql' | 'postgres' | 'db2' | 'sqlite';
declare function schemaStatements(toks: TokenList): Token[][];
type QueryJoinType = 'inner' | 'left' | 'cross';
type QueryJoinKind = 'declared' | 'manual' | 'cross';
type QueryPolicy = 'preserve' | 'strict';

interface QueryColumnRef {
  entityId: string;
  column: string;
}

interface QueryGraphEdge {
  id: string;
  childId: string;
  parentId: string;
  childColumns: string[];
  parentColumns: string[];
  cardinality: SchemaCardinality;
  optional: boolean;
  unique: boolean;
  resolution: SchemaLinkResolution;
  name?: string;
  weight: number;
  index: number;
  manualId?: string;
  predicate?: string;
}

interface QueryGraphNode {
  id: string;
  name: string;
  kind: SchemaObjectKind;
  columns: string[];
  edges: QueryGraphEdge[];
}

interface QueryGraphSkipped {
  id: string;
  name: string;
  reason: 'external' | 'no-columns';
}

interface QueryGraph {
  nodes: Record<string, QueryGraphNode>;
  order: string[];
  edges: QueryGraphEdge[];
  skipped: QueryGraphSkipped[];
}

interface QueryPathStep {
  edgeId: string;
  fromId: string;
  toId: string;
  reverse: boolean;
}

interface QueryPath {
  steps: QueryPathStep[];
  cost: number;
  entityIds: string[];
}

/* A join the user taught the builder. It is never presented as declared
   evidence: the SQL carries a "not declared" marker and the plan labels it.
   When both sides are the same entity the join runs against a second aliased
   copy of the table; `selfColumns` are the picked columns that render from
   that copy. */
interface QueryManualJoin {
  id: string;
  leftId: string;
  leftColumn: string;
  rightId: string;
  rightColumn: string;
  predicate?: string;
  selfColumns?: string[];
}

interface QueryJoin {
  id: string;
  kind: QueryJoinKind;
  attachToId: string;
  entityId: string;
  leftColumns: string[];
  rightColumns: string[];
  joinType: QueryJoinType;
  resolution: SchemaLinkResolution | null;
  cardinality: SchemaCardinality | null;
  optional: boolean | null;
  constraintName?: string;
  predicate?: string;
  /* Declared joins carry the relationship id so the ERD overlay can highlight
     the exact edge the plan uses. Absent for taught and cross joins. */
  edgeId?: string;
  manualId?: string;
  selfJoin?: boolean;
  copyColumns?: string[];
  bridge: boolean;
  reverse: boolean;
  explanation: string;
}

interface QueryAmbiguity {
  fromId: string;
  toId: string;
  chosenIndex: number;
  paths: QueryPath[];
  summaries: string[];
  summary: string;
}

interface QueryProblem {
  entityIds: string[];
  code: 'disconnected';
  title: string;
  message: string;
  education: string;
}

interface QueryBuildInput {
  result: SchemaResult;
  selections: QueryColumnRef[];
  manual?: QueryManualJoin[];
  cross?: string[];
  excluded?: string[];
  joinTypes?: Record<string, QueryJoinType>;
  policy?: QueryPolicy;
  pathChoices?: Record<string, number>;
}

interface QueryPlan {
  graph: QueryGraph;
  selections: QueryColumnRef[];
  fromId: string | null;
  usedIds: string[];
  joins: QueryJoin[];
  bridges: string[];
  problems: QueryProblem[];
  ambiguities: QueryAmbiguity[];
  warnings: string[];
  education: string[];
}

interface QuerySQLOptions {
  dialect: QueryDialect;
  comments: boolean;
  /* v2.4.0 query ergonomics: duplicate collapse, a dialect-aware row cap, and
     explicit ordering on picked columns. */
  distinct?: boolean;
  rowLimit?: number;
  orderBy?: QuerySort[];
  /* v2.6.0 aggregates: picked columns that render inside an aggregate
     function, keyed entityId|COLUMN. Every other picked column becomes the
     GROUP BY list. */
  aggregates?: Record<string, QueryAggregateFn>;
}

type QueryAggregateFn = 'count' | 'count-distinct' | 'sum' | 'avg' | 'min' | 'max';

interface QuerySort {
  entityId: string;
  column: string;
  direction: 'asc' | 'desc';
}

/* v2.5.0 — ERD query persistence. One saved query per browser plus versioned
   query files, keyed by a schema fingerprint. Stale references are pruned
   against the current schema and reported, never silently applied. */
interface ErdQuerySavedOptions {
  dialect: QueryDialect;
  comments: boolean;
  distinct: boolean;
  rowLimit: number;
  onlyUsed: boolean;
  sorts: QuerySort[];
  /* v2.6.0 (file version 2); absent in version-1 files. */
  aggregates: Record<string, QueryAggregateFn>;
}

interface ErdQuerySavedState {
  format: string;
  version: number;
  fingerprint: string;
  name?: string;
  selections: QueryColumnRef[];
  manual: QueryManualJoin[];
  cross: string[];
  excluded: string[];
  joinTypes: Record<string, QueryJoinType>;
  pathChoices: Record<string, number>;
  options: ErdQuerySavedOptions;
}

/* The panel's live state handed to the store for serialization. */
interface ErdQueryStoreInput {
  name?: string;
  selections: QueryColumnRef[];
  manual: QueryManualJoin[];
  cross: string[];
  excluded: string[];
  joinTypes: Record<string, QueryJoinType>;
  pathChoices: Record<string, number>;
  options: ErdQuerySavedOptions;
}

interface ErdQueryStoreParseResult {
  state: ErdQuerySavedState | null;
  diagnostics: Diagnostic[];
}

interface ErdQueryPruneResult {
  state: ErdQuerySavedState;
  dropped: string[];
}

/* Generated-SQL highlighting tokens. The panel renders them as spans; the
   concatenated text is always byte-identical to the emitted SQL. */
type QuerySqlTokenKind = 'plain' | 'keyword' | 'comment' | 'string' | 'ident' | 'number' | 'punct';

interface QuerySqlToken {
  text: string;
  kind: QuerySqlTokenKind;
}

/* v2.4.0 — query-mode decoration for the diagram and overlay. The ERD asks
   for this on every card render and overlay draw, so picking columns on the
   diagram shows which edges the plan actually uses and which tables still
   need a resolution. */
interface ErdQueryDecoration {
  active: boolean;
  teaching: boolean;
  teachFirstKey?: string;
  pickedKeys: Record<string, 1 | undefined>;
  picked: Record<string, number>;
  usedEdges: Record<string, 1 | undefined>;
  usedTables: Record<string, 1 | undefined>;
  problemTables: Record<string, 1 | undefined>;
}

interface Window {
  mermaid: {
    initialize(options: Record<string, unknown>): void;
    render(id: string, definition: string): Promise<{svg: string}>;
  };
  SQL_CARTOGRAPHER_LARGE_INPUT_THRESHOLD: number;
  SQL_CARTOGRAPHER_TSQL_FIXTURE_COUNT?: number;
  SQL_CARTOGRAPHER_METRICS_OUTPUT?: string;
  SQL_CARTOGRAPHER_METRICS_READY?: boolean;
  /* v1.7.0 export-parity / layout suite results, published for the golden and
     metrics pages. */
  SQL_CARTOGRAPHER_PARITY_PASS?: boolean;
  SQL_CARTOGRAPHER_PARITY_RESULT?: {
    passed: number;
    total: number;
    traceabilityPassed: number;
    traceabilityTotal: number;
  };
  SQL_CARTOGRAPHER_PARITY_FAILURES?: string[];
  SQL_CARTOGRAPHER_LAYOUT_PASS?: boolean;
  SQL_CARTOGRAPHER_LAYOUT_RESULT?: {passed: number; total: number};
  /* v1.8.0 workspace-persistence / dependency-filtering suite results,
     published for the golden and metrics pages. */
  SQL_CARTOGRAPHER_WORKSPACE_PASS?: boolean;
  SQL_CARTOGRAPHER_WORKSPACE_RESULT?: {
    passed: number;
    total: number;
  };
  /* v1.9.0 catalogue suite results, published for the golden and metrics pages. */
  SQL_CARTOGRAPHER_CATALOGUE_PASS?: boolean;
  SQL_CARTOGRAPHER_CATALOGUE_RESULT?: {
    passed: number;
    total: number;
  };
  /* v1.10.0 column-lineage suite results, published for the golden and metrics
     pages. */
  SQL_CARTOGRAPHER_COLUMN_PASS?: boolean;
  SQL_CARTOGRAPHER_COLUMN_RESULT?: {
    passed: number;
    total: number;
  };
  /* v1.10.0 per-fixture column suite records, published for debugging. */
  SQL_CARTOGRAPHER_COLUMN_DETAIL?: Array<{name: string; pass: boolean; detail: unknown}>;
  /* v1.11.0 column-flow pipeline suite results, published for the golden and
     metrics pages (end-to-end traces, opaque ambiguity, export parity, and the
     column layout class budget). */
  SQL_CARTOGRAPHER_COLUMNFLOW_PASS?: boolean;
  SQL_CARTOGRAPHER_COLUMNFLOW_RESULT?: {
    passed: number;
    total: number;
    layoutPassed: number;
    layoutTotal: number;
  };
  SQL_CARTOGRAPHER_COLUMNFLOW_DETAIL?: Array<{name: string; pass: boolean; detail: unknown}>;
  /* v3.1.0 transaction-state suite results (pure T-SQL transaction algebra
     extracted from src/ir.ts), published for the golden and metrics pages. */
  SQL_CARTOGRAPHER_XACTSTATE_PASS?: boolean;
  SQL_CARTOGRAPHER_XACTSTATE_RESULT?: {passed: number; total: number};
  SQL_CARTOGRAPHER_XACTSTATE_DETAIL?: Array<{name: string; pass: boolean; detail: unknown}>;
  /* v1.12.0 report-import suite results (SSRS/RDL parse, report→dataset
     linking, XML source locations, and region/document-scoped diagnostics),
     published for the golden and metrics pages. */
  SQL_CARTOGRAPHER_REPORT_PASS?: boolean;
  SQL_CARTOGRAPHER_REPORT_RESULT?: {
    passed: number;
    total: number;
  };
  SQL_CARTOGRAPHER_REPORT_DETAIL?: Array<{name: string; pass: boolean; detail: unknown}>;
  /* v1.13.0 report-graph suite results (report → dataset → object → column
     dependency chain, export parity, `.drawio` round-trip identity, and
     presentation-only filtering), published for the golden and metrics pages. */
  SQL_CARTOGRAPHER_REPORTGRAPH_PASS?: boolean;
  SQL_CARTOGRAPHER_REPORTGRAPH_RESULT?: {
    passed: number;
    total: number;
    layoutPassed: number;
    layoutTotal: number;
  };
  SQL_CARTOGRAPHER_REPORTGRAPH_DETAIL?: Array<{name: string; pass: boolean; detail: unknown}>;
  /* v1.14.0 deterministic scale and realistic-corpus invariants. */
  SQL_CARTOGRAPHER_SCALABILITY_PASS?: boolean;
  SQL_CARTOGRAPHER_SCALABILITY_RESULT?: {passed: number; total: number};
  SQL_CARTOGRAPHER_SCALABILITY_DETAIL?: Array<{name: string; pass: boolean; detail?: unknown}>;
  SQL_CARTOGRAPHER_REALISTIC_CORPUS_RESULT?: {total: number; dialects: Record<string, number>};
  /* v2.0.0 cross-dialect qualification matrix. Counts come only from checked-in
     synthetic fixtures and cover required as well as forbidden semantics. */
  SQL_CARTOGRAPHER_ADVERSARIAL_PASS?: boolean;
  SQL_CARTOGRAPHER_ADVERSARIAL_RESULT?: {
    passed: number;
    total: number;
    rate: number;
    caseCount: number;
    required: number;
    forbidden: number;
    byDialect: Record<string, {
      cases: number;
      assertions: number;
      required: number;
      forbidden: number;
    }>;
  };
  SQL_CARTOGRAPHER_ADVERSARIAL_FAILURES?: Array<{
    dialect: Dialect;
    case: string;
    assertion: string;
    expected: string;
    actual: unknown;
  }>;
  /* v2.1.0 schema/ERD suite results (DDL parse, declared constraints,
     relationship derivation, Mermaid erDiagram export), published for the
     golden tests. */
  SQL_CARTOGRAPHER_SCHEMA_PASS?: boolean;
  SQL_CARTOGRAPHER_SCHEMA_RESULT?: {
    passed: number;
    total: number;
    mermaidPassed: number;
    mermaidTotal: number;
  };
  SQL_CARTOGRAPHER_SCHEMA_DETAIL?: Array<{name: string; pass: boolean; detail?: unknown}>;
  /* v2.4.0 ERD query-builder suite (join graph, pathfinding with alternatives,
     taught joins, disconnected selections, SQL emission), published for the
     golden tests. */
  SQL_CARTOGRAPHER_QUERY_PASS?: boolean;
  SQL_CARTOGRAPHER_QUERY_RESULT?: {
    passed: number;
    total: number;
  };
  SQL_CARTOGRAPHER_QUERY_DETAIL?: Array<{name: string; pass: boolean; detail?: unknown}>;
  /* v1.14.0 hostile-input security suite. */
  SQL_CARTOGRAPHER_SECURITY_PASS?: boolean;
  SQL_CARTOGRAPHER_SECURITY_RESULT?: {passed: number; total: number};
  SQL_CARTOGRAPHER_SECURITY_DETAIL?: Array<{name: string; pass: boolean; detail?: unknown}>;
  /* v2.4.0 ERD query-builder panel (src/ui/erd-query.ts), mounted on erd.html. */
  erdQueryPanelInit(options?: ErdQueryPanelOptions): void;
  erdQueryPanelInvalidate(): void;
  erdQueryPanelSetSchema(result: SchemaResult): void;
  erdQueryPanelState(): ErdQueryDecoration;
  erdQueryPanelDecorate(): void;
  erdQueryPanelTogglePick(entityId: string, column: string, on: boolean): void;
  erdQueryPanelTeachColumn(entityId: string, column: string): void;
  /* v1.8.0 opt-in workspace persistence globals (src/workspace.ts), exposed for
     the browser UI tests. */
  /* v2.2.0 ERD layout persistence (src/workspace.ts, opt-in only). */
  writeErdLayout(text: string): boolean;
  readErdLayout(): string | null;
  hasStoredErdLayout(): boolean;
  clearErdLayout(): void;
  /* v2.5.0 ERD query persistence (src/workspace.ts, opt-in only). */
  writeErdQuery(text: string): boolean;
  readErdQuery(): string | null;
  hasStoredErdQuery(): boolean;
  clearErdQuery(): void;
  clearWorkspace(): void;
  hasSavedWorkspace(): boolean;
  readWorkspace(): WorkspaceSnapshot | null;
  workspaceLastError(): string | null;
  writeWorkspace(snapshot: WorkspaceSnapshot): boolean;
  buildWorkspaceSnapshot(state: {
    files: WorkspaceFile[];
    options: Record<string, unknown>;
    activeObjectId: string | null;
    catalogue?: string | null;
  }): WorkspaceSnapshot;
}

declare var mermaid: Window['mermaid'];
