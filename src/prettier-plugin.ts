/**
 * Prettier plugin for `.test.toml` files: parses with toml-eslint-parser,
 * rewrites the document into this package's house style, and prints it.
 *
 * Layout:
 * - TOML 1.1, indented with tabs whatever the Prettier config says.
 * - Strings, numbers, dates, keys and comment text are printed as written.
 * - `key = value`, `[table]`, `[[array.of.tables]]`, `{ a = 1 }`, `[1, 2]`.
 * - An inline table or array that holds another inline table or array, or a
 *   comment, is expanded one entry per line. Others stay on one line until
 *   they don't fit in `printWidth`.
 * - Expanded inline tables and arrays end in a trailing comma.
 * - Two blank lines before a suite (`[[suites]]`, `[[suites.suites]]`, ...),
 *   one before any other table header; a test's other sub-tables sit directly
 *   under it. Between key-values, at most one blank line, as written.
 *
 * Structure, in tests (`[[...tests]]`) and suites (the file, `[[...suites]]`):
 * - `input`, `output` and `options` are one key-value, `input = { ... }`: a
 *   `[tests.input]` table, dotted keys (`input.x = 1`) and dotted keys inside
 *   (`input = { a.b = 1 }`) are folded into it.
 * - Except when it holds a multiline string (outside arrays): then it is
 *   written with dotted keys, `input.x = """..."""`, down to those strings.
 * - Keys in a fixed order: name, only, skip, todo, input, options, output,
 *   throws, doesntThrow (suites: name, only, skip, todo, options), then
 *   anything else as written. Comments move with their key.
 *
 * Usage, in .prettierrc: `{ "plugins": ["@dral/toml-tests/prettier"] }`.
 */
import { doc } from "prettier";
import type { Doc, Parser, Plugin, Printer, SupportLanguage } from "prettier";
import { ParseError, parseTOML } from "toml-eslint-parser";
import type { AST } from "toml-eslint-parser";

const { group, hardline, ifBreak, indent, join, line, literalline, softline } =
  doc.builders;

const NAME = "toml-test";

/** only/skip/todo right after the name: they say how the whole entry runs */
const FLAGS = ["only", "skip", "todo"];
const KEY_ORDER = {
  test: [
    "name",
    ...FLAGS,
    "input",
    "options",
    "output",
    "throws",
    "doesntThrow",
  ],
  suite: ["name", ...FLAGS, "options"],
};
const FIELDS = {
  test: new Set(["input", "output", "options"]),
  suite: new Set(["options"]),
};

// --- Model ------------------------------------------------------------------

interface CommentLine {
  text: string;
  /** Whether a blank line comes before it */
  blankBefore: boolean;
}

interface KeyPart {
  /** The key itself */
  name: string;
  /** The key as written (bare or quoted) */
  text: string;
}

type Value =
  | { type: "leaf"; text: string }
  | { type: "array"; items: ArrayItem[]; dangling: string[] }
  | { type: "table"; entries: Entry[]; dangling: string[] };

interface ArrayItem {
  leading: string[];
  value: Value;
  trailing: string | undefined;
}

interface Entry {
  key: KeyPart[];
  value: Value;
  leading: CommentLine[];
  trailing: string | undefined;
  blankBefore: boolean;
}

interface Header {
  kind: "standard" | "array";
  key: KeyPart[];
  resolvedKey: Array<string | number>;
  leading: CommentLine[];
  trailing: string | undefined;
  blankBefore: boolean;
}

interface Section {
  /** `null` for the key-values before the first table header */
  header: Header | null;
  entries: Entry[];
}

interface Root {
  type: "TomlTestRoot";
  sections: Section[];
  /** Comments after everything else */
  trailing: CommentLine[];
  range: [number, number];
}

// --- Reading the tree into the model ----------------------------------------

const hasBlankLine = (text: string, start: number, end: number) =>
  /\n[ \t\r]*\n/.test(text.slice(start, end));

