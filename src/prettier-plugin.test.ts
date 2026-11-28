import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as prettier from "prettier";
import { parse } from "smol-toml";
import plugin from "./prettier-plugin.ts";

const format = (toml: string, options: prettier.Options = {}) =>
  prettier.format(toml, { parser: "toml-test", plugins: [plugin], ...options });

/** Drop the newline after the opening backtick */
const toml = (text: string) => text.replace(/^\n/, "");

/** Formats `input`, checks it against `expected`, then checks formatting it again changes nothing */
const assertFormats = async (input: string, expected: string) => {
  const once = await format(input);
  assert.equal(once, expected);
  assert.equal(await format(once), once);
};

describe("prettier plugin", () => {
  describe("inline tables and arrays", () => {
    it("puts a flat one on one line when it fits", async () => {
      await assertFormats(
        toml(`
a = {x=1,y = 2}
b = [
  1,
  2
]
c = {}
d = [ ]
`),
        toml(`
a = { x = 1, y = 2 }
b = [1, 2]
c = {}
d = []
`),
      );
    });

    it("breaks a flat one that doesn't fit, with tabs and a trailing comma", async () => {
      await assertFormats(
        `names = ["aaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbb", "cccccccccccccccccccc", "dddd"]\n`,
        toml(`
names = [
	"aaaaaaaaaaaaaaaaaaaa",
	"bbbbbbbbbbbbbbbbbbbb",
	"cccccccccccccccccccc",
	"dddd",
]
`),
      );
    });

    it("expands one that holds another inline table or array", async () => {
      await assertFormats(
        toml(`
output = { number = 10, object = { nested = { key = "}" } } }
matrix = [[1, 2], [3, 4]]
`),
        toml(`
output = {
	number = 10,
	object = {
		nested = { key = "}" },
	},
}
matrix = [
	[1, 2],
	[3, 4],
]
`),
      );
    });

    it("keeps comments inside, which expands it", async () => {
      await assertFormats(
        toml(`
arr = [
  # first
  1, # one
  2,
  # end
]
t = { a = 1 } # after
empty = [
  # nothing yet
]
`),
        toml(`
arr = [
	# first
	1, # one
	2,
	# end
]
t = { a = 1 } # after
empty = [
	# nothing yet
]
`),
      );
    });
  });

  describe("values", () => {
    it("prints strings, numbers, dates and keys as written", async () => {
      const input = toml(`
"quoted key".bare = 'single'
literal = '{ "key": "value" }'
hex = 0xDEAD_beef
float = 1e+10
date = 1979-05-27T07:32:00-08:00
escaped = "tab\\there"
multi = """
{
	"key": "}"
}
[[suites]]
"""
`);
      await assertFormats(input, input);
    });

    it("indents with tabs even when the config says spaces", async () => {
      assert.equal(
        await format(`a = { b = [1] }\n`, { useTabs: false, tabWidth: 2 }),
        `a = {\n\tb = [1],\n}\n`,
      );
    });
  });

  describe("input, output and options", () => {
    it("writes a [tests.options] table as one key-value", async () => {
      await assertFormats(
        toml(`
[options]
base = 1

[[tests]]
input = "a"
output = "a"
[tests.options]
trim = true # why
upper = false

[[suites]]
name = "Suite"

# Suite-wide
[suites.options]
x = 1
`),
        toml(`
options = { base = 1 }

[[tests]]
input = "a"
options = {
	trim = true, # why
	upper = false,
}
output = "a"


[[suites]]
name = "Suite"
# Suite-wide
options = { x = 1 }
`),
      );
    });

    it("folds dotted keys and deeper tables into one inline table", async () => {
      await assertFormats(
        toml(`
[[tests]]
input.a = 1
input.b.c = 2
output = { x.y = 1, x.z = 2 }
[tests.options.deep]
flag = true
`),
        toml(`
[[tests]]
input = {
	a = 1,
	b = { c = 2 },
}
options = {
	deep = { flag = true },
}
output = {
	x = { y = 1, z = 2 },
}
`),
      );
    });

    it("writes one holding a multiline string as dotted keys, down to the strings", async () => {
      await assertFormats(
        toml(`
[[tests]]
output = 1
input = { config = { mode = "x" }, files = { a = """
first
""", b = "short" } }
[tests.options]
template = '''
{{ x }}
'''
`),
        toml(`
[[tests]]
input.config = { mode = "x" }
input.files.a = """
first
"""
input.files.b = "short"
options.template = '''
{{ x }}
'''
output = 1
`),
      );
    });

    it("leaves a multiline string in an array inline", async () => {
      const input = toml(`
[[tests]]
input = {
	lines = [
		"""
a
b""",
	],
}
output = 1
`);
      await assertFormats(input, input);
    });

    it("leaves fields that aren't tables alone", async () => {
      const input = toml(`
[[tests]]
input = [1, 2]
output = "x"
`);
      await assertFormats(input, input);
    });
  });

  describe("key order", () => {
    it("puts a test's keys in order, with their comments", async () => {
      await assertFormats(
        toml(`
[[tests]]
extra = 1
# expected
output = "A"
input = "a" # lowercase
name = "upper"
`),
        toml(`
[[tests]]
name = "upper"
input = "a" # lowercase
# expected
output = "A"
extra = 1
`),
      );
    });

    it("puts only, skip and todo right after the name", async () => {
      await assertFormats(
        toml(`
[[suites]]
options = { a = 1 }
todo = "later"
name = "Suite"

[[suites.tests]]
output = "a"
skip = "flaky"
input = "a"
only = true
name = "t"
`),
        toml(`
[[suites]]
name = "Suite"
todo = "later"
options = { a = 1 }

[[suites.tests]]
name = "t"
only = true
skip = "flaky"
input = "a"
output = "a"
`),
      );
    });

    it("puts a suite's name and options first", async () => {
      await assertFormats(
        toml(`
options = { a = 1 }
name = "File"

[[suites]]
options.b = 2
name = "Suite"
`),
        toml(`
name = "File"
options = { a = 1 }


[[suites]]
name = "Suite"
options = { b = 2 }
`),
      );
    });
  });

  describe("blank lines", () => {
    it("puts a test's other sub-tables directly under it", async () => {
      await assertFormats(
        toml(`
[[tests]]
input = "a"
output = "a"

[tests.extra]
note = true
`),
        toml(`
[[tests]]
input = "a"
output = "a"
[tests.extra]
note = true
`),
      );
    });

    it("puts two blank lines before a suite and one before other headers", async () => {
      await assertFormats(
        toml(`
name = "File"
[[tests]]
input = 1
output = 1
[[tests]]
input = 2
output = 2
[[suites]]
name = "Suite"
[suites.options]
x = 1
# About this test
[[suites.tests]]
input = 3
output = 3
[[suites.suites]]
name = "Inner"
`),
        toml(`
name = "File"

[[tests]]
input = 1
output = 1

[[tests]]
input = 2
output = 2


[[suites]]
name = "Suite"
options = { x = 1 }

# About this test
[[suites.tests]]
input = 3
output = 3


[[suites.suites]]
name = "Inner"
`),
      );
    });

    it("keeps at most one blank line between key-values, and none at the start", async () => {
      await assertFormats(
        toml(`


# Header comment

a = 1



b = 2
c = 3 # trailing
`),
        toml(`
# Header comment

a = 1

b = 2
c = 3 # trailing
`),
      );
    });
  });

  it("leaves every TOML example in the README as it is", async () => {
    const readme = readFileSync(
      path.resolve(import.meta.dirname, "../README.md"),
      "utf-8",
    );
    for (const [, example] of readme.matchAll(/```toml\n([^]*?)```/g)) {
      assert.equal(await format(example!), example);
    }
  });

  it("reports a syntax error with its line", async () => {
    await assert.rejects(format(`a = \n[x`), (error: Error) => {
      assert.match(error.message, /> 2 \| \[x\n {4}\| \^/);
      return true;
    });
  });

  const fixtures = path.resolve(import.meta.dirname, "../fixtures");
  for (const name of readdirSync(fixtures).filter((file) =>
    file.endsWith(".toml"),
  )) {
    it(`formats ${name} without changing its data, and stably`, async () => {
      const input = readFileSync(path.join(fixtures, name), "utf-8");
      const once = await format(input);
      assert.deepEqual(parse(once), parse(input));
      assert.equal(await format(once), once);
    });
  }
});
