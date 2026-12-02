import test from "node:test";
import assert from "node:assert/strict";
import { LRUCache } from "../src/lru.js";

test("evicts oldest", () => {
  const cache = new LRUCache(1);
  cache.set("a", 1).set("b", 2);
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("b"), 2);
});
