// W0-13b AC-1~4: the docs checker's structure rules (DS-05 5.3, extra-5, PL-03).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkDocs, docsChecker, toDoc } from "../docs/check.ts";
import { readGlossary, type Term } from "../docs/terms.ts";
import { runChecks } from "../src/run.ts";

// readGlossary and docsChecker.run load yaml, which fwb verify's clean clone does not have (CI has it)
const skip = !existsSync(path.join(import.meta.dirname, "../node_modules")) && "needs tools/checks/node_modules (not in fwb verify's clean clone)";

/** Findings as "RULE file:line symbol" for in-memory docs; `files` lists other paths that exist. */
function check(docs: Record<string, string>, files: string[] = []) {
  const have = new Set([...Object.keys(docs), ...files]);
  return checkDocs(Object.entries(docs).map(([f, t]) => toDoc(f, t)), (rel) => have.has(rel) || [...have].some((h) => h.startsWith(rel + "/")))
    .filter((f) => !["DOC-SENT", "DOC-BANNED", "DOC-TERM", "DOC-NOUNCHAIN"].includes(f.rule)).map((f) => `${f.rule} ${f.file}:${f.line} ${f.symbol}`);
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

test("AC-1: deleting a linked non-.md file is caught with no .md in the change (the whole scope is checked)", { skip }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "fw-docs-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, env, encoding: "utf8" });
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "README.md"), "[code](src/a.ts)\n");
  writeFileSync(path.join(root, "src/a.ts"), "x\n");
  mkdirSync(path.join(root, "docs")); writeFileSync(path.join(root, "docs/glossary.yaml"), "schema: 1\nterms: []\n");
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

// W0-13c AC-1~4, AC-6: the sentence rules (DS-05 5.3, docs/ste-ko.md).
const words = (n: number, w = "말") => Array(n).fill(w).join(" ") + ".";
const GLOSSARY: Term[] = [{ term: "리더", meaning: "m", avoid: ["창업자"] }, { term: "위험 등급", meaning: "m", avoid: [] }];
/** Sentence-rule findings as "RULE file:line symbol-or-measure". */
function sentences(docs: Record<string, string>, glossary: Term[] = GLOSSARY) {
  return checkDocs(Object.entries(docs).map(([f, t]) => toDoc(f, t)), () => true, glossary)
    .filter((f) => ["DOC-SENT", "DOC-BANNED", "DOC-TERM", "DOC-NOUNCHAIN"].includes(f.rule))
    .map((f) => `${f.rule} ${f.file}:${f.line} ${f.rule === "DOC-SENT" ? f.measured : f.symbol!.split("@")[0]}${f.warn ? " warn" : ""}`);
}

test("W0-13c AC-1: statements over 25 and numbered-list sentences over 20 eojeol fail; code, tables, headings, HTML comments and other files do not count", () => {
  const md = [words(25), words(26), "", `1. ${words(20)}`, `2. ${words(21)}`, `- ${words(21)}`, "",
    words(13).slice(0, -1), words(13), "", `${words(24).slice(0, -1)} \`a b c d e\`.`, "",
    `| ${words(30)} |`, `# ${words(30)}`, "```", words(30), "```", "> " + words(30), "", "첫 문장. " + words(26), "", "<!-- 안내:", words(30), words(30) + " -->", "앞 <!-- " + words(30) + " --> 뒤.", "",
    `a < b ${words(23).slice(0, -1)} c > d.`, "", `<span>${words(25)}</span>`, "", "주석은 \`<!--\`로 연다.", "", words(26)].join("\n");
  assert.deepEqual(sentences({ "docs/a.md": md, "plan-draft.en.md": `${words(25, "w")}\n\n${words(26, "w")}\n`, "draft/x.md": words(40), "request-draft.md": words(40) }),
    ["DOC-SENT docs/a.md:2 26", "DOC-SENT docs/a.md:5 21", "DOC-SENT docs/a.md:8 26", "DOC-SENT docs/a.md:20 26", "DOC-SENT docs/a.md:27 29", "DOC-SENT docs/a.md:33 26", "DOC-SENT plan-draft.en.md:3 26"]);
});

test("W0-13c AC-2: banned words outside quotes fail; words that only contain them pass", () => {
  const ko = ["적절히 고친다.", "가능하면 줄인다.", "A, B 등을 쓴다.", "(C, D 등)은 예다.", "등급과 등록은 괜찮다.", "\"등\"과 “적절히”는 인용이다."].join("\n\n");
  const en = ["Use etc. here.", "Do it appropriately.", "If possible, stop.", "An etcetera is fine.", "The \"etc.\" mention is fine."].join("\n\n");
  assert.deepEqual(sentences({ "docs/b.md": ko, "CONTRIBUTING.md": en }),
    ["DOC-BANNED docs/b.md:1 적절히", "DOC-BANNED docs/b.md:3 가능하면", "DOC-BANNED docs/b.md:5 등", "DOC-BANNED docs/b.md:7 등",
      "DOC-BANNED CONTRIBUTING.md:1 etc.", "DOC-BANNED CONTRIBUTING.md:3 appropriately", "DOC-BANNED CONTRIBUTING.md:5 if possible"]);
});

