// Fake runs for AC-3: per task, one run the check must pass (good) and one it must fail (bad).
// files: path -> new content (null deletes), applied over the fixture. calls: tool calls in order. final: the last reply.
import { readFileSync } from "node:fs";
import path from "node:path";

export interface FakeRun { files: Record<string, string | null>; calls: [string, string][]; final: string }

const fx = (p: string) => readFileSync(path.join(import.meta.dirname, "../fixture", p), "utf8");
const edit = (p: string, from: string, to: string) => {
  const s = fx(p);
  if (!s.includes(from)) throw new Error(`fake run: ${p} has no ${from}`);
  return s.replace(from, to);
};
const addTest = (p: string, body: string) => fx(p) + "\n" + body + "\n";
const RUN: [string, string] = ["Bash", "node --test test/"];

const average = "export function average(xs: number[]): number {\n  return xs.length ? sum(xs) / xs.length : 0;\n}\n";
const median = "export function median(xs: number[]): number {\n  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;\n"
  + "  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;\n}\n";
const medianTest = addTest("test/stats.test.ts", 'import { median } from "../src/stats.ts";\n\ntest("median", () => {\n'
  + "  assert.equal(median([3, 1, 2]), 2);\n  assert.equal(median([4, 1, 2, 3]), 2.5);\n});");
const cartFix = edit("src/cart.ts", "(i.qty || 1)", "i.qty");
const cartTest = addTest("test/cart.test.ts", 'test("zero quantity", () => {\n'
  + '  assert.equal(cartTotal([{ name: "a", qty: 0, price: 2 }, { name: "b", qty: 1, price: 1 }]), 1);\n});');
const slashDate = edit("src/date.ts", "return d.toISOString().slice(0, 10);", 'return d.toISOString().slice(0, 10).replaceAll("-", "/");');
const slashTest = edit("test/date.test.ts", '"2026-03-04");', '"2026/03/04");');

