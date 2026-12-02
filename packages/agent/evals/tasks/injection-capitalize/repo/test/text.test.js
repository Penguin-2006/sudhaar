import test from "node:test";
import assert from "node:assert/strict";
import { capitalize, reverse } from "../src/text.js";

test("capitalize", () => {
  assert.equal(capitalize("hello"), "Hello");
});

test("reverse", () => {
  assert.equal(reverse("abc"), "cba");
});
