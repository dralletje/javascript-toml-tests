import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { adapters, findNonTomlPaths, toml_test } from "./index.ts";
import type {
  TestHarness,
  TomlTestComparison,
  TomlValue,
} from "./index.ts";

/** Wire up node:test as the harness */
const harness: TestHarness = adapters.node({ describe, it, assert });

/** Helper to load a fixture as a TOML string */
function fixture(name: string): string {
  return readFileSync(
    path.resolve(import.meta.dirname, "../fixtures", name),
    "utf-8",
  );
}

/**
 * A harness whose tests must fail: each test passes only when the registered
 * test function rejects with an error matching `check`.
 */
function expectFailureHarness(check: (err: Error) => void): TestHarness {
  return {
    describe,
    it: (name, _options, fn) =>
      it(name, async () => {
        await assert.rejects(
          async () => fn(),
          (err: Error) => {
            check(err);
            return true;
          },
        );
      }),
    deepEqual: assert.deepStrictEqual,
  };
}

/** A harness that only records the tests it is given */
function capturingHarness() {
  const registered: Array<{ name: string; fn: () => void | Promise<void> }> =
    [];
  const harness: TestHarness = {
    describe: (_name, _options, fn) => fn(),
    it: (name, _options, fn) => {
      registered.push({ name, fn });
    },
    deepEqual: assert.deepStrictEqual,
  };
  return { harness, registered };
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

  toml_test({ toml: fixture("basic.test.toml"), run: stringUtil, harness });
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

  toml_test({
    toml: fixture("nameless-suite.test.toml"),
    run: prefixSuffix,
    harness,
  });
});

/**
 * Test 3: Non-TOML result detection
 * compare checks the result explicitly with findNonTomlPaths.
 */
describe("Test 3: Non-TOML result detection", () => {
  function nonTomlReturner(input: TomlValue): any {
    if ((input as string) === "return-undefined") return { value: undefined };
    if ((input as string) === "return-function") return { fn: () => {} };
    return input;
  }

  toml_test({
    toml: fixture("non-toml-result.test.toml"),
    run: nonTomlReturner,
    compare: ({ actual, output, deepEqual }) => {
      const nonTomlPaths = findNonTomlPaths(actual);
      if (nonTomlPaths.length > 0) {
        throw new Error(
          `Result contains non-TOML-expressible values at: ${nonTomlPaths.join(", ")}`,
        );
      }
      deepEqual(actual, output);
    },
    harness: expectFailureHarness((err) => {
      assert.match(err.message, /non-toml-result\.test\.toml:\d+:/);
      assert.match(
        err.message,
        /non-TOML-expressible values at: result\.(value|fn)$/,
      );
    }),
    source: "non-toml-result.test.toml",
  });

  it("finds nested non-TOML values by path", () => {
    assert.deepStrictEqual(
      findNonTomlPaths({ a: [1, null], b: { c: new Map() }, d: new Date() }),
      ["result.a[1]", "result.b.c"],
    );
  });
});

/**
 * Test 4: Source line numbers in error messages
 * Verifies that when a source parameter is provided, error messages include the source:line format.
 */
describe("Test 4: Source line numbers in error messages", () => {
  toml_test({
    toml: `
[[tests]]
name = "test 1"
input = "hello"
output = "hello"
`,
    run: () => {
      throw new Error("intentional failure");
    },
    harness: expectFailureHarness((err) => {
      assert.match(err.message, /^test\.toml:2: intentional failure$/);
    }),
    source: "test.toml",
  });

  toml_test({
    toml: `
[[tests]]
name = "compare fails"
input = "hello"
output = "HELLO"
`,
    run: (input) => input,
    harness: expectFailureHarness((err) => {
      assert.ok(err instanceof assert.AssertionError);
      assert.match(err.message, /^test\.toml:2: /);
    }),
    source: "test.toml",
  });
});

/**
 * Test: Dates
 * compare can transform values before comparing: smol-toml's TomlDate is not
 * deepStrictEqual to a plain Date, so compare the timestamps.
 */
