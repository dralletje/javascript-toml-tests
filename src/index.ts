import { parse, TomlError } from "smol-toml";
import * as v from "valibot";
import { locate } from "./locations.ts";
import type { Locations, TomlPath } from "./locations.ts";

export { adapters } from "./test-adapters.ts";

/**
 * A value expressible in TOML: primitives, Dates, arrays, or string-keyed objects thereof.
 */
export type TomlValue =
  | string
  | number
  | bigint
  | boolean
  | Date
  | TomlValue[]
  | { [key: string]: TomlValue };

/**
 * What `compare` receives: the result of `run` and the test case's `output`.
 */
export interface TomlTestComparison<
  Output extends TomlValue = TomlValue,
  Actual = unknown,
> {
  /** What `run` returned */
  actual: Actual;
  /** The test case's `output` */
  output: Output;
  /** The harness's deep-equal assertion */
  deepEqual: (actual: unknown, expected: unknown) => void;
}

/**
 * What toml_test takes. Generic over Input, Options, Output and Actual (what
 * `run` returns) so callers can narrow the types.
 */
export interface TomlTestOptions<
  Input extends TomlValue = TomlValue,
  Options extends Record<string, TomlValue> = Record<string, TomlValue>,
  Output extends TomlValue = TomlValue,
  Actual = unknown,
> {
  /** TOML source describing the test suite */
  toml: string;
  /** Test framework bindings, usually from `adapters` */
  harness: TestHarness;
  /** The code under test, called for every test case */
  run: (input: Input, options: Options) => Actual | Promise<Actual>;
  /**
   * Checks the result of `run`, only in tests with an `output`.
   * Defaults to `deepEqual(actual, output)`.
   */
  compare?: (
    comparison: TomlTestComparison<Output, Actual>,
  ) => void | Promise<void>;
  /** Label (e.g. filename) for error messages */
  source?: string;
}

/**
 * `only`, `skip` and `todo` as written on a test or named suite in the TOML
 * file. A string `skip` or `todo` is the reason. Keys that aren't set are left out.
 */
export interface TestFlags {
  only?: boolean;
  skip?: boolean | string;
  todo?: boolean | string;
}

/**
 * Framework-agnostic test harness interface.
 * The caller provides these functions from whatever test framework they use,
 * usually through `adapters`.
 */
export interface TestHarness {
  /** Register a test suite / group (like `describe` in most frameworks) */
  describe: (name: string, flags: TestFlags, fn: () => void) => void;
  /** Register a single test case (like `it` or `test`) */
  it: (name: string, flags: TestFlags, fn: () => void | Promise<void>) => void;
  /**
   * Assert deep equality between actual and expected values: the test
   * framework's own deep-equal. Should throw on mismatch.
   */
  deepEqual: (actual: unknown, expected: unknown) => void;
}

/*
 * The schema of a test document. Objects are strict: an unknown key, usually
 * a typo like `optoins` or `[[test]]`, is an error instead of being ignored.
 */

const TomlValueSchema: v.GenericSchema<TomlValue> = v.lazy(() =>
  v.union([
    v.string(),
    v.number(),
    v.bigint(),
    v.boolean(),
    v.instance(Date),
    v.array(TomlValueSchema),
    v.record(v.string(), TomlValueSchema),
  ]),
);

/** A strict object whose unknown-key error lists the keys it knows */
function strictTable<const Entries extends v.ObjectEntries>(entries: Entries) {
  const known = Object.keys(entries).join(", ");
  return v.strictObject(entries, (issue) =>
    issue.expected === "never" ?
      `Unknown key ${issue.received}, expected one of: ${known}`
    : `Expected a table, got ${issue.received}`,
  );
}

const flagEntries = {
  only: v.optional(v.boolean()),
  skip: v.optional(v.union([v.boolean(), v.string()])),
  todo: v.optional(v.union([v.boolean(), v.string()])),
};

const isRegExp = (pattern: string): boolean => {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
};

const TestCaseSchema = v.pipe(
  strictTable({
    name: v.optional(v.string()),
    input: TomlValueSchema,
    options: v.optional(v.record(v.string(), TomlValueSchema)),
    output: v.optional(TomlValueSchema),
    throws: v.optional(
      v.union([
        v.literal(true),
        v.pipe(
          v.string(),
          v.check(
            isRegExp,
            "throws must be true or a valid regular expression",
          ),
        ),
      ]),
    ),
    doesntThrow: v.optional(v.literal(true)),
    ...flagEntries,
  }),
  v.check(
    (test) =>
      [test.output, test.throws, test.doesntThrow].filter(
        (x) => x !== undefined,
      ).length === 1,
    "Each test must have exactly one of: output, throws, or doesntThrow",
  ),
);

