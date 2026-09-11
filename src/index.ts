import { parse } from "smol-toml";
import { z } from "zod";
import type { SuiteOpts, TestOpts } from "./test-adapters.ts";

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
 * Type alias for the function under test.
 * Generic over Input, Options, and Output so callers can narrow the types.
 * Defaults preserve backward compatibility with untyped usage.
 */
export type TomlTestFn<
  Input extends TomlValue = TomlValue,
  Options extends Record<string, TomlValue> = Record<string, TomlValue>,
  Output extends TomlValue = TomlValue,
> = (input: Input, options: Options) => Output | Promise<Output>;

/**
 * Recursive structure mirroring suite nesting, containing only line numbers.
 */
interface SuiteLineInfo {
  testLines: number[]; // line number for each [[tests]] entry at this level
  suiteLines: SuiteLineInfo[]; // line info for each [[suites]] entry
}

/**
 * Zod schemas for validating the TOML test document structure.
 */

// A TOML value: string, number, bigint, boolean, Date, or recursively arrays/objects of TOML values
const TomlValueSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.bigint(),
    z.boolean(),
    z.instanceof(Date),
    z.array(TomlValueSchema),
    z.record(z.string(), TomlValueSchema),
  ]),
);

// A single test case — name is optional (falls back to stringified input)
// Exactly one of: output, throws, doesntThrow must be present
const TestCaseSchema = z
  .object({
    name: z.string().optional(),
    input: TomlValueSchema,
    output: TomlValueSchema.optional(),
    throws: z.union([z.literal(true), z.string()]).optional(),
    doesntThrow: z.literal(true).optional(),
    options: z.record(z.string(), TomlValueSchema).optional(),

    /// Would love to implement these universally, but I'm afraid
    only: z.boolean().optional().default(false),
    skip: z.boolean().optional().default(false),
    todo: z.string().optional(),
  })
  .refine(
    (t) => {
      const count = [
        t.output !== undefined,
        t.throws !== undefined,
        t.doesntThrow !== undefined,
      ].filter(Boolean).length;
      return count === 1;
    },
    {
      message:
        "Each test must have exactly one of: output, throws, or doesntThrow",
    },
  );

type TestSuite = {
  name?: string;
  only?: boolean;
  skip?: boolean;
  todo?: string;
  options?: Record<string, unknown>;
  tests?: Array<z.infer<typeof TestCaseSchema>>;
  suites?: Array<TestSuite>;
}

// Recursive suite schema
const TestSuiteSchema: z.ZodType<TestSuite> = z.lazy(() =>
  z.object({
    name: z.string().optional(),
    only: z.boolean().optional(),
    skip: z.boolean().optional(),
    todo: z.string().optional(),
    options: z.record(z.string(), TomlValueSchema).optional(),
    tests: z.array(TestCaseSchema).optional(),
    suites: z.array(TestSuiteSchema).optional(),
  }),
);

/**
 * Framework-agnostic test harness interface.
 * The caller provides these functions from whatever test framework they use
 * (node:test, vitest, jest, mocha, etc.).
 */
export interface TestHarness {
  /** Register a test suite / group (like `describe` in most frameworks) */
  describe: (name: string, options: SuiteOpts, fn: () => void) => void;
  /** Register a single test case (like `it` or `test`) */
  it: (name: string, options: TestOpts, fn: () => void | Promise<void>) => void;
  /**
   * Assert deep equality between actual and expected values.
   * Should throw on mismatch.
   */
  equal: (actual: unknown, expected: unknown) => void;
}

/**
 * Scans TOML source for array-of-tables headers and builds a tree of line numbers
 * mirroring the suite nesting structure.
 */
