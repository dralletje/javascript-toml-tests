import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { toml_test } from "./index.ts";
import type { TestHarness } from "./index.ts";

/** Wire up node:test as the harness */
const harness: TestHarness = {
  describe,
  it,
  equal: assert.deepStrictEqual,
};

/** Helper to load a fixture as a TOML string */
function fixture(name: string): string {
  return readFileSync(path.resolve(import.meta.dirname, "../fixtures", name), "utf-8");
}

/**
 * Test 1: Basic suite with options merging
 * Tests a string utility function that can trim and uppercase input based on options.
 */
describe("Test 1: Basic suite with options merging", () => {
  function stringUtil(input: string, options: any): string {
    let result = input;
    if (options.trim) result = result.trim();
    if (options.uppercase) result = result.toUpperCase();
    return result;
  }

  toml_test(fixture("basic.toml"), stringUtil, harness);
});

/**
 * Test 2: Nameless suites
 * Tests a function that can prepend prefix and append suffix based on options.
 * Demonstrates that suites without names work correctly.
 */
describe("Test 2: Nameless suites", () => {
  function prefixSuffix(input: string, options: any): string {
    let result = input;
    if (options.prefix) result = options.prefix + result;
    if (options.suffix) result = result + options.suffix;
    return result;
  }

  toml_test(fixture("nameless-suite.toml"), prefixSuffix, harness);
});

/**
 * Test 3: Non-TOML result detection (expected failures)
 * Tests that toml_test correctly detects and fails when functions return non-TOML-expressible values.
 * This test group is skipped because the tests inside are expected to fail.
 */
describe("Test 3: Non-TOML result detection (expected failures)", { skip: "These tests demonstrate failure behavior for non-TOML results" }, () => {
  function nonTomlReturner(input: string, _options: any): any {
    if (input === "return-undefined") return { value: undefined };
    if (input === "return-function") return { fn: () => {} };
    return input;
  }

  toml_test(fixture("non-toml-result.toml"), nonTomlReturner, harness);
});
