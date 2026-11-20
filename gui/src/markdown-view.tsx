import { Fragment, type ReactNode, useMemo } from "react";
import { type Block, type Inline, plainOf, readMarkdown } from "./markdown.ts";
import { pictureText, TASK_MARKS } from "./text.ts";

/**
 * A model's reply drawn as Markdown (ADR-0045). The reply is read again
 * whole each time it grows, and each part is drawn by an element of ours,
 * its words always given to React as text, never as markup, so nothing in a
 * reply can run. A link and a picture show their address; nothing opens, and
 * nothing is fetched.
 */
export function MarkdownView({ text }: { text: string }) {
  const blocks = useMemo(() => readMarkdown(text), [text]);
  return (
    <div className="markdown">
      {each(blocks, (block) => (
        <BlockPart block={block} />
      ))}
    </div>
  );
}

function BlockPart({ block }: { block: Block }): ReactNode {
  switch (block.kind) {
    case "paragraph":
      return <p>{inlines(block.children)}</p>;
    case "heading":
      return <Heading level={block.level}>{inlines(block.children)}</Heading>;
    case "code":
      return (
        <div className="codeblock">
          {block.language !== undefined && <span className="codelanguage">{block.language}</span>}
          <pre>
            <code>{block.text}</code>
          </pre>
        </div>
      );
    case "quote":
      return (
        <blockquote>
          {each(block.children, (child) => (
            <BlockPart block={child} />
          ))}
        </blockquote>
      );
    case "list": {
      const items = each(block.items, (item) => {
        const children = each(item.children, (child) => <BlockPart block={child} />);
        if (item.checked === undefined) return <li>{children}</li>;
        // A task's box stands in for the list's mark, beside the item's parts.
        return (
          <li className="task">
            <span className="taskmark">{TASK_MARKS[item.checked ? "done" : "open"]}</span>
            <div>{children}</div>
          </li>
        );
      });
      return block.ordered ? <ol start={block.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case "table":
      return (
        <div className="tablebox">
          <table>
            <thead>
              <tr>
                {each(block.header, (cell, at) => (
                  <th className={alignOf(block, at)}>{inlines(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {each(block.rows, (row) => (
                <tr>
                  {each(row, (cell, at) => (
                    <td className={alignOf(block, at)}>{inlines(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr />;
  }
}

/**
 * A reply's heading, set below the page's own: the bar is `h1` and a part's
 * label `h2`, so a reply's `#` is `h3` and its deepest are all `h6`.
 */
function Heading({ level, children }: { level: number; children: ReactNode }) {
  const Tag = (["h3", "h4", "h5", "h6"] as const)[Math.min(level, 4) - 1] ?? "h6";
  return <Tag>{children}</Tag>;
}

function alignOf(block: Extract<Block, { kind: "table" }>, at: number): string | undefined {
  const align = block.align[at];
  return align === undefined ? undefined : `align${align}`;
}

function inlines(parts: readonly Inline[]): ReactNode {
  return each(parts, (part) => <InlinePart inline={part} />);
}

function InlinePart({ inline }: { inline: Inline }): ReactNode {
  switch (inline.kind) {
    case "text":
      return inline.text;
    case "strong":
      return <strong>{inlines(inline.children)}</strong>;
    case "emphasis":
      return <em>{inlines(inline.children)}</em>;
    case "deleted":
      return <del>{inlines(inline.children)}</del>;
    case "code":
      return <code>{inline.text}</code>;
    case "break":
      return <br />;
    case "link":
      // A link that only says its address shows it once.
      return plainOf(inline.children) === inline.address ? (
        <span className="address">{inline.address}</span>
      ) : (
        <>
          {inlines(inline.children)} <span className="address">{inline.address}</span>
        </>
      );
    case "picture":
      return (
        <>
          {pictureText(inline.text)} <span className="address">{inline.address}</span>
        </>
      );
  }
}

/**
 * Draws parts in their order. A reply is read again whole each time it
 * grows, and grows only at its end, so a part's place is what names it.
 */
function each<T>(parts: readonly T[], draw: (part: T, at: number) => ReactNode): ReactNode {
  return parts.map((part, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a reply grows only at its end, so a part's place identifies it.
    <Fragment key={at}>{draw(part, at)}</Fragment>
  ));
}
