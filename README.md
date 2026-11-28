# toml-test

A framework-agnostic testing utility that parses TOML test suites and registers them with your test framework. Define test cases and expected outputs in TOML, give `toml_test` the code to run, and it registers everything for you.

## Install

```bash
npm install @dral/toml-tests
```

## Usage

```typescript
import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { adapters, toml_test } from "@dral/toml-tests";

const harness = adapters.node({ describe, it, assert });

const toml = await readFile("./tests/my-parser.test.toml", "utf-8");

toml_test({
  toml,
  run: (input, options) => myParser(input, options),
  harness,
  source: "my-parser.test.toml",
});
```

Run with Node's test runner:

```bash
node --test src/**/*.test.ts
```

`run` is called for every test case. In tests with an `output`, its result is compared to `output` with your test framework's own deep-equal, taken from the harness. To transform either side first, or assert something other than equality, pass `compare`:

```typescript
toml_test({
  toml,
  run: (input, options) => myParser(input, options),
  compare: ({ actual, output, deepEqual }) => {
    deepEqual(actual.toJSON(), output);
  },
  harness,
});
```

### Other test frameworks

`adapters` builds a harness for each supported framework, using that framework's default deep-equal:

| Adapter | Pass in | `deepEqual` is |
|---|---|---|
| `adapters.node` | `describe`, `it`, `assert` (from `node:assert`) | `assert.deepStrictEqual` |
| `adapters.vitest` | `describe`, `it`, `expect` | `expect(actual).toEqual(expected)` |
| `adapters.jest` | `describe`, `it`, `expect` | `expect(actual).toEqual(expected)` |
| `adapters.bun` | `describe`, `it`, `expect` | `expect(actual).toEqual(expected)` |
| `adapters.playwright` | `describe: test.describe`, `it: test`, `expect` | `expect(actual).toEqual(expected)` |

These deep-equals differ: `deepStrictEqual` also compares prototypes, so smol-toml's `TomlDate` is not equal to a plain `Date`, while `toEqual` ignores prototypes and keys set to `undefined`. For anything else, write a `TestHarness` yourself.

## TOML test file format

