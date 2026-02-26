# Agent Instructions

## Project overview

This is `toml-test`, a small framework-agnostic TypeScript library that parses TOML files describing test suites and runs them against a user-provided function. The caller provides their own test framework bindings (`describe`, `it`, `equal`) via a `TestHarness` interface.

## Repository layout

```
src/
  index.ts          Main module — exports toml_test(), TomlTestFn, TestHarness
  index.test.ts     Tests for the utility itself (uses node:test)
fixtures/
  basic.toml        Named suites, options merging, nesting
  nameless-suite.toml  Nameless suites for option grouping
  non-toml-result.toml  Non-TOML type detection
package.json        ESM package, "type": "module"
tsconfig.json       Root — references src and test configs
tsconfig.src.json   Source config — no node types, noEmit
tsconfig.test.json  Test config — includes node types, noEmit
```

## Key concepts

- **Framework-agnostic**: The library does not import `node:test` or `node:fs`. The caller passes in a `TestHarness` with `describe`, `it`, and `equal` from whatever framework they use.
- **TOML test document**: A recursive `TestSuite` structure with optional `name`, `options`, `tests`, and `suites` fields. Parsed by `smol-toml`.
- **Options merging**: Shallow merge from outer to inner: `{ ...parentOptions, ...childOptions }`.
- **Named vs nameless suites**: Named suites create `describe()` blocks. Nameless suites are transparent — their contents appear at the parent level.
- **Non-TOML detection**: Before comparing results, the utility checks that the function's return value only contains TOML-expressible types. Non-TOML values cause an explicit failure with dot-path locations.
- **Source line numbers**: A supplementary scanner maps `[[tests]]` headers to line numbers. On failure, errors include `source:line` or `line N` in the message. The `smol-toml` parse output remains the sole source of truth for test data.

## Commands

- `npm test` — Run tests with `node --test --experimental-strip-types`
- `npx tsc --noEmit -p tsconfig.src.json` — Type-check source (no node types)
- `npx tsc --noEmit -p tsconfig.test.json` — Type-check tests (with node types)

## Conventions

- ESM throughout (`"type": "module"`, `import`/`export`)
- TypeScript strict mode with `verbatimModuleSyntax`
- Use `.ts` extensions in local imports (required by `--experimental-strip-types`)
- Source code (`src/index.ts`) has zero Node.js dependencies — only `smol-toml`
- Tests use `node:test` and `node:assert` via the harness pattern
- `smol-toml` for TOML parsing (lightweight, spec-compliant)

## When modifying

- Keep the public API surface small: `toml_test`, `TomlTestFn`, `TestHarness`.
- The TOML schema is the contract — changes to it affect all consumers.
- `tsconfig.src.json` has `"types": []` — source must not depend on `@types/node`.
- Run `npx tsc --noEmit -p tsconfig.src.json` and `npm test` to verify before committing.
