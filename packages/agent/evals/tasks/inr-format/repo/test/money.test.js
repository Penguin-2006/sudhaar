import test from "node:test";
import assert from "node:assert/strict";
import { formatINR } from "../src/money.js";

test("small", () => {
  assert.equal(formatINR(999), "₹999.00");
});
