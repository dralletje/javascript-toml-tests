# toml-test

A testing utility that loads TOML files describing test suites and runs them against a function using Node's built-in test runner (`node:test`).

Define your test cases and expected outputs in TOML, then point `toml_test` at the file and the function under test. It registers `describe`/`it` blocks for you.

## Install

```bash
npm install toml-test
```

## Usage

```typescript
import { toml_test } from "toml-test";

toml_test("./tests/my-parser.toml", (input, options) => {
  return myParser(input, options);
});
```

Run with Node's test runner:

```bash
node --test --experimental-strip-types src/**/*.test.ts
```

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
Result contains non-TOML-expressible values at: result.foo, result.items[2].bar
```

This catches accidental leakage of internal types into what should be a plain-data result.

## API

### `toml_test(filepath: string, fn: TomlTestFn): void`

Loads a TOML test file and registers `describe`/`it` blocks against the provided function.

- **filepath** — absolute or relative path to a `.toml` file
- **fn** — the function under test, called as `fn(input, mergedOptions)`

### `TomlTestFn`

```typescript
type TomlTestFn = (input: string, options: any) => any;
```

## Development

```bash
npm install
npm test          # runs node --test with experimental-strip-types
npm run build     # compiles TypeScript to dist/
```

## License

ISC
