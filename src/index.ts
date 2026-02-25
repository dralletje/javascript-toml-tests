import { parse } from "smol-toml";

/**
 * Type alias for the function under test.
 */
export type TomlTestFn = (input: string, options: any) => any;

/**
 * Recursive structure mirroring suite nesting, containing only line numbers.
 */
interface SuiteLineInfo {
  testLines: number[];      // line number for each [[tests]] entry at this level
  suiteLines: SuiteLineInfo[]; // line info for each [[suites]] entry
}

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
  harness: TestHarness,
  lineInfo: SuiteLineInfo,
  source?: string
): void {
  // Merge options: parent options + suite options
  const suiteOptions = (suite.options ?? {}) as Record<string, unknown>;
  const mergedOptions = { ...parentOptions, ...suiteOptions };

  const runContents = () => {
    // Process test cases
    const tests = suite.tests;
    if (Array.isArray(tests)) {
      for (let testIndex = 0; testIndex < tests.length; testIndex++) {
        const test = tests[testIndex];
        const t = test as Record<string, unknown>;
        harness.it(t.name as string, () => {
          // Merge test-level options on top of suite options
          const testOptions = (t.options ?? {}) as Record<string, unknown>;
          const finalOptions = { ...mergedOptions, ...testOptions };

          // Get line number for this test
          const line = lineInfo.testLines[testIndex];
          const location = line ? (source ? `${source}:${line}` : `line ${line}`) : undefined;

          try {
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
          } catch (err) {
            if (err instanceof Error && location) {
              err.message = `${location}: ${err.message}`;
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
        const nestedLineInfo = lineInfo.suiteLines[suiteIndex] ?? { testLines: [], suiteLines: [] };
        processSuite(
          nestedSuite as Record<string, unknown>,
          mergedOptions,
          fn,
          harness,
          nestedLineInfo,
          source
        );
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
 * @param source - Optional source label (e.g. filename) for error messages
 */
export function toml_test(toml: string, fn: TomlTestFn, harness: TestHarness, source?: string): void {
  const suite = parse(toml);
  const lineInfo = scanTestLines(toml);
  processSuite(suite, {}, fn, harness, lineInfo, source);
}
