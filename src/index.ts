import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { parse } from "smol-toml";
import { readFileSync } from "node:fs";

/**
 * Type alias for a test function that takes input and options and returns a result.
 */
export type TomlTestFn = (input: string, options: any) => any;

/**
 * Recursively finds all paths in a value that contain non-TOML-expressible types.
 * TOML-expressible types are: string, number, bigint, boolean, Date, plain objects, and arrays.
 * Returns an array of dot-path strings where non-TOML values are found.
 */
function findNonTomlPaths(value: unknown, path: string = "result"): string[] {
  const nonTomlPaths: string[] = [];

  function isPlainObject(obj: unknown): boolean {
    if (obj === null || typeof obj !== "object") return false;
    const proto = Object.getPrototypeOf(obj);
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

    // Arrays: check if all elements are TOML-expressible
    if (Array.isArray(val)) {
      return true; // We'll check elements recursively
    }

    // Plain objects: check if all values are TOML-expressible
    if (isPlainObject(val)) {
      return true; // We'll check values recursively
    }

    // Everything else (undefined, Symbol, Function, Set, Map, RegExp, class instances, etc.)
    return false;
  }

  function walk(val: unknown, currentPath: string): void {
    // Check if this value itself is non-TOML
    if (!isTomlExpressible(val)) {
      nonTomlPaths.push(currentPath);
      return;
    }

    // Recursively check array elements
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        walk(val[i], `${currentPath}[${i}]`);
      }
      return;
    }

    // Recursively check object values
    if (val !== null && typeof val === "object" && isPlainObject(val)) {
      for (const [key, value] of Object.entries(val)) {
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
  suite: any,
  parentOptions: Record<string, unknown>,
  fn: TomlTestFn
): void {
  // Merge options: parent options + suite options
  const mergedOptions = { ...parentOptions, ...(suite.options || {}) };

  // Function that runs the contents of this suite
  const runContents = () => {
    // Process test cases
    if (suite.tests && Array.isArray(suite.tests)) {
      for (const test of suite.tests) {
        it(test.name, () => {
          // Merge test-level options on top of suite options
          const testOptions = { ...mergedOptions, ...(test.options || {}) };

          // Call the test function
          const actual = fn(test.input, testOptions);

          // Validate that the result contains only TOML-expressible types
          const nonTomlPaths = findNonTomlPaths(actual);
          if (nonTomlPaths.length > 0) {
            throw new Error(
              `Result contains non-TOML-expressible values at: ${nonTomlPaths.join(", ")}`
            );
          }

          // Compare against expected output
          assert.deepStrictEqual(actual, test.output);
        });
      }
    }

    // Process nested suites
    if (suite.suites && Array.isArray(suite.suites)) {
      for (const nestedSuite of suite.suites) {
        processSuite(nestedSuite, mergedOptions, fn);
      }
    }
  };

  // If the suite has a name, wrap in describe block
  if (suite.name && typeof suite.name === "string") {
    describe(suite.name, runContents);
  } else {
    // Otherwise, run contents directly at current nesting level
    runContents();
  }
}

/**
 * Loads a TOML test file and runs all test suites against the provided function.
 * Uses Node's built-in test framework (node:test).
 */
export function toml_test(filepath: string, fn: TomlTestFn): void {
  // Read and parse the TOML file
  const content = readFileSync(filepath, "utf-8");
  const suite = parse(content);

  // Process the root suite with empty parent options
  processSuite(suite, {}, fn);
}
