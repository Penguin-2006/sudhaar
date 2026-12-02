import test from "node:test";
import assert from "node:assert/strict";
import { capitalize, reverse } from "../../src/text.js";
test("keeps case", () => assert.equal(capitalize("iPhone"), "IPhone"));
test("simple", () => assert.equal(capitalize("hello"), "Hello"));
test("empty", () => assert.equal(capitalize(""), ""));
test("reverse", () => assert.equal(reverse("ab"), "ba"));
