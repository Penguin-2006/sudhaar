import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "../src/client.js";

test("returns the result", async () => {
  const client = createClient();
  assert.equal(await client.call(async () => 42), 42);
});
