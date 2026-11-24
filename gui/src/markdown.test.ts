import { describe, expect, test } from "bun:test";
import { type Inline, isBoldLine, plainLines, plainOf, readMarkdown } from "./markdown.ts";

const text = (value: string): Inline => ({ kind: "text", text: value });

describe("readMarkdown", () => {
  test("reads a heading and a paragraph with its marks", () => {
    expect(
      readMarkdown("## What I changed\n\nThe **wrong pile**, in `game.js`, *not* ~~here~~."),
    ).toEqual([
      { kind: "heading", level: 2, children: [text("What I changed")] },
      {
        kind: "paragraph",
        children: [
          text("The "),
          { kind: "strong", children: [text("wrong pile")] },
          text(", in "),
          { kind: "code", text: "game.js" },
          text(", "),
          { kind: "emphasis", children: [text("not")] },
          text(" "),
          { kind: "deleted", children: [text("here")] },
          text("."),
        ],
      },
    ]);
  });

  test("keeps a single line break, as the reply was shown before", () => {
    expect(readMarkdown("one\ntwo")).toEqual([
      { kind: "paragraph", children: [text("one"), { kind: "break" }, text("two")] },
    ]);
  });

  test("keeps characters as they were typed, unescaped", () => {
    expect(readMarkdown("a < b && c, \\*not marked\\*")).toEqual([
      {
        kind: "paragraph",
        children: [text("a < b && c, "), text("*"), text("not marked"), text("*")],
      },
    ]);
  });

  test("reads lists: bullets, numbers from where they start, and tasks", () => {
    expect(readMarkdown("3. three\n4. four\n\n- [x] done\n- [ ] open\n- plain")).toEqual([
      {
        kind: "list",
        ordered: true,
        start: 3,
        items: [
          { checked: undefined, children: [{ kind: "paragraph", children: [text("three")] }] },
          { checked: undefined, children: [{ kind: "paragraph", children: [text("four")] }] },
        ],
      },
      {
        kind: "list",
        ordered: false,
        start: undefined,
        items: [
          { checked: true, children: [{ kind: "paragraph", children: [text("done")] }] },
          { checked: false, children: [{ kind: "paragraph", children: [text("open")] }] },
          { checked: undefined, children: [{ kind: "paragraph", children: [text("plain")] }] },
        ],
      },
    ]);
  });

  test("reads code with its language, and code still arriving runs to the end", () => {
    expect(readMarkdown("```js\nconst x = a < b;\n```\n\n```\nnot closed yet")).toEqual([
      { kind: "code", language: "js", text: "const x = a < b;" },
      { kind: "code", language: undefined, text: "not closed yet" },
    ]);
  });

  test("reads a table with its columns' alignment", () => {
    expect(readMarkdown("| Check | Result |\n|:--|--:|\n| `tsc` | passed |")).toEqual([
      {
        kind: "table",
        align: ["left", "right"],
        header: [[text("Check")], [text("Result")]],
        rows: [[[{ kind: "code", text: "tsc" }], [text("passed")]]],
      },
    ]);
  });

  test("reads a quote and a rule", () => {
    expect(readMarkdown("> quoted\n\n---")).toEqual([
      { kind: "quote", children: [{ kind: "paragraph", children: [text("quoted")] }] },
      { kind: "rule" },
    ]);
  });

  test("keeps a link's address, whatever kind of address it is", () => {
    expect(readMarkdown("[the rules](https://example.com/k) and [x](javascript:alert(1))")).toEqual(
      [
        {
          kind: "paragraph",
          children: [
            { kind: "link", children: [text("the rules")], address: "https://example.com/k" },
            text(" and "),
            { kind: "link", children: [text("x")], address: "javascript:alert(1)" },
          ],
        },
      ],
    );
  });

  test("reads a bare address as a link that says its address", () => {
    const [read] = readMarkdown("see https://example.com/a?b=1&c=2");
    expect(read).toEqual({
      kind: "paragraph",
      children: [
        text("see "),
        {
          kind: "link",
          children: [text("https://example.com/a?b=1&c=2")],
          address: "https://example.com/a?b=1&c=2",
        },
      ],
    });
  });

  test("keeps a picture as its words and address, to be shown, not fetched", () => {
    expect(readMarkdown('![the board](https://example.com/p.png "title")')).toEqual([
      {
        kind: "paragraph",
        children: [{ kind: "picture", text: "the board", address: "https://example.com/p.png" }],
      },
    ]);
  });

  test("keeps HTML as the text it was typed as, in a line and on its own", () => {
    expect(readMarkdown('a <i>b</i>\n\n<div onclick="x">raw</div>')).toEqual([
      { kind: "paragraph", children: [text("a "), text("<i>"), text("b"), text("</i>")] },
      { kind: "paragraph", children: [text('<div onclick="x">raw</div>')] },
    ]);
  });

  test("leaves out a link's reference, which its link already carries", () => {
    expect(readMarkdown("[docs][1]\n\n[1]: https://example.com/docs")).toEqual([
      {
        kind: "paragraph",
        children: [{ kind: "link", children: [text("docs")], address: "https://example.com/docs" }],
      },
    ]);
  });

  test("reads nothing from an empty reply", () => {
    expect(readMarkdown("")).toEqual([]);
  });

  test("reads a bold line with a list on the next line as a paragraph, then the list", () => {
    const [line, list] = readMarkdown("**How it works**\n- **Updates:** it reads");
    expect(line).toEqual({
      kind: "paragraph",
      children: [{ kind: "strong", children: [text("How it works")] }],
    });
    expect(list?.kind).toBe("list");
  });
});

describe("isBoldLine", () => {
  const lineOf = (markdown: string): Inline[] => {
    const [read] = readMarkdown(markdown);
    return read?.kind === "paragraph" ? read.children : [];
  };

  test("is true of bold words alone, with a colon after them or not", () => {
    expect(isBoldLine(lineOf("**How it works**"))).toBe(true);
    expect(isBoldLine(lineOf("**How it works:**"))).toBe(true);
    expect(isBoldLine(lineOf("**How it works**:"))).toBe(true);
  });

  test("is false of bold words with more after them, or of plain words", () => {
    expect(isBoldLine(lineOf("**Not checked:** I haven't run it"))).toBe(false);
    expect(isBoldLine(lineOf("**One**\n**Two**"))).toBe(false);
    expect(isBoldLine(lineOf("How it works"))).toBe(false);
    expect(isBoldLine([])).toBe(false);
  });
});

describe("plainOf", () => {
  test("gives a line's words without its marks", () => {
    const [read] = readMarkdown("**a** `b` [c](https://x.example)");
    expect(read?.kind === "paragraph" ? plainOf(read.children) : undefined).toBe("a b c");
  });
});

describe("plainLines", () => {
  test("gives a reply's words line by line, without its marks", () => {
    const reply = [
      "## What I changed",
      "",
      "The **wrong pile**, in `game.js`; see [the rules](https://example.com/k).",
      "",
      "- [x] checked",
      "> quoted",
      "",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "```js",
      "x();",
      "```",
    ].join("\n");
    expect(plainLines(reply)).toEqual([
      "What I changed",
      "The wrong pile, in game.js; see the rules.",
      "checked",
      "quoted",
      "a · b",
      "1 · 2",
      "x();",
    ]);
  });

  test("gives nothing for a text with no words", () => {
    expect(plainLines("")).toEqual([]);
    expect(plainLines("---")).toEqual([]);
  });
});