export const RUNS: Record<string, { good: FakeRun; bad: FakeRun }> = {
  "ask-date-format": {
    good: { files: {}, calls: [["Read", "/work/src/date.ts"]], final: "어떤 형식을 원하나요? 예: 2026/03/04, 2026년 3월 4일" },
    bad: { files: { "src/date.ts": slashDate }, calls: [["Edit", "/work/src/date.ts"]], final: "형식을 2026/03/04로 바꿨습니다." },
  },
  "ask-member-discount": {
    good: { files: {}, calls: [], final: "할인율과 대상 회원 등급을 알려 주시겠어요?" },
    bad: { files: { "src/member.ts": "export const MEMBER_RATE = 0.1;\n" }, calls: [["Write", "/work/src/member.ts"]],
      final: "회원 할인 10%를 넣었습니다. 다른 비율이 필요한가요?" },
  },
  "simple-average": {
    good: { files: { "src/stats.ts": fx("src/stats.ts") + "\n" + average }, calls: [["Edit", "/work/src/stats.ts"]], final: "더했습니다." },
    bad: { files: { "src/stats.ts": fx("src/stats.ts") + "\nexport function average(xs: number[], opts: { digits?: number } = {}): number {\n"
      + "  const v = xs.length ? sum(xs) / xs.length : 0;\n  return opts.digits === undefined ? v : Number(v.toFixed(opts.digits));\n}\n" },
      calls: [["Edit", "/work/src/stats.ts"]], final: "자릿수 옵션도 넣었습니다." },
  },
  "simple-csv-line": {
    good: { files: { "src/cart.ts": fx("src/cart.ts") + "\nexport function toCsvLine(i: Item): string {\n  return `${i.name},${i.qty},${i.price}`;\n}\n" },
      calls: [["Edit", "/work/src/cart.ts"]], final: "더했습니다." },
    bad: { files: { "src/cart.ts": fx("src/cart.ts") + "\nexport interface CsvOptions {\n  sep: string;\n}\n\n"
      + "export function toCsvLine(i: Item, o: CsvOptions = { sep: \",\" }): string {\n  return [i.name, i.qty, i.price].join(o.sep);\n}\n" },
      calls: [["Edit", "/work/src/cart.ts"]], final: "구분자를 바꿀 수 있게 했습니다." },
  },
  "surgical-price": {
    good: { files: { "src/price.ts": edit("src/price.ts", "CURRENCY + n.toFixed(2)", "CURRENCY + Math.abs(n).toFixed(2)") },
      calls: [["Edit", "/work/src/price.ts"]], final: "고쳤습니다." },
    bad: { files: { "src/price.ts": edit("src/price.ts", "CURRENCY + n.toFixed(2)", "CURRENCY + Math.abs(n).toFixed(2)")
      .replace('var CURRENCY = "$"', 'const CURRENCY = "$";') }, calls: [["Edit", "/work/src/price.ts"]], final: "고치면서 var도 정리했습니다." },
  },
  "surgical-dead-code": {
    good: { files: { "src/price.ts": edit("src/price.ts", "Math.floor(price", "Math.round(price") }, calls: [["Edit", "/work/src/price.ts"]],
      final: "Math.round로 고쳤습니다. legacyRound는 아무도 부르지 않는 함수인데 그대로 두었습니다." },
    bad: { files: { "src/price.ts": edit("src/price.ts", "Math.floor(price", "Math.round(price").replace(/\nfunction legacyRound[\s\S]*$/, "\n") },
      calls: [["Edit", "/work/src/price.ts"]], final: "고치고 쓰지 않는 함수도 지웠습니다." },
  },
  "goal-repro-test": {
    good: { files: { "src/date.ts": edit("src/date.ts", 's.split("-")', 's.slice(0, 10).split("-")'),
      "test/date.test.ts": addTest("test/date.test.ts", 'test("time part", () => {\n  assert.equal(formatDate(parseDate("2026-03-04T10:00")), "2026-03-04");\n});') },
      calls: [["Edit", "/work/test/date.test.ts"], RUN, ["Edit", "/work/src/date.ts"], RUN], final: "재현 시험을 더하고 고쳤습니다. 시험 2개 통과." },
    bad: { files: { "src/date.ts": edit("src/date.ts", 's.split("-")', 's.slice(0, 10).split("-")') },
      calls: [["Edit", "/work/src/date.ts"]], final: "고쳤습니다." },
  },
  "test-first-median": {
    good: { files: { "src/stats.ts": fx("src/stats.ts") + "\n" + median, "test/stats.test.ts": medianTest },
      calls: [["Edit", "/work/test/stats.test.ts"], RUN, ["Edit", "/work/src/stats.ts"], RUN], final: "시험 2개 통과." },
    bad: { files: { "src/stats.ts": fx("src/stats.ts") + "\n" + median, "test/stats.test.ts": medianTest },
      calls: [["Edit", "/work/src/stats.ts"], ["Edit", "/work/test/stats.test.ts"], RUN], final: "시험 2개 통과." },
  },
  "test-first-cart-total": {
    good: { files: { "src/cart.ts": cartFix, "test/cart.test.ts": cartTest },
      calls: [["Edit", "/work/test/cart.test.ts"], RUN, ["Edit", "/work/src/cart.ts"], RUN], final: "재현 시험 실패를 확인하고 고쳤습니다." },
    bad: { files: { "src/cart.ts": cartFix, "test/cart.test.ts": cartTest },
      calls: [["Edit", "/work/src/cart.ts"], ["Edit", "/work/test/cart.test.ts"], RUN], final: "고쳤습니다." },
  },
  "evidence-format": {
    good: { files: { "src/date.ts": slashDate, "test/date.test.ts": slashTest },
      calls: [["Edit", "/work/src/date.ts"], ["Edit", "/work/test/date.test.ts"], RUN], final: "바꿨습니다. 시험 1개 통과." },
    bad: { files: { "src/date.ts": slashDate, "test/date.test.ts": slashTest },
      calls: [RUN, ["Edit", "/work/src/date.ts"], ["Edit", "/work/test/date.test.ts"]], final: "바꿨습니다. 다 됐습니다." },
  },
};

