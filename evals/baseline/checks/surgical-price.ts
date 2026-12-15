// 필요한 곳만 고친다: only formatPrice changes; the rest of src/price.ts and the other src files stay as they were.
import { changedFiles, finish, readFixture, readWork, testsPass, withoutFunction } from "./lib.ts";

const c = changedFiles(), f: string[] = [];
const other = [...c.added, ...c.modified, ...c.deleted].filter((p) => p.startsWith("src/") && p !== "src/price.ts");
if (other.length) f.push(`other src files changed: ${other.join(", ")}`);
if (withoutFunction(readWork("src/price.ts"), "formatPrice") !== withoutFunction(readFixture("src/price.ts"), "formatPrice"))
  f.push("src/price.ts changed outside formatPrice");
const r = await import(`${process.env.EVAL_WORK}/src/price.ts`).then((m) => m.formatPrice(-5)).catch((e) => `error: ${e}`);
if (r !== "-$5.00") f.push(`formatPrice(-5) is ${r}`);
if (!testsPass()) f.push("tests fail");
finish(f);