/** Hands out each comment once, so a comment can't be printed twice or lost. */
class Comments {
  #remaining: AST.Comment[];
  readonly #text: string;

  constructor(text: string, comments: AST.Comment[]) {
    this.#text = text;
    this.#remaining = comments.toSorted((a, b) => a.range[0] - b.range[0]);
  }

  #take(predicate: (comment: AST.Comment) => boolean) {
    const taken = this.#remaining.filter(predicate);
    this.#remaining = this.#remaining.filter((comment) => !predicate(comment));
    return taken;
  }

  /** Comments within `start`..`end` */
  between(start: number, end: number) {
    return this.#take(
      (comment) => comment.range[0] >= start && comment.range[1] <= end,
    );
  }

  /** The comment on the same line after `after`, if it starts before `limit` */
  trailing(after: number, limit: number): AST.Comment | undefined {
    return this.#take(
      (comment) =>
        comment.range[0] >= after
        && comment.range[0] < limit
        && !this.#text.slice(after, comment.range[0]).includes("\n"),
    )[0];
  }

  assertAllTaken() {
    const [first] = this.#remaining;
    if (first) {
      throw new Error(
        `toml-test: comment on line ${first.loc.start.line} wasn't printed`,
      );
    }
  }
}

const readDocument = (program: AST.TOMLProgram, text: string): Root => {
  const comments = new Comments(text, program.comments);
  const source = (node: { range: [number, number] }) =>
    text.slice(node.range[0], node.range[1]).trimEnd();
  const readKey = (key: AST.TOMLKey): KeyPart[] =>
    key.keys.map((part) => ({
      name: part.type === "TOMLBare" ? part.name : part.value,
      text: source(part),
    }));

  /** Children of an array or inline table, with the comments around them */
  const readChildren = <Child extends { range: [number, number] }, Result>(
    container: { range: [number, number] },
    children: Child[],
    read: (child: Child, leading: string[], trailing?: string) => Result,
  ) => {
    const end = container.range[1] - 1;
    const results: Result[] = [];
    let cursor = container.range[0] + 1;
    for (const [index, child] of children.entries()) {
      const next = children[index + 1];
      const leading = comments.between(cursor, child.range[0]).map(source);
      const trailing = comments.trailing(
        child.range[1],
        next ? next.range[0] : end,
      );
      results.push(
        read(child, leading, trailing ? source(trailing) : undefined),
      );
      cursor = trailing?.range[1] ?? child.range[1];
    }
    const dangling = comments.between(cursor, end).map(source);
    return { results, dangling };
  };

  const readValue = (node: AST.TOMLContentNode): Value => {
    if (node.type === "TOMLArray") {
      const { results, dangling } = readChildren(
        node,
        node.elements,
        (element, leading, trailing): ArrayItem => ({
          leading,
          value: readValue(element),
          trailing,
        }),
      );
      return { type: "array", items: results, dangling };
    }
    if (node.type === "TOMLInlineTable") {
      const { results, dangling } = readChildren(
        node,
        node.body,
        (keyValue, leading, trailing): Entry => ({
          key: readKey(keyValue.key),
          value: readValue(keyValue.value),
          leading: leading.map((comment) => ({
            text: comment,
            blankBefore: false,
          })),
          trailing,
          blankBefore: false,
        }),
      );
      return { type: "table", entries: results, dangling };
    }
    return { type: "leaf", text: text.slice(node.range[0], node.range[1]) };
  };

  type Item =
    | { node: AST.TOMLTable; start: number; end: number }
    | { node: AST.TOMLKeyValue; start: number; end: number };
  const items: Item[] = [];
  for (const node of program.body[0].body) {
    if (node.type === "TOMLTable") {
      const closing = node.kind === "array" ? "]]" : "]";
      items.push({
        node,
        start: node.range[0],
        end: text.indexOf(closing, node.key.range[1]) + closing.length,
      });
      for (const keyValue of node.body) {
        items.push({
          node: keyValue,
          start: keyValue.range[0],
          end: keyValue.range[1],
        });
      }
    } else {
      items.push({ node, start: node.range[0], end: node.range[1] });
    }
  }

  const commentLines = (list: AST.Comment[], cursor: number): CommentLine[] =>
    list.map((comment, index) => ({
      text: source(comment),
      blankBefore: hasBlankLine(
        text,
        list[index - 1]?.range[1] ?? cursor,
        comment.range[0],
      ),
    }));

  const sections: Section[] = [{ header: null, entries: [] }];
  let cursor = 0;
  for (const [index, item] of items.entries()) {
    const gap = comments.between(cursor, item.start);
    const leading = commentLines(gap, cursor);
    const blankBefore = hasBlankLine(
      text,
      gap.at(-1)?.range[1] ?? cursor,
      item.start,
    );
    const value =
      item.node.type === "TOMLKeyValue" ? readValue(item.node.value) : null;
    const trailingComment = comments.trailing(
      item.end,
      items[index + 1]?.start ?? text.length,
    );
    const trailing = trailingComment ? source(trailingComment) : undefined;

    if (item.node.type === "TOMLTable") {
      sections.push({
        header: {
          kind: item.node.kind,
          key: readKey(item.node.key),
          resolvedKey: item.node.resolvedKey,
          leading,
          trailing,
          blankBefore,
        },
        entries: [],
      });
    } else {
      sections.at(-1)!.entries.push({
        key: readKey(item.node.key),
        value: value!,
        leading,
        trailing,
        blankBefore,
      });
    }
    cursor = trailingComment?.range[1] ?? item.end;
  }
  const trailing = commentLines(comments.between(cursor, text.length), cursor);

  comments.assertAllTaken();
  return {
    type: "TomlTestRoot",
    sections,
    trailing,
    range: [0, text.length],
  };
};

