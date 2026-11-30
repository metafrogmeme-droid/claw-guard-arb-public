#!/usr/bin/env node
// Coverage gate for contracts/src (CLAUDE.md §4 M2: at least 90% of lines).
// Usage: node scripts/coverage-gate.mjs <lcov.info> [min line %] [min branch %]
// Sums LF/LH (lines) and BRF/BRH (branches) over files under src/; prints each file; exits 1 below
// either minimum, 2 on a usage error or when no src/ file is in the report.
import { readFileSync } from "node:fs";

const [file, minLines = "90", minBranches = "0"] = process.argv.slice(2);
if (!file) {
  console.error("usage: coverage-gate.mjs <lcov.info> [min line %] [min branch %]");
  process.exit(2);
}
const records = readFileSync(file, "utf8").split("end_of_record");
const rows = [];
for (const rec of records) {
  const sf = /^SF:(.*)$/m.exec(rec)?.[1];
  if (!sf || !/(^|\/)src\//.test(sf)) continue;
  const num = (tag) => Number(new RegExp(`^${tag}:(\\d+)$`, "m").exec(rec)?.[1] ?? 0);
  rows.push({ sf, lf: num("LF"), lh: num("LH"), brf: num("BRF"), brh: num("BRH") });
}
if (rows.length === 0) {
  console.error(`coverage-gate: no src/ files in ${file}`);
  process.exit(2);
}
const pct = (h, f) => (f === 0 ? 100 : (100 * h) / f);
for (const r of rows) console.log(`${r.sf}: lines ${pct(r.lh, r.lf).toFixed(2)}% (${r.lh}/${r.lf}), branches ${pct(r.brh, r.brf).toFixed(2)}% (${r.brh}/${r.brf})`);
const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
const lines = pct(sum("lh"), sum("lf"));
const branches = pct(sum("brh"), sum("brf"));
console.log(`coverage-gate: src/ lines ${lines.toFixed(2)}% (min ${minLines}%), branches ${branches.toFixed(2)}% (min ${minBranches}%)`);
if (lines < Number(minLines) || branches < Number(minBranches)) {
  console.error("coverage-gate: below the minimum");
  process.exit(1);
}
