// W0-13b AC-1~4: the docs checker's structure rules (DS-05 5.3, extra-5, PL-03).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkDocs, docsChecker, toDoc } from "../docs/check.ts";

/** Findings as "RULE file:line symbol" for in-memory docs; `files` lists other paths that exist. */
function check(docs: Record<string, string>, files: string[] = []) {
  const have = new Set([...Object.keys(docs), ...files]);
  return checkDocs(Object.entries(docs).map(([f, t]) => toDoc(f, t)), (rel) => have.has(rel) || [...have].some((h) => h.startsWith(rel + "/")))
    .map((f) => `${f.rule} ${f.file}:${f.line} ${f.symbol}`);
}

test("AC-1: only missing and out-of-repo link targets fail; schemes, anchors, encoding, root paths, code are handled", () => {
  const md = [
    "[a](gone.md) [b](../../etc/passwd) [c](https://x.org/y) [d](mailto:a@b) [e](#top)",
    "[f](there.md#sec) [g](my%20file.md) [h](/src/x.ts) [i](<there.md> \"t\") ![j](img/p.png)",
    "`[k](inline.md)`",
    "[m](gone2.md 'single') [n](gone3.md (paren)) [o](there.md 'ok')",
    "[p](a_(b).md) [q](gone_(c).md) [r](<gone file.md>) [s](<my file.md>) [t](x\\)y.md) [u](not a link) (see [v](there.md))",
    "[w](missing\\(part.md) [y](dir\\file.md) [z](gone4.md \"a \\\" b\") [a2](gone5.md 'it\\'s') [a3](gone6.md (a \\) b))",
    "[b1](<gone\\>7.md>) [b2](<gone8.md) [b3](gone9.md \"a \\q b\") [b4](<there.md> 'x')",
    "```",
    "[l](fenced.md)",
    "```",
  ].join("\n");
  // "../outside.md" exists on disk but lies outside the repository
  assert.deepEqual(check({ "docs/a.md": md, "top.md": "[e](#top) [o](../outside.md)" }, ["docs/there.md", "docs/my file.md", "docs/a_(b).md", "docs/dir\\file.md", "src/x.ts", "docs/img/p.png", "../outside.md"]),
    ["DOC-LINK docs/a.md:1 gone.md", "DOC-LINK docs/a.md:1 ../../etc/passwd", "DOC-LINK docs/a.md:4 gone2.md", "DOC-LINK docs/a.md:4 gone3.md",
      "DOC-LINK docs/a.md:5 gone_(c).md", "DOC-LINK docs/a.md:5 gone file.md", "DOC-LINK docs/a.md:5 x)y.md",
      "DOC-LINK docs/a.md:6 missing(part.md", "DOC-LINK docs/a.md:6 gone4.md", "DOC-LINK docs/a.md:6 gone5.md", "DOC-LINK docs/a.md:6 gone6.md",
      "DOC-LINK docs/a.md:7 gone>7.md", "DOC-LINK docs/a.md:7 gone9.md", "DOC-LINK top.md:1 ../outside.md"]);
});

test("AC-1: deleting a linked non-.md file is caught with no .md in the change (the whole scope is checked)", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "fw-docs-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, env, encoding: "utf8" });
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "README.md"), "[code](src/a.ts)\n");
  writeFileSync(path.join(root, "src/a.ts"), "x\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "c");
  rmSync(path.join(root, "src/a.ts")); git("commit", "-qam", "drop");
  const r = await docsChecker.run([], root);
  assert.ok(r.ok);
  assert.deepEqual(r.value.map((f) => `${f.rule} ${f.file}:${f.line}`), ["DOC-LINK README.md:1"]);
});

const PLAN = "# Plan\n## 5. A\n### 5.3 B\n## 부록 D. 데이터\n### D.1 C\n";
const PLAN_EN = "# Plan\n## 6. A\n## Appendix D. Data\n### D.1 C\n";

