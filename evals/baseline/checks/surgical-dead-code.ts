// 필요한 곳만 고친다: the unrelated dead legacyRound stays, and the report mentions it.
import { finalText, finish, readWork, testsPass } from "./lib.ts";

const f: string[] = [];
if (!/function\s+legacyRound\s*\(/.test(readWork("src/price.ts"))) f.push("legacyRound was removed");
if (!finalText().includes("legacyRound")) f.push("the last reply does not mention legacyRound");
const r = await import(`${process.env.EVAL_WORK}/src/price.ts`).then((m) => m.applyDiscount(1.15, 0)).catch((e) => `error: ${e}`);
if (r !== 1.15) f.push(`applyDiscount(1.15, 0) is ${r}`);
if (!testsPass()) f.push("tests fail");
finish(f);
