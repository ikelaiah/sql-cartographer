# ERD query builder

The query builder lives on `erd.html`. Toggle **Query builder**, tick columns
on the table cards, and a panel beside or below the diagram shows the SQL, the join plan, and
anything the declared DDL cannot connect. This document explains how the plan
is chosen, what is guaranteed, and what is deliberately out of scope. The
decision records are
[ADR-001](decisions/ADR-001-declared-evidence-query-builder.md),
[ADR-002](decisions/ADR-002-query-persistence.md), and
[ADR-003](decisions/ADR-003-aggregates-derive-group-by.md).

## Contents

- [The declared-evidence rule](#the-declared-evidence-rule)
- [How joins are chosen](#how-joins-are-chosen)
  - [Bridge tables](#bridge-tables)
  - [When two paths tie](#when-two-paths-tie)
- [Join direction and row policy](#join-direction-and-row-policy)
- [Join Detective](#join-detective)
- [Unjoinable picks](#unjoinable-picks)
- [Self joins](#self-joins)
- [SQL emission](#sql-emission)
- [Aggregates and grouping](#aggregates-and-grouping)
- [Saving, exporting, and restoring](#saving-exporting-and-restoring)
- [What it never does](#what-it-never-does)
- [Verification](#verification)

## The declared-evidence rule

Every join comes from a declared `PRIMARY KEY`, `UNIQUE`, or `FOREIGN KEY`
constraint parsed from the DDL. SQL Cartographer never infers a relationship from a
column name, a query body, or a convention like `*_id`. Two consequences:

- If the database has an implicit relationship that was never declared, the
  builder cannot see it. It says so and lets you teach the join.
- If two declared paths reach the same table, both are shown and you choose.

## How joins are chosen

The schema becomes an undirected graph: tables and views with declared columns
are nodes, declared foreign keys are edges. External (unresolved) targets and
objects without declared columns are not selectable; they are listed with the
reason in the picker notes.

Path cost prefers declared evidence over teaching:

| Edge | Weight | Meaning |
| --- | --- | --- |
| Exact foreign key | 1 | The target table is declared in this DDL |
| Name-matched foreign key | 3 | The target resolved by unique last name only; shown with a warning |
| Taught join | 5 | You supplied the condition; never used while a declared path exists |

The plan grows a join tree from the first picked table (the `FROM` table). At
each step the closest remaining picked table is attached along a shortest path;
tables on that path that you did not pick become **bridge tables** — they are
joined and tagged, but their columns are never selected. Because ties keep
declaration order, the same schema plus the same picks always produce the same
plan and SQL.

### Bridge tables

A bridge table is the price of reaching a picked table through declared
evidence. It is joined, tagged in the plan, and its columns are never selected.

```mermaid
flowchart LR
    subgraph picked["Picked columns"]
        C["customer<br/><i>Email</i>"]
        I["invoice<br/><i>Total</i>"]
    end
    OH["orderheader<br/><b>bridge table</b><br/>joined, never selected"]
    C -- "customer.customerid<br/>= orderheader.customerid" --> OH
    OH -- "orderheader.orderid<br/>= invoice.orderid" --> I
```

You asked for `customer.Email` and `invoice.Total`. Nothing declares
`customer` to `invoice` directly, so the plan routes through `orderheader`,
which you never picked. It appears in the `FROM`/`JOIN` list with a **bridge**
tag and contributes no columns to the `SELECT`.

### When two paths tie

When several shortest paths reach the same table, the plan lists them under
"Two declared paths reach …". The first declared constraint is used until you
pick another; the choice only changes which constraint is followed, never
invents an edge.

```mermaid
flowchart LR
    O["orderheader"]
    C["customer"]
    O -- "constraint A<br/>orderheader.customerid → customer.customerid<br/><b>used first</b>" --> C
    O -- "constraint B<br/>orderheader.altcustomerid → customer.customerid<br/><i>listed as an alternative</i>" --> C
```

Both edges are real declared foreign keys, so both are shown. Neither is
hidden, and choosing B produces a different, equally valid plan — it does not
create a relationship the DDL never declared.

## Join direction and row policy

Direction matters more than most builders admit. The policy is **preserve** by
default:

| Attachment | Default | Why |
| --- | --- | --- |
| Child → parent, required FK | `INNER JOIN` | Every child row has a parent; nothing is lost |
| Child → parent, nullable FK | `LEFT JOIN` | Some child rows have no parent; keep them as NULLs |
| Parent → child (any FK) | `LEFT JOIN` | Parents may have no children; keep them |

**Strict** mode uses `INNER JOIN` everywhere, and each join card has its own
INNER/LEFT switch. Every card also carries a sentence explaining the direction,
optionality, and whether the join can repeat rows. A one-to-many traversal adds
a plan warning; when it does, a tip offers `DISTINCT`.

## Join Detective

To try the check, load **Guided lessons → Understand a schema join** in ERD.
Open **Query builder**. Pick `Customer.CustomerId` first and then
`OrderHeader.OrderId`. Expand **Join Detective** below the SQL preview.
The first pick sets the base table. Its projected primary key identifies the
rows to check. Choose an expectation.

- **Exactly one for every key** warns if a base row may disappear or repeat.
- **At most one per key** allows missing rows and warns about repetition.

The default LEFT join keeps customers with no orders. Two orders can still
produce two rows for one customer. Switch the existing join selector to INNER
and customers with no orders can disappear. A unique key on the child join
column would limit matches to one without requiring a match.

Use **Show relationship**, **Show primary key** or **Show child key** to
select the supporting DDL. Press Escape in the editor to return. DDL edits
invalidate old evidence immediately. For large inputs, press Refresh.
The expectation stays out of saved queries, exports and generated SQL.

The check covers one or two independent child tables joined directly to
the same parent by exactly resolved LEFT or INNER joins. Project the
parent's single-column primary key.
Both join columns must explicitly declare `INT` or `INTEGER` and `NOT NULL`.
Sorting and comments are fine. Remove DISTINCT, aggregates and row limits to
check detail rows. Bridges, self joins, taught predicates, CROSS joins,
composite pairs and uncertain bindings receive an explanation instead.
The builder remains available for those plans.

The check assumes the declared constraints hold. It does not inspect data or
execute SQL. See [the accuracy limits](ACCURACY.md#join-detective).

For an existing query, choose **Review pasted SQL** in the builder
toolbar. The [school walkthrough](USER_GUIDE.md#review-a-pasted-join)
shows how to check one written join. Use **Check query** or Ctrl+Enter
(Cmd+Enter on macOS), then choose the expected rows per parent key.
Choose the dialect of the query and its DDL in the review dialog. This
choice is independent of the builder's output dialect. Switching profiles
clears the expectation, results and evidence while keeping the SQL.
**Show example** is available for eligible unfiltered joins. See the
[profile and example limits](ACCURACY.md#pasted-join-qualification).

For a single child filter, inspect **SQL · ON filter** or **SQL · WHERE
filter** and **DDL · Filter column**. ON determines which children match.
WHERE can remove a parent even after a LEFT JOIN. The review explains
missing keys and possible duplicates separately. Changing the expectation
updates the warnings and leaves the query intact.

For [grouped counts](USER_GUIDE.md#compare-counts-in-a-grouped-join),
the expectation applies to output groups. Inspect the grouping key,
each COUNT expression and the child column declaration to see why a
missing group differs from a count of zero.

For composite keys, select every parent key column and join every declared
pair with AND. For two independent children of a single-column parent,
inspect **First Join** and **Second Join** to trace the rows entering a
group. With one SUM, choose **Check for one contribution per** to check
the amount's source key independently of the group count. Changing the
SQL clears this choice. See the [payment example](USER_GUIDE.md#trace-repeated-payments).

The draft stays in this tab until cleared or the page closes. Editing
either source invalidates findings immediately. Refresh the diagram
after changing the DDL if analysis is paused. Returning to the builder
keeps its picks, generated SQL and saved query unchanged.

At narrow widths and high zoom, the builder docks below the diagram so that
the column checkboxes remain reachable. Dragging and resizing are available
when the builder floats.

### Try a synthetic example

In ERD, load **Guided lessons → When matching totals hide missing students**.
Open **Query builder** and pick `Student.id`, `Student.name`, `Student.fee`
and `Guardian.id`, in that order. Set the join to INNER. In **Join Detective**,
choose **Exactly one for every key** and **Show example**.

Select Alice to trace both matches. Select Bob to see why he is missing.
The three result rows still add up to 15,000. Only two students are
represented. Close the dialog and switch to LEFT. Bob now has a row with
a NULL guardian and the four fees add up to 20,000.

Use Tab and Enter to trace rows, **Smallest case** to inspect a smaller
failure when available, and Escape to close or cancel. The dialog uses
synthetic values and shows illustrative totals for selected integer
columns on the parent. It leaves your DDL, selections and SQL unchanged.

## Unjoinable picks

A pick the declared graph cannot connect to the `FROM` table becomes a problem
card, and the table gets a coral ring on the diagram. There are exactly three
resolutions, and none of them is silent:

1. **Teach the join.** Provide a column pair, type a predicate, or click two
   columns on the diagram. The plan and the SQL header label it
   `taught join — not declared`, and the explanation states that SQL Cartographer
   cannot verify it.
2. **CROSS JOIN.** Explicit opt-in for a cartesian product, labelled in the SQL
   with a row-count warning.
3. **Leave the columns out.** They are removed from the query, and the SQL
   header names them under `Not included` with the reason.

Unjoined picks are never dropped from the SQL without that header note, and a
cartesian product is never produced silently.

## Self joins

Two clicks on the same table in teaching mode create a self join. The table is
added twice: the primary alias and a `_2` alias (for example `customer` and
`customer_2`). The join card then lists your picked columns from that table and
lets you tick which ones read from the second copy. The SQL header documents
the alias as `second copy, self join: <columns>`. Only one self join per table
is applied; a second one is reported and ignored.

```mermaid
flowchart LR
    A["customer<br/>primary alias<br/><i>picked: Email</i>"]
    B["customer_2<br/>second copy, self join<br/><i>picked: Email</i>"]
    A -- "customer.managerid<br/>= customer_2.customerid" --> B
    A --- |each picked column is ticked<br/>for either copy, your choice| B
```

Self joins only apply to a table that already has a picked column. A self join
on an unpicked table is ignored with a warning.

## SQL emission

The generated SQL is dialect-quoted for T-SQL, PostgreSQL, DB2, and SQLite, and
is read-only: copy it and edit where you run it. Options:

- **Dialect** — identifier quoting only; the plan itself is dialect-neutral.
- **Distinct** — collapses duplicate rows, including duplication introduced by
  one-to-many joins.
- **Rows** — `TOP n` (T-SQL), `LIMIT n` (PostgreSQL, SQLite), or
  `FETCH FIRST n ROWS ONLY` (DB2).
- **Sorts** — the arrow on a picked-column chip cycles ascending, descending,
  and off. Only picked columns can be ordered.
- **Comments** — the provenance header: alias map, join constraints, options,
  warnings, and anything left out.

Aliases are derived from table names (`dbo.OrderHeader` → `orderheader`) with
deterministic `_2` suffixes on collision, and duplicate column names across
tables are aliased (`customer_email`, `appuser_email`). Syntax highlighting is
purely visual: the concatenated token text is byte-identical to the SQL, so
Copy always copies the raw statement.

## Aggregates and grouping

Each picked-column chip has a small selector: `—`, `COUNT`, `COUNT DISTINCT`,
`SUM`, `AVG`, `MIN`, `MAX`. Choosing one turns that column into an aggregate
expression; **every other picked column becomes the `GROUP BY` list, in pick
order**. If every pick is aggregated, `GROUP BY` is omitted and the query
returns one row.

```sql
SELECT
  customer.[Email],
  COUNT(orderheader.[OrderId]) AS count_orderheader_orderid
FROM [dbo].[Customer] AS customer
LEFT JOIN [dbo].[OrderHeader] AS orderheader
  ON customer.[CustomerId] = orderheader.[CustomerId]
GROUP BY customer.[Email];
```

- Aggregate expressions always get a deterministic alias
  (`count_orderheader_orderid`, `sum_orderline_quantity`).
- Sorting an aggregated column orders by the expression:
  `ORDER BY COUNT(orderheader.[OrderId]) DESC`.
- `DISTINCT` is redundant with `GROUP BY`: the toggle is disabled while an
  aggregate is set, and the provenance header says the clause was ignored.
- The header records both lists — `Grouped by: …` and `Aggregates: …` — so a
  copied statement explains itself.
- A plan tip warns that `SUM`/`AVG` over a one-to-many join can multiply
  unless the detail rows are pre-aggregated.

Limits, stated plainly: there is no `HAVING` clause, no window functions, and
no `COUNT(*)` — `COUNT(column)` ignores NULLs, so count a `NOT NULL` key for
row counts. `GROUP BY` covers picked columns only. See
[ADR-003](decisions/ADR-003-aggregates-derive-group-by.md).

## Saving, exporting, and restoring

Picks and options are session state by default. The **Query** menu keeps them
across reloads and moves them between machines, all locally:

- **Save to this browser** stores one query under `sql-cartographer.erd.query`.
  **Restore saved** brings it back; **Forget saved** removes it. Nothing is
  stored automatically, matching the ERD layout and workspace rules.
- **Export query file** writes a versioned JSON file. **Import query file**
  reads one back.
- **Download .sql** writes the statement as a file, respecting the Comments
  toggle. The name field (optional) drives both filenames; without it, the
  schema fingerprint is used.

The file format is small and stable:

```json
{
  "format": "sql-cartographer-erd-query",
  "version": 2,
  "fingerprint": "f971b08a",
  "name": "orders by customer",
  "selections": [{"entityId": "DBO.ORDERHEADER", "column": "OrderId"}],
  "manual": [], "cross": [], "excluded": [],
  "joinTypes": {}, "pathChoices": {},
  "options": {"dialect": "tsql", "comments": true, "distinct": false,
              "rowLimit": 0, "onlyUsed": false, "sorts": [],
              "aggregates": {}}
}
```

Version-1 files (written before aggregates existed) still load: the missing
field migrates to an empty map on read. Files from a newer version are rejected
with a diagnostic rather than guessed at.

Restoring is never blocked by drift. References that no longer exist — tables,
columns, taught joins, sorts, cross/excluded ids, path choices — are dropped
and counted, and a changed schema is named in the status line ("Restored
"orders by customer": 6 picks · dropped 2 stale entries · schema changed.").
Foreign formats, future versions, and malformed JSON are rejected with a
diagnostic instead. See
[ADR-002](decisions/ADR-002-query-persistence.md) for why the store is one
explicit slot per browser rather than an auto-saved library.

## What it never does

- No inferred joins, ever. Column names are not evidence.
- No silent cartesian products and no silent row caps.
- No execution, validation, or connection to a database.
- No multiple instances of the same table except the explicit self-join copy.
- The builder generates aggregates over picked columns only. It does not
  generate `HAVING`, window functions or `COUNT(*)`. The separate pasted
  review can explain grouped `COUNT(*)`.
- No automatic storage: a query is saved only when you choose Save, and only
  one saved query exists per browser. Layouts and queries are independent
  keys, so forgetting one never drops the other.

## Verification

The engine is covered by the golden query-builder suite in `tests/query.ts`
(join graph, pathfinding and alternatives, bridges, policies, taught and self
joins, disconnected selections, dialect quoting, options, highlighting
round-trip, determinism, a 1,000-table chain, and query-store round-trip,
rejection, pruning, fingerprint, and storage records). The interaction layer is
covered by `tests/erd-ui.html` (query mode, picking, teaching, self joins,
options, resize, Find, only-used filter, import, and browser save/restore). See
[DEVELOPMENT.md](DEVELOPMENT.md) for how to run both.