function scanTestLines(toml: string): SuiteLineInfo {
  const lines = toml.split("\n");
  const headerRegex = /^\s*\[\[(.+?)\]\]\s*$/;

  // Collect all array-of-tables headers with their line numbers
  const headers: Array<{ path: string; line: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line) {
      const match = line.match(headerRegex);
      if (match && match[1]) {
        headers.push({ path: match[1].trim(), line: i + 1 }); // 1-indexed
      }
    }
  }

  // Build the tree from the flat list of headers
  const root: SuiteLineInfo = { testLines: [], suiteLines: [] };

  for (const { path, line } of headers) {
    // Split path into segments: "suites.suites.tests" -> ["suites", "suites", "tests"]
    const segments = path.split(".");

    // Navigate to the right suite
    let current: SuiteLineInfo = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      if (seg === "suites") {
        // Navigate into the last suite at this level
        if (current.suiteLines.length > 0) {
          current = current.suiteLines[current.suiteLines.length - 1]!;
        }
      }
      // Skip other segments — they're not suite navigation
    }

    const lastSegment = segments[segments.length - 1];
    if (lastSegment === "tests") {
      current.testLines.push(line);
    } else if (lastSegment === "suites") {
      current.suiteLines.push({ testLines: [], suiteLines: [] });
    }
    // Ignore other paths like "tests.options", "suites.options" etc.
  }

  return root;
}

/**
 * Recursively finds all paths in a value that contain non-TOML-expressible types.
 * TOML-expressible types are: string, number, bigint, boolean, Date, plain objects, and arrays.
 * Returns an array of dot-path strings where non-TOML values are found.
 */
function findNonTomlPaths(value: unknown, path: string = "result"): string[] {
  const nonTomlPaths: string[] = [];

  function isPlainObject(obj: unknown): boolean {
    if (obj === null || typeof obj !== "object") return false;
    const proto = Object.getPrototypeOf(obj) as unknown;
    return proto === Object.prototype || proto === null;
  }

  function isTomlExpressible(val: unknown): boolean {
    const type = typeof val;

    // Primitive TOML types
    if (
      type === "string"
      || type === "number"
      || type === "bigint"
      || type === "boolean"
    ) {
      return true;
    }

    // Date instances (including smol-toml's TomlDate)
    if (val instanceof Date) {
      return true;
    }

    // null is NOT TOML-expressible
    if (val === null) {
      return false;
    }

    // Arrays: check elements recursively
    if (Array.isArray(val)) {
      return true;
    }

    // Plain objects: check values recursively
    if (isPlainObject(val)) {
      return true;
    }

    // Everything else (undefined, Symbol, Function, Set, Map, RegExp, class instances, etc.)
    return false;
  }

  function walk(val: unknown, currentPath: string): void {
    if (!isTomlExpressible(val)) {
      nonTomlPaths.push(currentPath);
      return;
    }

    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        walk(val[i], `${currentPath}[${i}]`);
      }
      return;
    }

    if (val !== null && typeof val === "object" && isPlainObject(val)) {
      for (const [key, value] of Object.entries(
        val as Record<string, unknown>,
      )) {
        walk(value, `${currentPath}.${key}`);
      }
      return;
    }
  }

  walk(value, path);
  return nonTomlPaths;
}

/**
 * Processes a test suite recursively, creating describe/it blocks as needed.
 * Handles options merging from parent to child scope.
 */
function processSuite<
  Input extends TomlValue,
  Options extends Record<string, TomlValue>,
  Output extends TomlValue,