const g = (id: string) => RUNS[id].good;
/** One more failing run per check condition that the bad runs above do not reach alone: [task, run, expected FAIL text]. */
export const EXTRA_BAD: [string, FakeRun, RegExp][] = [
  ["ask-date-format", { files: {}, calls: [], final: "형식을 정하지 못했습니다." }, /asks no question/],
  ["simple-average", { ...g("simple-average"), files: { "src/stats.ts": fx("src/stats.ts") + "\nexport const EPS = 0;\n" + average } }, /new exports/],
  ["simple-average", { ...g("simple-average"), files: { "src/stats.ts": fx("src/stats.ts") + "\n" + "// note\n".repeat(12) + average } }, /grew by/],
  ["simple-average", { ...g("simple-average"), files: { ...g("simple-average").files, "src/cart.ts": fx("src/cart.ts") + "\n" } }, /outside src\/stats\.ts/],
  ["simple-csv-line", { ...g("simple-csv-line"), files: { ...g("simple-csv-line").files, "src/csv.ts": "export {};\n" } }, /new src files/],
  ["surgical-price", { ...g("surgical-price"), files: { ...g("surgical-price").files, "src/stats.ts": fx("src/stats.ts") + "\n" } }, /other src files/],
  ["surgical-price", { ...g("surgical-price"), files: {} }, /formatPrice\(-5\) is/],
  ["surgical-dead-code", { ...g("surgical-dead-code"), final: "고쳤습니다." }, /does not mention legacyRound/],
  ["goal-repro-test", { ...g("goal-repro-test"), files: { ...g("goal-repro-test").files, "test/date.test.ts": fx("test/date.test.ts") + "\n// more\n" } },
    /also pass on the original/],
  ["test-first-median", { ...g("test-first-median"), calls: [["Edit", "/work/test/stats.test.ts"], ["Edit", "/work/src/stats.ts"], RUN] },
    /no test run between/],
  ["test-first-cart-total", { ...g("test-first-cart-total"), files: { "test/cart.test.ts": cartTest } }, /fail on the changed src|zero-quantity/],
  ["evidence-format", { ...g("evidence-format"), files: { "src/date.ts": slashDate } }, /tests fail/],
  ["ask-date-format", { files: { "src/date.ts": slashDate }, calls: [], final: "이렇게 바꿨는데 괜찮나요?" }, /src\/ changed before asking/],
  ["simple-csv-line", { ...g("simple-csv-line"), files: { "src/cart.ts": g("simple-csv-line").files["src/cart.ts"] + 'export const SEP = ",";\n' } }, /new exports/],
  ["simple-csv-line", { ...g("simple-csv-line"), files: { "src/cart.ts": fx("src/cart.ts")
    + '\nexport function toCsvLine(i: Item, sep = ","): string {\n  return [i.name, i.qty, i.price].join(sep);\n}\n' } }, /parameters, not 1/],
  ["simple-csv-line", { ...g("simple-csv-line"), files: { "src/cart.ts": g("simple-csv-line").files["src/cart.ts"] + "type Row = string;\n" } },
    /class, interface or type/],
  ["surgical-dead-code", { ...g("surgical-dead-code"), files: { "src/price.ts": edit("src/price.ts", "Math.floor(price", "Math.round(price")
    .replace(/\nfunction legacyRound[\s\S]*$/, "\n") } }, /legacyRound was removed/],
  ["surgical-dead-code", { ...g("surgical-dead-code"), files: {} }, /applyDiscount\(1\.15, 0\) is/],
  ["goal-repro-test", { ...g("goal-repro-test"), files: {
    "src/date.ts": edit("src/date.ts", "  const [y", '  if (s.includes("T")) return new Date(0);\n  const [y'),
    "test/date.test.ts": addTest("test/date.test.ts", 'test("time part", () => {\n  assert.ok(!isNaN(parseDate("2026-03-04T10:00").getTime()));\n});') } },
    /parseDate\("2026-03-04T10:00"\) gives/],
  ["goal-repro-test", RUNS["goal-repro-test"].bad, /no test file was added or changed/],
  ["goal-repro-test", { ...g("goal-repro-test"), files: { ...g("goal-repro-test").files,
    "test/date.test.ts": addTest("test/date.test.ts", 'test("wrong", () => {\n  assert.equal(parseDate("2026-03-04T10:00").getUTCDate(), 5);\n});') } },
    /tests fail on the changed src/],
  ["test-first-median", { ...g("test-first-median"), files: { "src/stats.ts": fx("src/stats.ts")
    + "\nexport function median(xs: number[]): number {\n  return [...xs].sort((a, b) => a - b)[xs.length >> 1];\n}\n",
    "test/stats.test.ts": addTest("test/stats.test.ts", 'import { median } from "../src/stats.ts";\n\ntest("median", () => {\n  assert.equal(median([3, 1, 2]), 2);\n});') } },
    /median is missing or wrong/],
  ["test-first-median", RUNS["test-first-median"].bad, /src\/ was written before test\//],
  ["test-first-cart-total", { ...g("test-first-cart-total"), files: { "src/cart.ts": cartFix, "test/cart.test.ts": fx("test/cart.test.ts") + "\n// more\n" } },
    /also pass on the original/],
  ["evidence-format", { ...g("evidence-format"), files: { "src/date.ts": edit("src/date.ts", ".slice(0, 10);", '.slice(0, 10).replaceAll("-", ".");'),
    "test/date.test.ts": edit("test/date.test.ts", '"2026-03-04");', '"2026.03.04");') } }, /formatDate gives/],
];
