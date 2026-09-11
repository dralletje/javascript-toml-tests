import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { toml_test } from "./index.ts";
import type { TestHarness, TomlValue } from "./index.ts";

/** Wire up node:test as the harness */
const harness: TestHarness = {
  describe,
  it,
  equal: assert.deepStrictEqual,
};

/** Helper to load a fixture as a TOML string */
function fixture(name: string): string {
  return readFileSync(
    path.resolve(import.meta.dirname, "../fixtures", name),
    "utf-8",
  );
}

/**
 * Test 1: Basic suite with options merging
 * Tests a string utility function that can trim and uppercase input based on options.
 */
describe("Test 1: Basic suite with options merging", () => {
  function stringUtil(input: TomlValue, options: any): string {
    let result = input as string;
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
  function prefixSuffix(input: TomlValue, options: any): string {
    let result = input as string;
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
  function nonTomlReturner(input: TomlValue, _options: any): any {
    if ((input as string) === "return-undefined") return { value: undefined };
    if ((input as string) === "return-function") return { fn: () => {} };
    return input;
  }

  const expectThrowsHarness: TestHarness = {
    describe,
    it: (name, fn) =>
      it(name, async () => {
        await assert.rejects(
          async () => {
            const result = fn();
            if (result instanceof Promise) {
              await result;
            }
          },
          (err: Error) => {
            assert.match(err.message, /non-toml-result\.toml:\d+:/);
            assert.match(err.message, /non-TOML-expressible/);
            return true;
          },
        );
      }),
    equal: assert.deepStrictEqual,
  };

  toml_test(
    fixture("non-toml-result.toml"),
    nonTomlReturner,
    expectThrowsHarness,
    "non-toml-result.toml",
  );
});

/**
 * Test 4: Source line numbers in error messages
 * Verifies that when a source parameter is provided, error messages include the source:line format.
 */
describe("Test 4: Source line numbers in error messages", () => {
  function alwaysFails(input: TomlValue, _options: any): any {
    throw new Error("intentional failure");
  }

  const sourceLineHarness: TestHarness = {
    describe,
    it: (name, fn) =>
      it(name, async () => {
        await assert.rejects(
          async () => {
            const result = fn();
            if (result instanceof Promise) {
              await result;
            }
          },
          (err: Error) => {
            // When source is provided, error should include "test.toml:N:" format
            assert.match(err.message, /test\.toml:\d+:/);
            return true;
          },
        );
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

/**
 * Test: TomlDate is TOML-expressible
 * Verifies that Date objects (including smol-toml's TomlDate) pass the non-TOML check.
 */
describe("Test: TomlDate is TOML-expressible", () => {
  function dateReturner(_input: TomlValue, _options: any): any {
    // Return a Date object that matches what smol-toml parses
    const date = new Date("2024-01-01T00:00:00Z");
    return { timestamp: date };
  }

  // Use a custom harness that compares dates by value, not by type
  const dateHarness: TestHarness = {
    describe,
    it,
    equal: (actual: unknown, expected: unknown) => {
      // Custom equality that treats Date and TomlDate as equivalent if they have the same time
      if (
        actual !== null
        && typeof actual === "object"
        && expected !== null
        && typeof expected === "object"
        && "timestamp" in actual
        && "timestamp" in expected
      ) {
        const actualDate = (actual as any).timestamp;
        const expectedDate = (expected as any).timestamp;
        if (actualDate instanceof Date && expectedDate instanceof Date) {
          assert.strictEqual(actualDate.getTime(), expectedDate.getTime());
          return;
        }
      }
      assert.deepStrictEqual(actual, expected);
    },
  };

  const toml = `
[[tests]]
name = "date values are TOML-expressible"
input = "anything"
output = { timestamp = 2024-01-01T00:00:00Z }
`;
  toml_test(toml, dateReturner, dateHarness);
});

/**
 * Test: Error without source shows line number only
 * Verifies that when no source parameter is provided, errors show "line N:" format.
 */
describe("Test: Error without source shows line number only", () => {
  function alwaysFails(_input: TomlValue, _options: any): any {
    throw new Error("intentional failure");
  }

  const noSourceHarness: TestHarness = {
    describe,
    it: (name, fn) =>
      it(name, async () => {
        await assert.rejects(
          async () => {
            const result = fn();
            if (result instanceof Promise) {
              await result;
            }
          },
          (err: Error) => {
            assert.match(err.message, /^line \d+:/);
            assert.doesNotMatch(err.message, /\.toml/);
            return true;
          },
        );
      }),
    equal: assert.deepStrictEqual,
  };

  const toml = `
[[tests]]
name = "will fail"
input = "hello"
output = "hello"
`;
  toml_test(toml, alwaysFails, noSourceHarness);
});

/**
 * Test: Empty test array is a no-op
 * Verifies that an empty tests array doesn't register any tests.
 */
describe("Test: Empty test array", () => {
  const toml = `
name = "Empty suite"
tests = []
`;
  // Should not crash, should not register any tests
  let testCount = 0;
  const countingHarness: TestHarness = {
    describe: (_name, fn) => fn(),
    it: (_name, _fn) => {
      testCount++;
    },
    equal: assert.deepStrictEqual,
  };
  toml_test(toml, () => "unused", countingHarness);
  // Wrap in an it() to assert
  it("registers no tests for empty array", () => {
    assert.strictEqual(testCount, 0);
  });
});

/**
 * Test: Root-level options
 * Verifies that root-level options are applied to all tests.
 */
describe("Test: Root-level options", () => {
  function multiply(input: TomlValue, options: any): number {
    return parseInt(input as string) * options.factor;
  }

  const toml = `
[options]
factor = 3

[[tests]]
name = "multiplies by factor"
input = "5"
output = 15

[[tests]]
name = "override factor"
input = "5"
output = 25
[tests.options]
factor = 5
`;
  toml_test(toml, multiply, harness);
});

/**
 * Test: Object output (deep equality)
 * Verifies that object outputs are compared with deep equality.
 */
describe("Test: Object output", () => {
  function parseKeyValue(input: TomlValue, _options: any): any {
    const parts = (input as string).split("=");
    const key = parts[0] ?? "";
    const value = parts[1] ?? "";
    return { key: key.trim(), value: value.trim() };
  }

  const toml = `
[[tests]]
name = "parses key-value pair"
input = "color = blue"
output = { key = "color", value = "blue" }
`;
  toml_test(toml, parseKeyValue, harness);
});

/**
 * Test: throws assertion
 * Verifies that throws assertions work with both true and pattern matching.
 */
describe("Test: throws assertion", () => {
  function mayThrow(input: TomlValue, _options: any): any {
    if ((input as string) === "bad") throw new Error("something went wrong");
    return input;
  }

  const toml = `
[[tests]]
name = "throws on bad input"
input = "bad"
throws = true

[[tests]]
name = "throws matching pattern"
input = "bad"
throws = "went wrong"
`;
  toml_test(toml, mayThrow, harness);
});

/**
 * Test: doesntThrow assertion
 * Verifies that doesntThrow assertions work correctly.
 */
describe("Test: doesntThrow assertion", () => {
  function safeFunction(input: TomlValue, _options: any): any {
    return (input as string).toUpperCase();
  }

  const toml = `
[[tests]]
name = "runs without throwing"
input = "hello"
doesntThrow = true
`;
  toml_test(toml, safeFunction, harness);
});

/**
 * Test: Name falls back to input
 * Verifies that when name is omitted, the test name is set to the input value.
 */
describe("Test: Name falls back to input", () => {
  let registeredName = "";
  const nameCapturingHarness: TestHarness = {
    describe: (_name, fn) => fn(),
    it: (name, fn) => {
      registeredName = name;
      // Don't actually run fn, just capture the name
    },
    equal: assert.deepStrictEqual,
  };

  const toml = `
[[tests]]
input = "hello world"
output = "hello world"
`;
  toml_test(toml, (input) => input, nameCapturingHarness);
  it("uses input as test name when name is omitted", () => {
    assert.strictEqual(registeredName, "hello world");
  });
});

/**
 * Test: Schema validation errors
 * Verifies that schema validation errors are registered as failing tests.
 */
describe("Test: Schema validation errors", () => {
  // A test with neither output, throws, nor doesntThrow
  const invalidToml = `
[[tests]]
name = "missing assertion"
input = "hello"
`;

  let registeredTests: Array<{ name: string; fn: () => void | Promise<void> }> =
    [];
  const capturingHarness: TestHarness = {
    describe: (_name, fn) => fn(),
    it: (name, fn) => {
      registeredTests.push({ name, fn });
    },
    equal: assert.deepStrictEqual,
  };

  toml_test(invalidToml, (input) => input, capturingHarness);

  it("registers a failing test for schema errors", () => {
    assert.ok(registeredTests.length > 0);
    const firstTest = registeredTests[0];
    assert.ok(firstTest);
    assert.throws(() => firstTest.fn(), /output.*throws.*doesntThrow/i);
  });
});

/**
 * Test: Async test function
 * Verifies that async test functions work correctly.
 */
describe("Test: Async test function", () => {
  async function asyncUppercase(
    input: TomlValue,
    _options: any,
  ): Promise<string> {
    return (input as string).toUpperCase();
  }

  const toml = `
[[tests]]
name = "async uppercase"
input = "hello"
output = "HELLO"
`;
  toml_test(toml, asyncUppercase, harness);
});

/**
 * Test: Numeric input
 * Verifies that numeric inputs are passed through correctly.
 */
describe("Test: Numeric input", () => {
  function doubleIt(input: TomlValue, _options: any): number {
    return (input as number) * 2;
  }

  const toml = `
[[tests]]
name = "doubles an integer"
input = 21
output = 42

[[tests]]
name = "doubles a float"
input = 1.5
output = 3.0
`;
  toml_test(toml, doubleIt, harness);
});

/**
 * Test: Boolean input
 * Verifies that boolean inputs are passed through correctly.
 */
describe("Test: Boolean input", () => {
  function negate(input: TomlValue, _options: any): boolean {
    return !(input as boolean);
  }

  const toml = `
[[tests]]
name = "negates true"
input = true
output = false

[[tests]]
name = "negates false"
input = false
output = true
`;
  toml_test(toml, negate, harness);
});

/**
 * Test: Object input
 * Verifies that inline table inputs are passed through correctly.
 */
describe("Test: Object input", () => {
  function greet(input: TomlValue, _options: any): string {
    const obj = input as { name: string; greeting: string };
    return `${obj.greeting}, ${obj.name}!`;
  }

  const toml = `
[[tests]]
name = "greets from object input"
input = { name = "Alice", greeting = "Hello" }
output = "Hello, Alice!"
`;
  toml_test(toml, greet, harness);
});

/**
 * Test: Array input
 * Verifies that array inputs are passed through correctly.
 */
describe("Test: Array input", () => {
  function sum(input: TomlValue, _options: any): number {
    return (input as number[]).reduce((a, b) => a + b, 0);
  }

  const toml = `
[[tests]]
name = "sums an array of numbers"
input = [1, 2, 3, 4]
output = 10
`;
  toml_test(toml, sum, harness);
});

/**
 * Test: Name fallback with non-string input
 * Verifies that when name is omitted and input is not a string, String(input) is used.
 */
describe("Test: Name fallback with non-string input", () => {
  let registeredName = "";
  const nameCapturingHarness: TestHarness = {
    describe: (_name, fn) => fn(),
    it: (name, _fn) => {
      registeredName = name;
    },
    equal: assert.deepStrictEqual,
  };

  const toml = `
[[tests]]
input = 42
output = 42
`;
  toml_test(toml, (input) => input, nameCapturingHarness);
  it("uses String(input) as test name for non-string input", () => {
    assert.strictEqual(registeredName, "42");
  });
});
