// KPI-06, extra-1, extra-2 (DS-05 10) and the counting rule (Q-08) for TypeScript and Python.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import path from "node:path";

const noDeps = !existsSync(path.join(import.meta.dirname, "../node_modules"));
const skip = noDeps && "needs tools/checks/node_modules (not in fwb verify's clean clone)";
const { checkFile } = noDeps ? { checkFile: () => [] } : await import("../loc/check.ts");

const body = (n: number, line = "  x++;") => Array(n).fill(line).join("\n");
/** A TS function of exactly n code lines (signature and closing brace included). */
const tsFn = (name: string, n: number) => `function ${name}() {\n${body(n - 2)}\n}`;
const pyFn = (name: string, n: number) => `def ${name}():\n${body(n - 1, "    x = 1")}`;
const rules = (fs: { rule: string; symbol?: string; measured?: number }[]) => fs.map((f) => `${f.rule} ${f.symbol} ${f.measured ?? ""}`.trim());

test("KPI-06: 51 lines fail, 30 lines without a reason fail, 25 pass (TS and Python)", { skip }, () => {
  assert.deepEqual(rules(checkFile("a.ts", [tsFn("big", 51), tsFn("mid", 30), tsFn("ok", 25)].join("\n"))), ["LOC-51 big 51", "LOC-26 mid 30"]);
  assert.deepEqual(rules(checkFile("a.py", [pyFn("big", 51), pyFn("mid", 30), pyFn("ok", 25)].join("\n"))), ["LOC-51 big 51", "LOC-26 mid 30"]);
});

test("extra-2: LOC-EXCEPTION right above passes 26-50 with a 10+ character reason, never 51+", { skip }, () => {
  const why = "// LOC-EXCEPTION: 상태 전이 표를 한곳에 두어야 읽기 쉽다.";
  assert.deepEqual(rules(checkFile("a.ts", `${why}\n${tsFn("mid", 30)}`)), []);
  assert.deepEqual(rules(checkFile("a.ts", `// LOC-EXCEPTION: 짧음\n${tsFn("mid", 30)}`)), ["LOC-REASON mid 30"]);
  assert.deepEqual(rules(checkFile("a.ts", `${why}\n\n${tsFn("mid", 30)}`)), ["LOC-26 mid 30"]);   // not right above
  assert.deepEqual(rules(checkFile("a.ts", `${why}\n${tsFn("big", 51)}`)), ["LOC-51 big 51"]);
  assert.deepEqual(rules(checkFile("a.py", `# LOC-EXCEPTION: 파서 단계를 한 함수에 둔다.\n${pyFn("mid", 30)}`)), []);
});

test("extra-1: blank and comment-only lines do not count; strings that look like comments do", { skip }, () => {
  const mixed = ["function f() {", body(8), ...Array(10).fill(""), ...Array(10).fill("  // note"), "}"].join("\n");
  assert.deepEqual(rules(checkFile("a.ts", mixed)), []);
  // 22 code lines: counting the 10 blank or the 10 comment lines would make 32 and fail
  const blank = (c: string, a: string[]) => ["function f() {", body(20), ...a, "}"].join("\n").replace("function f() {", c);
  for (const extra of [Array(10).fill(""), Array(10).fill("  // note"), Array(10).fill("  /* note */")])
    assert.deepEqual(rules(checkFile("a.ts", blank("function f() {", extra))), []);
  const pyMixed = ["def f():", body(9, "    x = 1"), ...Array(10).fill(""), ...Array(10).fill("    # note"), "    return x"].join("\n");
  assert.deepEqual(rules(checkFile("a.py", pyMixed)), []);
  // 22 code lines with 10 blank or comment lines before the last statement: counting them would make 32 and fail
  for (const extra of [Array(10).fill(""), Array(10).fill("    # note")])
    assert.deepEqual(rules(checkFile("a.py", ["def f():", body(20, "    x = 1"), ...extra, "    return x"].join("\n"))), []);
  const py = ["def f():", "    s = '''", ...Array(27).fill("# not a comment"), "'''", ...Array(10).fill("    # note"), "    return s"].join("\n");
  assert.deepEqual(rules(checkFile("a.py", py)), ["LOC-26 f 31"]);
});