Test files use **TOML 1.1**, which allows multiline inline tables — handy for writing expected output that is a nested object. Parsed by [`smol-toml`](https://github.com/nicolo-ribaudo/smol-toml) which supports TOML 1.1.

```toml
[[tests]]
name = "string input"
input = "hello world"
output = "HELLO WORLD"

[[tests]]
name = "object input"
input = { x = 1, y = 2 }
output = 3


[[suites]]
name = "JSON parsing"

[[suites.tests]]
name = "One-key object"
input = '{ "key": "value" }'
output = { key = "value" }

[[suites.tests]]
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
		nested = { key = "}" },
	},
}
```

### Schema

```typescript
interface TestCase {
  name?: string;
  input: TomlValue;
  options?: Record<string, TomlValue>;
  // Exactly one of the following three:
  output?: TomlValue;
  throws?: true | string;
  doesntThrow?: true;
}

interface TestSuite {
  name?: string;
  options?: Record<string, TomlValue>;
  tests?: TestCase[];
  suites?: TestSuite[];
}
```

### Assertion types

Each test case must have **exactly one** of `output`, `throws`, or `doesntThrow`.

#### `output` — expected value

The result of `run` is checked against it by `compare`, which defaults to the harness's `deepEqual`.

```toml
[[tests]]
name = "uppercases input"
input = "hello"
output = "HELLO"
```

#### `throws` — expect an error

Set `throws = true` to assert that `run` throws any error. Set `throws` to a string to assert that the error message matches a regular expression pattern. `compare` isn't called.

```toml
[[tests]]
name = "rejects bad input"
input = "bad"
throws = true

[[tests]]
name = "error message matches pattern"
input = "bad"
throws = "invalid.*format"
```

#### `doesntThrow` — expect no error

Set `doesntThrow = true` to assert that `run` completes without throwing. Its return value is ignored and `compare` isn't called.

```toml
[[tests]]
name = "handles edge case gracefully"
input = ""
doesntThrow = true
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

`findNonTomlPaths(value)` lists the paths in a value that hold types TOML cannot express (`undefined`, `null`, `Symbol`, `Function`, `Set`, `Map`, `RegExp`, class instances, etc.), to catch internal types leaking into what should be plain data. `toml_test` doesn't run it for you; call it in `compare`:

```typescript
toml_test({
  toml,
  run: (input, options) => myParser(input, options),
  compare: ({ actual, output, deepEqual }) => {
    const paths = findNonTomlPaths(actual);
    if (paths.length > 0) {
      throw new Error(`Result contains non-TOML-expressible values at: ${paths.join(", ")}`);
    }
    deepEqual(actual, output);
  },
  harness,
  source: "my-parser.test.toml",
});
```

```
my-parser.test.toml:12: Result contains non-TOML-expressible values at: result.foo, result.items[2].bar
```

## Source line numbers

When a test fails, the error message includes the line number in the TOML file where the test case was defined. If you pass a `source` label (typically the filename), errors use `source:line` format:

```
my-parser.test.toml:12: Expected values to be strictly deep-equal
```

Without a source label, errors use `line N` format:

```
line 12: Expected values to be strictly deep-equal
```

## Formatting with Prettier

Add the Prettier plugin to your Prettier config to format `*.test.toml` files like the examples above:

```json
{
  "plugins": ["@dral/toml-tests/prettier"]
}
```

Besides layout (tabs, blank lines, line breaks), it enforces:

- `input`, `output` and `options` are one key-value, `input = { ... }`, not a `[tests.input]` table or dotted keys
- Except when one holds a multiline string: then it's written as dotted keys, `input.file = """ ... """`
- Keys in a fixed order: `name`, `input`, `options`, then `output` / `throws` / `doesntThrow`

For test files with another name, add an override with `"parser": "toml-test"`. If you also use another TOML plugin, such as `prettier-plugin-toml`, list this one after it.

## API

### `toml_test(options)`

```typescript
function toml_test(options: TomlTestOptions): void;

interface TomlTestOptions {
  toml: string;
  harness: TestHarness;
  run: (input: TomlValue, options: Record<string, TomlValue>) => unknown;
  compare?: (comparison: TomlTestComparison) => void | Promise<void>;
  source?: string;
}

interface TomlTestComparison {
  actual: unknown; // what run returned
  output: TomlValue;
  deepEqual: (actual: unknown, expected: unknown) => void; // the harness's
}
```

Parses a TOML test document and registers test suites/cases using the provided harness.

- **toml** — TOML source string describing the test suite
- **harness** — test framework bindings (`describe`, `it`, `deepEqual`), usually from `adapters`
- **run** — the code under test, called as `run(input, mergedOptions)` for every test case; may be async
- **compare** — checks the result of `run` in tests with an `output`, given `actual` (what `run` returned), `output` and the harness's `deepEqual`; may be async. Defaults to `deepEqual(actual, output)`
- **source** — optional label (e.g. filename) included in error messages

`TomlTestOptions<Input, Options, Output, Actual>` and `TomlTestComparison<Output, Actual>` take type parameters to narrow these; TypeScript infers `Actual` from `run`.

### `TestHarness`

```typescript
interface TestHarness {
  describe: (name: string, options: SuiteOpts, fn: () => void) => void;
  it: (name: string, options: TestOpts, fn: () => void | Promise<void>) => void;
  deepEqual: (actual: unknown, expected: unknown) => void;
}
```

`options` carries `only`, `skip` and `todo` from the TOML file.

### `TomlValue`

```typescript
type TomlValue =
  | string
  | number
  | bigint
  | boolean
  | Date
  | TomlValue[]
  | { [key: string]: TomlValue };
```

Any value expressible in TOML: what `input`, `output` and option values can be.

## Development

```bash
pnpm install
pnpm test             # run tests
pnpm run typecheck    # type-check source (no node types) and tests
```

## License

ISC
