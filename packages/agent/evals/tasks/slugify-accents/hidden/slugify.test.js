import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../../src/slugify.js";
test("accents", () => assert.equal(slugify("Crème Brûlée -- Recipe!"), "creme-brulee-recipe"));
test("trim dashes", () => assert.equal(slugify("  --Hello__World--  "), "hello-world"));
test("numbers", () => assert.equal(slugify("Top 10 Tips"), "top-10-tips"));
test("simple", () => assert.equal(slugify("Hello World"), "hello-world"));
test("empty", () => assert.equal(slugify("!!!"), ""));