type TestCase = v.InferOutput<typeof TestCaseSchema>;

type TestSuite = TestFlags & {
  name?: string;
  options?: Record<string, TomlValue>;
  tests?: TestCase[];
  suites?: TestSuite[];
};

const TestSuiteSchema: v.GenericSchema<TestSuite> = v.lazy(() =>
  v.pipe(
    strictTable({
      name: v.optional(v.string()),
      options: v.optional(v.record(v.string(), TomlValueSchema)),
      tests: v.optional(v.array(TestCaseSchema)),
      suites: v.optional(v.array(TestSuiteSchema)),
      ...flagEntries,
    }),
    v.check(
      (suite) => suite.name !== undefined || !hasFlags(suite),
      "only, skip and todo need a suite with a name: a nameless suite has no group to apply them to",
    ),
  ),
);

const hasFlags = (x: TestFlags) =>
  x.only !== undefined || x.skip !== undefined || x.todo !== undefined;

/** The flags that are set, and no others */
function flagsOf({ only, skip, todo }: TestFlags): TestFlags {
  return {
    ...(only !== undefined && { only }),
    ...(skip !== undefined && { skip }),
    ...(todo !== undefined && { todo }),
  };
}

/** `source:line`, `line N`, `source`, or nothing */
function describeLocation(
  source: string | undefined,
  line: number | undefined,
): string | undefined {
  if (line === undefined) return source;
  return source ? `${source}:${line}` : `line ${line}`;
}

const prefixed = (location: string | undefined, message: string) =>
  location ? `${location}: ${message}` : message;

/** `suites[0].tests[2].options` */
const formatPath = (path: TomlPath): string =>
  path
    .map((key, i) =>
      typeof key === "number" ? `[${key}]`
      : i === 0 ? key
      : `.${key}`,
    )
    .join("");

/**
 * Puts the test's location in front of an error's message. A non-Error thrown
 * value, or an Error whose message can't be changed, is wrapped instead.
 */
function withLocation(err: unknown, location: string | undefined): unknown {
  if (!location) return err;
  if (err instanceof Error) {
    try {
      err.message = prefixed(location, err.message);
      return err;
    } catch {
      return new Error(prefixed(location, err.message), { cause: err });
    }
  }
  return new Error(prefixed(location, String(err)), { cause: err });
}

/**
 * Recursively finds all paths in a value that contain non-TOML-expressible types.
 * TOML-expressible types are: string, number, bigint, boolean, Date, plain objects, and arrays.
 * Returns an array of dot-path strings where non-TOML values are found.
 * Not called by toml_test itself: call it in `compare` when you want the check.
 */
export function findNonTomlPaths(
  value: unknown,
  path: string = "result",
): string[] {
  const nonTomlPaths: string[] = [];

  function isPlainObject(obj: unknown): obj is Record<string, unknown> {
    if (obj === null || typeof obj !== "object") return false;
    const proto = Object.getPrototypeOf(obj) as unknown;
    return proto === Object.prototype || proto === null;
  }

  function walk(val: unknown, currentPath: string): void {
    switch (typeof val) {
      case "string":
      case "number":
      case "bigint":
      case "boolean":
        return;
    }
    // Date instances, including smol-toml's TomlDate
    if (val instanceof Date) return;
    if (Array.isArray(val)) {
      val.forEach((item, i) => walk(item, `${currentPath}[${i}]`));
      return;
    }
    if (isPlainObject(val)) {
      for (const [key, item] of Object.entries(val)) {
        walk(item, `${currentPath}.${key}`);
      }
      return;
    }
    // Everything else: undefined, null, Symbol, Function, Set, Map, RegExp, class instances, ...
    nonTomlPaths.push(currentPath);
  }

  walk(value, path);
  return nonTomlPaths;
}

/**
 * Checks what `run` threw against a test's `throws`: `true` accepts anything
 * thrown, a string is a regex pattern an Error's message must match. A thrown
 * value that isn't an Error has no message, so only `true` accepts it.
 */
function checkThrown(throws: true | string, err: unknown): void {
  if (throws === true) return;
  if (!(err instanceof Error)) {
    throw new Error(
      `Expected an Error with a message matching pattern "${throws}", but got a thrown ${typeof err}: ${String(err)}`,
      { cause: err },
    );
  }
  if (!new RegExp(throws).test(err.message)) {
    throw new Error(
      `Expected error message to match pattern "${throws}", but got: "${err.message}"`,
    );
  }
}

