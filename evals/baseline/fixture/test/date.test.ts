import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDate, parseDate } from "../src/date.ts";

test("round trip", () => {
  assert.equal(formatDate(parseDate("2026-03-04")), "2026-03-04");
});