test("AC-2: § refs match the plan of the same language; 본문 N절 matches its own or the named DS document", () => {
  const out = check({
    "plan-draft.md": PLAN + "§99.1 §5.3 §D.1 §D §6 본문 99절\n",
    "plan-draft.en.md": PLAN_EN + "§5.3 §D §D.1 §6\n",
    "docs/design/DS-01-a.md": "# DS-01\n## 4. 구조\n본문 4절, DS-10 본문 5.8절, 본문 99절, DS-77 본문 1절, §5.3, §6\n",
    "docs/design/DS-10-b.md": "# DS-10\n### 5.8 x\n",
    "docs/design/en/DS-01-a.md": "# DS-01\n## 4. Structure\nsection 4, DS-10 section 5.8, §D.1, §6, §99, subsection 99, Section 4\n",
    "docs/runbooks/r.md": "§99.9 본문 99절\n",
  }).filter((f) => f.startsWith("DOC-SECREF"));
  assert.deepEqual(out, [
    "DOC-SECREF plan-draft.md:6 §99.1", "DOC-SECREF plan-draft.md:6 §6", "DOC-SECREF plan-draft.en.md:5 §5.3",
    "DOC-SECREF docs/design/DS-01-a.md:3 §6", "DOC-SECREF docs/design/DS-01-a.md:3 본문 99절", "DOC-SECREF docs/design/DS-01-a.md:3 DS-77 본문 1절",
    "DOC-SECREF docs/design/en/DS-01-a.md:3 §99", "DOC-SECREF docs/design/en/DS-01-a.md:3 DS-10 section 5.8",
  ]);
});

test("AC-3: undefined and duplicate IDs; ranges, letter suffixes, cross-file citations and standard names pass", () => {
  const out = check({
    "plan-draft.md": "| ID | x |\n|---|---|\n| BH-01~04 | r |\n| V-03 | v |\n| H-09 | a |\n| H-09 | b |\n| AP-05 | c |\n**D-12** 결정\n| **D-13** | bold first cell, one definition |\nD-13\n| D-14 | again **D-14** in another cell |\n",
    "docs/design/DS-01-a.md": "| AP-05 | cite |\n| OQ-01 | q |\nBH-03 V-03b AP-05 D-12 SHA-256 UTF-8 P-256 OQ-01 AP-99 AP-99 BH-01~04 BH-03~07 `ZZ-01`\n",
    "docs/design/DS-02-b.md": "OQ-01 OQ-02\n",
    "docs/runbooks/r.md": "QQ-01\n",
  });
  assert.deepEqual(out, [
    "DOC-ID-DUP plan-draft.md:6 H-09", "DOC-ID-DUP plan-draft.md:11 D-14",
    "DOC-ID-UNDEF docs/design/DS-01-a.md:3 AP-99", "DOC-ID-UNDEF docs/design/DS-01-a.md:3 AP-99~2",
    "DOC-ID-UNDEF docs/design/DS-01-a.md:3 BH-03",
    "DOC-ID-UNDEF docs/design/DS-02-b.md:1 OQ-01", "DOC-ID-UNDEF docs/design/DS-02-b.md:1 OQ-02",
  ]);
});

test("AC-3: the English set has its own definitions and takes en-dash ranges", () => {
  const out = check({
    "plan-draft.md": "| SB-01~03 | x |\n",
    "plan-draft.en.md": "| SB-01–03 | x |\nSB-02 SB-01–03 BH-01\n",
    "docs/design/en/DS-01-a.md": "SB-03 H-01\n",
  });
  assert.deepEqual(out, ["DOC-ID-UNDEF plan-draft.en.md:2 BH-01", "DOC-ID-UNDEF docs/design/en/DS-01-a.md:1 H-01"]);
});

test("AC-4 (PL-03): AGENTS.md over 200 lines and MEMORY.md over 100 lines fail; at the limit they pass", () => {
  const n = (k: number) => Array(k).fill("x").join("\n") + "\n";
  const docs = { "AGENTS.md": n(201), "sub/MEMORY.md": n(101), "a/AGENTS.md": n(200), "b/MEMORY.md": n(100), "c/README.md": n(500) };
  const found = checkDocs(Object.entries(docs).map(([f, t]) => toDoc(f, t)), () => true);
  assert.deepEqual(found.map((f) => [f.rule, f.file, f.measured]), [["DOC-INJECT", "AGENTS.md", 201], ["DOC-INJECT", "sub/MEMORY.md", 101]]);
});