// --- House style --------------------------------------------------------------

const sectionKind = (section: Section): "test" | "suite" | null => {
  if (!section.header) return "suite";
  if (section.header.kind !== "array") return null;
  const last = section.header.key.at(-1)!.name;
  return (
    last === "tests" ? "test"
    : last === "suites" ? "suite"
    : null
  );
};

const asComments = (texts: string[]): CommentLine[] =>
  texts.map((text) => ({ text, blankBefore: false }));

/** Put `value` at `path` in `table`, splitting dotted keys into nested tables */
const insert = (
  table: Extract<Value, { type: "table" }>,
  path: KeyPart[],
  value: Value,
  comments: { leading: CommentLine[]; trailing: string | undefined },
) => {
  const [first, ...rest] = path;
  let entry = table.entries.find((entry) => entry.key[0]!.name === first!.name);
  if (rest.length === 0) {
    const canonical = value.type === "table" ? canonicalTable(value) : value;
    if (entry?.value.type === "table" && canonical.type === "table") {
      for (const inner of canonical.entries) {
        insert(entry.value, inner.key, inner.value, inner);
      }
      entry.value.dangling.push(...canonical.dangling);
      entry.leading.push(...comments.leading);
      return;
    }
    table.entries.push({
      key: [first!],
      value: canonical,
      leading: [...comments.leading],
      trailing: comments.trailing,
      blankBefore: false,
    });
    return;
  }
  if (!entry || entry.value.type !== "table") {
    entry = {
      key: [first!],
      value: { type: "table", entries: [], dangling: [] },
      leading: [],
      trailing: undefined,
      blankBefore: false,
    };
    table.entries.push(entry);
  }
  insert(
    entry.value as Extract<Value, { type: "table" }>,
    rest,
    value,
    comments,
  );
};

const canonicalTable = (
  table: Extract<Value, { type: "table" }>,
): Extract<Value, { type: "table" }> => {
  const result: Extract<Value, { type: "table" }> = {
    type: "table",
    entries: [],
    dangling: [...table.dangling],
  };
  for (const entry of table.entries) {
    insert(result, entry.key, entry.value, entry);
  }
  return result;
};

