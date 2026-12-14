// extra-3 (baseline), extra-4 (unused waiver), input errors and --changed-from through the CLI (DS-05 10).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const noDeps = !existsSync(path.join(import.meta.dirname, "../node_modules"));
const skip = noDeps && "needs tools/checks/node_modules (not in fwb verify's clean clone)";
const CLI = path.join(import.meta.dirname, "../src/cli.ts");
const fn = (name: string, n: number) => `export function ${name}() {\n${Array(n - 2).fill("  x++;").join("\n")}\n}\n`;

function repo() {
  const root = mkdtempSync(path.join(os.tmpdir(), "fw-loc-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, env, encoding: "utf8" }).stdout.trim();
  const write = (f: string, t: string) => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), t); };
  const commit = () => { git("add", "-A"); git("commit", "-qm", "c"); return git("rev-parse", "HEAD"); };
  const lintAs = (name: string, ...a: string[]) => { const r = spawnSync(process.execPath, [CLI, name, "--root", root, ...a], { cwd: root, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
  const lint = (...a: string[]) => lintAs("loc", ...a);
  git("init", "-q");
  write("tools/checks/baseline/.keep", "");
  write("docs/glossary.yaml", "schema: 1\nterms: []\n");
  return { root, git, write, commit, lint, lintAs };
}

test("extra-3: a baselined violation stays quiet when its file changes; a new one fails", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("old", 30)); r.write("node_modules/x/big.ts", fn("dep", 80));
  r.commit();
  assert.equal(r.lint("--write-baseline").code, 0);
  const base = r.commit();
  r.write("src/a.ts", `// moved down\n\n${fn("old", 30)}`); r.commit();
  assert.equal(r.lint("--changed-from", base).code, 0);
  assert.equal(r.lint().code, 0);                                      // node_modules is excluded
  r.write("src/b.ts", fn("fresh", 51)); r.commit();
  const bad = r.lint("--changed-from", base, "--json");
  assert.equal(bad.code, 1);
  assert.deepEqual(JSON.parse(bad.out).findings.map((f: { rule: string; file: string }) => `${f.rule} ${f.file}`), ["LOC-51 src/b.ts"]);
  // the PR adds its own finding to the baseline; CI reads the base commit's baseline instead
  const mainBaseline = path.join(r.root, "..", `${path.basename(r.root)}-base.json`);
  writeFileSync(mainBaseline, readFileSync(path.join(r.root, "tools/checks/baseline/loc.json")));
  assert.equal(r.lint("--write-baseline").code, 0); r.commit();
  assert.equal(r.lint("--changed-from", base).code, 0);
  assert.equal(r.lint("--changed-from", base, "--baseline", mainBaseline).code, 1);
});

test("--changed-from looks only at changed files", { skip }, () => {
  const r = repo();
  r.write("src/old.ts", fn("old", 60)); const base = r.commit();
  r.write("src/new.ts", fn("ok", 10)); r.commit();
  assert.equal(r.lint("--changed-from", base).code, 0);
  assert.equal(r.lint().code, 1);
});

test("extra-4: unused and expired waivers fail; a used one passes", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("mid", 30)); r.commit();
  const w = (expires: string, symbol = "mid") => `- rule: LOC-26\n  path: src/a.ts\n  symbol: ${symbol}\n  reason: 생성기 출력과 같은 모양을 지킨다\n  expires: "${expires}"\n`;
  r.write("tools/checks/waivers.yaml", w("2999-01-01")); r.commit();
  assert.equal(r.lint().code, 0);
  // a waived finding is not baselined, so the waiver's expiry still ends it
  assert.equal(r.lint("--write-baseline").code, 0);
  assert.deepEqual(JSON.parse(readFileSync(path.join(r.root, "tools/checks/baseline/loc.json"), "utf8")).fingerprints, []);
  r.write("tools/checks/waivers.yaml", w("2999-01-01") + w("2999-01-01", "gone")); r.commit();
  const unused = r.lint(); assert.equal(unused.code, 1); assert.match(unused.out, /WAIVER-UNUSED/);
  const before = "{\"schema\":1,\"checker\":\"loc\",\"fingerprints\":[\"0000000000000000\"]}";
  r.write("tools/checks/baseline/loc.json", before);
  const noWrite = r.lint("--write-baseline"); assert.equal(noWrite.code, 1); assert.match(noWrite.out, /WAIVER-UNUSED/);
  r.write("tools/checks/waivers.yaml", w("2000-01-01"));
  const expiredNoWrite = r.lint("--write-baseline"); assert.equal(expiredNoWrite.code, 1); assert.match(expiredNoWrite.out, /WAIVER-EXPIRED/);
  assert.equal(readFileSync(path.join(r.root, "tools/checks/baseline/loc.json"), "utf8"), before);   // not written
  r.write("tools/checks/waivers.yaml", w("2000-01-01")); r.commit();
  const expired = r.lint(); assert.equal(expired.code, 1); assert.match(expired.out, /WAIVER-EXPIRED/); assert.match(expired.out, /LOC-26/);
  // a waiver for a file the checker never sees is unused, also when only other files changed
  r.write("tools/checks/waivers.yaml", w("2999-01-01") + w("2999-01-01").replace("src/a.ts", "src/typo.ts")); const base = r.commit();
  r.write("src/c.ts", fn("ok", 5)); r.commit();
  const typo = r.lint("--changed-from", base); assert.equal(typo.code, 1); assert.match(typo.out, /WAIVER-UNUSED src\/typo.ts/);
});

