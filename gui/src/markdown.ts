/**
 * A model's reply read as Markdown (ADR-0045): the parser's tree of tokens,
 * read into a small tree of our own that the page draws part by part. Only
 * this file imports the parser. Nothing here becomes markup: HTML in a reply
 * is kept as the text it was typed as, and a link or a picture keeps its
 * address, shown beside it, and nothing is fetched.
 */

import { lexer, type MarkedToken, type Token, type Tokens } from "marked";

/** A part of a line: what a paragraph, a heading or a table's cell is made of. */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong" | "emphasis" | "deleted"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "link"; children: Inline[]; address: string }
  | { kind: "picture"; text: string; address: string }
  | { kind: "break" };

export type Align = "left" | "center" | "right" | undefined;

/** A list's item; `checked` is set for a task's box, ticked or not. */
export type Item = { checked: boolean | undefined; children: Block[] };

/** A part of a reply that stands on its own lines. */
export type Block =
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "heading"; level: number; children: Inline[] }
  | { kind: "code"; language: string | undefined; text: string }
  | { kind: "quote"; children: Block[] }
  | { kind: "list"; ordered: boolean; start: number | undefined; items: Item[] }
  | { kind: "table"; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { kind: "rule" };

/**
 * Reads a reply. GitHub's Markdown, as models write it: tables, struck text,
 * tasks, and a bare address read as a link. A single line break is kept as
 * one, as the reply was shown before it was read as Markdown.
 */
export function readMarkdown(text: string): Block[] {
  return blocksOf(lexer(text, { gfm: true, breaks: true }));
}

function blocksOf(tokens: readonly Token[]): Block[] {
  return tokens.flatMap(blockOf);
}

function blockOf(token: Token): Block[] {
  const known = token as MarkedToken;
  switch (known.type) {
    case "space":
    case "def":
      // Space between parts, and a link's reference, which its links already carry.
      return [];
    case "paragraph":
      return [{ kind: "paragraph", children: inlinesOf(known.tokens) }];
    case "text":
      // The text of a tight list's item, which has no paragraph around it.
      return [{ kind: "paragraph", children: textOf(known) }];
    case "heading":
      return [{ kind: "heading", level: known.depth, children: inlinesOf(known.tokens) }];
    case "code":
      return [{ kind: "code", language: known.lang || undefined, text: known.text }];
    case "blockquote":
      return [{ kind: "quote", children: blocksOf(known.tokens) }];
    case "list":
      return [
        {
          kind: "list",
          ordered: known.ordered,
          start: known.ordered && known.start !== "" ? known.start : undefined,
          items: known.items.map(itemOf),
        },
      ];
    case "table":
      return [
        {
          kind: "table",
          align: known.align.map((align) => align ?? undefined),
          header: known.header.map((cell) => inlinesOf(cell.tokens)),
          rows: known.rows.map((row) => row.map((cell) => inlinesOf(cell.tokens))),
        },
      ];
    case "hr":
      return [{ kind: "rule" }];
    default:
      // HTML, and anything else, is shown as it was typed.
      return [{ kind: "paragraph", children: [{ kind: "text", text: token.raw.trimEnd() }] }];
  }
}

function itemOf(item: Tokens.ListItem): Item {
  const box = item.tokens.find((token) => token.type === "checkbox");
  return {
    checked: item.task ? (box as Tokens.Checkbox | undefined)?.checked === true : undefined,
    children: blocksOf(item.tokens.filter((token) => token.type !== "checkbox")),
  };
}

function inlinesOf(tokens: readonly Token[]): Inline[] {
  return tokens.flatMap(inlineOf);
}

function inlineOf(token: Token): Inline[] {
  const known = token as MarkedToken;
  switch (known.type) {
    case "text":
      return textOf(known);
    case "escape":
      return [{ kind: "text", text: known.text }];
    case "codespan":
      return [{ kind: "code", text: known.text }];
    case "strong":
      return [{ kind: "strong", children: inlinesOf(known.tokens) }];
    case "em":
      return [{ kind: "emphasis", children: inlinesOf(known.tokens) }];
    case "del":
      return [{ kind: "deleted", children: inlinesOf(known.tokens) }];
    case "link":
      return [{ kind: "link", children: inlinesOf(known.tokens), address: known.href }];
    case "image":
      return [{ kind: "picture", text: known.text, address: known.href }];
    case "br":
      return [{ kind: "break" }];
    default:
      // A tag of HTML, and anything else, is shown as it was typed.
      return [{ kind: "text", text: token.raw }];
  }
}

/** A text token's parts: its own text, or, in a list's item, the tokens it was read into. */
function textOf(token: Tokens.Text): Inline[] {
  return token.tokens === undefined
    ? [{ kind: "text", text: token.text }]
    : inlinesOf(token.tokens);
}

/** The words of a line without its marks: what a link says, to tell whether it only repeats its address. */
export function plainOf(inlines: readonly Inline[]): string {
  return inlines
    .map((inline) => {
      switch (inline.kind) {
        case "text":
        case "code":
        case "picture":
          return inline.text;
        case "break":
          return "\n";
        default:
          return plainOf(inline.children);
      }
    })
    .join("");
}

/**
 * Whether a paragraph is bold words alone, a colon after them at most: the
 * line a model often writes in place of a heading, which the page sets as a
 * title. The paragraph is still read as written; only its drawing differs.
 */
export function isBoldLine(children: readonly Inline[]): boolean {
  const [first, ...rest] = children;
  return (
    first?.kind === "strong" &&
    rest.every((part) => part.kind === "text" && /^\s*:?\s*$/.test(part.text))
  );
}

/**
 * A text's words without their marks, line by line, empty lines left out:
 * what a row that shows one line reads a reply from (ADR-0045), so it says
 * "What I changed", not "## What I changed".
 */
export function plainLines(text: string): string[] {
  return readMarkdown(text)
    .flatMap((block) => plainOfBlock(block).split("\n"))
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function plainOfBlock(block: Block): string {
  switch (block.kind) {
    case "paragraph":
    case "heading":
      return plainOf(block.children);
    case "code":
      return block.text;
    case "quote":
      return block.children.map(plainOfBlock).join("\n");
    case "list":
      return block.items.flatMap((item) => item.children.map(plainOfBlock)).join("\n");
    case "table":
      return [block.header, ...block.rows].map((row) => row.map(plainOf).join(" · ")).join("\n");
    case "rule":
      return "";
  }
}
