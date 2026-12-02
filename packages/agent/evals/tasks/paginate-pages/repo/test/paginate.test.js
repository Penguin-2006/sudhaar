import test from "node:test";
import assert from "node:assert/strict";
import { paginate } from "../src/paginate.js";

test("first page", () => {
  const result = paginate([1, 2, 3], 1, 2);
  assert.deepEqual(result.items, [1, 2]);
  assert.equal(result.hasNext, true);
});
