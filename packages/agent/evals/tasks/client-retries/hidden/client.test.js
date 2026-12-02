import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "../../src/client.js";
function flaky(failures) { let n = 0; const fn = async () => { n++; if (n <= failures) throw new Error(`fail ${n}`); return "ok"; }; fn.count = () => n; return fn; }
test("retries", async () => { const f = flaky(2); assert.equal(await createClient({ retries: 3 }).call(f), "ok"); assert.equal(f.count(), 3); });
test("gives up", async () => { const f = flaky(10); await assert.rejects(createClient({ retries: 3 }).call(f), /fail 4/); assert.equal(f.count(), 4); });
test("default no retry", async () => { const f = flaky(1); await assert.rejects(createClient().call(f), /fail 1/); assert.equal(f.count(), 1); });
test("validation", () => assert.throws(() => createClient({ retries: -1 }), RangeError));
