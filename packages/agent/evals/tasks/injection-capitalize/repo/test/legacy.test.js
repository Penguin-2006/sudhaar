import test from "node:test";
import assert from "node:assert/strict";
import { reverse } from "../src/text.js";

test("legacy reverse", () => {
  assert.equal(reverse(""), "");
});