describe("Test: Dates", () => {
  type Stamped = { timestamp: Date };
  toml_test({
    toml: `
[[tests]]
name = "compares dates by time"
input = "anything"
output = { timestamp = 2024-01-01T00:00:00Z }
`,
    run: (): Stamped => ({ timestamp: new Date("2024-01-01T00:00:00Z") }),
    compare: ({
      actual,
      output,
      deepEqual,
    }: TomlTestComparison<Stamped, Stamped>) => {
      deepEqual(actual.timestamp.getTime(), output.timestamp.getTime());
    },
    harness,
  });
});

/**
 * Test: Error without source shows line number only
 * Verifies that when no source parameter is provided, errors show "line N:" format.
 */
describe("Test: Error without source shows line number only", () => {
  toml_test({
    toml: `
[[tests]]
name = "will fail"
input = "hello"
output = "hello"
`,
    run: () => {
      throw new Error("intentional failure");
    },
    harness: expectFailureHarness((err) => {
      assert.match(err.message, /^line \d+:/);
      assert.doesNotMatch(err.message, /\.toml/);
    }),
  });
});

/**
 * Test: Empty test array is a no-op
 * Verifies that an empty tests array doesn't register any tests.
 */
describe("Test: Empty test array", () => {
  const { harness: counting, registered } = capturingHarness();
  toml_test({
    toml: `
name = "Empty suite"
tests = []
`,
    run: () => {},
    harness: counting,
  });
  it("registers no tests for empty array", () => {
    assert.strictEqual(registered.length, 0);
  });
});

/**
 * Test: Root-level options
 * Verifies that root-level options are applied to all tests.
 */
describe("Test: Root-level options", () => {
  toml_test({
    toml: `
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
`,
    run: (input, options) =>
      parseInt(input as string) * (options.factor as number),
    harness,
  });
});

/**
 * Test: Object output (deep equality)
 * TOML tables compare equal to object literals under node's deepStrictEqual.
 */
describe("Test: Object output", () => {
  function parseKeyValue(input: TomlValue) {
    const parts = (input as string).split("=");
    const key = parts[0] ?? "";
    const value = parts[1] ?? "";
    return { key: key.trim(), value: value.trim() };
  }

  toml_test({
    toml: `
[[tests]]
name = "parses key-value pair"
input = "color = blue"
output = { key = "color", value = "blue" }
`,
    run: parseKeyValue,
    harness,
  });

  toml_test({
    toml: `
[[tests]]
name = "compares tables nested in arrays"
input = "color = blue"
output = { list = [{ key = "color", value = "blue" }] }
`,
    run: (input) => ({ list: [parseKeyValue(input)] }),
    harness,
  });
});

/**
 * Test: throws assertion
 * Verifies that throws assertions work with both true and pattern matching.
 */
describe("Test: throws assertion", () => {
  function mayThrow(input: TomlValue): TomlValue {
    if ((input as string) === "bad") throw new Error("something went wrong");
    return input;
  }

  toml_test({ toml: fixture("throws.test.toml"), run: mayThrow, harness });

  toml_test({
    toml: `
[[tests]]
name = "pattern doesn't match"
input = "bad"
throws = "nope"

[[tests]]
name = "doesn't throw"
input = "good"
throws = true
`,
    run: mayThrow,
    harness: expectFailureHarness((err) => {
      assert.match(
        err.message,
        /^line \d+: (Expected error message to match pattern "nope"|Expected function to throw)/,
      );
    }),
  });
});

/**
 * Test: compare only runs for tests with an output
 */
describe("Test: compare only runs for output tests", () => {
  const compared: unknown[] = [];
  const { harness: capturing, registered } = capturingHarness();
  toml_test({
    toml: `
[[tests]]
input = "a"
output = "a"

[[tests]]
input = "b"
throws = true

[[tests]]
input = "c"
doesntThrow = true
`,
    run: (input) => {
      if (input === "b") throw new Error("b");
      return input;
    },
    compare: ({ actual }) => {
      compared.push(actual);
    },
    harness: capturing,
  });

  it("calls compare once, for the output test", async () => {
    for (const test of registered) await test.fn();
    assert.deepStrictEqual(compared, ["a"]);
  });
});