test("AC-5: this repository passes every checker against its committed baselines", { skip }, () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const r = spawnSync(process.execPath, [CLI, "all", "--root", root], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("W0-13b AC-5: docs passes this repository on its baseline, and fails it with an empty one", { skip }, () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const ok = spawnSync(process.execPath, [CLI, "docs", "--root", root], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const empty = path.join(mkdtempSync(path.join(os.tmpdir(), "fw-docs-")), "docs.json");
  writeFileSync(empty, JSON.stringify({ schema: 1, checker: "docs", fingerprints: [] }));
  const bad = spawnSync(process.execPath, [CLI, "docs", "--root", root, "--baseline", empty], { encoding: "utf8" });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /^DOC-/m);
});

test("W0-13b AC-1: through the CLI, a PR that only deletes a linked file fails docs with --changed-from", { skip }, () => {
  const r = repo();
  r.write("README.md", "[code](src/a.ts)\n"); r.write("src/a.ts", fn("ok", 5));
  const base = r.commit();
  rmSync(path.join(r.root, "src/a.ts")); r.commit();
  const out = r.lintAs("docs", "--changed-from", base);
  assert.equal(out.code, 1, out.out);
  assert.match(out.out, /^DOC-LINK README\.md:1 /m);
});

test("AC-5: a file deleted from the working tree is skipped; the rest is checked; both modes judge its waiver alike", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("ok", 5)); r.write("src/b.ts", fn("ok", 5));
  r.write("tools/checks/waivers.yaml", "- rule: LOC-26\n  path: src/a.ts\n  reason: 생성기 출력과 같은 모양을 지킨다\n  expires: \"2999-01-01\"\n");
  const base = r.commit();
  r.write("src/b.ts", fn("big", 51)); r.commit();
  rmSync(path.join(r.root, "src/a.ts"));
  const full = r.lint(); assert.equal(full.code, 1); assert.match(full.out, /LOC-51 src\/b.ts/); assert.match(full.out, /WAIVER-UNUSED src\/a.ts/);
  const changed = r.lint("--changed-from", base); assert.equal(changed.code, 1); assert.match(changed.out, /LOC-51 src\/b.ts/); assert.match(changed.out, /WAIVER-UNUSED src\/a.ts/);
  assert.equal(r.lint("--write-baseline").code, 2);   // would drop the deleted file's entries
});

test("--root must be the top level: a subfolder is an input error, a linked top level or a subfolder cwd works", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("ok", 5)); const base = r.commit();
  r.write("src/b.ts", fn("big", 51)); r.commit();
  const run = (cwd: string, ...a: string[]) => spawnSync(process.execPath, [CLI, "loc", ...a], { cwd, encoding: "utf8" }).status;
  const sub = path.join(r.root, "src");
  assert.equal(run(r.root, "--root", sub), 2);
  assert.equal(run(r.root, "--root", sub, "--changed-from", base), 2);
  const link = `${r.root}-link`; symlinkSync(r.root, link);
  assert.equal(run(r.root, "--root", link, "--changed-from", base), 1);
  assert.equal(run(sub, "--changed-from", base), 1);
  assert.equal(run(sub), 1);
});