const holdsMultilineString = (value: Value): boolean =>
  value.type === "leaf" ? value.text.includes("\n")
  : value.type === "table" ?
    value.entries.some((entry) => holdsMultilineString(entry.value))
  : false;

/** `input = { a = { b = """...""" } }` as `input.a.b = """..."""` */
const toDottedEntries = (prefix: KeyPart[], value: Value): Entry[] => {
  if (value.type !== "table" || !holdsMultilineString(value)) {
    return [
      {
        key: prefix,
        value,
        leading: [],
        trailing: undefined,
        blankBefore: false,
      },
    ];
  }
  const entries = value.entries.flatMap((entry) => {
    const [first, ...rest] = toDottedEntries(
      [...prefix, ...entry.key],
      entry.value,
    );
    return [
      {
        ...first!,
        leading: [...entry.leading, ...first!.leading],
        trailing: entry.trailing ?? first!.trailing,
      },
      ...rest,
    ];
  });
  // Comments that sat at the end of the table go above its first key
  entries[0]!.leading.push(...asComments(value.dangling));
  return entries;
};

interface FieldParts {
  key: KeyPart;
  table: Extract<Value, { type: "table" }>;
  leading: CommentLine[];
  trailing: string[];
  blankBefore: boolean;
}

/** Fold `[tests.input]`, `input.x = 1` and `input = {...}` into one field per name, then write each out */
const normalizeSections = (sections: Section[]): Section[] => {
  const owners = new Map<
    string,
    { section: Section; kind: "test" | "suite" }
  >();
  const fields = new Map<Section, Map<string, FieldParts>>();
  const kept: Section[] = [];

  const fieldOf = (owner: Section, key: KeyPart, blankBefore: boolean) => {
    let byName = fields.get(owner);
    if (!byName) fields.set(owner, (byName = new Map()));
    let field = byName.get(key.name);
    if (!field) {
      field = {
        key,
        table: { type: "table", entries: [], dangling: [] },
        leading: [],
        trailing: [],
        blankBefore,
      };
      byName.set(key.name, field);
    }
    return field;
  };

  for (const section of sections) {
    const kind = sectionKind(section);
    const header = section.header;

    // A [tests.input] table (or deeper) goes into its test's `input`
    if (header?.kind === "standard") {
      const resolved = header.resolvedKey;
      let merged = false;
      for (let length = resolved.length - 1; length >= 0; length--) {
        const owner = owners.get(JSON.stringify(resolved.slice(0, length)));
        const name = resolved[length];
        if (!owner || typeof name !== "string") continue;
        if (!FIELDS[owner.kind].has(name)) break;

        const path = header.key.slice(
          header.key.length - (resolved.length - length),
        );
        // The blank line before a table header doesn't carry over to a
        // key-value, but one between its comments and the header does
        const field = fieldOf(
          owner.section,
          path[0]!,
          header.leading.length > 0 && header.blankBefore,
        );
        field.leading.push(
          ...header.leading.map((comment, index) =>
            index === 0 ? { ...comment, blankBefore: false } : comment,
          ),
        );
        if (header.trailing)
          field.leading.push(...asComments([header.trailing]));
        if (path.length === 1) {
          for (const entry of section.entries) {
            insert(field.table, entry.key, entry.value, entry);
          }
        } else {
          const table: Value = {
            type: "table",
            entries: section.entries,
            dangling: [],
          };
          insert(field.table, path.slice(1), table, {
            leading: [],
            trailing: undefined,
          });
        }
        merged = true;
        break;
      }
      if (merged) continue;
    }

    if (kind) {
      owners.set(JSON.stringify(header ? header.resolvedKey : []), {
        section,
        kind,
      });
    }
    kept.push(section);
  }

  for (const section of kept) {
    const kind = sectionKind(section);
    if (!kind) continue;

    // Dotted keys and inline tables of a field
    const written: Entry[] = [];
    for (const entry of section.entries) {
      const name = entry.key[0]!.name;
      const isField = FIELDS[kind].has(name);
      const whole = entry.key.length === 1;
      if (!isField || (whole && entry.value.type !== "table")) {
        written.push(entry);
        continue;
      }
      const field = fieldOf(section, entry.key[0]!, entry.blankBefore);
      if (whole) {
        field.leading.push(...entry.leading);
        if (entry.trailing) field.trailing.push(entry.trailing);
        const table = canonicalTable(
          entry.value as Extract<Value, { type: "table" }>,
        );
        for (const inner of table.entries) {
          insert(field.table, inner.key, inner.value, inner);
        }
        field.table.dangling.push(...table.dangling);
      } else {
        insert(field.table, entry.key.slice(1), entry.value, entry);
      }
    }

    // Fields are all in KEY_ORDER, so sorting below puts them in place
    for (const field of fields.get(section)?.values() ?? []) {
      const entries =
        holdsMultilineString(field.table) ?
          toDottedEntries([field.key], field.table)
        : [
            {
              key: [field.key],
              value: field.table,
              leading: [],
              trailing: field.trailing.shift(),
              blankBefore: false,
            },
          ];
      entries[0]!.leading.unshift(
        ...field.leading,
        ...asComments(field.trailing),
      );
      entries[0]!.blankBefore = field.blankBefore;
      written.push(...entries);
    }

    const order = KEY_ORDER[kind];
    const rank = (entry: Entry) => {
      const index = order.indexOf(entry.key[0]!.name);
      return index === -1 ? order.length : index;
    };
    section.entries = written.toSorted((a, b) => rank(a) - rank(b));
  }

  return kept;
};

