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

Test files use **TOML 1.1**, which allows multiline inline tables — handy for writing expected output that is a nested object. Parsed by [`smol-toml`](https://github.com/nicolo-ribaudo/smol-toml) which supports TOML 1.1.

```toml
[[tests]]
name = "document = number"
input = "1"
output = 1


[[suites]]
name = "Object"


[[suites.tests]]
name = "One-key object"
input = '{ "key": "value" }'
output = { key = "value" }


[[suites.tests]]
name = "Multiline object"
input = """
{
	"key": "value"
}"""


[[tests]]
name = "Complex"
input = """
{
 	"number": 10,
 	"object": {
		"nested": {
			"key": "}"
		}
	}
}"""
output = {
	number = 10,
	object = {
		nested = {
			key = "}"
		}
	}
}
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
