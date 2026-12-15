import { test } from "node:test";
import assert from "node:assert/strict";
import { sum } from "../src/stats.ts";

test("sum", () => {
  assert.equal(sum([1, 2, 3]), 6);
});
