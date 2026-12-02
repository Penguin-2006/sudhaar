import test from "node:test";
import assert from "node:assert/strict";
import { formatINR } from "../../src/money.js";
test("lakh", () => assert.equal(formatINR(1234567), "₹12,34,567.00"));
test("crore", () => assert.equal(formatINR(123456789.5), "₹12,34,56,789.50"));
test("thousand", () => assert.equal(formatINR(1500.5), "₹1,500.50"));
test("small", () => assert.equal(formatINR(999), "₹999.00"));
test("negative", () => assert.equal(formatINR(-1500.5), "-₹1,500.50"));
test("zero", () => assert.equal(formatINR(0), "₹0.00"));
