import { parseTOML } from "toml-eslint-parser";
import type { AST } from "toml-eslint-parser";

/** A path into the parsed document: table keys and array indexes */
export type TomlPath = ReadonlyArray<string | number>;

/** Where values in a TOML document start */
export interface Locations {
  /**
   * The line (1-based) where the value at `path` starts, or where its closest
   * located parent starts. Undefined when nothing on the path was located.
   */
  line(path: TomlPath): number | undefined;
}

const keyOf = (path: TomlPath): string => JSON.stringify(path);

/**
 * Maps every value in a TOML document to the line it starts on, from
 * toml-eslint-parser's syntax tree. That works whatever style the document is
 * in: `[[tests]]` headers, inline arrays, dotted keys. Only locations come from
 * here: the test data itself comes from smol-toml.
 */
export function locate(toml: string): Locations {
  const lines = new Map<string, number>();

  // The first time a path is seen is where it starts: `[[suites]]` before
  // `[[suites.tests]]`, `input.a = 1` before `input.b = 2`
  const record = (path: TomlPath, line: number) => {
    const key = keyOf(path);
    if (!lines.has(key)) lines.set(key, line);
  };
  const recordPrefixes = (path: TomlPath, from: number, line: number) => {
    for (let i = from; i <= path.length; i++) record(path.slice(0, i), line);
  };

  const keyName = (key: AST.TOMLBare | AST.TOMLQuoted) =>
    key.type === "TOMLBare" ? key.name : key.value;

  const visitKeyValue = (table: TomlPath, keyValue: AST.TOMLKeyValue) => {
    const path = [...table, ...keyValue.key.keys.map(keyName)];
    // A dotted key also starts the tables it names
    recordPrefixes(path, table.length + 1, keyValue.loc.start.line);
    visitContent(path, keyValue.value);
  };

  const visitContent = (path: TomlPath, node: AST.TOMLContentNode) => {
    record(path, node.loc.start.line);
    if (node.type === "TOMLArray") {
      node.elements.forEach((element, index) =>
        visitContent([...path, index], element),
      );
    } else if (node.type === "TOMLInlineTable") {
      for (const keyValue of node.body) visitKeyValue(path, keyValue);
    }
  };

  let program: AST.TOMLProgram;
  try {
    program = parseTOML(toml, { tomlVersion: "1.1" });
  } catch {
    // smol-toml reports syntax errors; without a tree there are no locations
    return { line: () => undefined };
  }

  for (const node of program.body[0].body) {
    if (node.type === "TOMLKeyValue") {
      visitKeyValue([], node);
    } else {
      // `[[suites.tests]]` resolves to ["suites", 0, "tests", 2]
      recordPrefixes(node.resolvedKey, 1, node.loc.start.line);
      for (const keyValue of node.body)
        visitKeyValue(node.resolvedKey, keyValue);
    }
  }

  return {
    line(path) {
      for (let length = path.length; length > 0; length--) {
        const line = lines.get(keyOf(path.slice(0, length)));
        if (line !== undefined) return line;
      }
      return undefined;
    },
  };
}