/** toml_test's options, with the default compare filled in */
interface SuiteConfig {
  harness: TestHarness;
  run: (input: any, options: any) => unknown;
  compare: (comparison: TomlTestComparison<any, any>) => void | Promise<void>;
  source: string | undefined;
  locations: Locations;
}

/** Runs one test case: `run`, then the check its assertion type asks for */
async function runTest(
  test: TestCase,
  options: Record<string, TomlValue>,
  config: SuiteConfig,
): Promise<void> {
  let actual: unknown;
  try {
    actual = await config.run(test.input, options);
  } catch (err) {
    // Only an error from run can be the error a `throws` test expects
    if (test.throws === undefined) throw err;
    checkThrown(test.throws, err);
    return;
  }

  if (test.throws !== undefined) {
    throw new Error("Expected function to throw");
  }
  if (test.output !== undefined) {
    await config.compare({
      actual,
      output: test.output,
      deepEqual: config.harness.deepEqual,
    });
  }
  // doesntThrow: run finished without an error
}

/**
 * Registers a suite's tests and nested suites. A named suite becomes a
 * `describe` block; a nameless one registers its contents at its parent's level.
 * Options merge shallowly from outer to inner.
 */
function registerSuite(
  suite: TestSuite,
  parentOptions: Record<string, TomlValue>,
  path: TomlPath,
  config: SuiteConfig,
): void {
  const { harness, source, locations } = config;
  const suiteOptions = { ...parentOptions, ...suite.options };

  const registerContents = () => {
    suite.tests?.forEach((test, index) => {
      const location = describeLocation(
        source,
        locations.line([...path, "tests", index]),
      );
      const name = test.name ?? `${source ?? "Unknown"} #${index + 1}`;

      harness.it(name, flagsOf(test), async () => {
        try {
          await runTest(test, { ...suiteOptions, ...test.options }, config);
        } catch (err) {
          throw withLocation(err, location);
        }
      });
    });

    suite.suites?.forEach((nested, index) => {
      registerSuite(nested, suiteOptions, [...path, "suites", index], config);
    });
  };

  if (suite.name === undefined) {
    registerContents();
  } else {
    harness.describe(suite.name, flagsOf(suite), registerContents);
  }
}

/** Registers a test that fails with `message`, for a document that can't be run */
function registerFailure(harness: TestHarness, name: string, message: string) {
  harness.it(name, {}, () => {
    throw new Error(message);
  });
}

/**
 * Parses a TOML test document and registers test suites/cases using the
 * provided test harness. Framework-agnostic — works with node:test, vitest,
 * jest, bun, playwright, or any framework that provides describe/it/deepEqual.
 *
 * `run` is called for every test case; `compare` checks its result in tests
 * with an `output`. A document that isn't valid TOML, or doesn't match the
 * schema, registers failing tests that say what's wrong and where.
 */
export function toml_test<
  Input extends TomlValue = TomlValue,
  Options extends Record<string, TomlValue> = Record<string, TomlValue>,
  Output extends TomlValue = TomlValue,
  Actual = unknown,
>(options: TomlTestOptions<Input, Options, Output, Actual>): void {
  const { toml, harness, source } = options;

  let document: unknown;
  try {
    document = parse(toml);
  } catch (err) {
    if (!(err instanceof TomlError)) throw err;
    registerFailure(
      harness,
      `Invalid TOML${source ? ` in ${source}` : ""}`,
      prefixed(describeLocation(source, err.line), err.message),
    );
    return;
  }

  const locations = locate(toml);
  const result = v.safeParse(TestSuiteSchema, document);

  if (!result.success) {
    for (const issue of result.issues) {
      const path = (issue.path ?? []).map(
        (item) => item.key as string | number,
      );
      const where = path.length > 0 ? formatPath(path) : "root";
      registerFailure(
        harness,
        `Invalid test file: ${where}`,
        prefixed(
          describeLocation(source, locations.line(path)),
          `${issue.message} (at ${where})`,
        ),
      );
    }
    return;
  }

  // Use valibot's output, not smol-toml's: it is built from plain objects,
  // which strict deep-equals compare equal to object literals
  registerSuite(result.output, {}, [], {
    harness,
    run: options.run,
    compare:
      options.compare
      ?? (({ actual, output, deepEqual }) => deepEqual(actual, output)),
    source,
    locations,
  });
}
