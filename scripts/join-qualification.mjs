// Hand-labelled holdout. Expected warnings are independent of the SQL
// parser, the builder and the student fixtures. Keep blocked cases separate.
import assert from "node:assert/strict";

function railCases(profile) {
  const target = profile === "sqlite" ? "Depot" : "main.Depot";
  const ddl = `CREATE TABLE main.Depot(Id INT NOT NULL PRIMARY KEY, Rent INT NOT NULL);
    CREATE TABLE main.Train(Id INT NOT NULL PRIMARY KEY, Home INT NOT NULL, Cost INT NOT NULL,
      Note INT NULL, FOREIGN KEY(Home) REFERENCES ${target}(Id));
    CREATE TABLE main.Bay(Id INT NOT NULL PRIMARY KEY, Site INT NOT NULL REFERENCES ${target}(Id));`;
  const one = ddl.replace("Home INT NOT NULL", "Home INT NOT NULL UNIQUE");
  const network = `CREATE TABLE main.Depot(Zone INT NOT NULL,Id INT NOT NULL,PRIMARY KEY(Zone,Id));
    CREATE TABLE main.Train(Id INT NOT NULL PRIMARY KEY, Area INT NOT NULL,Home INT NOT NULL,
      FOREIGN KEY(Area,Home) REFERENCES ${target}(Zone,Id));`;
  const pair = "SELECT d.Zone,d.Id FROM main.Depot d LEFT JOIN main.Train t ON t.Home=d.Id AND d.Zone=t.Area";
  const left = "SELECT d.Id, t.Id FROM main.Depot d LEFT JOIN main.Train t ON t.Home=d.Id";
  const inner = left.replace("LEFT","INNER");
  const sibling = left + " LEFT JOIN main.Bay b ON d.Id=b.Site";
  const group = (sql,expr) => sql.replace("t.Id FROM",expr+" FROM")+" GROUP BY d.Id";
  // [family, declarations, statement, missing, repeated, repeated amount]
  return [
    ["direct",ddl,left,false,true], ["direct",ddl,inner,true,true],
    ["direct",one,left,false,false], ["direct",one,inner,true,false],
    ["filter",ddl,left+" AND t.Cost=3",false,true],
    ["filter",ddl,left+" WHERE t.Cost=3",true,true],
    ["filter",ddl,left+" WHERE t.Id IS NULL",true,false],
    ["filter",ddl,left+" WHERE t.Note IS NULL",true,true],
    ["filter",one,left+" AND t.Note IS NOT NULL",false,false],
    ["count",ddl,group(left,"COUNT(*)"),false,false],
    ["count",ddl,group(inner,"COUNT(t.Note)"),true,false],
    ["count",ddl,group(left+" WHERE t.Cost>0","COUNT(*), COUNT(t.Id)"),true,false],
    ["siblings",ddl,sibling,false,true],
    ["siblings",one,sibling.replace("LEFT JOIN main.Bay","INNER JOIN main.Bay"),true,true],
    ["siblings",one.replace("Site INT NOT NULL","Site INT NOT NULL UNIQUE"),sibling,false,false],
    ["sum",ddl,group(sibling,"SUM(t.Cost)"),false,false,true],
    ["sum",ddl,group(left,"SUM(t.Cost)"),false,false,false],
    ["sum",ddl,group(inner,"SUM(d.Rent)"),true,false,true],
    ["sum",one,group(left,"SUM(d.Rent)"),false,false,false],
    ["composite",network,pair,false,true],
    ["composite",network.replace("FOREIGN KEY","UNIQUE(Area,Home),FOREIGN KEY"),pair.replace("LEFT","INNER"),true,false],
    ["blocked",network,pair.split(" AND")[0]],
    ["blocked",ddl,left+" OR t.Id=1"], ["blocked",ddl,left+"; SELECT 1"],
    ["blocked",ddl,left.replace("t.Home","t.Id")],
    ["blocked",ddl,group(left,"COUNT(DISTINCT t.Note)")],
    ["blocked",ddl,sibling.replace("d.Id=b.Site","t.Id=b.Site")],
    ["blocked",ddl,group(sibling,"SUM(DISTINCT t.Cost)")]
  ];
}

export function qualifyJoins(engine) {
  for (const profile of ["tsql","postgres","db2","sqlite"]) {
    const scores = {};
    let refused = 0;
    for (const [family,ddl,sql,...expected] of railCases(profile)) {
      const r = engine.reviewPastedJoin(engine.parseSchema(ddl),sql,"exactly",profile);
      const label = profile+" "+family+" "+sql;
      if (family === "blocked") {
        assert.ok(r.message && !r.findings.length && !r.bounds, label);
        refused++;
        continue;
      }
      const findings = r.bounds ? engine.pastedJoinFindings(r.bounds,"exactly",true) : [];
      expected.forEach((positive,i) => {
        const rule = ["inclusion","repetition","contribution"][i];
        const score = scores[rule] ??= {tp:0,tn:0,fp:0,fn:0,abstain:0,missed:0};
        const f = findings.find(item => item.rule === rule);
        if (!f || f.state === "unsupported" || f.state === "unresolved") {
          score.abstain++;
          if (positive) score.missed++;
        } else {
          score[positive ? (f.warning ? "tp" : "fn") : (f.warning ? "fp" : "tn")]++;
          assert.equal(f.warning,positive,label+" "+rule);
        }
      });
    }
    for (const [rule,s] of Object.entries(scores)) {
      const classified = s.tp+s.tn+s.fp+s.fn, n = classified+s.abstain;
      const ratio = (a,b) => b ? a/b : null;
      console.log(profile,rule,JSON.stringify({...s,n,coverage:ratio(classified,n),precision:ratio(s.tp,s.tp+s.fp),
        recall:ratio(s.tp,s.tp+s.fn+s.missed),refused}));
      assert.equal(s.abstain,0,profile+" "+rule+" lost supported coverage");
    }
  }
}
