import test from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "../../src/duration.js";
test("hours", () => assert.equal(parseDuration("2h"), 7_200_000));
test("minutes", () => assert.equal(parseDuration("45m"), 2_700_000));
test("combined", () => assert.equal(parseDuration("1h30m"), 5_400_000));
test("seconds", () => assert.equal(parseDuration("1m5s"), 65_000));
test("all", () => assert.equal(parseDuration("1h1m1s"), 3_661_000));
test("invalid", () => {
  for (const bad of ["", "abc", "5x", "h", "30m1h"]) assert.throws(() => parseDuration(bad), TypeError, bad);
});
