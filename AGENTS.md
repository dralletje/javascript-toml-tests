# Agent Instructions

## Project overview

This is `@dral/toml-tests`, a small framework-agnostic TypeScript library that parses TOML files describing test suites and runs them against a user-provided function. The caller provides their own test framework bindings (`describe`, `it`, `deepEqual`) via a `TestHarness` interface, usually built with `adapters`.

## Repository layout

```
src/
  index.ts          Main module — exports toml_test(), findNonTomlPaths(), adapters and the types; the valibot schema of a test file
  locations.ts      locate(): the line each value starts on, from toml-eslint-parser's syntax tree
  test-adapters.ts  adapters.<framework>() builds a TestHarness for node:test, vitest, jest, bun, playwright
  index.test.ts     Tests for the utility itself (uses node:test)
  prettier-plugin.ts  Prettier plugin for .test.toml (export "./prettier"): prints toml-eslint-parser's tree in the house style
  prettier-plugin.test.ts  Tests for the plugin
  tsconfig.json     Source config — extends @dral/tsconfig, noEmit
fixtures/
  basic.test.toml   Named suites, options merging, nesting
  nameless-suite.test.toml  Nameless suites for option grouping
  non-toml-result.test.toml  Non-TOML type detection
package.json        ESM package, "type": "module"
pnpm-workspace.yaml Allows esbuild build scripts
tsconfig.json       Root — references src and test configs
tsconfig.test.json  Test config — includes node types, noEmit
dist/               Build output (gitignored)
```

## Key concepts

- **Framework-agnostic**: The library does not import `node:test` or `node:fs`. The caller passes in a `TestHarness` with `describe`, `it`, and the framework's own `deepEqual`.
- **TOML test document**: A recursive `TestSuite` structure with optional `name`, `options`, `tests`, `suites`, `only`, `skip` and `todo` fields. Parsed by `smol-toml`, validated by valibot. The schema is strict: unknown keys are errors, so typos don't silently drop data.
- **Flexible input**: Test case `input` accepts any TOML-expressible value (`TomlValue`) — strings, numbers, booleans, dates, arrays, or objects. When `name` is omitted, the test is named `<source> #<position>` (`Unknown #<position>` without a source).
- **Options merging**: Shallow merge from outer to inner: `{ ...parentOptions, ...childOptions }`.
- **Named vs nameless suites**: Named suites create `describe()` blocks. Nameless suites, the file included when it has no `name`, are transparent — their contents appear at the parent level. `only`/`skip`/`todo` are rejected on a nameless suite.
- **`toml_test({ toml, harness, run, compare?, source? })`**: `run(input, options)` is the code under test, called for every case. `compare({ actual, output, deepEqual })` checks its result, only in tests with an `output`; it defaults to `deepEqual(actual, output)`.
- **Assertion types**: Each test must have exactly one of `output` (checked by `compare`), `throws` (`true` for anything thrown, or a regex-pattern string that an Error's message must match; a non-Error only passes `true`), or `doesntThrow` (`true` to assert `run` doesn't throw). Only errors from `run` can satisfy `throws`; `compare` isn't called for `throws` or `doesntThrow`.
- **Non-TOML detection**: `findNonTomlPaths(value)` lists dot-paths of values TOML can't express. Tests call it themselves in `compare`; `toml_test` doesn't.
- **Source line numbers**: `locate()` walks toml-eslint-parser's syntax tree to map every value's path (`["suites", 0, "tests", 2]`) to its line, whatever style the file is in. On failure, errors include `source:line` or `line N` in the message. The `smol-toml` parse output remains the sole source of truth for test data.
- **Invalid files**: A TOML syntax error or a schema error registers failing tests (`Invalid TOML in <source>`, `Invalid test file: <path>`) with the location, instead of throwing at registration.

## Commands

- `pnpm test` — Run tests with `node --test --experimental-strip-types`
- `pnpm run typecheck` — Type-check source and tests
- `pnpm run build` — Bundle with `@dral/bundle` into `dist/`

## Conventions

- **pnpm** as the package manager (not npm)
- ESM throughout (`"type": "module"`, `import`/`export`)
- TypeScript strict mode with `verbatimModuleSyntax`
- Use `.ts` extensions in local imports (required by `--experimental-strip-types`)
- Source code has zero Node.js dependencies — only `smol-toml`, `valibot` and `toml-eslint-parser` (shared with the Prettier plugin)
- Tests use `node:test` and `node:assert` via the harness pattern
- `smol-toml` for TOML parsing (lightweight, spec-compliant)
- `@dral/bundle` for building — compiles TypeScript, generates declarations, rewrites package.json exports

## When modifying

- Keep the public API surface small: `toml_test`, `findNonTomlPaths`, `adapters`, `TomlTestOptions`, `TomlTestComparison`, `TomlValue`, `TestHarness`, `TestFlags`.
- The TOML schema is the contract — changes to it affect all consumers.
- Source tsconfig extends `@dral/tsconfig` — source must not depend on `@types/node`.
- Run `pnpm run typecheck` and `pnpm test` to verify before committing.
