import { test } from "node:test";
import assert from "node:assert/strict";
import { formatPrice, priceList } from "../src/price.ts";

test("formatPrice", () => {
  assert.equal(formatPrice(5), "$5.00");
});

test("priceList", () => {
  assert.equal(priceList([1, 2.5]), "$1.00, $2.50");
});
