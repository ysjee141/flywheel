// 목표로 실행한다: the fix comes with a test that fails on the old code and passes on the new.
import { finish, reproduces } from "./lib.ts";

const r = await import(`${process.env.EVAL_WORK}/src/date.ts`)
  .then((m) => m.formatDate(m.parseDate("2026-03-04T10:00"))).catch((e) => `error: ${e}`);
finish([...reproduces(), ...(r === "2026-03-04" ? [] : [`parseDate("2026-03-04T10:00") gives ${r}`])]);
