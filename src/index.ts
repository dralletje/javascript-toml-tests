import { parse } from "smol-toml";

/**
 * Type alias for the function under test.
 */
export type TomlTestFn = (input: string, options: any) => any;

/**
 * Framework-agnostic test harness interface.
 * The caller provides these functions from whatever test framework they use
 * (node:test, vitest, jest, mocha, etc.).
 */
export interface TestHarness {
  /** Register a test suite / group (like `describe` in most frameworks) */
  describe: (name: string, fn: () => void) => void;
  /** Register a single test case (like `it` or `test`) */
  it: (name: string, fn: () => void) => void;
  /**
   * Assert deep equality between actual and expected values.
   * Should throw on mismatch.
   */
  equal: (actual: unknown, expected: unknown) => void;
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
    if (type === "string" || type === "number" || type === "bigint" || type === "boolean") {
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
      for (const [key, value] of Object.entries(val as Record<string, unknown>)) {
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
function processSuite(
  suite: Record<string, unknown>,
  parentOptions: Record<string, unknown>,
  fn: TomlTestFn,
  harness: TestHarness
): void {
  // Merge options: parent options + suite options
  const suiteOptions = (suite.options ?? {}) as Record<string, unknown>;
  const mergedOptions = { ...parentOptions, ...suiteOptions };

  const runContents = () => {
    // Process test cases
    const tests = suite.tests;
    if (Array.isArray(tests)) {
      for (const test of tests) {
        const t = test as Record<string, unknown>;
        harness.it(t.name as string, () => {
          // Merge test-level options on top of suite options
          const testOptions = (t.options ?? {}) as Record<string, unknown>;
          const finalOptions = { ...mergedOptions, ...testOptions };

          // Call the test function
          const actual = fn(t.input as string, finalOptions);

          // Validate that the result contains only TOML-expressible types
          const nonTomlPaths = findNonTomlPaths(actual);
          if (nonTomlPaths.length > 0) {
            throw new Error(
              `Result contains non-TOML-expressible values at: ${nonTomlPaths.join(", ")}`
            );
          }

          // Compare against expected output
          harness.equal(actual, t.output);
        });
      }
    }

    // Process nested suites
    const suites = suite.suites;
    if (Array.isArray(suites)) {
      for (const nestedSuite of suites) {
        processSuite(nestedSuite as Record<string, unknown>, mergedOptions, fn, harness);
      }
    }
  };

  // If the suite has a name, wrap in describe block
  if (suite.name && typeof suite.name === "string") {
    harness.describe(suite.name, runContents);
  } else {
    // Nameless suites run contents directly at the current nesting level
    runContents();
  }
}

/**
 * Parses a TOML test document and registers test suites/cases using the
 * provided test harness. Framework-agnostic — works with node:test, vitest,
 * jest, mocha, or any framework that provides describe/it/equal.
 *
 * @param toml - TOML source string describing the test suite
 * @param fn - The function under test
 * @param harness - Test framework bindings (describe, it, equal)
 */
export function toml_test(toml: string, fn: TomlTestFn, harness: TestHarness): void {
  const suite = parse(toml);
  processSuite(suite, {}, fn, harness);
}
