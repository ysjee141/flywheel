// The SQL checker (DS-10 5.2, plan 8.3 rule 9): no statement or constraint that REPLACEs a row, because SQLite deletes
// the old row without firing DELETE triggers. Text search, so SQL assembled from parts is not seen.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fingerprint } from "../loc/count.ts";
import type { Checker, Finding } from "../src/types.ts";

const REPLACE = /\b(?:insert|update)\s+or\s+replace\b|\breplace\s+into\b|\bon\s+conflict\s+replace\b/gi;

function checkText(rel: string, text: string): Finding[] {
  // numbered within the file: a second statement is a new finding even when the first is in the baseline
  return [...text.matchAll(REPLACE)].map((m, i) => {
    const symbol = `${m[0].toLowerCase().replace(/\s+/g, " ")}~${i + 1}`;
    return { rule: "SQL-REPLACE", file: rel, line: text.slice(0, m.index).split("\n").length, symbol,
      fingerprint: fingerprint("SQL-REPLACE", rel, symbol), message: `"${m[0].replace(/\s+/g, " ")}" deletes the old row past its triggers; use ON CONFLICT ... DO UPDATE or a conditional UPDATE` };
  });
}

export const sqlChecker: Checker = {
  id: "sql",
  rules: ["SQL-REPLACE"],
  // tests run these statements on purpose, to see the triggers refuse them
  supports: (f) => /\.(sql|[cm]?[jt]sx?|py|sh)$/.test(f) && !/(^|\/)test\//.test(f),
  run: async (files, root) => ({ ok: true, value: files.flatMap((f) => checkText(f, readFileSync(path.join(root, f), "utf8"))) }),
};
