/* Test-only differential oracle. Only fixed synthetic schemas and example
   fixtures from this script reach SQLite. No application input is read. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createContext, runInContext } from "node:vm";

const engine = createContext({});
for (const name of ["tokenizer", "schema", "query", "query-store", "token-utils", "analysis/join-review", "analysis/join-example"]) {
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
