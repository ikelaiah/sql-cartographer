/* Negative control for the SQLite profile. Only fixed, synthetic rows
   reach this isolated database. Browser fixtures check the matching diff. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(":memory:");
try {
  db.exec("CREATE TABLE main.Parcel (Label VARCHAR(2))");
  const insert = db.prepare("INSERT INTO main.Parcel(Label) VALUES (?)");
  const samples = ["ABCDE", "東京駅"];
  for (const label of samples) insert.run(label);

  const rows = db.prepare("SELECT Label, length(Label) AS chars FROM main.Parcel ORDER BY rowid").all();
  assert.deepEqual(rows.map(row => row.Label), samples);
  assert.deepEqual(rows.map(row => row.chars), [5, 3]);
  console.log("SQLite retained both over-length labels in an ordinary VARCHAR(2) column.");
} finally {
  db.close();
}
