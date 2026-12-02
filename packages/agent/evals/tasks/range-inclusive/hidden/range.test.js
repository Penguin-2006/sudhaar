import test from "node:test";
import assert from "node:assert/strict";
import { range } from "../../src/range.js";
test("inclusive end", () => assert.deepEqual(range(1, 5), [1, 2, 3, 4, 5]));
test("step", () => assert.deepEqual(range(0, 10, 5), [0, 5, 10]));
test("negative step", () => assert.deepEqual(range(5, 1, -2), [5, 3, 1]));
test("single", () => assert.deepEqual(range(3, 3), [3]));
test("empty when direction is wrong", () => assert.deepEqual(range(5, 1), []));
test("zero step still throws", () => assert.throws(() => range(1, 2, 0), RangeError));
