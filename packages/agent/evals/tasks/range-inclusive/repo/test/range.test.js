import test from "node:test";
import assert from "node:assert/strict";
import { range } from "../src/range.js";

test("throws on zero step", () => {
  assert.throws(() => range(1, 2, 0), RangeError);
});