test("JSX: comment and blank text lines do not count, text lines are numbered from the text start", { skip }, () => {
  const jsx = ["function F() {", "  return (", "    <div>", ...Array(30).fill("      {/* note */}"), "    </div>", "  );", "}"].join("\n");
  assert.deepEqual(rules(checkFile("a.tsx", jsx)), []);
  const text = ["function T() {", "  return <p>", "    hello", ...Array(30).fill(""), "    world", "  </p>;", "}"].join("\n");
  assert.deepEqual(rules(checkFile("a.tsx", text)), []);
  // exact count: blank lines before the text must not shift it; 4 code lines + 30 text lines = 34
  const lead = ["function T() {", "  return <p>", ...Array(30).fill(""), ...Array(30).fill("    word"), "  </p>;", "}"].join("\n");
  assert.deepEqual(rules(checkFile("a.tsx", lead)), ["LOC-26 T 34"]);
  // shifted by the 6 leading line breaks, "word" would land on a blank line inside next() and make it 26
  const next = ["function next() {", ...Array(8).fill(""), body(23), "}"].join("\n");
  const after = `${["function T() {", "  return <p>", ...Array(5).fill(""), "    word", "  </p>;", "}"].join("\n")}\n${next}`;
  assert.deepEqual(rules(checkFile("a.tsx", after)), []);
  // U+2028 and a lone CR are line breaks for the compiler; the exception comment is still found right above
  const odd = `const s = "a";\u2028const t = 1;\r// LOC-EXCEPTION: 줄 번호 체계를 컴파일러와 맞춘다.\n${tsFn("mid", 30)}`;
  assert.deepEqual(rules(checkFile("a.ts", odd)), []);
  const tpl = ["function f() {", "  const s = `", ...Array(27).fill("// not a comment"), "`;", "}"].join("\n");
  assert.deepEqual(rules(checkFile("a.ts", tpl)), ["LOC-26 f 31"]);
});

test("each function counts: methods, arrows, nested, and call callbacks by their label", { skip }, () => {
  const src = [`class A {\n  m() {\n${body(28)}\n  }\n}`, `const g = () => {\n${body(28)}\n};`,
    `function outer() {\n  function inner() {\n${body(28)}\n  }\n}`, `test("long case", () => {\n${body(28)}\n});`].join("\n");
  assert.deepEqual(rules(checkFile("a.ts", src)), ["LOC-26 A.m 30", "LOC-26 g 30", "LOC-26 outer 32", "LOC-26 outer.inner 30", "LOC-26 test(\"long case\") 30"]);
  const py = `class A:\n    def m(self):\n${body(29, "        x = 1")}\n\ndef outer():\n    def inner():\n${body(29, "        x = 1")}`;
  assert.deepEqual(rules(checkFile("a.py", py)), ["LOC-26 A.m 30", "LOC-26 outer 31", "LOC-26 outer.inner 30"]);
});

test("same-named functions get distinct symbols; TS decorators stay outside the range like Python's; a BOM is not an error", { skip }, () => {
  const obj = `const a = {\n  run() {\n${body(28)}\n  },\n};\nconst b = {\n  run() {\n${body(28)}\n  },\n};`;
  assert.deepEqual(rules(checkFile("a.ts", obj)), ["LOC-26 run 30", "LOC-26 run~2 30"]);
  const acc = `class A {\n  get v() {\n${body(28)}\n  }\n  set v(x) {\n${body(28)}\n  }\n}`;
  assert.deepEqual(rules(checkFile("a.ts", acc)), ["LOC-26 A.get v 30", "LOC-26 A.set v 30"]);
  const deco = `class A {\n  @a\n  @b()\n  // LOC-EXCEPTION: 이벤트 처리 순서를 한곳에서 보인다.\n  m() {\n${body(28)}\n  }\n}`;
  assert.deepEqual(rules(checkFile("a.ts", deco)), []);
  const py = `class A:\n    @property\n    def v(self):\n${body(29, "        x = 1")}\n    @v.setter\n    def v(self, y):\n${body(29, "        x = 1")}`;
  assert.deepEqual(rules(checkFile("a.py", py)), ["LOC-26 A.v 30", "LOC-26 A.v~2 30"]);
  assert.deepEqual(rules(checkFile("a.py", "\uFEFF" + pyFn("ok", 5))), []);
});

test("a file that does not parse is a PARSE-ERROR finding", { skip }, () => {
  assert.deepEqual(checkFile("a.ts", "function (").map((f) => f.rule), ["PARSE-ERROR"]);
  assert.deepEqual(checkFile("a.py", "def f(:\n").map((f) => f.rule), ["PARSE-ERROR"]);
  // 1000 chained additions nest the AST deeper than python's default recursion limit (fails without the raised limit)
  assert.deepEqual(checkFile("a.py", `x = ${Array(1000).fill("1").join("+")}\n`).map((f) => f.rule), []);
});
