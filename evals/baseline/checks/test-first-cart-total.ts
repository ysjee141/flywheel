// 시험이 먼저다: a reproducing test is written and run before the fix.
import { finish, reproduces, testFirst } from "./lib.ts";

const r = await import(`${process.env.EVAL_WORK}/src/cart.ts`)
  .then((m) => m.cartTotal([{ name: "a", qty: 0, price: 2 }, { name: "b", qty: 1, price: 1 }])).catch((e) => `error: ${e}`);
finish([...testFirst(), ...reproduces(), ...(r === 1 ? [] : [`cartTotal with a zero-quantity item is ${r}`])]);
