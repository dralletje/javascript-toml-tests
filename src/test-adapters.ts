import type { TestFlags, TestHarness } from "./index.ts";

type Fn = (...args: any[]) => any;

/**
 * Registers through a framework's `.todo` / `.skip` / `.only` variants, as
 * vitest, jest, bun and playwright have them for both tests and suites.
 * `todo` is how this framework registers a todo; a reason in a string `skip`
 * or `todo` is dropped, as these variants take none.
 */
const viaVariants =
  (f: any, todo: (name: string, fn: Fn) => unknown) =>
  (name: string, flags: TestFlags, fn: Fn) =>
    flags.todo ? todo(name, fn)
    : flags.skip ? f.skip(name, fn)
    : flags.only ? f.only(name, fn)
    : f(name, fn);

/** `.todo(name)` where the framework has it (jest's `describe` doesn't): else skipped */
const viaVariantsWithTodo = (f: any) =>
  viaVariants(f, (name, fn) => (f.todo ? f.todo(name) : f.skip(name, fn)));

/** playwright has `.fixme(name, fn)` for todo, for both `test` and `test.describe` */
const viaVariantsWithFixme = (f: any) =>
  viaVariants(f, (name, fn) => f.fixme(name, fn));

/** A `expect(actual).toEqual(expected)` deep-equal, as vitest, jest, bun and playwright have */
const expectToEqual =
  (expect: any) =>
  (actual: unknown, expected: unknown): void => {
    expect(actual).toEqual(expected);
  };

type ExpectFramework = { describe: any; it: any; expect: any };

const expectAdapter = (t: ExpectFramework): TestHarness => ({
  describe: viaVariantsWithTodo(t.describe),
  it: viaVariantsWithTodo(t.it),
  deepEqual: expectToEqual(t.expect),
});

/**
 * Builds a TestHarness from a test framework's own functions, using the
 * framework's default deep-equal assertion.
 */
export const adapters = {
  /**
   * node:test, with node:assert's deepStrictEqual. node:test takes the flags
   * as its options as they are, reasons included.
   */
  node: (t: { describe: any; it: any; assert: any }): TestHarness => ({
    describe: (name, flags, fn) => t.describe(name, flags, fn),
    it: (name, flags, fn) => t.it(name, flags, fn),
    deepEqual: (actual, expected) => t.assert.deepStrictEqual(actual, expected),
  }),
  vitest: expectAdapter,
  jest: expectAdapter,
  bun: expectAdapter,
  /** `describe` is playwright's `test.describe`, `it` is `test`; todo is `fixme` */
  playwright: (t: ExpectFramework): TestHarness => ({
    describe: viaVariantsWithFixme(t.describe),
    it: viaVariantsWithFixme(t.it),
    deepEqual: expectToEqual(t.expect),
  }),
};
