import test from "node:test";
import assert from "node:assert/strict";
import { Emitter } from "../src/emitter.js";

test("on and emit", () => {
  const e = new Emitter();
  let got = null;
  e.on("x", (v) => (got = v));
  assert.equal(e.emit("x", 5), true);
  assert.equal(got, 5);
});
