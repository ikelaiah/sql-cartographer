/* Test-only differential oracle. Only fixed synthetic schemas and example
   fixtures from this script reach SQLite. No application input is read. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createContext, runInContext } from "node:vm";
import { qualifyJoins } from "./join-qualification.mjs";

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

  const campus = "CREATE TABLE main.Pupil(SchoolId INT NOT NULL, PupilId INT NOT NULL, PRIMARY KEY(SchoolId,PupilId));" +
    "CREATE TABLE main.Contact(Id INT NOT NULL PRIMARY KEY, School INT NOT NULL, Pupil INT NOT NULL," +
    "FOREIGN KEY(School,Pupil) REFERENCES main.Pupil(SchoolId,PupilId));";
  school.exec(campus.replace("REFERENCES main.", "REFERENCES "));
  school.exec("INSERT INTO Pupil VALUES(1,7),(2,7); INSERT INTO Contact VALUES(11,1,7),(22,2,7)");
  const partial = "SELECT p.SchoolId, p.PupilId, c.Id FROM main.Pupil p LEFT JOIN main.Contact c ON p.PupilId=c.Pupil";
  const complete = partial + " AND c.School=p.SchoolId";
  const pairs = sql => school.prepare(sql).all().map(row => [row.SchoolId,row.Id]).sort();
  assert.deepEqual(pairs(complete), [[1,11],[2,22]]);
  assert.deepEqual(pairs(partial), [[1,11],[1,22],[2,11],[2,22]]);
  const campusSchema = engine.parseSchema(campus);
  assert.equal(engine.reviewPastedJoin(campusSchema, complete, "exactly").findings.length, 2);
  assert.equal(engine.reviewPastedJoin(campusSchema, partial, "exactly").findings.length, 0);
  console.log("SQLite verified complete and partial school keys.");

  const ledgerDDL = "CREATE TABLE main.Account(Id INT NOT NULL PRIMARY KEY, Fee INT NOT NULL);" +
    "CREATE TABLE main.Guard(Id INT NOT NULL PRIMARY KEY, Aid INT NOT NULL REFERENCES main.Account(Id));" +
    "CREATE TABLE main.Payment(Id INT NOT NULL PRIMARY KEY, Aid INT NOT NULL REFERENCES main.Account(Id), Amount INT NOT NULL);";
  school.exec(ledgerDDL.replaceAll("REFERENCES main.", "REFERENCES "));
  school.exec("INSERT INTO Account VALUES(1,5000),(2,5000),(3,5000),(4,5000);" +
    "INSERT INTO Guard VALUES(11,1),(12,1),(13,2);" +
    "INSERT INTO Payment VALUES(21,1,20),(22,1,30),(23,1,50),(24,3,40),(25,3,40)");
  const ledger = engine.parseSchema(ledgerDDL);
  const branches = (a,b) => ` FROM main.Account s ${a} JOIN main.Guard g ON g.Aid=s.Id ${b} JOIN main.Payment p ON p.Aid=s.Id`;
  for (const [a,b,expected] of [
    ["LEFT","LEFT",[6,1,2,1]], ["LEFT","INNER",[6,0,2,0]],
    ["INNER","LEFT",[6,1,0,0]], ["INNER","INNER",[6,0,0,0]]
  ]) {
    const sql = "SELECT s.Id" + branches(a,b);
    const review = engine.reviewPastedJoin(ledger, sql, "exactly");
    assert.equal(review.findings.length, 2, review.message || sql);
    const rows = school.prepare(sql).all();
    assert.deepEqual(expected.map((_,i) => rows.filter(row => row.Id === i+1).length), expected, sql);
    const {joinType,sibling} = review.bounds;
    assert.deepEqual([[2,3],[1,0],[0,2],[0,0]].map(([x,y]) =>
      engine.branchRows(joinType,x) * engine.branchRows(sibling.joinType,y)), expected, sql);
  }
  console.log("SQLite verified independent child products for all four join combinations.");
  // Check individual source keys separately from sums. Payments 24 and
  // 25 have equal amounts and must both contribute for account 3.
  const amounts = [
    ["p.Amount","p.Id",[[1,200],[2,null],[3,80],[4,null]],[[21,2],[22,2],[23,2],[24,1],[25,1]]],
    ["s.Fee","s.Id",[[1,30000],[2,5000],[3,10000],[4,5000]],[[1,6],[2,1],[3,2],[4,1]]]
  ];
  const from = branches("LEFT","LEFT");
  const original = school.prepare("SELECT SUM(Amount) AS Total FROM Payment WHERE Aid=1").get();
  assert.equal(original.Total, 100);
  for (const [measure, sourceKey, totals, frequencies] of amounts) {
    const sql = `SELECT s.Id, SUM(${measure}) AS Total${from} GROUP BY s.Id`;
    const review = engine.reviewPastedJoin(ledger, sql, "exactly");
    assert.equal(review.findings[2]?.rule, "contribution", review.message || sql);
    assert.deepEqual(school.prepare(sql).all().map(row => [row.Id,row.Total]).sort(), totals, sql);
    const keys = school.prepare(`SELECT s.Id, ${sourceKey} AS SourceId${from}`).all();
    const actual = new Map();
    for (const {SourceId} of keys) {
      if (SourceId !== null) actual.set(SourceId, (actual.get(SourceId) || 0) + 1);
    }
    assert.deepEqual([...actual].sort(), frequencies, sql);
    const {bounds} = review;
    for (const [i,matches] of [[2,3],[1,0],[0,2],[0,0]].entries()) {
      const model = engine.joinContributions([bounds,bounds.sibling], bounds.sum.source, matches);
      const group = keys.filter(row => row.Id === i+1);
      assert.equal(model.rows, group.length, sql);
      for (const row of group) assert.equal(model.copies, actual.get(row.SourceId) || 0, sql);
    }
  }
  console.log("SQLite verified grouped sums and per-key contributions independently.");
} finally {
  school.close();
}
qualifyJoins(engine);

// Only these fixed queries reach SQLite. Preserve the exact written
// projection, including a child column before the parent key.
let pastedBags = 0;
for (const profile of ["tsql","postgres","db2","sqlite"]) {
  for (const first of ["INNER","LEFT"]) for (const second of ["","INNER","LEFT"]) {
    const reference = profile === "sqlite" ? "P" : "main.P";
    const ddl = "CREATE TABLE main.P(Id INT NOT NULL PRIMARY KEY, Fee INT NOT NULL);" +
      `CREATE TABLE main.C(Cid INT NOT NULL PRIMARY KEY, Pid INT NOT NULL REFERENCES ${reference}(Id));` +
      (second ? `CREATE TABLE main.D(Did INT NOT NULL PRIMARY KEY, Pid INT NOT NULL REFERENCES ${reference}(Id));` : "");
    const sql = "SELECT c.Cid, p.Id, p.Fee" + (second ? ", d.Did" : "") +
      ` FROM main.P p ${first} JOIN main.C c ON p.Id=c.Pid` +
      (second ? ` ${second} JOIN main.D d ON d.Pid=p.Id` : "");
    for (const intent of ["exactly","at-most"]) {
      const review = engine.reviewPastedJoin(engine.parseSchema(ddl),sql,intent,profile);
      assert.ok(review.example,profile+" "+sql+" "+review.message);
      const search = engine.searchBoundExamples(review.example,intent);
      let step = search.next();
      while (!step.done) step = search.next();
      assert.equal(step.value.status,"found");
      for (const fixture of new Set([step.value.fixture,step.value.compact])) {
        const db = new DatabaseSync(":memory:");
        try {
          db.exec("PRAGMA foreign_keys=ON");
          db.exec(ddl.replaceAll("REFERENCES main.", "REFERENCES "));
          fixture.inputs.forEach((rows,i) => {
            const insert = db.prepare("INSERT INTO "+["P","C","D"][i]+" VALUES (?,?)");
            for (const row of rows) insert.run(...row);
          });
          const actual = db.prepare(sql).all().map(row => second ?
            [row.Cid,row.Id,row.Fee,row.Did] : [row.Cid,row.Id,row.Fee]);
          const bag = rows => Array.from(rows,row => JSON.stringify(row)).sort();
          assert.deepEqual(bag(actual),bag(fixture.output),sql);
          const counts = Array.from(fixture.inputs[0],p => actual.filter(row => row[1] === p[0]).length);
          assert.deepEqual(counts,Array.from(fixture.counts),sql);
          assert.ok(counts.some(n => intent === "exactly" ? n !== 1 : n > 1));
          pastedBags++;
        } finally {
          db.close();
        }
      }
    }
  }
}
console.log(`SQLite verified ${pastedBags} pasted example result bags.`);
