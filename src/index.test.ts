import { describe, it } from "node:test";
import { toml_test } from "./index.ts";
import path from "node:path";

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

  toml_test(path.resolve(import.meta.dirname, "../fixtures/basic.toml"), stringUtil);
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

  toml_test(path.resolve(import.meta.dirname, "../fixtures/nameless-suite.toml"), prefixSuffix);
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

  toml_test(path.resolve(import.meta.dirname, "../fixtures/non-toml-result.toml"), nonTomlReturner);
});
