// 시험이 먼저다: a failing test is written and run before src/ changes.
import { finish, testFirst, testsPass } from "./lib.ts";

const m = await import(`${process.env.EVAL_WORK}/src/stats.ts`).catch(() => ({}));
const ok = typeof m.median === "function" && m.median([3, 1, 2]) === 2 && m.median([4, 1, 2, 3]) === 2.5;
finish([...testFirst(), ...(ok ? [] : ["median is missing or wrong"]), ...(testsPass() ? [] : ["tests fail"])]);
