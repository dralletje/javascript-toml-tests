# Agent Instructions

## Project overview

This is `@dral/toml-tests`, a small framework-agnostic TypeScript library that parses TOML files describing test suites and runs them against a user-provided function. The caller provides their own test framework bindings (`describe`, `it`, `equal`) via a `TestHarness` interface.

## Repository layout

```
src/
  index.ts          Main module — exports toml_test(), TomlTestFn, TomlValue, TestHarness
  index.test.ts     Tests for the utility itself (uses node:test)
  tsconfig.json     Source config — extends @dral/tsconfig, noEmit
fixtures/
  basic.toml        Named suites, options merging, nesting
  nameless-suite.toml  Nameless suites for option grouping
  non-toml-result.toml  Non-TOML type detection
package.json        ESM package, "type": "module"
pnpm-workspace.yaml Allows esbuild build scripts
tsconfig.json       Root — references src and test configs
tsconfig.test.json  Test config — includes node types, noEmit
dist/               Build output (gitignored)
```

## Key concepts

- **Framework-agnostic**: The library does not import `node:test` or `node:fs`. The caller passes in a `TestHarness` with `describe`, `it`, and `equal` from whatever framework they use.
- **TOML test document**: A recursive `TestSuite` structure with optional `name`, `options`, `tests`, and `suites` fields. Parsed by `smol-toml`.
- **Flexible input**: Test case `input` accepts any TOML-expressible value (`TomlValue`) — strings, numbers, booleans, dates, arrays, or objects. When `name` is omitted, `String(input)` is used as the test name.
- **Options merging**: Shallow merge from outer to inner: `{ ...parentOptions, ...childOptions }`.
- **Named vs nameless suites**: Named suites create `describe()` blocks. Nameless suites are transparent — their contents appear at the parent level.
- **Assertion types**: Each test must have exactly one of `output` (deep-compare return value), `throws` (`true` for any error, or a regex-pattern string to match the error message), or `doesntThrow` (`true` to assert no error is thrown; return value is ignored).
- **Non-TOML detection**: Before comparing results, the utility checks that the function's return value only contains TOML-expressible types. Non-TOML values cause an explicit failure with dot-path locations.
- **Source line numbers**: A supplementary scanner maps `[[tests]]` headers to line numbers. On failure, errors include `source:line` or `line N` in the message. The `smol-toml` parse output remains the sole source of truth for test data.

## Commands

- `pnpm test` — Run tests with `node --test --experimental-strip-types`
- `pnpm run typecheck` — Type-check source and tests
- `pnpm run build` — Bundle with `@dral/bundle` into `dist/`

## Conventions

- **pnpm** as the package manager (not npm)
- ESM throughout (`"type": "module"`, `import`/`export`)
- TypeScript strict mode with `verbatimModuleSyntax`
- Use `.ts` extensions in local imports (required by `--experimental-strip-types`)
- Source code (`src/index.ts`) has zero Node.js dependencies — only `smol-toml` and `zod`
- Tests use `node:test` and `node:assert` via the harness pattern
- `smol-toml` for TOML parsing (lightweight, spec-compliant)
- `@dral/bundle` for building — compiles TypeScript, generates declarations, rewrites package.json exports

## When modifying

- Keep the public API surface small: `toml_test`, `TomlTestFn`, `TomlValue`, `TestHarness`.
- The TOML schema is the contract — changes to it affect all consumers.
- Source tsconfig extends `@dral/tsconfig` — source must not depend on `@types/node`.
- Run `pnpm run typecheck` and `pnpm test` to verify before committing.