>(
  suite: TestSuite,
  parentOptions: Record<string, unknown>,
  fn: TomlTestFn<Input, Options, Output>,
  harness: TestHarness,
  lineInfo: SuiteLineInfo,
  source?: string,
): void {
  // Merge options: parent options + suite options
  const suiteOptions = (suite.options ?? {})
  const mergedOptions = { ...parentOptions, ...suiteOptions };

  const runContents = () => {
    // Process test cases
    const tests = suite.tests;
    if (Array.isArray(tests)) {
      for (let testIndex = 0; testIndex < tests.length; testIndex++) {
        const test = tests[testIndex]!;

        // Use name if provided, otherwise fall back to stringified input
        const testName = (test.name ) ?? `${source ?? "Unknown"} #${testIndex + 1}`;

        harness.it(testName, {
          only: test.only,
          skip: test.skip,
          todo: test.todo,
        }, async () => {
          // Merge test-level options on top of suite options
          const testOptions = (test.options ?? {}) as Record<string, unknown>;
          const finalOptions = { ...mergedOptions, ...testOptions };

          // Get line number for this test
          const line = lineInfo.testLines[testIndex];
          const location =
            line ?
              source ? `${source}:${line}`
              : `line ${line}`
            : undefined;

          try {
            // Call the test function (await in case it's async)
            const actual = await fn(test.input as Input, finalOptions as Options);

            // Determine which assertion type is being used
            const hasOutput = test.output !== undefined;
            const hasThrows = test.throws !== undefined;
            const hasDoesntThrow = test.doesntThrow !== undefined;

            if (hasOutput) {
              // output assertion: validate non-TOML types, then compare
              const nonTomlPaths = findNonTomlPaths(actual);
              if (nonTomlPaths.length > 0) {
                throw new Error(
                  `Result contains non-TOML-expressible values at: ${nonTomlPaths.join(", ")}`,
                );
              }
              await harness.equal(actual, test.output);
            } else if (hasThrows) {
              // throws assertion: should have thrown, but didn't
              throw new Error("Expected function to throw");
            } else if (hasDoesntThrow) {
              // doesntThrow assertion: just verify it didn't throw (already passed)
              // No additional checks needed
            }
          } catch (err) {
            // Check if this is a "throws" test that actually threw
            const hasThrows = test.throws !== undefined;
            if (hasThrows && err instanceof Error) {
              const throwsValue = test.throws;
              if (throwsValue === true) {
                // Any error is fine, test passes
                return;
              } else if (typeof throwsValue === "string") {
                // Check if error message matches the pattern
                const pattern = new RegExp(throwsValue);
                if (pattern.test(err.message)) {
                  // Pattern matches, test passes
                  return;
                } else {
                  // Pattern doesn't match, fail with descriptive message
                  const newErr = new Error(
                    `Expected error message to match pattern "${throwsValue}", but got: "${err.message}"`,
                  );
                  if (location) {
                    newErr.message = `${location}: ${newErr.message}`;
                  }
                  throw newErr;
                }
              }
            }

            // For non-throws tests or other errors, add location and re-throw
            if (err instanceof Error && location) {
              try {
                err.message = `${location}: ${err.message}`;
              } catch {
                let newerror = new Error(`In test ${location}`, { cause: err });
                newerror.stack = undefined
                err = newerror;
              }
            }
            throw err;
          }
        });
      }
    }

    // Process nested suites
    const suites = suite.suites;
    if (Array.isArray(suites)) {
      for (let suiteIndex = 0; suiteIndex < suites.length; suiteIndex++) {
        const nestedSuite = suites[suiteIndex];
        const nestedLineInfo = lineInfo.suiteLines[suiteIndex] ?? {
          testLines: [],
          suiteLines: [],
        };
        processSuite(
          nestedSuite as Record<string, unknown>,
          mergedOptions,
          fn,
          harness,
          nestedLineInfo,
          source,
        );
      }
    }
  };

  // If the suite has a name, wrap in describe block
  harness.describe(suite.name ?? "Unnamed", { only: suite.only, skip: suite.skip, todo: suite.todo }, runContents);
}

/**
 * Parses a TOML test document and registers test suites/cases using the
 * provided test harness. Framework-agnostic — works with node:test, vitest,
 * jest, mocha, or any framework that provides describe/it/equal.
 *
 * @param toml - TOML source string describing the test suite
 * @param fn - The function under test
 * @param harness - Test framework bindings (describe, it, equal)
 * @param source - Optional source label (e.g. filename) for error messages
 */
export function toml_test<
  Input extends TomlValue = TomlValue,
  Options extends Record<string, TomlValue> = Record<string, TomlValue>,
  Output extends TomlValue = TomlValue,
>(
  toml: string,
  fn: TomlTestFn<Input, Options, Output>,
  harness: TestHarness,
  source?: string,
): void {
  const suite = parse(toml);
  const lineInfo = scanTestLines(toml);

  // Validate the parsed suite against the schema
  const validationResult = TestSuiteSchema.safeParse(suite);

  if (!validationResult.success) {
    // Register failing tests for each validation error
    for (const issue of validationResult.error.issues) {
      const path = issue.path.length > 0 ? issue.path.join(".") : "root";
      const errorMessage = `Validation error at ${path}: ${issue.message}`;
      harness.it(`Schema validation error: ${path}`, {}, () => {
        throw new Error(`${errorMessage} in ${source}`);
      });
    }
    return;
  }

  processSuite(suite, {}, fn, harness, lineInfo, source);
}
