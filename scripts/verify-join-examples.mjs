/* Test-only differential oracle. Only fixed synthetic schemas and example
   fixtures from this script reach SQLite. No application input is read. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createContext, runInContext } from "node:vm";

const engine = createContext({});
for (const name of ["tokenizer", "schema", "query", "query-store", "token-utils", "analysis/join-review", "analysis/join-example",
  "analysis/uses", "analysis/impact-names", "analysis/column-facts", "analysis/key-facts", "analysis/schema-diff", "analysis/join-select"]) {
  runInContext(readFileSync(new URL(`../dist/src/${name}.js`, import.meta.url), "utf8"), engine);
}
const parent = "CREATE TABLE P(id INTEGER NOT NULL PRIMARY KEY, name VARCHAR(40) NOT NULL, fee INTEGER NOT NULL);";
const options = { distinct: false, grouped: false, rowLimit: 0 };
let checked = 0;
function compare(kinds, unique, expectation) {
  const names = ["C", "D"].slice(0, kinds.length);
  const ddl = parent + names.map((name, i) =>
    `CREATE TABLE ${name}(id INTEGER NOT NULL PRIMARY KEY,pid INTEGER NOT NULL ${unique[i] ? "UNIQUE" : ""} REFERENCES P(id));`
  ).join("");
  const result = engine.parseSchema(ddl);
  const selections = [{entityId:"P",column:"id"}, {entityId:"P",column:"name"}, {entityId:"P",column:"fee"},
    ...names.map(entityId => ({entityId,column:"id"}))];
  const plan = engine.queryBuildPlan({ result, selections });
  assert.equal(plan.joins.length, kinds.length);
  plan.joins.forEach((join,i) => { join.joinType = kinds[i]; });
  const tokens = engine.schemaStatements(engine.tokenize(ddl));
  const search = engine.searchJoinExamples(result,plan,expectation,options,tokens);
  let step = search.next();
  while (!step.done) step = search.next();
  const model = step.value;
  const risk = unique.includes(false) || (expectation === "exactly" && kinds.includes("inner"));
  assert.equal(model.status,risk ? "found" : "exhausted",JSON.stringify([kinds,unique,expectation,model.message]));
  if (!risk) return;
  const sql = "SELECT P.id, P.name, P.fee, " + names.map(name => name+".id AS "+name+"_id").join(", ") +
    " FROM P " + names.map((name,i) => kinds[i].toUpperCase()+" JOIN "+name+" ON "+name+".pid=P.id").join(" ");
  for (const fixture of new Set([model.fixture,model.compact])) {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("PRAGMA foreign_keys=ON;");
      db.exec(ddl);
      for (const [i,table] of ["P",...names].entries()) {
        const insert = db.prepare("INSERT INTO "+table+" VALUES"+(i ? "(?,?)" : "(?,?,?)"));
        for (const row of fixture.inputs[i]) insert.run(...row);
      }
      const actual = db.prepare(sql).all().map(row => [row.id, row.name, row.fee,
        ...names.map(name => row[name+"_id"])]);
      const bag = rows => Array.from(rows, row => JSON.stringify(row)).sort();
      assert.deepEqual(bag(actual),bag(fixture.output));
      const counts = Array.from(fixture.inputs[0], p => actual.filter(row => row[0] === p[0]).length);
      assert.deepEqual(counts,Array.from(fixture.counts));
      assert(counts.some(n => expectation === "exactly" ? n !== 1 : n > 1));
      checked++;
    } finally {
      db.close();
    }
  }
}
for (const expectation of ["exactly","at-most"]) {
  for (const a of ["left","inner"]) for (const u of [false,true]) {
    compare([a],[u],expectation);
    for (const b of ["left","inner"]) for (const v of [false,true]) compare([a,b],[u,v],expectation);
  }
}
console.log(`SQLite verified ${checked} synthetic result bags across 40 join configurations.`);

// Fixed independent controls for the pasted school query. A repeated fee
// can exactly cancel a missing fee, so compare every row and key frequency.
for (const unique of [false, true]) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    db.exec("CREATE TABLE Student(StudentId INT NOT NULL PRIMARY KEY, Fee INT NOT NULL)");
    db.exec("CREATE TABLE Guardian(GuardianId INT NOT NULL PRIMARY KEY, StudentId INT NOT NULL " +
      (unique ? "UNIQUE " : "") + "REFERENCES Student(StudentId), ActiveFlag INT NOT NULL)");
    db.exec("INSERT INTO Student VALUES (1,5000),(2,5000),(3,5000)");
    db.exec("INSERT INTO Guardian VALUES (11,1,1),(13,3,0)");
    if (!unique) db.exec("INSERT INTO Guardian VALUES (12,1,0)");
    for (const left of [false, true]) {
      const rows = db.prepare("SELECT s.StudentId, s.Fee, g.GuardianId FROM main.Student AS s " +
        (left ? "LEFT" : "INNER") + " JOIN main.Guardian AS g ON g.StudentId = s.StudentId").all();
      const expected = [[1,5000,11],[3,5000,13]];
      if (!unique) expected.push([1,5000,12]);
      if (left) expected.push([2,5000,null]);
      assert.deepEqual(rows.map(r => [r.StudentId,r.Fee,r.GuardianId]).sort(),expected.sort());
      assert.deepEqual([1,2,3].map(id => rows.filter(r => r.StudentId === id).length),
        [unique ? 1 : 2, left ? 1 : 0, 1]);
      if (!left && !unique) assert.equal(rows.reduce((total,r) => total+r.Fee,0),15000);
    }
  } finally {
    db.close();
  }
}
console.log("SQLite verified all four school join and uniqueness controls.");

// Student 2 has no guardians. Student 3 has only an inactive guardian.
// Keep the child ID to distinguish a real row with a NULL field from
// a padded row. These cases never evaluate user-supplied statements.
const school = new DatabaseSync(":memory:");
try {
  school.exec("PRAGMA foreign_keys=ON");
  const ddl = "CREATE TABLE main.Student(StudentId INT NOT NULL PRIMARY KEY);" +
    "CREATE TABLE main.Guardian(GuardianId INT NOT NULL PRIMARY KEY, StudentId INT NOT NULL " +
    "REFERENCES main.Student(StudentId), ActiveFlag INT NOT NULL, Score INT NULL);";
  const schema = engine.parseSchema(ddl);
  // SQLite requires an unqualified reference within the same database.
  school.exec(ddl.replace("REFERENCES main.", "REFERENCES "));
  school.exec("INSERT INTO Student VALUES (1),(2),(3)");
  school.exec("INSERT INTO Guardian VALUES (11,1,1,NULL),(12,1,0,NULL),(13,3,0,9)");
  const cases = [
    ["LEFT", "", [[1,11],[1,12],[2,null],[3,13]]],
    ["LEFT", "AND g.ActiveFlag = 1", [[1,11],[2,null],[3,null]]],
    ["LEFT", "WHERE g.ActiveFlag = 1", [[1,11]]],
    ["LEFT", "WHERE g.GuardianId IS NULL", [[2,null]]],
    ["LEFT", "WHERE g.GuardianId IS NOT NULL", [[1,11],[1,12],[3,13]]],
    ["LEFT", "WHERE g.Score IS NULL", [[1,11],[1,12],[2,null]]],
    ["LEFT", "WHERE g.Score IS NOT NULL", [[3,13]]],
    ["LEFT", "AND g.Score IS NULL", [[1,11],[1,12],[2,null],[3,null]]],
    ["LEFT", "AND g.Score IS NOT NULL", [[1,null],[2,null],[3,13]]],
    ["LEFT", "AND g.GuardianId IS NULL", [[1,null],[2,null],[3,null]]],
    ["INNER", "WHERE g.GuardianId IS NULL", []],
    ["INNER", "AND g.ActiveFlag = 1", [[1,11]]],
    ["INNER", "WHERE g.ActiveFlag = 1", [[1,11]]],
    ["INNER", "WHERE g.Score IS NULL", [[1,11],[1,12]]],
  ];
  for (const [kind, filter, expected] of cases) {
    const sql = "SELECT s.StudentId, g.GuardianId FROM main.Student s " + kind +
      " JOIN main.Guardian g ON g.StudentId = s.StudentId " + filter;
    const rows = school.prepare(sql).all().map(row => [row.StudentId, row.GuardianId]);
    assert.deepEqual(rows.sort(), expected.sort(), sql);
    const review = engine.reviewPastedJoin(schema, sql, "exactly");
    assert.equal(review.findings.length, 2, review.message || sql);
    const [inclusion, repetition] = review.findings;
    const parents = new Set(rows.map(row => row[0]));
    if (!inclusion.warning) assert.equal(parents.size, 3, sql);
    if (inclusion.title === "No result rows") assert.equal(rows.length, 0, sql);
    if (repetition.state === "proven") assert.equal(parents.size, rows.length, sql);
    if (parents.size < rows.length) assert.equal(repetition.warning, true, sql);
  }
  console.log(`SQLite verified ${cases.length} filter placement and NULL controls.`);

  // Compare exact groups, including the distinction between no group
  // and a group whose child argument contributes zero non-NULL values.
  let grouped = 0;
  function checkGroups(kind, filter, column, expected) {
    const sql = `SELECT s.StudentId, COUNT(*) AS JoinedRows, COUNT(g.${column}) AS Valued
      FROM main.Student s ${kind} JOIN main.Guardian g ON g.StudentId = s.StudentId ${filter}
      GROUP BY s.StudentId`;
    const rows = school.prepare(sql).all().map(row => [row.StudentId, row.JoinedRows, row.Valued]);
    assert.deepEqual(rows.sort(), expected.sort(), sql);
    const review = engine.reviewPastedJoin(schema, sql, "exactly");
    assert.equal(review.findings.length, 4, review.message || sql);
    const [inclusion, repetition] = review.findings;
    const [star, argument] = review.bounds.counts;
    assert.equal(star.kind, "rows", sql);
    assert.equal(repetition.state, "proven", sql);
    assert.equal(new Set(rows.map(row => row[0])).size, rows.length, sql);
    if (!inclusion.warning) assert.equal(rows.length, school.prepare("SELECT * FROM Student").all().length, sql);
    if (inclusion.title === "No result rows") assert.equal(rows.length, 0, sql);
    for (const [, total, valued] of rows) {
      assert.ok(total >= 1 && valued <= total, sql);
      if (argument.kind === "null" || review.bounds.filter?.real === "none") assert.equal(valued, 0, sql);
      if (argument.kind === "non-null" && (kind === "INNER" || filter.startsWith("WHERE") && !review.bounds.filter.acceptsNull)) {
        assert.equal(valued, total, sql);
      }
    }
    grouped++;
  }
  checkGroups("LEFT", "", "GuardianId", [[1,2,2],[2,1,0],[3,1,1]]);
  checkGroups("INNER", "", "GuardianId", [[1,2,2],[3,1,1]]);
  checkGroups("LEFT", "AND g.ActiveFlag=1", "GuardianId", [[1,1,1],[2,1,0],[3,1,0]]);
  checkGroups("LEFT", "WHERE g.ActiveFlag=1", "GuardianId", [[1,1,1]]);
  checkGroups("LEFT", "WHERE g.GuardianId IS NULL", "GuardianId", [[2,1,0]]);
  checkGroups("INNER", "WHERE g.GuardianId IS NULL", "GuardianId", []);
  checkGroups("LEFT", "", "Score", [[1,2,0],[2,1,0],[3,1,1]]);
  checkGroups("INNER", "", "Score", [[1,2,0],[3,1,1]]);
  checkGroups("LEFT", "WHERE g.Score IS NULL", "Score", [[1,2,0],[2,1,0]]);
  checkGroups("LEFT", "AND g.Score IS NOT NULL", "Score", [[1,1,0],[2,1,0],[3,1,1]]);
  checkGroups("LEFT", "WHERE g.Score IS NOT NULL", "Score", [[3,1,1]]);
  school.exec("DELETE FROM Guardian");
  checkGroups("LEFT", "", "GuardianId", [[1,1,0],[2,1,0],[3,1,0]]);
  checkGroups("INNER", "", "GuardianId", []);
  school.exec("DELETE FROM Student");
  checkGroups("LEFT", "", "GuardianId", []);
  checkGroups("INNER", "", "GuardianId", []);
  console.log(`SQLite verified ${grouped} grouped count controls.`);
} finally {
  school.close();
}
