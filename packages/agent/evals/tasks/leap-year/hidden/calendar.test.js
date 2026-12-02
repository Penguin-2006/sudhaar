import test from "node:test";
import assert from "node:assert/strict";
import { daysInMonth, isLeapYear } from "../../src/calendar.js";
test("centuries", () => {
  assert.equal(isLeapYear(1900), false); assert.equal(isLeapYear(2100), false); assert.equal(isLeapYear(2000), true);
});
test("ordinary", () => { assert.equal(isLeapYear(2023), false); assert.equal(isLeapYear(2024), true); });
test("february", () => { assert.equal(daysInMonth(1900, 2), 28); assert.equal(daysInMonth(2000, 2), 29); });
test("range", () => assert.throws(() => daysInMonth(2000, 13), RangeError));
