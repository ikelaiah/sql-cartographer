# Accuracy and analysis contract

SQL Cartographer v3.2.2 is the current release target. It is a deterministic
heuristic analyser, not a database compiler, and does not execute SQL. Diagrams
are investigation aids: verify material findings against the source and the
target database.

## What is measured

- **Attribution:** source tokens are classified as consumed, intentionally
  ignored, or unresolved.
- **Coverage:** the percentage of body tokens consumed by the parser.
- **Statement regions:** source spans used to connect diagnostics and diagram
  nodes back to the input.
- **Confidence:** a versioned headline derived from dialect certainty,
  token-weighted region quality, and coverage.
- **Diagnostics:** uncertainty is reported as document- or region-scoped
  errors, warnings, and informational annotations.

The v1.6 confidence formula remains the current policy. Region quality scores
resolved, approximate, opaque, and error regions as 1.00, 0.75, 0.40, and
0.15 respectively; the headline is dialect certainty × region quality ×
`(0.6 + 0.4 × coverage)`. A high coverage number cannot turn opaque dynamic
SQL into a resolved dependency.

## Conservative semantics

- Dynamic SQL is an explicit opaque node. Its generated reads and writes are
  not invented.
- Ambiguous column bindings stay ambiguous.
- Catalogue resolution requires an exact full-name match or an explicit
  synonym. Partial and conflicting matches stay external with diagnostics.
- Shared or unresolved report datasets remain visible rather than being
  guessed.
- Query-builder joins follow declared foreign-key evidence only. Tables the
  declared graph cannot reach are reported with explicit resolutions (taught
  join, opt-in `CROSS JOIN`, or exclusion); a cartesian product is never
  silent, and the SQL header names any picked columns left out.
- Taught joins and self-join aliases are labelled as not declared in the plan
  and in the generated SQL; SQL Cartographer states that it cannot verify them.
- Unsupported or malformed regions are retained as source spans and reported.

## Schema comparison

In the development build, supply two snapshots of the same database scope
with schema-qualified CREATE TABLE statements separated by semicolons.
Select one shared identifier profile. These are conservative subsets.

| Profile | Ordinary names | Delimited names | Other supported declarations |
|---|---|---|---|
| T-SQL | Exact spelling | Brackets, including doubled closing brackets | Standalone GO, VARCHAR/NVARCHAR/VARBINARY(MAX), IDENTITY |
| PostgreSQL | Lowercase fold | Double quotes preserve case | GENERATED ALWAYS or BY DEFAULT AS IDENTITY, generated expression flags |
| DB2 | Uppercase fold | Double quotes preserve case | GENERATED ALWAYS or BY DEFAULT AS IDENTITY, generated expression flags |
| SQLite | Lowercase fold | Double quotes also fold | Generated expression flags including STORED and VIRTUAL |

Use simple ASCII names and double embedded double quotes in delimited
names. The profile does not model server collations or validate type
availability. Embedded dots, conflicting names after folding, duplicate
declarations, unsupported constraints and other object kinds can block a
comparison or leave a gap. A view replacing a table is unverified.
Migration scripts and unreadable statement boundaries block comparison.

A table removal requires a complete After inventory for its schema.
A column removal requires a matched table and a complete After column
list. Additions need the corresponding Before confirmation. Completeness
is supplied by the reviewer. The tool cannot detect missing input files.
Whole-table changes count once. Matched column names include modified
columns. An unverified attribute can coexist with verified differences.

- Type compares declared names, including INT, INTEGER, BIGINT, SMALLINT,
  DATE, TIME, TIMESTAMP, REAL, FLOAT, BIT, BOOLEAN, TEXT, character and
  binary types, DECIMAL and NUMERIC. Length, precision and scale are
  compared as written in the declared type's units. No conversion between
  bytes and characters, alias resolution or implicit sizing is attempted.
- Explicit NULL, explicit NOT NULL and omission differ. Inline primary
  keys are shown separately, with the non-null implication identified for
  T-SQL and PostgreSQL. Key changes have separate counts.
- Defaults compare simple literal spelling, including strings, numbers
  and NULL. Opaque expressions leave a gap. Identity and generation checks
  cover flags only. Seeds, sequence state and expression equivalence
  are outside scope.
