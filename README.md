# toml-test

A framework-agnostic testing utility that parses TOML test suites and runs them against a function. Define test cases and expected outputs in TOML, pass in your test framework's `describe`/`it`/`equal`, and `toml_test` registers everything for you.

## Install

```bash
npm install toml-test
```

## Usage

```typescript
import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { toml_test } from "toml-test";
import type { TestHarness } from "toml-test";

const harness: TestHarness = {
  describe,
  it,
  equal: assert.deepStrictEqual,
};

const toml = readFileSync("./tests/my-parser.toml", "utf-8");

toml_test(toml, (input, options) => {
  return myParser(input, options);
}, harness, "my-parser.toml");
```

Run with Node's test runner:

```bash
node --test --experimental-strip-types src/**/*.test.ts
```

Works with any framework that provides `describe`, `it`, and a deep-equal assertion — node:test, vitest, jest, mocha, etc.

## TOML test file format

A test file is a **TestSuite** at the top level:

```toml
name = "My parser"          # optional — creates a describe() block

[options]                    # optional — base options for all tests
dialect = "strict"

[[tests]]
name = "parses empty input"
input = ""
output = {}

[[tests]]
name = "parses a word"
input = "hello"
output = "hello"
[tests.options]              # optional — merged on top of suite options
dialect = "loose"

[[suites]]                   # optional — nested sub-suites
name = "Edge cases"

[[suites.tests]]
name = "handles unicode"
input = "cafe\u0301"
output = "cafe\u0301"
```

### Schema

```typescript
interface TestCase {
  name: string;
  input: string;
  options?: Record<string, TomlValue>;
  output: TomlValue;
}

interface TestSuite {
  name?: string;
  options?: Record<string, TomlValue>;
  tests?: TestCase[];
  suites?: TestSuite[];
}
```

### Options merging

Options are **shallowly merged** from outer to inner scope:

```
{ ...fileSuiteOptions, ...nestedSuiteOptions, ..., ...testOptions }
```

This lets you set defaults at the file level and override per-suite or per-test.

### Named vs nameless suites

- A suite **with a `name`** creates a `describe()` block in the test output.
- A suite **without a `name`** does not create any grouping — its tests and sub-suites appear at the parent's nesting level. Use nameless suites to combine options or split tests across files without adding noise to the output.

## Non-TOML result detection

If the function under test returns a value containing types that cannot be expressed in TOML (`undefined`, `null`, `Symbol`, `Function`, `Set`, `Map`, `RegExp`, class instances, etc.), the test fails with a message listing the offending paths:

```
my-parser.toml:12: Result contains non-TOML-expressible values at: result.foo, result.items[2].bar
```

This catches accidental leakage of internal types into what should be a plain-data result.

## Source line numbers

When a test fails, the error message includes the line number in the TOML file where the test case was defined. If you pass a `source` label (typically the filename), errors use `source:line` format:

```
my-parser.toml:12: Expected values to be strictly deep-equal
```

Without a source label, errors use `line N` format:

```
line 12: Expected values to be strictly deep-equal
```

## API

### `toml_test(toml, fn, harness, source?)`

```typescript
function toml_test(
  toml: string,
  fn: TomlTestFn,
  harness: TestHarness,
  source?: string
): void
```

Parses a TOML test document and registers test suites/cases using the provided harness.

- **toml** — TOML source string describing the test suite
- **fn** — the function under test, called as `fn(input, mergedOptions)`
- **harness** — test framework bindings (`describe`, `it`, `equal`)
- **source** — optional label (e.g. filename) included in error messages

### `TestHarness`

```typescript
interface TestHarness {
  describe: (name: string, fn: () => void) => void;
  it: (name: string, fn: () => void) => void;
  equal: (actual: unknown, expected: unknown) => void;
}
```

### `TomlTestFn`

```typescript
type TomlTestFn = (input: string, options: any) => any;
```

## Development

```bash
npm install
npm test                      # run tests
npx tsc --noEmit -p tsconfig.src.json   # type-check source (no node types)
npx tsc --noEmit -p tsconfig.test.json  # type-check tests
```

## License

ISC