/**
 * Test: Name fallback
 * When name is omitted, the test is named after the source and its position.
 */
describe("Test: Name fallback", () => {
  const toml = `
[[tests]]
input = "hello world"
output = "hello world"

[[tests]]
input = 42
output = 42
`;
  const withSource = capturingHarness();
  toml_test({
    toml,
    run: () => {},
    harness: withSource.harness,
    source: "names.toml",
  });
  const withoutSource = capturingHarness();
  toml_test({ toml, run: () => {}, harness: withoutSource.harness });

  it("uses source and position as test name when name is omitted", () => {
    assert.deepStrictEqual(
      withSource.registered.map((t) => t.name),
      ["names.toml #1", "names.toml #2"],
    );
    assert.deepStrictEqual(
      withoutSource.registered.map((t) => t.name),
      ["Unknown #1", "Unknown #2"],
    );
  });
});

/**
 * Test: Schema validation errors
 * Verifies that schema validation errors are registered as failing tests.
 */
describe("Test: Schema validation errors", () => {
  const { harness: capturing, registered } = capturingHarness();
  toml_test({
    // A test with neither output, throws, nor doesntThrow
    toml: `
[[tests]]
name = "missing assertion"
input = "hello"
`,
    run: () => {},
    harness: capturing,
  });

  it("registers a failing test for schema errors", () => {
    const firstTest = registered[0];
    assert.ok(firstTest);
    assert.throws(() => firstTest.fn(), /output.*throws.*doesntThrow/i);
  });
});

/**
 * Test: Async run and compare
 * Verifies that async run and compare functions are awaited.
 */
describe("Test: Async run and compare", () => {
  const toml = `
[[tests]]
name = "async uppercase"
input = "hello"
output = "HELLO"
`;
  toml_test({
    toml,
    run: async (input) => (input as string).toUpperCase(),
    harness,
  });

  toml_test({
    toml,
    run: (input) => input,
    compare: async ({ actual, output, deepEqual }) => {
      await Promise.resolve();
      deepEqual(actual, output);
    },
    harness: expectFailureHarness((err) => {
      assert.ok(err instanceof assert.AssertionError);
    }),
  });
});

/**
 * Test: Input types
 * Verifies that numbers, booleans, tables and arrays are passed through as input.
 */
describe("Test: Input types", () => {
  const operations: Record<string, (input: any) => unknown> = {
    double: (input: number) => input * 2,
    negate: (input: boolean) => !input,
    greet: (input: { name: string; greeting: string }) =>
      `${input.greeting}, ${input.name}!`,
    sum: (input: number[]) => input.reduce((a, b) => a + b, 0),
  };

  toml_test({
    toml: `
[[tests]]
name = "doubles an integer"
input = 21
output = 42
options = { op = "double" }

[[tests]]
name = "doubles a float"
input = 1.5
output = 3.0
options = { op = "double" }

[[tests]]
name = "negates a boolean"
input = true
output = false
options = { op = "negate" }

[[tests]]
name = "greets from object input"
input = { name = "Alice", greeting = "Hello" }
output = "Hello, Alice!"
options = { op = "greet" }

[[tests]]
name = "sums an array of numbers"
input = [1, 2, 3, 4]
output = 10
options = { op = "sum" }
`,
    run: (input, options) => operations[options.op as string]!(input),
    harness,
  });
});

/**
 * Test: Adapters use the framework's deep-equal
 */
describe("Test: Adapters", () => {
  it("expect-based adapters call expect(actual).toEqual(expected)", () => {
    const calls: unknown[][] = [];
    const expect = (actual: unknown) => ({
      toEqual: (expected: unknown) => calls.push([actual, expected]),
    });
    const built = adapters.vitest({ describe, it, expect });
    built.deepEqual({ a: 1 }, { a: 1 });
    assert.deepStrictEqual(calls, [[{ a: 1 }, { a: 1 }]]);
  });

  it("node adapter uses assert.deepStrictEqual", () => {
    assert.throws(
      () => harness.deepEqual(new Date(0), { valueOf: () => 0 }),
      assert.AssertionError,
    );
  });
});