- Order compares ranks among retained names. An insertion can shift the
  displayed position without changing that rank. Position never identifies
  a column.

### Rename decisions

Only a reviewer can confirm a table or column rename. A candidate must
already be an unmatched removal and addition with reliable identities.
Tables require the same schema and complete inventories for that schema.
Columns require a matched or explicitly paired table and complete column
lists. Each endpoint can participate in one pair. Case conflicts, swaps,
cross-schema moves and reuse of retained names are outside scope.

Shared column names, declared types, key roles and nearby positions are
clues. They cannot establish intent. The review offers other eligible
pairs for manual selection. Suggestions and rejections do not affect totals.

Confirmation aligns the names for comparison, including column ranks,
key tuples and incoming foreign-key references. Both original declarations
remain available. Changed attributes or referential actions still count
independently. A confirmed rename can therefore also be a modified column.
Decisions are temporary and are never saved to a workspace or query file.

Impact checks bind one verified removal, confirmed rename, supported
length reduction, explicit nullability change, numeric change or key edit to the
original Before declaration. They assume unchanged consumers.
Other differences, including type edits concurrent
with a rename, are excluded. Table or column additions and uncertain identities
cannot start a check. The combined After state is outside the assessment.

### Extended impact by dialect

The matrix covers a single selected edit in **Compare schemas**.
Each cell has a positive or refusal fixture. A refusal preserves the
comparison and withholds the extended impact assessment. Existing
drop and rename checks have their own scope below.

| Profile | VARCHAR reduction | Explicit NULL change | DECIMAL precision and scale | Signed integer range | Key guarantees |
|---|---|---|---|---|---|
| T-SQL | 1–8,000 bytes | Both directions | Explicit dimensions | SMALLINT, INT, INTEGER, BIGINT | One isolated key edit |
| PostgreSQL | 1–10,485,760 characters | Unassessed | Unassessed | Unassessed | Unassessed |
| Db2 | Units unresolved | Unassessed | Unassessed | Unassessed | Unassessed |
| SQLite | No enforced width inferred | Unassessed | Unassessed | Unassessed | Unassessed |

Both lengths must be explicit on the same unrenamed column and table.
The supported form is `VARCHAR(n)` with no other column edits, generated
values or identity. MAX, omitted lengths, type conversions and increases
are outside this check.

