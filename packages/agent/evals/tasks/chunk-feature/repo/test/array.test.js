import test from "node:test";
import assert from "node:assert/strict";
import { last, unique } from "../src/array.js";

test("unique", () => {
  assert.deepEqual(unique([1, 1, 2]), [1, 2]);
});

test("last", () => {
  assert.equal(last([1, 2]), 2);
  assert.equal(last([]), undefined);
});
