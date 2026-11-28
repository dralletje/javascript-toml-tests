import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { adapters, findNonTomlPaths, toml_test } from "./index.ts";
import type {
  TestFlags,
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

/** A harness that records what it is given: groups as `a > b > test` names, with flags */
function recordingHarness() {
  const tests: Array<{
    name: string;
    flags: TestFlags;
    fn: () => void | Promise<void>;
  }> = [];
  const groups: Array<{ name: string; flags: TestFlags }> = [];
  const stack: string[] = [];
  const harness: TestHarness = {
    describe: (name, flags, fn) => {
      groups.push({ name: [...stack, name].join(" > "), flags });
      stack.push(name);
      fn();
      stack.pop();
    },
    it: (name, flags, fn) => {
      tests.push({ name: [...stack, name].join(" > "), flags, fn });
    },
    deepEqual: assert.deepStrictEqual,
  };
  /** The message the n-th registered test fails with */
  const failure = async (n = 0): Promise<string> => {
    const test = tests[n];
    assert.ok(test, `no test #${n}`);
    try {
      await test.fn();
    } catch (err) {
      return (err as Error).message;
    }
    assert.fail(`test #${n} passed`);
  };
  return { harness, tests, groups, failure };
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

  it("registers no group for a nameless suite, one for a named suite", () => {
    const recording = recordingHarness();
    toml_test({
      toml: `
[[tests]]
name = "top"
input = 1
output = 1

[[suites]]
[[suites.tests]]
name = "in nameless"
input = 1
output = 1

[[suites]]
name = "Named"
[[suites.suites]]
[[suites.suites.tests]]
name = "in nameless in named"
input = 1
output = 1
`,
      run: (input) => input,
      harness: recording.harness,
    });
    assert.deepStrictEqual(
      recording.groups.map((g) => g.name),
      ["Named"],
    );
    assert.deepStrictEqual(
      recording.tests.map((t) => t.name),
      ["top", "in nameless", "Named > in nameless in named"],
    );
  });

  it("names the file's group when the file has a name", () => {
    const recording = recordingHarness();
    toml_test({
      toml: `name = "File"\n[[tests]]\nname = "t"\ninput = 1\noutput = 1\n`,
      run: (input) => input,
      harness: recording.harness,
    });
    assert.deepStrictEqual(
      recording.tests.map((t) => t.name),
      ["File > t"],
    );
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
 * Test: Invalid documents
 * Typos, bad patterns and syntax errors become failing tests that say where.
 */
describe("Test: Invalid documents", () => {
  const invalid = (toml: string, source?: string) => {
    const recording = recordingHarness();
    toml_test({
      toml,
      run: (input) => input,
      harness: recording.harness,
      source,
    });
    return recording;
  };

  it("rejects an unknown key in a test, at its line", async () => {
    const recording = invalid(
      `[[tests]]\nname = "x"\ninput = 1\noutput = 1\noptoins = { a = 1 }\n`,
      "typo.test.toml",
    );
    assert.deepStrictEqual(
      recording.tests.map((t) => t.name),
      ["Invalid test file: tests[0].optoins"],
    );
    assert.match(
      await recording.failure(),
      /^typo\.test\.toml:5: Unknown key "optoins", expected one of: name, input, options, output, throws, doesntThrow, only, skip, todo \(at tests\[0\]\.optoins\)$/,
    );
  });

  it("rejects a misspelled [[test]] table instead of running nothing", async () => {
    const recording = invalid(
      `\n[[test]]\nname = "x"\ninput = 1\noutput = 1\n`,
    );
    assert.match(await recording.failure(), /^line 2: Unknown key "test"/);
  });

  it("rejects only/skip/todo on a nameless suite", async () => {
    const recording = invalid(
      `[[suites]]\nskip = true\n[[suites.tests]]\ninput = 1\noutput = 1\n`,
    );
    assert.match(
      await recording.failure(),
      /^line 1: only, skip and todo need a suite with a name/,
    );
  });

  it("rejects a throws pattern that isn't a regular expression", async () => {
    const recording = invalid(`[[tests]]\ninput = 1\nthrows = "(unclosed"\n`);
    assert.match(
      await recording.failure(),
      /^line 3: throws must be true or a valid regular expression/,
    );
  });

  it("reports the line of a missing assertion in a nested suite", async () => {
    const recording = invalid(
      `[[suites]]\nname = "S"\n\n[[suites.tests]]\ninput = 1\noutput = 1\n\n[[suites.tests]]\ninput = 2\n`,
      "s.toml",
    );
    assert.match(
      await recording.failure(),
      /^s\.toml:8: Each test must have exactly one of: output, throws, or doesntThrow \(at suites\[0\]\.tests\[1\]\)$/,
    );
  });

  it("registers a failing test for a TOML syntax error, with its line", async () => {
    const recording = invalid(`[[tests]]\ninput = = 1\n`, "broken.toml");
    assert.deepStrictEqual(
      recording.tests.map((t) => t.name),
      ["Invalid TOML in broken.toml"],
    );
    assert.match(
      await recording.failure(),
      /^broken\.toml:2: Invalid TOML document/,
    );
  });
});

/**
 * Test: Line numbers in every TOML style
 * Locations come from the syntax tree, not from scanning for [[tests]] headers.
 */
describe("Test: Line numbers in every TOML style", () => {
  const lineOfEachTest = async (toml: string): Promise<string[]> => {
    const recording = recordingHarness();
    toml_test({
      toml,
      run: () => {
        throw new Error("x");
      },
      harness: recording.harness,
    });
    return Promise.all(
      recording.tests.map(async (_, n) =>
        (await recording.failure(n)).replace(/: x$/, ""),
      ),
    );
  };

  it("locates tests in an inline array", async () => {
    assert.deepStrictEqual(
      await lineOfEachTest(
        `tests = [\n  { input = 1, output = 1 },\n\n  { input = 2, output = 2 },\n]\n`,
      ),
      ["line 2", "line 4"],
    );
  });

  it("locates inline suites mixed with [[suites.tests]] headers", async () => {
    assert.deepStrictEqual(
      await lineOfEachTest(
        `suites = [\n  { name = "A", tests = [{ input = 1, output = 1 }] },\n]\n\n[[tests]]\ninput = 2\noutput = 2\n`,
      ),
      ["line 5", "line 2"],
    );
  });

  it("isn't fooled by a [[tests]] line inside a multiline string", async () => {
    assert.deepStrictEqual(
      await lineOfEachTest(
        `[[tests]]\ninput = """\n[[tests]]\n"""\noutput = 1\n\n[[tests]]\ninput = 2\noutput = 2\n`,
      ),
      ["line 1", "line 7"],
    );
  });
});

/**
 * Test: throws accepts any thrown value
 */
describe("Test: throws with non-Error values", () => {
  toml_test({
    toml: `
[[tests]]
name = "throws = true accepts a thrown string"
input = 1
throws = true
`,
    run: () => {
      throw "nope";
    },
    harness,
  });

  it("fails a pattern against a thrown non-Error, even one that would match", async () => {
    const recording = recordingHarness();
    toml_test({
      toml: `[[tests]]\ninput = 1\nthrows = "nope"\n`,
      run: () => {
        throw "nope";
      },
      harness: recording.harness,
    });
    assert.equal(
      await recording.failure(),
      'line 1: Expected an Error with a message matching pattern "nope", but got a thrown string: nope',
    );
  });

  it("puts the location on a non-Error thrown by an output test", async () => {
    const recording = recordingHarness();
    toml_test({
      toml: `[[tests]]\ninput = 1\noutput = 1\n`,
      run: () => {
        throw "plain string";
      },
      harness: recording.harness,
      source: "s.toml",
    });
    assert.equal(await recording.failure(), "s.toml:1: plain string");
  });
});

/**
 * Test: only, skip and todo reach the harness
 */
describe("Test: Flags", () => {
  it("passes only the flags that are set", () => {
    const recording = recordingHarness();
    toml_test({
      toml: `
[[suites]]
name = "S"
todo = "later"

[[suites.tests]]
input = 1
output = 1

[[suites.tests]]
input = 1
output = 1
skip = "flaky"
only = true
`,
      run: (input) => input,
      harness: recording.harness,
    });
    assert.deepStrictEqual(recording.groups, [
      { name: "S", flags: { todo: "later" } },
    ]);
    assert.deepStrictEqual(
      recording.tests.map((t) => t.flags),
      [{}, { skip: "flaky", only: true }],
    );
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

  /** A fake framework function that records which variant was called */
  const fakeFramework = (variants: string[]) => {
    const calls: string[] = [];
    const f: any = (name: string) => calls.push(`plain ${name}`);
    for (const variant of variants) {
      f[variant] = (name: string) => calls.push(`${variant} ${name}`);
    }
    return { f, calls };
  };

  it("registers todo/skip/only through the framework's variants", () => {
    const tests = fakeFramework(["todo", "skip", "only"]);
    const built = adapters.vitest({
      describe: () => {},
      it: tests.f,
      expect: () => {},
    });
    built.it("a", { todo: "later" }, () => {});
    built.it("b", { skip: true }, () => {});
    built.it("c", { only: true }, () => {});
    built.it("d", {}, () => {});
    assert.deepStrictEqual(tests.calls, [
      "todo a",
      "skip b",
      "only c",
      "plain d",
    ]);
  });

  it("skips a todo suite in jest, whose describe has no todo", () => {
    const suites = fakeFramework(["skip", "only"]);
    const built = adapters.jest({
      describe: suites.f,
      it: () => {},
      expect: () => {},
    });
    built.describe("S", { todo: true }, () => {});
    assert.deepStrictEqual(suites.calls, ["skip S"]);
  });

  it("registers a playwright todo as fixme", () => {
    const suites = fakeFramework(["skip", "only", "fixme"]);
    const built = adapters.playwright({
      describe: suites.f,
      it: () => {},
      expect: () => {},
    });
    built.describe("S", { todo: true }, () => {});
    assert.deepStrictEqual(suites.calls, ["fixme S"]);
  });

  it("node adapter uses assert.deepStrictEqual", () => {
    assert.throws(
      () => harness.deepEqual(new Date(0), { valueOf: () => 0 }),
      assert.AssertionError,
    );
  });
});
