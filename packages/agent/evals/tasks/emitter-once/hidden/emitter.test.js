import test from "node:test";
import assert from "node:assert/strict";
import { Emitter } from "../../src/emitter.js";
test("once fires once", () => { const e = new Emitter(); let n = 0; e.once("p", () => n++); e.emit("p"); e.emit("p"); assert.equal(n, 1); });
test("once gets args", () => { const e = new Emitter(); let v; e.once("p", (a, b) => (v = a + b)); e.emit("p", 2, 3); assert.equal(v, 5); });
test("off removes once", () => { const e = new Emitter(); let n = 0; const h = () => n++; e.once("p", h); e.off("p", h); e.emit("p"); assert.equal(n, 0); });
test("removal during emit", () => {
  const e = new Emitter(); const calls = [];
  const a = () => { calls.push("a"); e.off("p", a); }; const b = () => calls.push("b");
  e.on("p", a); e.on("p", b); e.emit("p"); assert.deepEqual(calls, ["a", "b"]);
});
test("two onces", () => { const e = new Emitter(); const calls = []; e.once("p", () => calls.push(1)); e.once("p", () => calls.push(2)); e.emit("p"); e.emit("p"); assert.deepEqual(calls, [1, 2]); });
test("on still works", () => { const e = new Emitter(); let n = 0; e.on("p", () => n++); e.emit("p"); e.emit("p"); assert.equal(n, 2); });