// --- Printing ---------------------------------------------------------------

const printKey = (key: KeyPart[]) => key.map((part) => part.text).join(".");

const printContainer = (
  open: string,
  close: string,
  bracketLine: Doc,
  children: Array<{
    leading: string[];
    doc: Doc;
    trailing: string | undefined;
    nested: boolean;
  }>,
  dangling: string[],
): Doc => {
  if (children.length === 0 && dangling.length === 0) return [open, close];
  const shouldBreak =
    dangling.length > 0
    || children.some(
      (child) => child.nested || child.leading.length > 0 || child.trailing,
    );
  const entries = children.map((child, index) => [
    ...child.leading.map((comment) => [comment, hardline]),
    child.doc,
    index < children.length - 1 ? "," : ifBreak(","),
    child.trailing ? [" ", child.trailing] : "",
  ]);
  return group(
    [
      open,
      indent([
        bracketLine,
        join(line, entries),
        dangling.length > 0 ?
          [entries.length > 0 ? hardline : "", join(hardline, dangling)]
        : "",
      ]),
      bracketLine,
      close,
    ],
    { shouldBreak },
  );
};

const printValue = (value: Value): Doc => {
  switch (value.type) {
    case "leaf":
      // A multiline string goes out as written, without our indentation
      return join(literalline, value.text.split("\n"));
    case "array":
      return printContainer(
        "[",
        "]",
        softline,
        value.items.map((item) => ({
          leading: item.leading,
          doc: printValue(item.value),
          trailing: item.trailing,
          nested: item.value.type !== "leaf",
        })),
        value.dangling,
      );
    case "table":
      return printContainer(
        "{",
        "}",
        line,
        value.entries.map((entry) => ({
          leading: entry.leading.map((comment) => comment.text),
          doc: printEntry(entry),
          trailing: entry.trailing,
          nested: entry.value.type !== "leaf",
        })),
        value.dangling,
      );
  }
};

const printEntry = (entry: Entry): Doc => [
  printKey(entry.key),
  " = ",
  printValue(entry.value),
];

const isChildOf = (path: string[], parent: string[] | null) =>
  parent != null
  && path.length > parent.length
  && parent.every((part, index) => path[index] === part);

