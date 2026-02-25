# Agent Instructions

## Project overview

This is `toml-test`, a small TypeScript library that loads TOML files describing test suites and runs them against a user-provided function using Node's built-in `node:test` framework.

## Repository layout

```
src/
  index.ts          Main module — exports toml_test() and TomlTestFn
  index.test.ts     Tests for the utility itself
fixtures/
  basic.toml        Named suites, options merging, nesting
  nameless-suite.toml  Nameless suites for option grouping
  non-toml-result.toml  Demonstrates non-TOML type detection
package.json        ESM package, "type": "module"
tsconfig.json       Strict TypeScript, nodenext modules
```

## Key concepts

- **TOML test document**: A recursive `TestSuite` structure with optional `name`, `options`, `tests`, and `suites` fields. Parsed by `smol-toml`.
- **Options merging**: Shallow merge from outer to inner: `{ ...parentOptions, ...childOptions }`.
- **Named vs nameless suites**: Named suites create `describe()` blocks. Nameless suites are transparent — their contents appear at the parent level.
- **Non-TOML detection**: Before comparing results, the utility checks that the function's return value only contains TOML-expressible types. Non-TOML values cause an explicit failure with dot-path locations.

## Commands

- `npm test` — Run tests with `node --test --experimental-strip-types`
- `npm run build` — Compile TypeScript to `dist/`
- `npx tsc --noEmit` — Type-check without emitting

## Conventions

- ESM throughout (`"type": "module"`, `import`/`export`)
- TypeScript strict mode with `verbatimModuleSyntax`
- Use `.ts` extensions in local imports (required by `--experimental-strip-types`)
- Node's built-in `node:test` and `node:assert` — no external test frameworks
- `smol-toml` for TOML parsing (lightweight, spec-compliant)

## When modifying

- Keep the public API surface small: `toml_test` and `TomlTestFn`.
- The TOML schema is the contract — changes to it affect all consumers.
- Run `npx tsc --noEmit` to type-check and `npm test` to verify before committing.