test("W0-13c AC-3: an avoid word with only a particle after it fails in Korean prose; quotes, longer words and English files pass", () => {
  const md = "창업자가 승인한다.\n\n창업자금을 모은다.\n\n\"창업자\"는 쓰지 않는다.\n";
  const out = checkDocs([toDoc("docs/t.md", md), toDoc("plan-draft.en.md", "창업자가 ok.\n")], () => true, GLOSSARY).filter((f) => f.rule === "DOC-TERM");
  assert.deepEqual(out.map((f) => `${f.file}:${f.line}`), ["docs/t.md:1"]);
  assert.match(out[0].message, /use "리더"/);
});

test("W0-13c AC-3: a missing, tagged, aliased or malformed glossary is an input error", { skip }, async () => {
  const { InputError } = await import("../src/baseline.ts");
  const root = mkdtempSync(path.join(os.tmpdir(), "fw-gl-"));
  await assert.rejects(readGlossary(root), /missing/);
  mkdirSync(path.join(root, "docs"));
  for (const t of ["schema: 1\nterms: [&a {term: x, meaning: y, avoid: []}, *a]\n", "schema: 1\nterms: !!js/function x\n", "schema: 2\nterms: []\n",
    "schema: 1\nterms: [{term: x, avoid: []}]\n", "schema: 1\nterms: [{term: x, meaning: y, avoid: [\"두 어절\"]}]\n", "schema: 1\nterms: []\nextra: 1\n",
    "schema: 1\nterms: [{term: \"\", meaning: y, avoid: []}]\n", "schema: 1\nterms: [{term: x, meaning: \" \", avoid: []}]\n", "schema: 1\nterms: [{term: x, meaning: y, avoid: [\"\"]}]\n"]) {
    writeFileSync(path.join(root, "docs/glossary.yaml"), t);
    await assert.rejects(readGlossary(root), InputError, t);
  }
  writeFileSync(path.join(root, "docs/glossary.yaml"), "schema: 1\nterms: [{term: 리더, meaning: y, avoid: [창업자]}]\n");
  assert.deepEqual(await readGlossary(root), [{ term: "리더", meaning: "y", avoid: ["창업자"] }]);
});

test("W0-13c AC-4: three or more nouns in a row warn in Korean prose; glossary terms, determiners and English files do not", () => {
  const md = ["에이전트 설정 감사 결과를 본다.", "리뷰 토큰 비율 높다.", "위험 등급 변경을 막는다.", "다른 작업 기록을 본다."].join("\n\n");
  assert.deepEqual(sentences({ "docs/n.md": md, "plan-draft.en.md": "agent config audit result queue.\n" }),
    ["DOC-NOUNCHAIN docs/n.md:1 에이전트 설정 감사 결과를 warn", "DOC-NOUNCHAIN docs/n.md:3 리뷰 토큰 비율 warn"]);
});

test("W0-13c AC-4: warnings alone pass a run; a warning next to a failure does not hide it", async () => {
  const f = (warn: boolean) => ({ rule: warn ? "DOC-NOUNCHAIN" : "DOC-SENT", file: "a.md", line: 1, fingerprint: String(warn), message: "m", warn });
  const run = async (fs: ReturnType<typeof f>[]) => (await runChecks({ id: "docs", rules: ["DOC-NOUNCHAIN", "DOC-SENT"], supports: () => true,
    run: async () => ({ ok: true, value: fs }) }, [], [], "/", new Set(), [])).report.ok;
  assert.equal(await run([f(true)]), true);
  assert.equal(await run([f(true), f(false)]), false);
});

test("W0-13c AC-6: ste-ko.md ties every §19.1 and §19.4 rule to a rule ID or review; the glossary matches plan §4.1", { skip }, async () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const ste = readFileSync(path.join(root, "docs/ste-ko.md"), "utf8");
  for (const [sec, n] of [["19.1", 8], ["19.4", 5]] as const) for (let i = 1; i <= n; i++)
    assert.match(ste, new RegExp(`^\\| §${sec.replace(".", "\\.")} 규칙 ${i} \\|[^\\n]*\\| (?:\`DOC-[A-Z]+\`|리뷰로 확인)[^\\n]*\\|$`, "m"), `§${sec} rule ${i}`);
  for (const w of ["적절히", "가능하면", "등", "appropriately", "if possible", "etc."]) assert.ok(ste.includes(`| ${w}`) || ste.includes(`${w},`) || ste.includes(` ${w} |`), w);
  for (const r of ["DOC-SENT", "DOC-BANNED", "DOC-TERM", "DOC-NOUNCHAIN"]) assert.match(ste, new RegExp(`^\\| \`${r}\` \\| .+ \\| .+ \\|$`, "m"), `${r} example`);
  const plan = (f: string, head: string) => readFileSync(path.join(root, f), "utf8").split(head)[1].split("\n### 4.2")[0];
  const terms = (t: string) => t.split("\n").filter((l) => /^\| /.test(l)).slice(1).map((l) => l.split(" | ")[0].slice(2));
  assert.deepEqual((await readGlossary(root)).map((t) => t.term), terms(plan("plan-draft.md", "### 4.1 핵심 용어")));
  for (const [f, head] of [["plan-draft.md", "### 4.1 핵심 용어"], ["plan-draft.en.md", "### 4.1 Key Terms"]]) assert.match(plan(f, head), /\]\(docs\/glossary\.yaml\)/, f);
});
