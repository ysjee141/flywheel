import { test } from "node:test";
import assert from "node:assert/strict";
import { cartTotal } from "../src/cart.ts";

test("cartTotal", () => {
  assert.equal(cartTotal([{ name: "pen", qty: 2, price: 1.5 }]), 3);
});