- [SQL Server](https://learn.microsoft.com/en-us/sql/t-sql/data-types/char-and-varchar-transact-sql) measures the limit in bytes. A character can require multiple bytes.
- [PostgreSQL](https://www.postgresql.org/docs/current/datatype-character.html) measures characters. Excess spaces and explicit casts can affect truncation. The check compares declarations and does not count characters in supplied values. Quoted case must match. Procedure, catalogue and RDL assumptions remain specific to T-SQL.
- [Db2 string units](https://www.ibm.com/docs/en/db2/11.5.x?topic=parameters-string-units-default-string-units) can depend on database settings. This profile has no confirmed edition or units. Explicit unit clauses are outside the declaration reader.
- [Ordinary SQLite tables](https://www.sqlite.org/datatype3.html#affinity_name_examples) ignore the parenthesized size. A smaller declaration alone gives no evidence of an enforced limit. Independent CHECK constraints and STRICT tables are outside this rule.

The parcel fixtures check exact bindings, mapped outputs, predicate-only
dependencies, embedded report paths, unrelated tables and redacted exports.
These are static browser tests. `node scripts/verify-impact.mjs` separately
checks two over-length synthetic labels in an in-memory SQLite database.
The join verifier covers separate synthetic joins. Neither script executes
user SQL or verifies SQL Server, PostgreSQL or Db2 behavior on a live server.

The declaration warning is independent of consumer counts. A writer
may supply an oversized value. The analysis cannot predict actual
truncation, rejection or stored data. Only plain projected columns
carry an exact output mapping. A dependent report or filter alone
does not establish such a mapping or a broken reference.

For T-SQL nullability, both declarations must explicitly say NULL or
NOT NULL. Only that attribute may change on the matched column. The
check excludes renamed targets, declared key columns, generated values,
identity, TIMESTAMP and unverified attributes. Key evidence covers only
the supplied declarations. Omitted nullability is never inferred.

- For a single named INSERT with one matching VALUES tuple, the review
  distinguishes an omitted column, DEFAULT, explicit NULL, a literal and
  an unknown input. A simple UPDATE can expose an explicit assignment.
  A non-null literal default can apply to omission or DEFAULT. It does
  not replace an explicit NULL. Conversion and stored rows are untested.
  Positional writes have no assumed mapping. See
  [SQL Server INSERT](https://learn.microsoft.com/en-us/sql/t-sql/statements/insert-transact-sql).
- The binder highlights simple IS NULL and IS NOT NULL tests, equality
  join operands and direct COUNT(column) arguments. COUNT(*) alone
  supplies no column evidence. Outer joins can introduce NULL on an
  unmatched side independently of a stored column's declaration. This
  possibility follows plain named view outputs. No change in actual
  row counts or truth of a compound predicate is inferred.

### Numeric capacity

One T-SQL numeric check covers the changed type, precision and scale
together on a matched column. Both sides need an unambiguous declaration
without a rename, identity, generation or other changes to that column.

- [DECIMAL and NUMERIC](https://learn.microsoft.com/en-us/sql/t-sql/data-types/decimal-and-numeric-transact-sql)
  require explicit precision (1–38) and scale (0 through precision).
  Whole digits equal precision minus scale. A smaller whole part can
  overflow. A smaller fractional part can require rounding, which can
  carry into the whole part even if whole-digit capacity is unchanged.
- [Signed integer ranges](https://learn.microsoft.com/en-us/sql/t-sql/data-types/int-bigint-smallint-and-tinyint-transact-sql)
  cover SMALLINT, INT or INTEGER, and BIGINT. The assessment stores
  both endpoints as decimal strings to preserve exact 64-bit limits.
- Widening can expose a consumer that still expects the earlier limits.
  Equivalent spellings alone, approximate types, omitted dimensions and
  conversions between families cannot start this investigation.

The review follows supported writers, comparisons and mapped outputs.
It does not infer implicit casts, calculate expression types, inspect
stored data or predict a particular conversion result.

Comparison JSON and Markdown identify the snapshot side and
revision. Ranges count UTF-16 code units from zero and exclude the end.
Coverage is partial if an inventory, column list or key list is incomplete
or a gap remains. Consumer unknowns are reported separately. A complete
schema comparison cannot establish complete consumer coverage.

### Declared keys and relationships

Within matched tables the review reads inline and table-level PRIMARY KEY,
UNIQUE and FOREIGN KEY declarations directly from each snapshot. It also
reads standalone CREATE INDEX and CREATE UNIQUE INDEX statements. A missing
key needs a complete key and index list on the side where it is absent.
Keys belonging to an unmatched table do not contribute to these counts.

- Matching starts with the same kind and exact name, then checks ordered
  definitions. A single structural match can isolate a name-only edit.
  Repeated anonymous definitions retain their multiplicity. Ambiguous
  matches and conflicting names remain unverified. Tuple order is a
  declaration difference and cannot establish a change in data uniqueness.
- References need a qualified, declared target. Omitted target columns use
  its primary key. Explicit columns need a supported primary key, unique
  constraint or unconditional unique index in the supplied order. Missing
  columns, mismatched lengths and unresolved targets leave gaps.
- The review compares explicit ON UPDATE and ON DELETE actions. It reads
  supported DEFERRABLE and INITIALLY clauses for PostgreSQL and SQLite
  foreign keys, and for PostgreSQL primary and unique constraints.
  Unsupported options leave gaps. A declared action alone cannot predict
  which rows would be affected.
- Simple indexes preserve uniqueness and the ordered column list with
  ASC or DESC direction (ASC if omitted). Use a schema-qualified owner,
  or qualify the SQLite index itself. Predicates, expressions, INCLUDE
  columns and unsupported options leave gaps. A unique index remains a
  separate declaration kind from a UNIQUE constraint.

### Investigating one key change

T-SQL investigations require both key and index lists to be confirmed.
Isolate one addition, removal or edit on an unchanged table with exact
columns. Name-only edits, ordinary indexes, ambiguous repetitions and
other simultaneous edits to the same table cannot start this check.

- For a [primary or foreign key](https://learn.microsoft.com/en-us/sql/relational-databases/tables/primary-and-foreign-key-constraints)
  or [unique constraint](https://learn.microsoft.com/en-us/sql/relational-databases/tables/unique-constraints-and-check-constraints),
  evidence describes the supplied declarations assuming enforcement.
  A supported unique index, primary key or unique constraint contained
  in the equality columns still caps matches. A permutation alone does
  not remove the bound. A key requiring additional columns cannot prove it.
- Foreign keys require exact, ordered local and referenced pairs. Predicate
  order can vary. An action edit alone does not remove the pair evidence.
  Incoming references cover only supplied tables. Unresolved target keys
  require separate review. No cascades or actual row counts are inferred.
- One direct, unfiltered INNER or LEFT equality join between distinct tables
  can be rechecked using the Join Detective reader. Use schema-qualified
  tables, explicit aliases and INT or INTEGER NOT NULL on both sides.
  The upper bound names the table with at most one match. A required
  match names the referenced table, which can be the opposite endpoint.
  The FK does not guarantee a child row per parent. These checks exclude
  NULL-extended rows and do not predict the final result count.
- Nullable or unspecified columns, partial pairs, changed join partners
  and unsupported join shapes withhold the proof. Table-level references
  and downstream paths alone establish no dependence on a particular key.
  The builder, saved queries and supplied SQL remain unchanged.

An unchanged result covers only checked declarations. No SQL is run.
The review cannot independently establish rename intent, conversion
safety, actual data loss or the effect on consumers.

## Direct impact

The ERD investigation tests direct references against the supplied DDL.
It assumes unchanged SQL and a single database. It cannot predict whether
a server will accept a change or when a dependent statement will execute.

- Supported T-SQL reads include explicit projections, simple expressions,
  aliased joins and self-joins, WHERE, GROUP BY, HAVING and ORDER BY.
  A filter or join does not establish output lineage. Ambiguous names,
  ordering aliases and ordinals can leave gaps alongside known references.
- Direct writes include single-table UPDATE assignments and their inputs,
  INSERT with a named column list and simple VALUES, and DELETE with an
  optional filter. A simple procedure body containing straight-line statements
  can be checked statement by statement. There is no propagation from one
  write to another. Wildcards and positional inserts are shape warnings
  for a column drop, without an assumed mapping to individual values.
- Foreign key evidence describes declared endpoint pairs. Incomplete
  tuples, uncertain targets and unsupported actions stay unresolved.
  An object catalogue may corroborate a table or give it an explicit
  synonym. The DDL remains authoritative for the columns.
- Nested queries, complex procedure bodies, dynamic
  SQL and unsupported syntax need independent review. This check assumes
  syntactically valid input and does not validate the whole statement.

### Manual rename and dialect coverage

The investigation accepts a single new name in the same namespace.
It compares each supported occurrence against the supplied declarations
and a temporary lookup with that name changed. SQL, explicit aliases and
catalogue targets remain fixed. The preview does not infer a rename or
simulate database-specific rewrites, object IDs or cascading changes.

| Profile | Drop column / table | Rename column / table | Identifier comparison | Additional inputs |
|---|---|---|---|---|
| [T-SQL](https://learn.microsoft.com/en-us/sql/relational-databases/databases/database-identifiers) | Both | Both | Exact spelling, brackets with doubled closing brackets | Procedures, catalogue, declared FKs and embedded SQL Server reports |
| [PostgreSQL](https://www.postgresql.org/docs/current/sql-syntax-lexical.html) | Both | Both | Lowercase ordinary names, preserve double-quoted case | SQL and named views |
| [DB2](https://www.ibm.com/docs/en/db2/12.1.x?topic=elements-identifiers) | Both | Both | Uppercase ordinary names, preserve double-quoted case | SQL and named views |
| [SQLite](https://www.sqlite.org/lang_keywords.html) | Both | Both | ASCII case-insensitive, ordinary or double-quoted names | SQL and named views |

All four profiles cover schema-qualified tables, named projections,
simple reads and writes, and explicit named view outputs. The non-T-SQL
profiles use ASCII names, accept doubled double quotes, and require
semicolon-separated statements. They exclude GO, T-SQL assignment
aliases and procedure calls. Qualify double-quoted SQLite columns with
a table or alias to avoid [string literal ambiguity](https://www.sqlite.org/quirks.html).
Choose the database profile explicitly. Server configuration and search
paths are never inferred.

Proposed names use a conservative ASCII subset with a 63-character limit
for PostgreSQL and 128 for the other profiles. Delimit reserved words.
Embedded dots, case-only changes, unsupported delimiters and collisions
are rejected. The ERD can collapse objects that differ only by case.
Resolve conflicting declarations first. The checks do not reproduce
every server version's keyword list, collation or identifier limits.

### Downstream impact

Supply schema-qualified CREATE VIEW definitions with distinct named
projections. The investigation indexes the definitions before binding
readers. A plain column projection can carry its name or an alias into
the next view. Filters, joins and computed expressions can expose a view
to a change without establishing a value mapping. An exact EXEC of a
supplied procedure can expose its caller to an availability problem.
Triggers, ambiguous routines, temporary scopes and dynamic calls remain
outside this analysis.

A consumer with several paths counts once, with direct uses taking
precedence. The trace follows a shortest path and retains alternate
predecessors and cycle links. A downstream result means the reader
depends on an affected definition. Its own binding may remain valid.

Each RDL file needs explicit confirmation of the database scope. The
supported dataset has one literal SELECT, one embedded data source with
provider `SQL`, and a known command location. Shared definitions, unknown
providers, expressions and stored procedure commands remain unresolved.
Command locations use the trimmed, decoded text. XML evidence selects
the enclosing element separately. Report containment establishes no
failure of a specific field, expression or visual.

### Assessment scope and privacy

The `sql-cartographer-impact` and `sql-cartographer-comparison` exports
use version 2 for assessments that include `narrow`, `nullability`, `numeric` or `key`.
Key assessments include declaration and supporting ranges on each side.
Eligible impact findings include the equality ranges and both directions of evidence.
Uses, drops and renames retain version 1. The narrowing record includes the
checked Length, Before and After token ranges, limits and units, revision,
excluded change IDs, warning and consumer coverage. The nullability
record provides the two explicit clauses and a default category. Numeric
assessments identify all checked attributes, the complete type ranges in
both snapshots and the two decimal capacities or signed integer limits.
Evidence identifies the expression and its range without copying input
values. An impact export
with no supplied consumers is incomplete even with zero recorded gaps.
Checked coverage applies only to the supplied sources.

JSON format `sql-cartographer-impact` and Markdown describe the
same local check. A complete assessment means the supplied inputs have
no recorded gaps. It makes no claim about missing files or runtime
behavior. Findings count distinct consumers or declared keys. Each path
ID identifies one incoming link, including links back into a cycle.
Alternate counts describe other incoming links, without enumerating every
possible route. Unknowns remain separate from established links.

Locations use zero-based UTF-16 offsets with exclusive ends. Source
`-1` is DDL, `0` is pasted SQL, and positive IDs correspond to files in
the investigation. Decoded command ranges and original XML ranges use
separate coordinates. Exports omit raw statements, XML, filenames, catalogue
payloads, connection details and free-form diagnostics. Names outside the
conservative export character set or containing sensitive keywords are
replaced by `(omitted)`. Ordinary identifiers and offsets may still
identify business objects. Review the file before sharing it.

## Join Detective

The [builder review](QUERY_BUILDER.md#join-detective) compares a selected
expectation with the effective join plan. **Proven** applies only to a
structural implication under the supplied keys. **Possible** describes a
risk, never observed missing or duplicate records. **Unresolved** identifies
missing or ambiguous evidence. **Unsupported** marks a boundary of the
check. These labels are independent of parser confidence.

For one parent with m matches, INNER returns m rows and LEFT returns
max(1, m). Only a declared single-column key on the matching child column
establishes the upper bound here. A filtered or expression index cannot
establish unconditional uniqueness. When key coverage is uncertain, the
review can still explain LEFT preservation while withholding the repetition
bound. The shared integer subset does not model live enforcement, migration
history, session settings or dialect-specific conversions.

For two independent children, multiply their per-parent row counts after
LEFT padding. Two matches in one child and three in the other produce six
rows for that parent. A chain through another table is outside this rule.

**Show example** uses a deterministic, local simulation. It checks up to
three rows per table and 24 columns per table, with at most 516 match
patterns for two children. It accepts simple unquoted CREATE TABLE
declarations, INT or INTEGER, TEXT and short VARCHAR declarations,
single-column keys and simple unconditional unique indexes. Each child
must have just the reviewed foreign key and the parent must have none.
Values are synthetic and non-null in the inputs. An unmatched LEFT join
adds NULLs only in the output. CHECK, triggers, defaults, generated values
and other unmodelled declarations block examples, even if the structural
review can still give a bound.

The simulator compares rows with duplicates retained, ignoring order.
It checks generated key values and references before evaluating joins.
The smaller case minimises total input rows for the chosen failure within
the search bounds. Exhaustion and cancellation prove nothing about the
query. The dialect label identifies the selected builder or pasted-query
profile. The simulation runs without a connection to a database.

An omitted target column list can use the referenced primary key. An
unreadable or incomplete pairing between declared tables is diagnosed and
excluded from automatic join planning. Explicit CROSS JOIN remains opt-in.

### Pasted join review

The pasted review accepts one SELECT with explicit alias-qualified
columns and a fully projected parent primary key. Use different schema-qualified
tables with distinct aliases and one or two direct JOIN, INNER JOIN, LEFT JOIN
or LEFT OUTER JOIN clauses. Every equality must match a pair of columns in
one declared foreign key to that parent key. All join columns must explicitly declare
INT or INTEGER and NOT NULL. Supply schema-qualified CREATE TABLE statements
separated by semicolons. Use the same [identifier profile](#pasted-join-qualification)
for the declarations and the query.

For a composite key, use a single unfiltered, ungrouped join. Pair order
and operand direction can change. Mixed foreign keys, missing components,
swapped columns and duplicate terms cannot establish a bound. A child key
contained in the joined columns caps matches. A key requiring an extra
column does not.

On one single-column join, one child condition may accompany the equality with AND in ON, in either
order, or appear alone in WHERE. Compare a non-null INT or INTEGER column
with a signed decimal integer in the INT range using `=`, `<>`, `!=`, `<`,
`<=`, `>` or `>=`. IS NULL and IS NOT NULL also accept ordinary nullable
columns with a known declaration. ON filters matches before LEFT fills
missing child values with NULL. WHERE keeps only rows for which the
condition is true, including any real matches that pass IS NULL.

An impossible test on real children leaves at most one padded row per
parent for LEFT and no rows for INNER. A condition fixing a single value
can complete a declared unique key together with the join equality.
Only the T-SQL profile uses uniqueness to cap identical NULL combinations.
SQLite does not apply the 32-bit INT boundary proofs or infer NOT NULL
from a primary key alone. The checks assume integer data in integer columns.

Grouped review requires the selected single-column parent primary key as the
only GROUP BY column and the only unaggregated projection. For one child,
the count review accepts COUNT(*), COUNT of
one declared child column, or both. Simple aggregate labels with or without
AS are supported. Child arguments require known nullability. The review
describes the rows entering each group and the contribution of NULL values.
An absent group has no count. The one-row bound applies to the grouped
output even if several rows enter a group. These are structural statements
assuming successful execution. Runtime errors such as COUNT overflow are
outside the review.

Two independent child joins require a single-column parent key, distinct
tables, no filters and no child-to-child conditions. Each unmatched LEFT
branch supplies one row before multiplication. An unmatched INNER branch
removes the group. Examples illustrate possible counts assuming declared
keys hold. They do not estimate the number of stored rows.

One SUM may use a parent or child column with one or two unfiltered joins.
The amount and its source table's single-column primary key must explicitly
declare INT or INTEGER and NOT NULL. The contribution check follows the
source key even when different source rows have equal amounts. A surviving
group with only padded amounts yields NULL. A missing group has no result.
SUM with COUNT, computed measures, DISTINCT, AVG and runtime overflow checks
are outside this review.

This check does not search for an alternative join path. An ambiguous name,
missing key or name-only diagram match cannot establish the written pair.
Uncertain uniqueness can leave the match bound unknown even when LEFT
preservation is established. Parent filters, OR, extra conditions or joins, wildcards,
other expressions, nonaggregate aliases, sorting, other grouping forms,
HAVING, global aggregates, windows, DISTINCT, limits, subqueries
and additional statements prevent a result. The review checks the supported
structure against supplied declarations without running the SQL.

### Pasted join qualification

The profile applies to both sources. T-SQL is the default. Ambiguous names,
case collisions and delimiters outside the listed subset stop binding.
Use semicolons across profiles. Standalone GO is specific to T-SQL.

| Rule | T-SQL | PostgreSQL | DB2 | SQLite |
|---|---|---|---|---|
| Bare names | Exact spelling | Lowercase | Uppercase | Case insensitive, ASCII |
| Delimited names | Brackets, exact | Double quotes, exact | Double quotes, exact | Double quotes, ASCII fold |
| FK target | Qualified | Qualified | Qualified | Unqualified in main |
| Direct inclusion and repetition | Enabled | Enabled | Enabled | Enabled |
| Child filter and NULL tests | Enabled | Enabled | Enabled | Enabled |
| Parent grouping and COUNT | Enabled | Enabled | Enabled | Enabled |
| Composite pairs | Enabled | Enabled | Enabled | Enabled |
| Independent siblings | Enabled | Enabled | Enabled | Enabled |
| SUM contributions | Enabled | Enabled | Enabled | Enabled |
| Examples for plain direct and sibling joins | Enabled | Enabled | Enabled | Enabled |
| Filtered, grouped or composite examples | Unsupported | Unsupported | Unsupported | Unsupported |
| Native engine verification | Unverified | Unverified | Unverified | Fixed cases only |

SQLite requires every table in the snapshot and query to be explicitly in
`main`. The review resolves an unqualified REFERENCES target within that
namespace. This rule applies only to pasted review. Schema Comparison and
the diagram retain their existing resolution rules.

Examples require the simple declarations described above and at most
24 projected columns. The simulator preserves written projection order,
duplicates, join type and the bound key pairs. It never removes a filter
or grouping clause. Other profile results are static checks under the
listed assumptions. SQLite comparisons cover shared semantics only.

The [rail holdout](../scripts/join-qualification.mjs) has 21 supported
statements and seven deliberate refusals per profile. These hand-labelled
cases use a separate schema family from the school walkthrough. The same
cases are replayed across profiles. Each row below reports **per-profile**
results, identical across all four. A positive means the corresponding
warning is expected with exactly one row per parent and one contribution
per source key for SUM.

| Warning | N | TP | TN | FP | FN | Abstentions | Coverage | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Missing parent | 21 | 10 | 11 | 0 | 0 | 0 | 100% | 100% | 100% |
| Repeated parent | 21 | 8 | 13 | 0 | 0 | 0 | 100% | 100% | 100% |
| Repeated amount | 4 | 2 | 2 | 0 | 0 | 0 | 100% | 100% | 100% |

Coverage is classified cases divided by supported cases. Recall includes
abstentions on positives as misses. All seven unsupported cases per profile
stopped without findings. The small corpus measures these warning decisions
only. It cannot estimate general SQL accuracy. Separate SQLite checks compare
96 synthetic result bags, including compact examples and per-key frequencies.
See [timing and limitations](BENCHMARKS.md#pasted-join-review).

Open v4 decisions include broader native dialect validation, faithful
filtered and aggregate simulation, and whether large explicit checks need
background processing. Cross joins and general join trees remain outside
this review.

## Fixture evidence

The v3.2.2 release snapshot is [metrics-v3.2.2.json](metrics-v3.2.2.json). It covers
the historical golden and fuzz corpus, browser interaction, parity, layout,
workspace, catalogue, column, column-flow, report, and report-graph suites.
The v1.14 scale suite exercises 100 KB and 500 KB inputs, 100-object estates,
graphs of 100/250/500 nodes, and 25 report datasets. The realistic corpus has
one anonymised fixture per supported dialect: T-SQL, DB2 SQL PL, PL/pgSQL, and
SQLite. The CI gate requires the deterministic suites and all tracked metric
rates to pass.

These are regression and invariant measures, not a claim of compiler-grade
semantic completeness. v2 adds 15 cross-dialect adversarial cases with 56
required and forbidden semantic assertions; the published
`dialectAdversarialSemanticAssertionRate` is `1.0`. This is stronger evidence
than attribution alone, but it is still not a universal SQL-correctness oracle.
Read the final [v2 accuracy contract](V2_ACCURACY_CONTRACT.md).



