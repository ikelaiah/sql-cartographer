# SQL Cartographer user guide

SQL Cartographer is a local-first investigation aid for SQL control flow and object
dependencies. It accepts pasted SQL, a folder of SQL files, a catalogue, or an
SSRS/RDL report definition and renders an explorable diagram.

## Contents

- [First run](#first-run)
- [Your first five minutes](#your-first-five-minutes)
- [Reading the diagram](#reading-the-diagram)
  - [Node provenance](#node-provenance)
  - [Edge kind](#edge-kind)
  - [Selection and viewport](#selection-and-viewport)
  - [Traceability](#traceability)
- [Main workflows](#main-workflows)
  - [Guided lessons](#guided-lessons)
  - [Database review](#database-review)
  - [Diagnostics and analysis health](#diagnostics-and-analysis-health)
  - [ERD query builder](#erd-query-builder)
  - [Report and dataset review](#report-and-dataset-review)
  - [Catalogue-assisted resolution](#catalogue-assisted-resolution)
  - [Large inputs](#large-inputs)
  - [Workspace and filters](#workspace-and-filters)
- [Exports](#exports)
- [Troubleshooting](#troubleshooting)

## First run

1. Download the v4.1.0 runtime ZIP from the
   [GitHub release](https://github.com/ikelaiah/sql-cartographer/releases/tag/v4.1.0)
   and extract it.
2. Open `index.html` in a current Chromium, Firefox, or Edge browser. The
   runtime does not require a server or a database connection.
3. Paste SQL, choose **Auto** or a dialect, and select **Refresh**.
4. Choose **Object** and **Scope** to focus the diagram. Open **View settings**
   for **Direction** and **Detail**. Check the source and diagnostics before
   relying on a relationship.

For a repeatable local server, run `python -m http.server 8000` in the runtime
directory and open `http://127.0.0.1:8000/`.

Choose **Guided lessons** for a short task with inspection steps. **Load sample**
keeps the larger representative dialect examples for broader exploration.

### Move between source and diagram

On wide screens, drag the divider or focus it and press the left and right
arrow keys. Press Home to reset the split. When the panes stack, the editor
scrolls independently. **Go to diagram** opens the visual tab, even from
Mermaid. **Back to SQL** returns focus to the editor with the current
selection and scroll position.

On both pages **Find** starts the row below the diagram commands. In ERD,
open **Layout** for **Compact boxes**, direction and spacing.

### Choose a theme

Both pages follow the system appearance by default. Press the sun or moon
beside **Local only** to switch directly between light and dark. The arrow
opens **Theme options**, where a check mark identifies the current choice.
Choose **Use system theme** to follow system changes again. Tab reaches
both controls. Enter or Space activates them and Escape closes the options.

An explicit choice travels in the page address as `#theme=light` or
`#theme=dark`. Reloading or following the Flowchart and ERD links keeps
that choice, even in the extracted ZIP. Opening a fresh address without a
theme follows the system. The switch writes nothing to browser storage.

## Your first five minutes

A tour of one click each. No input to prepare.

1. **Choose a lesson.** Open `index.html`, choose **Guided lessons** →
   **Follow a decision**, and follow the three prompts. Use **Load sample** for
   the larger T-SQL procedure when you want a broad example.

2. **Read the health strip first.** Along the bottom: confidence, coverage,
   diagnostics, and cyclomatic complexity. Coverage is the percentage of body
   tokens the parser consumed — if it is not 100%, find out why before trusting
   the picture.

   ![The analysis view: source editor on the left, control-flow diagram on the right, health strip below](assets/flow-analysis.png)

3. **Switch scope.** The **Scope** control moves between **Internal logic**,
   **Query structure**, and **Object dependencies**. They answer different
   questions about the same input: what order can this run in, what does it
   read and write, and what does it call. The **View** control narrows further
   to control flow or query flow.

4. **Check a fact against the source.** Select a node to open its evidence
   inspector. Review its provenance and connections, then choose **Go to
   source** to select the exact characters. Inspecting a node does not replace
   the current input.

5. **Export.** **Copy Mermaid** gives the deterministic definition, **Save SVG**
   the rendered diagram, **Save draw.io** editable XML with provenance metadata.
   Switch to the **Mermaid** tab to see the definition before you copy it.

   ![The Mermaid tab showing the generated flowchart definition for the loaded sample](assets/flow-mermaid.png)

6. **Try the ERD.** Open `erd.html` and press **T-SQL sample**. Declared
   `PRIMARY KEY`, `UNIQUE`, and `FOREIGN KEY` constraints become entity cards
   with key badges, joined by orthogonally routed lines.

7. **Build a query.** Press **Query builder**, tick `Email` on `dbo.Customer`
   and `Quantity` on `dbo.OrderLine`. Nothing declares those two tables to each
   other, so the plan bridges through `dbo.OrderHeader` — joined and tagged,
   its own columns never selected. The window explains every join in plain
   language and warns that one-to-many joins can multiply rows.

   ![The query builder window showing a three-table plan with one bridge table and generated SELECT](assets/erd-query-builder.png)

That is the whole loop: load, read the health strip, switch scope, verify
against source, export. Everything else in this guide is a variation on it.

## Reading the diagram

Every shape and line in a SQL Cartographer diagram carries meaning. Two
vocabularies run through the whole product — the live UI, the Mermaid export,
and the draw.io export all speak them.

### Node provenance

| Shape | Provenance | Meaning |
| --- | --- | --- |
| Solid | `source` | Parsed from the SQL you supplied |
| Dashed | `external` | Referenced but not defined here; the full name is kept |
| Dotted | `synthetic` | Derived by SQL Cartographer (a loop head, an exit, a merge point); its origin is declared |

### Edge kind

An edge asserts exactly one thing and refuses to assert more. Its kind is
carried through every export — in the live UI as line style, in Mermaid as the
edge form and label, in draw.io as the edge style and provenance attribute.

| Kind | Where you see it | It asserts | It does not assert |
| --- | --- | --- | --- |
| `control` | control-flow scope | a statically modelled possible execution order | that every runtime path takes it |
| `exception` | control-flow scope, into a handler | transfer to a compatible statically modelled handler | every database runtime error outcome |
| `call` | a procedure, function, or `EXEC` step | a statically identified invocation | a dynamic statement name or prepared statement |
| `dependency` | query structure and object dependencies | a statically identified object read or reference | an unverified external identity |
| `data` | query structure and column flow | a unique, conservatively proven producer → consumer definition | flow across ambiguous branch or loop definitions |

### Selection and viewport

Flow diagrams open at a reading scale, with the default Mermaid labels kept at
12 CSS pixels or larger. Use **Fit overview** when you want the whole chart at
once. Select a node to inspect its evidence and centre its immediate modelled
neighbours; this highlights relationships already in the graph and does not
claim a runtime execution path. **Clear focus** restores the prior viewport.
The **Diagram key** lists the provenance and relationship kinds present in the
current view. A node click opens context only; **Go to source** and **Open
object** are explicit navigation actions.

Use Tab or Shift+Tab to move between steps. The canvas pans to reveal the
focused step without selecting it. Press Enter or Space to inspect it.

Both workspaces keep zoom controls below the drawing. Drag the flow canvas
or a diagram node to pan without selecting it. The **+** and **−** buttons
zoom around the centre. Hold Ctrl or Command while scrolling to zoom around
the pointer. **Fit overview** brings the complete chart back into view and
tracks pane size changes until you pan or zoom manually.

A worked example. This procedure is the input:

```sql
CREATE PROCEDURE dbo.Reconcile @BatchId int
AS
BEGIN
    BEGIN TRY
        UPDATE dbo.Ledger SET Posted = 1 WHERE BatchId = @BatchId;
        EXEC dbo.AuditReconcile @BatchId;
    END TRY
    BEGIN CATCH
        ROLLBACK;
    END CATCH
END
```

**Control flow** scope renders this. The shape of a node is its class, and
every class has a provenance:

```mermaid
flowchart TD
    n1(["dbo.Reconcile(@BatchId)"])
    n2>"BEGIN TRY"]
    n3[("UPDATE dbo.Ledger")]
    n4[["EXEC dbo.AuditReconcile"]]
    n5>"BEGIN CATCH"]
    n6["ROLLBACK"]
    n7(["End"])
    n1 --> n2
    n2 --> n3
    n3 --> n4
    n2 -.->|error| n5
    n5 --> n6
    n4 --> n7
    n6 --> n7
```

Read it against the two vocabularies:

- `n1`, `n2`, `n5`, `n7` are **synthetic** — SQL Cartographer derived them from
  the control structure. The procedure entry, the `try` and `catch` region
  heads, and the exit are not statements you wrote.
- `n3`, `n4`, `n6` are **source** — each maps back to the exact characters of
  the `UPDATE`, the `EXEC`, and the `ROLLBACK`.
- `n2 → n3` is a **control** edge: a statically modelled possible execution
  order. It does not claim every runtime path takes it.
- `n2 -.->|error| n5` is an **exception** edge: transfer to a compatible
  modelled handler. It does not claim every database error outcome.
- `n4 → n7` is a **call** edge: `dbo.AuditReconcile` is a statically identified
  invocation.

Nothing in this diagram claims that `dbo.Ledger` or `dbo.AuditReconcile` exists,
or what they contain. Their DDL is not in this input. Switch to **Query
structure** and those appear as **external** identities — referenced, not
defined here.

### Traceability

The exported Mermaid carries the same facts as a provenance comment, so a
copied diagram never loses where a shape came from. This is the real tail of
the export for the procedure above:

```text
%% sql-cartographer provenance
%% n1:start provenance=synthetic reason=diagram entry
%% n2:try provenance=synthetic reason=exception-protected region entry
%% n3:io provenance=source span=75-132
%% n4:call provenance=source span=142-174
%% n5:catch provenance=synthetic reason=exception handler entry
%% n6:tran provenance=source span=212-220
%% n7:start provenance=synthetic reason=diagram exit
```

Those spans are half-open character ranges into your input. Choose **Go to
source** in a node's inspector and the editor selects exactly those characters
— which is why the source panel, not the diagram, is the authority for review.

## Main workflows

### Guided lessons

The **Guided lessons** menu offers four short examples across the two pages:

- **Follow a decision** shows an IF/ELSE branch and its source.
- **Follow data between steps** separates possible control order from a
  resolved temporary-table dependency.
- **Read a query pipeline** follows two CTEs to the result.
- **Understand a schema join** uses declared foreign keys, then opens Query
  Builder to explain repeated rows and copy the generated SQL.

The first three are on `index.html`; the schema lesson is on `erd.html`. Each
lesson sets its dialect and view, then lists the evidence to inspect and a way
to copy the result. The existing **Load sample**, **T-SQL sample**, and **DB2
sample** buttons still load the longer examples. Any lesson or sample asks
before replacing a non-empty editor; **Keep my SQL** / **Keep my DDL** leaves
the input untouched. Nothing is saved automatically.

### Database review

Paste or import a procedure, function, trigger, view, or multi-object script.
Start with **Control flow** to inspect decisions, loops, transactions, exits,
cursor operations, and exception paths. Switch to **Query structure** to see
reads, writes, joins, CTEs, subqueries, and result sets. For a multi-object
script, **Object dependencies** shows calls and table relationships.

Select a flow step to read its provenance, evidence, and connection kinds. Use
**Go to source** to navigate to a reported span; choose **Open object** to
replace the current input with a known object. Dynamic SQL is deliberately
shown as an opaque step. Review the diagnostic summary and its source actions
before relying on a relationship in a change review.

### Diagnostics and analysis health

Both pages show findings in a concise summary with an expandable list. Each row
keeps its severity, stable code, document or region scope, message, and source
location when available. Common findings include a short next-step hint;
**Go to source** appears only when a source span exists. Messages from unknown
codes remain visible as written.

The analysis **Details** panel defines the health measures. Confidence combines
dialect certainty, per-region quality, and coverage. Coverage is the share of
body tokens consumed by the parser. Construct coverage shows detected,
resolved, and opaque constructs. These values describe parser evidence and do
not guarantee semantic correctness; verify important findings against the
input and target database.

### Review a pasted join

Load these declarations in ERD and choose
**Refresh**.

```sql
CREATE TABLE dbo.Student (
  StudentId INT NOT NULL PRIMARY KEY,
  Fee INT NOT NULL
);
CREATE TABLE dbo.Guardian (
  GuardianId INT NOT NULL PRIMARY KEY,
  StudentId INT NOT NULL,
  ActiveFlag INT NOT NULL,
  FOREIGN KEY (StudentId) REFERENCES dbo.Student(StudentId)
);
```

Open **Query builder → Review pasted SQL**. No column picks are needed.
Leave **Dialect** set to **T-SQL** for this example. PostgreSQL, DB2 and
SQLite are also available. Match the profile to both the query and the
table declarations. For SQLite use `main.Student` and `main.Guardian`
in CREATE TABLE and FROM or JOIN, with `REFERENCES Student(StudentId)`.
Paste this query and choose **Check query**.

```sql
SELECT s.StudentId, s.Fee, g.GuardianId
FROM dbo.Student AS s
INNER JOIN dbo.Guardian AS g
  ON g.StudentId = s.StudentId;
```

Choose **Exactly one for every key**. A student with no guardian can
disappear. A student with two guardians can appear twice. The row count
could look right even if both happen. Open **SQL · ON equality** and
**DDL · Foreign key** to inspect the matching columns. Press Escape to
return to the evidence button.

Choose **Show example**. The worked example has three input students and
three joined rows. Only two student IDs remain. Select student 1 to trace
two matching guardians, then student 2 to see the missing result. Switch
to **Smallest case** to inspect a smaller instance. **SQL · ON equality**
and **DDL · Foreign key** return to the original source. No SQL runs.

Try adding ` WHERE g.ActiveFlag = 1 OR g.ActiveFlag = 0` before the
semicolon. Editing clears the previous example immediately. **Check query**
stops at OR. Remove the condition to continue. Even a supported single
filter disables the simulation because it would change the input rows.

Replace INNER with LEFT and check again. Every student is now included,
but repetition remains possible. **At most one per key** allows missing
students and still warns about repetition.

Try each addition separately before the semicolon in the LEFT query.
Imagine student 1 has an active guardian and an inactive guardian,
student 2 has none, and student 3 has one inactive guardian.

| Addition | Student IDs in this example | Why |
|---|---|---|
| None | 1, 1, 2, 3 | Both guardians of student 1 match. |
| `AND g.ActiveFlag = 1` in ON | 1, 2, 3 | Students 2 and 3 have no qualifying match, so each gets one row with NULL child values. |
| `WHERE g.ActiveFlag = 1` | 1 | WHERE rejects the NULL row for student 2 and the inactive match for student 3. No replacement row appears. |
| `WHERE g.GuardianId IS NULL` | 2 | Every real guardian has a non-null ID. Only unmatched students remain. |
| `WHERE g.GuardianId IS NOT NULL` | 1, 1, 3 | Only real matches remain. They can still repeat. |

Choose **SQL · WHERE filter** or **SQL · ON filter** to see the condition
and **DDL · Filter column** to check nullability. If the tested column
allows NULL, a real guardian can also pass IS NULL. Two active guardians
could repeat student 1 even with the active flag filter. The review checks
the [supported subset](ACCURACY.md#pasted-join-review) against declarations
without inspecting data.

### Compare counts in a grouped join

Keep the school declarations above and check this query with **Exactly
one for every key**.

```sql
SELECT s.StudentId, COUNT(*) AS JoinedRows,
       COUNT(g.GuardianId) AS Guardians
FROM dbo.Student AS s
LEFT JOIN dbo.Guardian AS g
  ON g.StudentId = s.StudentId
GROUP BY s.StudentId;
```

Each student who reaches GROUP BY has one output row. The two counts
describe the rows that entered that group. Using the same example data
as above gives these values.

| StudentId | JoinedRows | Guardians |
|---|---:|---:|
| 1 | 2 | 2 |
| 2 | 1 | 0 |
| 3 | 1 | 1 |

Student 2 has one NULL-filled row. COUNT(*) counts that row and
COUNT(g.GuardianId) skips its NULL. Switch to INNER JOIN and student 2
has no group, so there is no count to display. Counting a nullable
attribute can give zero even when real guardians matched.

Try `AND g.ActiveFlag = 1` in ON. Student 3 now has counts of 1 and 0.
Move that test to WHERE and the entire group disappears. Use **SQL · Group
key**, **SQL · COUNT(*)**, **SQL · COUNT(g.GuardianId)** and **DDL · COUNT
column** to inspect the source. The numbers above are worked examples.
Join Detective explains the rules without reading records.

### Trace repeated payments

Add this table to the student and guardian declarations above and refresh
the ERD.

```sql
CREATE TABLE dbo.Payment (
  PaymentId INT NOT NULL PRIMARY KEY,
  StudentId INT NOT NULL,
  Amount INT NOT NULL,
  FOREIGN KEY (StudentId) REFERENCES dbo.Student(StudentId)
);
```

In **Review pasted SQL**, check this query.

```sql
SELECT s.StudentId, SUM(p.Amount) AS Paid
FROM dbo.Student s
LEFT JOIN dbo.Guardian g ON g.StudentId = s.StudentId
LEFT JOIN dbo.Payment p ON p.StudentId = s.StudentId
GROUP BY s.StudentId;
```

Choose **Exactly one for every key**. GROUP BY returns one row per
student. Now check **Check for one contribution per dbo.Payment.PaymentId**.
For a student with two guardians and three payments, the joins produce six
input rows. Each payment appears twice. Payments of 20, 30 and 50 sum to
200 instead of 100. Inspect both JOIN links, the SUM and the contribution
key. Two equal payments can be separate transactions, so deduplicating
amounts could discard a real payment.

Replace `p.Amount` with `s.Fee` and recheck. The source key changes to
`dbo.Student.StudentId`. A fee of 5,000 appears six times and sums to
30,000. For a student with no payments, the original LEFT query returns
NULL for Paid. An INNER JOIN to Payment removes that student's group.

If two schools both have student 7 and the declared student key is
`(SchoolId, StudentId)`, try a single ungrouped join with both columns
selected. Joining on StudentId alone could cross school boundaries. The
review shows the missing school pair and links to the declared foreign key.

### Compare tables, columns, keys and indexes

Open ERD and paste this Before snapshot.

```sql
CREATE TABLE dbo.Student (Id INT PRIMARY KEY, Name VARCHAR(100) NULL, Fee INT);
CREATE TABLE archive.Student (Id INT PRIMARY KEY, Fee INT);
```

Choose **Compare schemas** beside Refresh. If drawing is paused, refresh
first. Choose one dialect for both snapshots. Paste this After snapshot or
use **Import DDL** to load a UTF-8 file into After.

```sql
CREATE TABLE dbo.Student (Id INT PRIMARY KEY, Name VARCHAR(50) NOT NULL, Tuition INT);
```

Confirm that both snapshots cover the same logical database scope. Check
each column-list box only if every supplied table on that side lists all
its columns. Leave the table inventory fields blank and choose **Compare**.

- Under dbo.Student, Fee is removed and Tuition is added. With an incomplete
  After column list, Fee would be **Only in Before**. A rename is only one
  possible explanation.
- Name is one modified column with two changes. Filter by Name and select
  the row. Select **Length** or **Nullability** to highlight the corresponding
  declarations. The source and the review totals stay unchanged by filtering.
  No row data is inspected.
- archive.Student is **Only in Before**. If you know After includes every
  table in archive, enter `archive` in **Complete table inventories in After**
  and compare again. That confirms one table removal. Its columns appear in
  the evidence and contribute nothing to column totals. For multiple complete
  inventories, enter comma-separated schema names such as `dbo, archive`.

Press Escape to return to the row, then Escape again to close. **Discard**
clears After. Closing keeps the draft in this tab. Editing either snapshot
or changing dialect requires fresh confirmation. The diagram, query and DDL
stay unchanged. See [comparison limits](ACCURACY.md#schema-comparison).

#### Review a possible rename

With both column lists confirmed in the example above, expand **Review
renames**. Choose `dbo.Student.Fee` under **Before**, then select
`dbo.Student.Tuition`. Check the two declarations. The review still counts
one removal and one addition until you choose **Confirm rename**.

- **Confirm rename** replaces those two rows with one confirmed rename.
  If Tuition also changed to BIGINT, the same row shows the type change.
- **Reject pair** hides that candidate and leaves the counts alone. Try
  adding `Charge INT` beside Tuition in After to see competing candidates.
  **Manual choice** lets you inspect a pair with no matching clues.
- **Undo last decision** reverses the last confirmation, rejection or
  removal. **Remove pairing** lets you undo a specific confirmed pair.

For a table rename, confirm the complete table inventory for the same
schema on both sides. Pair the tables first to review their columns.
Removing a table pairing clears the column decisions that depend on it.
Undo restores them together.

Decisions apply only to this comparison. Editing either snapshot, changing
scope, coverage or dialect, or closing the dialog clears the decisions.
The After draft can stay in the tab. No DDL or saved query is rewritten.

#### Investigate a selected change

Open a verified table or column removal, a rename you confirmed, or
a supported T-SQL length, nullability, numeric or key change. PostgreSQL
also supports a reduction in an explicit `VARCHAR(n)` limit.
Choose **Investigate impact**. For example, after confirming a rename
from `Fee` to `Tuition`, paste `SELECT Fee FROM dbo.Student` and choose
**Check impact**. Inspect the original reference to `Fee`. The target,
operation, name and dialect come from the comparison and stay locked.
Expand **Excluded differences** to see what this check leaves out.

To review a smaller limit, compare `Email VARCHAR(100) NULL` with
`Email VARCHAR(50) NULL` on the same T-SQL table. Select the modified
column and choose **Investigate impact**. Use the **Before** and **After**
buttons to inspect the original length tokens. Values requiring 51–100
bytes could exceed the new limit. The tool has no access to stored rows.

Choose **Check impact** with empty inputs to save a declaration-only
assessment. Consumer coverage remains unknown. Then try
`UPDATE dbo.Student SET Email = @Email WHERE StudentId = @Id`.
Check again and open the write target. Verify the sizes of incoming
values separately. A filter on Email can depend on the column without
passing its value to the output.

For PostgreSQL, choose **PostgreSQL** and compare
`CREATE TABLE shipping."Parcel" (id INT, "Label" VARCHAR(80));`
with the same declaration using `VARCHAR(32)`. The warning covers 33–80
characters. Paste `SELECT "Label" FROM shipping."Parcel";` to see the
matching reader. Omitting the quotes changes which name is requested.
The evidence buttons and exports include the unit for the selected profile.

Db2 needs more information about string units. Ordinary SQLite tables
do not enforce the declared width. Both profiles keep the difference
visible and explain why a width investigation is unavailable.

To review a required field, change only `Email VARCHAR(100) NULL` to
`Email VARCHAR(100) NOT NULL`. Select **Investigate impact** and try
these statements against a table with StudentId and Email.

```sql
INSERT INTO dbo.Student (StudentId) VALUES (1);
UPDATE dbo.Student SET Email = NULL WHERE StudentId = 2;
UPDATE dbo.Student SET Email = @NewEmail WHERE StudentId = 3;
```

Check the omitted field against its declared default. The second write
supplies NULL explicitly, even if a default exists. The last value is
unknown. Open a value or column button to inspect the exact evidence.
Check existing rows independently before requiring a value.

Reverse the snapshots to explore making Email optional. Compare
`SELECT COUNT(Email) FROM dbo.Student` with `SELECT COUNT(*) FROM dbo.Student`.
The first expression ignores NULL inputs. The second counts rows and
does not refer to Email. Review any outer join separately because a
missing match can also produce NULL.

To review numeric capacity, compare `Amount DECIMAL(10,2)` with
`Amount DECIMAL(10,4)` on the same T-SQL table. Select **Investigate
impact**. The precision stays at ten, but the whole part shrinks from
eight digits to six as the fractional part grows from two digits to
four. Open **Before** and **After** to inspect the complete type tokens.

Try `DECIMAL(9,1)` as the new type instead. The whole part still fits
eight digits, but the fractional part loses one. Check writers for
rounding and downstream outputs for their expected precision. For
`INT` to `SMALLINT`, compare both signed limits. The review does not
read data or execute a migration.

To check a key change, start with the following T-SQL in ERD.

```sql
CREATE TABLE dbo.Parent (Id INT NOT NULL PRIMARY KEY);
CREATE TABLE dbo.Child (
  Pid INT NOT NULL,
  CONSTRAINT FK_Child FOREIGN KEY (Pid) REFERENCES dbo.Parent(Id),
  CONSTRAINT UQ_Pid UNIQUE (Pid)
);
```

In **Compare schemas**, remove the last constraint and the comma before
it from After. Confirm the same database scope and both complete key and
index lists. Compare, select the removed UQ_Pid row and choose
**Investigate impact**. Paste this consumer and choose **Check impact**.

```sql
SELECT p.Id FROM dbo.Parent p LEFT JOIN dbo.Child c ON c.Pid = p.Id;
```

The original key limited each parent to one matching child. Removing it
leaves that upper bound unproven. The foreign key still requires a parent
for each child. Use **ON equality** to inspect the predicate. No data
was read, so this finding cannot tell you whether duplicates exist.

Try again with `CREATE UNIQUE INDEX IX_Pid ON dbo.Child (Pid);` in
both snapshots. **After support** opens the surviving declaration.
To check an action change instead, keep both constraints and add
`ON DELETE CASCADE` after `REFERENCES dbo.Parent(Id)` in After.
The relationship evidence survives even though the declared action changes.

Choose **Back to comparison** to return to the selected row with the
filter and decisions intact. The latest completed check adds a summary
for that change only. Starting another check replaces it. A cancelled
or edited check leaves no summary. Save detailed impact evidence from
the impact window before returning.

Use **Download JSON** or **Download Markdown** for the full comparison.
The filter and 40-item pages only affect what you see on screen. Check
the coverage warning and review object names before sharing. Both
downloads omit the original DDL, consumer SQL, report XML and default
literals. Files include the comparison revision and the selected impact
summary when available.

#### Review a composite foreign key

Try this Before snapshot in **Compare schemas** with T-SQL selected.

```sql
CREATE TABLE dbo.Student (
  SchoolId INT, Id INT,
  PRIMARY KEY (SchoolId, Id), UNIQUE (Id, SchoolId)
);
CREATE TABLE dbo.Fee (
  SchoolId INT, StudentId INT,
  CONSTRAINT FK_Student FOREIGN KEY (SchoolId, StudentId)
    REFERENCES dbo.Student (SchoolId, Id)
);
```

Copy it into After. Change only the REFERENCES clause to
`REFERENCES dbo.Student (Id, SchoolId) ON DELETE CASCADE`. Confirm the
shared scope and compare. Filter by `FK_Student` and open the modified
foreign key. SchoolId now references Id and StudentId references SchoolId.
The two column pairs and the new delete action belong to **one** modified
key. The highlighted clauses come from the original text on each side.

Check **All keys and indexes listed** separately for each snapshot if you
know its declarations are complete. This allows the review to count a
missing declaration as an addition or removal. Otherwise the row stays
unverified. Table inventories and column lists have their own controls.

Changing only the constraint name produces **Name only**. A filtered index
such as `CREATE INDEX IX_Fee ON dbo.Fee (StudentId) WHERE StudentId > 0;`
stays unverified. Select it to see the unsupported clause.

### Investigate a column or table drop

In ERD, load a schema-qualified table such as
`CREATE TABLE dbo.Student (Id INT, Fee INT);`. Close Query builder if open.
Select the table card, choose `Fee` in its inspector and select
**Investigate impact**. The investigation keeps its own SQL inputs in
this tab. The DDL and builder selections stay unchanged.

Paste the following consumer SQL or choose **Add SQL files**. Check that
all inputs use the same database as the DDL and select **Check impact**.

```sql
SELECT s.Fee, s.[Fee] AS Tuition FROM dbo.Student AS s;
SELECT Id FROM dbo.Student WHERE Fee > 0;
SELECT COUNT(*) FROM dbo.Student;
UPDATE dbo.Student SET Fee = Fee + @increase WHERE Id = @id;
SELECT * FROM dbo.Student;
EXEC(@sql);
```

**Show uses** groups repeated references under one statement. Select a
role and location to inspect the highlighted token. Press Escape to return.
**Drop column** previews where unchanged statements would lose a binding.
The filter uses Fee without projecting it. The UPDATE both writes and reads
Fee. The wildcard warns that the result shape may change. COUNT(*) reads
the table without naming Fee. The dynamic statement stays unknown.

Switch **Target** to **Whole table** and select **Drop table** if needed.
The same inputs now include COUNT(*) and all five direct statements.
Declared foreign keys appear separately, with local and referenced columns
paired in declaration order. Select the FK location to inspect the DDL.
You can review these constraints even without attaching consumer SQL.
No SQL runs and no cascade is assumed.

Expand **Catalogue** to paste or import object metadata in the existing
text or JSON format. For example, `dbo.Student TABLE dbo.Pupil` explicitly
maps the synonym `dbo.Pupil` to the declared table. Rerun with
`SELECT Fee FROM dbo.Pupil` to see the evidence. Removing the catalogue
invalidates the result. A suffix, conflicting entry or case mismatch
cannot establish the same binding.

Use a single-database DDL snapshot without drops or renames. Select the
matching dialect and separate statements with semicolons. T-SQL also
accepts a standalone GO. Review the [dialect coverage](ACCURACY.md#manual-rename-and-dialect-coverage)
before interpreting the results. Zero established uses cannot guarantee
that a drop is safe.

Use **Remove** for an individual file, **Retry** after a read error, or
**Clear inputs** to discard the investigation's SQL, reports and catalogue. Returning to the
diagram keeps the inputs available in this tab. Edits invalidate results.

### Preview a manual rename

Select `dbo.Student.Fee` in ERD and open **Investigate impact**.
Choose **Rename column**, enter `Tuition`, then select **Confirm this name**.
Paste this SQL and choose **Check impact**.

```sql
SELECT s.Fee FROM dbo.Student AS s;
SELECT s.Tuition FROM dbo.Student AS s;
SELECT * FROM dbo.Student;
```

The first reference loses its binding. The second becomes newly bound
and does not count as a previous use. The wildcard still reads the table,
but an output name may change. **Original declaration** opens the DDL.
Select a role and location to see the unchanged consumer text.

For a table rename, choose **Whole table**, then **Rename table**.
Enter only the new table name, such as `Learner`. The schema stays fixed.
Editing the name or changing the target or dialect requires confirmation
again. **Cancel rename** clears the proposal and returns to **Show uses**.
Confirmation authorizes a local comparison only. No SQL runs or changes.

**Retained** means the same binding remains available in the model.
**Retargeted** indicates a different declaration. **Newly ambiguous**
means another source now matches the reference. **Untested references**
identify gaps. To review an updated view, supply its revised definition
separately in place of the old one. An explicit `Tuition AS Amount` can
preserve `Amount` for readers of the view.

### Trace a column to a report

With the same Student table and Fee selected, clear the inputs and paste
the following SQL. You can also add the batches as separate files in any order.

```sql
CREATE VIEW dbo.vFees AS SELECT Id, Fee AS Amount FROM dbo.Student;
GO
CREATE PROC dbo.SetFee @amount INT, @id INT AS
BEGIN
  UPDATE dbo.Student SET Fee = @amount WHERE Id = @id;
END;
GO
SELECT Amount FROM dbo.vFees;
EXEC(@sql);
```

Choose **Add RDL** to include a local report. For this example, use a report
named Fees with an embedded SQL Server data source and a FeeList dataset
whose text command is `SELECT Amount FROM dbo.vFees`. Check **Same database
as the DDL** for that file only if its commands run against this database.
The investigation does not connect to the data source.

Select **Drop column** and **Check impact**. The view and procedure are
the two direct consumers. The standalone SELECT, FeeList dataset and Fees
report are three downstream consumers. The dynamic EXEC stays unknown.
Without the report, only the standalone SELECT appears downstream.

Expand **Trace path** on the report. Open **Projection** and **Output**
to compare Fee with Amount. The dataset locations show decoded SQL.
**Command XML** opens the original element, including any XML escapes or
CDATA. **Contains dataset** shows the owning dataset declaration.
Escape returns to the expanded path. Removing a definition clears the
results so you can check the remaining inputs again.

### Review and export the assessment

In **List**, search for `Fees report` and select **Show in graph**.
Follow the path from `dbo.Student.Fee` through `dbo.vFees` and the
FeeList dataset to the report. Select an earlier step to explore another
consumer. **Previous** and **Next** page through groups of 12. A cycle
links back to a step already on the path. The graph shows dependencies
in the direction of use. It cannot establish a safe deployment order.

Use Tab and Enter to follow links or open source evidence. **List**
restores the search. Clear it to see all groups, including unknowns.
The status counts direct references separately from downstream consumers.
The export counts references across every link, including alternate
predecessors and foreign key endpoints.

Open **Export assessment** and choose **Save JSON** or **Save Markdown**.
Both save the whole check, including results outside the search or page.
The school example with the report has five findings and one unknown,
so the assessment is marked incomplete. Editing an input, changing the
proposal or cancelling a run clears the assessment until you check again.
Review names and locations before sharing a file.

### ERD query builder

Drag empty ERD canvas to pan freely, including right and down from the default
view. Drag a table card to move that table within the layout. **Fit** recentres
the whole schema, or the selected table and its declared neighbours.

On `erd.html`, choose **Query builder** to pick columns directly on the table
cards. Use Tab to reach a checkbox and Space to change its selection.
The builder opens beside the diagram when there is room and below it
otherwise. Collapse it to give the diagram more space without losing picks.

On wide screens, choose **Float** to move the builder by its header or
resize it with the corner grip. Arrow keys also work on the grip. Choose
**Dock** to return to the shared layout. The floating panel stays within
the diagram pane. If narrowing the pane hides the resize grip, keyboard
focus moves from the grip to the collapse button. The builder includes
these controls.

- **Dialect**, **Distinct**, a row cap, and **Comments** for the provenance
  header. The SQL is marked up with syntax colours and **Copy SQL** copies the
  exact text.
- **Join plan** cards for each join the declared foreign keys imply, with an
  INNER/LEFT switch and a sentence explaining direction, optionality, and row
  multiplication. Bridge tables are tagged; hovering a join card highlights
  the exact edge and both endpoint cards.
- **Problems** for tables no declared path reaches. SQL Cartographer never silently
  cross-joins: teach the join with the column pair (or a typed predicate),
  opt into a CROSS JOIN, or leave the table's columns out. The SQL header lists
  anything left out.
- **Teach join** (toolbar or a problem card) defines a join by clicking two
  columns on the diagram. Clicking two columns of the same table creates a
  self join with a second alias; tick which picked columns should read from
  that second copy.

Picked-column chips at the top of the window cycle through ascending and
descending sorts (the arrow button), reveal the table on the diagram, and
remove the pick. Each chip also has an aggregate selector — **COUNT**,
**COUNT DISTINCT**, **SUM**, **AVG**, **MIN**, **MAX** — and every remaining
picked column becomes the `GROUP BY` list. **Only used tables** narrows the
canvas to the query's tables plus any that need a resolution. Query mode dims
edges outside the plan, suspends compact boxes, and hides the selection
inspector while you build. Press **Q** to toggle query mode from the keyboard,
and Escape to cancel teaching.

The **Query** menu keeps the work. **Save to this browser** / **Restore saved**
/ **Forget saved** store one query locally, and nothing is stored until you
choose Save. **Export query file** and **Import query file** move a versioned
JSON file, and **Download .sql** writes the statement as a file. Restoring
prunes references that no longer exist and reports what it dropped; a changed
schema never blocks a restore.

Full semantics — join policy, taught and self joins, SQL options, and what the
builder never does — are in [Query builder](QUERY_BUILDER.md).

### Report and dataset review

Open **Data Sources → Reports**, paste or import an `.rdl`/`.xml` report, and choose **Apply
report**. Embedded dataset queries are analysed; shared and unresolved datasets
remain explicit with diagnostics. Choose a dataset to inspect its SQL. The
**Report dependencies** scope shows the report → dataset → object → column
chain.

```mermaid
flowchart LR
    R["report<br/>MonthlySales.rdl"] --> D1["embedded dataset<br/>main"]
    R --> D2["shared dataset<br/>regionLookup"]
    R --> D3["unresolved dataset<br/><i>diagnostic kept</i>"]
    D1 --> O1["dbo.SalesByMonth<br/>external"]
    D1 --> O2["dbo.OrderLine<br/>external"]
    D2 --> O3["dbo.Region<br/>external"]
    O1 --> C1["columns<br/>month · revenue"]
    O2 --> C2["columns<br/>qty · unitprice"]
    O3 --> C3["columns<br/>regionid · name"]
```

Only the embedded dataset contributes analysed SQL. The shared dataset is
analysed as its own object; the unresolved one stays visible with a diagnostic
rather than being guessed at.

### Catalogue-assisted resolution

Open **Data Sources → Catalogue** and paste JSON or the supported line format, then choose
**Apply catalogue**. Exact full-name matches and explicit synonyms can verify
object identity. Partial, conflicting, or ambiguous matches remain external
and receive a diagnostic rather than being silently guessed.

### Large inputs

The Flowchart and ERD source editors highlight SQL as you type. The
colors follow your selected theme. At 100,000 characters and above, the
editors show plain text and pause automatic re-analysis to keep typing
responsive. Select **Refresh** to analyse the full text. Source text
and coverage are preserved.

### Workspace and filters

Workspace save is opt-in. **Save to this browser** stores the current files,
options, catalogue, and report in local browser storage. **Export workspace
file** creates a portable JSON snapshot; **Import workspace file** restores it.
Dependency filters change presentation only and do not rewrite analysis counts.
Older supported workspaces migrate deterministically. A workspace from a newer
SQL Cartographer schema is not imported or changed; upgrade SQL Cartographer to open it.

## Exports

- **Copy Mermaid** copies the current diagram definition. When exploring
  a neighbourhood, use **Copy full Mermaid** for the full filtered graph.
- **Save SVG** saves the rendered diagram, including only the visible neighbourhood.
- **Save draw.io** saves the full graph within the active dependency filters
  as editable XML with source and provenance metadata.
- **Copy narration prompt** creates a text prompt describing the diagram.

Treat exported diagrams as review artifacts. Keep the source SQL with them and
record the SQL Cartographer version used.

## Troubleshooting

- If automatic dialect detection is uncertain, select the dialect manually and
  inspect the `dialect_ambiguous` diagnostic.
- If coverage is incomplete, review the unresolved span before accepting any
  conclusion.
- If a diagram is unexpectedly sparse, check for dynamic SQL, unsupported
  vendor syntax, or a missing catalogue/report input.
- If an import fails, use the diagnostics and the minimal anonymised fixture
  when reporting the issue; do not attach confidential SQL.

See [Accuracy](ACCURACY.md), [Security](SECURITY.md), and [Development](DEVELOPMENT.md)
for the limits and verification contract.



