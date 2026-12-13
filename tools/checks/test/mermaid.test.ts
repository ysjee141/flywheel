// W0-13a AC-1~3: the Mermaid checker (DS-05 5.4, extra-6). Fence cases follow CommonMark.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { makeMermaidChecker, mermaidBlocks } from "../mermaid/check.ts";
import { runChecks } from "../src/run.ts";

const skip = !existsSync(path.join(import.meta.dirname, "../node_modules")) && "needs tools/checks/node_modules (not in fwb verify's clean clone)";
const lines = (md: string) => mermaidBlocks(md).map((b) => [b.line, b.text]);

test("AC-2: backtick and tilde fences, up to 3 spaces of indent, indent stripped from the body", () => {
  assert.deepEqual(lines("```mermaid\na\n```\n~~~ mermaid title\nb\n~~~\n   ```mermaid\n   c\n    d\n   ```\n"),
    [[2, "a"], [5, "b"], [8, "c\n d"]]);
});

test("AC-2: 4 spaces is not a fence; a longer outer fence hides an inner mermaid example", () => {
  assert.deepEqual(lines("    ```mermaid\n    x\n    ```\n````markdown\n```mermaid\nx\n```\n````\n"), []);
  assert.deepEqual(lines("~~~\n```mermaid\n~~~\n```mermaid\nok\n```\n"), [[5, "ok"]]);
});

test("AC-2: a closing fence must be as long, same character, no info string", () => {
  assert.deepEqual(lines("````mermaid\na\n```\n~~~\n```` x\n````\n"), [[2, "a\n```\n~~~\n```` x"]]);
});

test("AC-2: an unclosed mermaid fence runs to the end; inline mentions and other info words are not blocks", () => {
  assert.deepEqual(lines("text ```mermaid``` here\n```mermaidx\nx\n```\n``` mermaid`x\n```mermaid\nlast"), [[7, "last"]]);
  assert.deepEqual(lines("```mermaid\r\na\r\n```\r\n"), [[2, "a"]]);
  assert.deepEqual(lines("x\r```mermaid\ra\rb\r```\r"), [[3, "a\nb"]]);   // a lone CR ends a line too
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "fw-mmd-"));
  for (const [f, t] of Object.entries(files)) writeFileSync(path.join(root, f), t);
  return root;
}

test("AC-1: a broken block is MERMAID-PARSE at its first line; a good one and non-.md files pass", { skip }, async () => {
  const root = tree({ "a.md": "# a\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n```mermaid\nflowchart LR\n  A[x --> B\n```\n", "b.txt": "```mermaid\nnope\n```\n" });
  const r = await makeMermaidChecker().run(["a.md", "b.txt"], root);
  assert.ok(r.ok);
  assert.deepEqual(r.value.map((f) => `${f.rule} ${f.file}:${f.line}`), ["MERMAID-PARSE a.md:9"]);
  assert.match(r.value[0].message, /mermaid parse failed: \S/);
  assert.match(r.value[0].symbol!, /^mermaid@[0-9a-f]{8}$/);
  // moving the block keeps its fingerprint
  const moved = tree({ "a.md": "intro\n\n\n```mermaid\nflowchart LR\n  A[x --> B\n```\n" });
  const r2 = await makeMermaidChecker().run(["a.md"], moved);
  assert.ok(r2.ok); assert.equal(r2.value[0].fingerprint, r.value[0].fingerprint);
  // a copy of the same broken block in the same file gets its own fingerprint
  const copied = tree({ "a.md": "```mermaid\nflowchart LR\n  A[x --> B\n```\n\n```mermaid\nflowchart LR\n  A[x --> B\n```\n" });
  const r3 = await makeMermaidChecker().run(["a.md"], copied);
  assert.ok(r3.ok); assert.equal(new Set(r3.value.map((f) => f.fingerprint)).size, 2);
  assert.ok(r3.value.some((f) => f.fingerprint === r.value[0].fingerprint));
});

test("AC-3: mermaid that cannot load fails the whole check, even with no blocks", async () => {
  const checker = makeMermaidChecker(() => Promise.reject(new Error("no module")));
  const r = await checker.run(["a.md"], tree({ "a.md": "# no blocks\n" }));
  assert.equal(r.ok, false);
  await assert.rejects(runChecks(checker, [], [], "/", new Set(), []), /cannot load mermaid: no module/);
});
