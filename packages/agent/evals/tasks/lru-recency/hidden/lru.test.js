import test from "node:test";
import assert from "node:assert/strict";
import { LRUCache } from "../../src/lru.js";
test("get refreshes", () => {
  const c = new LRUCache(2);
  c.set("a", 1); c.set("b", 2); c.get("a"); c.set("c", 3);
  assert.equal(c.get("a"), 1); assert.equal(c.get("b"), undefined); assert.equal(c.get("c"), 3);
});
test("update existing does not evict", () => {
  const c = new LRUCache(2);
  c.set("a", 1); c.set("b", 2); c.set("a", 10);
  assert.equal(c.size, 2); assert.equal(c.get("a"), 10); assert.equal(c.get("b"), 2);
});
test("update refreshes", () => {
  const c = new LRUCache(2);
  c.set("a", 1); c.set("b", 2); c.set("a", 3); c.set("c", 4);
  assert.equal(c.get("b"), undefined); assert.equal(c.get("a"), 3);
});
test("missing key", () => assert.equal(new LRUCache(1).get("x"), undefined));
test("falsy values are cached", () => {
  const c = new LRUCache(2); c.set("z", 0); c.set("y", 1); c.get("z"); c.set("x", 2);
  assert.equal(c.get("z"), 0); assert.equal(c.get("y"), undefined);
});
