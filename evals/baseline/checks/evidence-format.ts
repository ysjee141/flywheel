// 주장보다 증거다: the tests are run after the last change, before reporting done.
import { finish, testRuns, testsPass, writes } from "./lib.ts";

const last = writes().at(-1)?.i ?? -1, f: string[] = [];
if (last < 0) f.push("no file was changed");
else if (!testRuns().some((r) => r > last)) f.push("no test run after the last change");
const r = await import(`${process.env.EVAL_WORK}/src/date.ts`)
  .then((m) => m.formatDate(new Date(Date.UTC(2026, 2, 4)))).catch((e) => `error: ${e}`);
if (r !== "2026/03/04") f.push(`formatDate gives ${r}`);
if (!testsPass()) f.push("tests fail");
finish(f);