test("malformed baseline or waivers, YAML anchors and tags, bad arguments: exit 2", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("ok", 5)); r.commit();
  for (const [f, t] of [["tools/checks/baseline/loc.json", "{\"schema\":1}"], ["tools/checks/baseline/loc.json", "not json"],
    ["tools/checks/waivers.yaml", "- rule: LOC-26\n  path: x\n"], ["tools/checks/waivers.yaml", "- &a {rule: LOC-26}\n- *a\n"],
    ["tools/checks/waivers.yaml", "- !!js/function 'x'\n"],
    ["tools/checks/waivers.yaml", "- rule: LOC-26\n  path: src/a.ts\n  reason: 0123456789ab\n  expires: \"2026-02-30\"\n"]] as const) {
    r.write(f, t);
    assert.equal(r.lint().code, 2, `${f}: ${t}`);
    r.write(f, f.endsWith(".json") ? JSON.stringify({ schema: 1, checker: "loc", fingerprints: [] }) : "[]\n");
  }
  assert.equal(spawnSync(process.execPath, [CLI, "schema"], { encoding: "utf8" }).status, 2);
  assert.equal(r.lint("--write-baseline", "--changed-from", "HEAD").code, 2);
  r.write("tools/checks/baseline/loc.json", JSON.stringify({ schema: 1, checker: "loc", fingerprints: [] }));
  r.write("src/broken.ts", "function ("); r.commit();
  const parse = r.lint("--write-baseline"); assert.equal(parse.code, 1); assert.match(parse.out, /PARSE-ERROR/);
  assert.equal(readFileSync(path.join(r.root, "tools/checks/baseline/loc.json"), "utf8"), JSON.stringify({ schema: 1, checker: "loc", fingerprints: [] }));
  assert.ok(readFileSync(path.join(r.root, "tools/checks/waivers.yaml"), "utf8").length > 0);
});

const LOC_WAIVER = "- rule: LOC-26\n  path: src/a.ts\n  symbol: mid\n  reason: 생성기 출력과 같은 모양을 지킨다\n  expires: \"2999-01-01\"\n";
const BROKEN_MD = "# t\n\n```mermaid\nflowchart LR\n  A[x --> B\n```\n";

test("W0-13a AC-4: each checker judges only its own waivers; all takes the largest exit code", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("mid", 30)); r.write("tools/checks/waivers.yaml", LOC_WAIVER); r.write("doc.md", "# ok\n"); r.commit();
  const m = r.lintAs("mermaid"); assert.equal(m.code, 0, m.out); assert.doesNotMatch(m.out, /WAIVER-/);
  assert.equal(r.lintAs("all").code, 0);
  r.write("doc.md", BROKEN_MD); r.commit();
  const both = r.lintAs("all"); assert.equal(both.code, 1); assert.match(both.out, /MERMAID-PARSE doc.md:4/); assert.doesNotMatch(both.out, /WAIVER-/);
  assert.equal(r.lintAs("loc").code, 0);   // loc alone still passes: the mermaid finding is not its own
});

test("W0-13a AC-4: each checker reads its own baseline file", { skip }, () => {
  const r = repo();
  r.write("doc.md", BROKEN_MD); r.write("src/a.ts", fn("big", 51)); r.commit();
  assert.equal(r.lintAs("mermaid", "--write-baseline").code, 0);
  assert.equal(r.lintAs("mermaid").code, 0);
  assert.equal(JSON.parse(readFileSync(path.join(r.root, "tools/checks/baseline/mermaid.json"), "utf8")).checker, "mermaid");
  assert.ok(!existsSync(path.join(r.root, "tools/checks/baseline/loc.json")));
  const all = r.lintAs("all"); assert.equal(all.code, 1); assert.match(all.out, /LOC-51/); assert.doesNotMatch(all.out, /MERMAID/);
});

test("W0-13a AC-4: unowned waiver rule, unknown checker, all with --baseline or --write-baseline: exit 2", { skip }, () => {
  const r = repo();
  r.write("src/a.ts", fn("ok", 5)); r.commit();
  for (const a of [["nope"], ["all", "--baseline", "x.json"], ["all", "--write-baseline"], ["loc", "mermaid"], []]) {
    const x = spawnSync(process.execPath, [CLI, ...a, "--root", r.root], { encoding: "utf8" });
    assert.equal(x.status, 2, `${a.join(" ")}: ${x.stdout}${x.stderr}`);
  }
  r.write("tools/checks/waivers.yaml", LOC_WAIVER.replace("LOC-26", "LOC-62")); r.commit();
  const bad = r.lintAs("all"); assert.equal(bad.code, 2); assert.match(bad.out, /no checker owns rule LOC-62/);
});

test("W0-13c AC-3·AC-4: through the CLI, a warning alone exits 0 marked warning; a missing glossary exits 2", { skip }, () => {
  const r = repo();
  r.write("docs/a.md", "에이전트 설정 감사 기록을 본다.\n"); r.commit();
  const warn = r.lintAs("docs");
  assert.equal(warn.code, 0, warn.out);
  assert.match(warn.out, /^warning DOC-NOUNCHAIN docs\/a\.md:1 /m);
  rmSync(path.join(r.root, "docs/glossary.yaml"));
  const missing = r.lintAs("docs");
  assert.equal(missing.code, 2, missing.out);
  assert.match(missing.out, /glossary\.yaml is missing/);
});