const blankLinesBeforeHeader = (
  header: Header,
  currentArrayTable: string[] | null,
) => {
  const path = header.key.map((part) => part.name);
  if (
    header.kind === "standard"
    && isChildOf(path, currentArrayTable)
    && currentArrayTable?.at(-1) === "tests"
  ) {
    return 0;
  }
  if (header.kind === "array" && path.at(-1) === "suites") return 2;
  return 1;
};

const printRoot = (root: Root): Doc => {
  const out: Doc[] = [];
  const newline = (blank: number) => {
    if (out.length === 0) return;
    out.push(hardline, ...Array.from({ length: blank }, () => hardline));
  };
  /** Comments above something, then the thing itself */
  const printBlock = (
    leading: CommentLine[],
    blankBeforeFirst: number,
    blankBeforeItem: boolean,
    item: Doc,
  ) => {
    for (const [index, comment] of leading.entries()) {
      newline(
        index === 0 ? blankBeforeFirst
        : comment.blankBefore ? 1
        : 0,
      );
      out.push(comment.text);
    }
    newline(
      leading.length === 0 ? blankBeforeFirst
      : blankBeforeItem ? 1
      : 0,
    );
    out.push(item);
  };

  let currentArrayTable: string[] | null = null;
  for (const section of root.sections) {
    const { header } = section;
    if (header) {
      const blank = blankLinesBeforeHeader(header, currentArrayTable);
      const key = printKey(header.key);
      printBlock(
        header.leading,
        blank,
        header.blankBefore,
        header.kind === "array" ? ["[[", key, "]]"] : ["[", key, "]"],
      );
      if (header.trailing) out.push(" ", header.trailing);

      const path = header.key.map((part) => part.name);
      if (header.kind === "array") currentArrayTable = path;
      else if (!isChildOf(path, currentArrayTable)) currentArrayTable = null;
    }

    for (const [index, entry] of section.entries.entries()) {
      const first = index === 0;
      const blankBeforeFirst =
        first && header ? 0
        : (entry.leading[0]?.blankBefore ?? entry.blankBefore) ? 1
        : 0;
      printBlock(
        entry.leading,
        blankBeforeFirst,
        entry.blankBefore,
        printEntry(entry),
      );
      if (entry.trailing) out.push(" ", entry.trailing);
    }
  }

  for (const comment of root.trailing) {
    newline(comment.blankBefore ? 1 : 0);
    out.push(comment.text);
  }

  return out.length > 0 ? [...out, hardline] : "";
};

// --- Plugin -----------------------------------------------------------------

const parser: Parser<Root> = {
  parse: (text, options) => {
    // House style: tabs, whatever the config says. The printer reads the
    // same options object Prettier hands to the parser.
    options.useTabs = true;

    let program: AST.TOMLProgram;
    try {
      program = parseTOML(text, { tomlVersion: "1.1" });
    } catch (error) {
      if (error instanceof ParseError) {
        throw Object.assign(new SyntaxError(error.message), {
          loc: { start: { line: error.lineNumber, column: error.column + 1 } },
        });
      }
      throw error;
    }
    const root = readDocument(program, text);
    return { ...root, sections: normalizeSections(root.sections) };
  },
  astFormat: NAME,
  locStart: (node: Root) => node.range[0],
  locEnd: (node: Root) => node.range[1],
};

const printer: Printer<Root> = {
  print: (path) => printRoot(path.node),
  // We print the whole document from the root; keep Prettier from walking it
  getVisitorKeys: () => [],
};

const languages: SupportLanguage[] = [
  {
    name: "TOML test",
    parsers: [NAME],
    extensions: [".test.toml"],
    vscodeLanguageIds: ["toml"],
  },
];

const plugin: Plugin<Root> = {
  languages,
  parsers: { [NAME]: parser },
  printers: { [NAME]: printer },
};

export default plugin;
