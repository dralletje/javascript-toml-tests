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
 * Test 3: Non-TOML result detection
 * Wraps each registered test in an assert.throws to verify the non-TOML error.
 */
describe("Test 3: Non-TOML result detection", () => {
  function nonTomlReturner(input: string, _options: any): any {
    if (input === "return-undefined") return { value: undefined };
    if (input === "return-function") return { fn: () => {} };
    return input;
  }

  const expectThrowsHarness: TestHarness = {
    describe,
    it: (name, fn) => it(name, () => {
      assert.throws(fn, (err: Error) => {
        assert.match(err.message, /non-toml-result\.toml:\d+:/);
        assert.match(err.message, /non-TOML-expressible/);
        return true;
      });
    }),
    equal: assert.deepStrictEqual,
  };

  toml_test(fixture("non-toml-result.toml"), nonTomlReturner, expectThrowsHarness, "non-toml-result.toml");
});

/**
 * Test 4: Source line numbers in error messages
 * Verifies that when a source parameter is provided, error messages include the source:line format.
 */
describe("Test 4: Source line numbers in error messages", () => {
  function alwaysFails(input: string, _options: any): any {
    throw new Error("intentional failure");
  }

  const sourceLineHarness: TestHarness = {
    describe,
    it: (name, fn) => it(name, () => {
      assert.throws(fn, (err: Error) => {
        // When source is provided, error should include "test.toml:N:" format
        assert.match(err.message, /test\.toml:\d+:/);
        return true;
      });
    }),
    equal: assert.deepStrictEqual,
  };

  // Create a minimal TOML with a test
  const minimalToml = `
[[tests]]
name = "test 1"
input = "hello"
output = "hello"
`;

  toml_test(minimalToml, alwaysFails, sourceLineHarness, "test.toml");
});
