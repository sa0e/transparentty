import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { webAddress } from "../../src/core/link.ts";
import { type Block, type Inline, isBoldLine, plainOf, readMarkdown } from "./markdown.ts";
import {
  CODE_COPIED_TEXT,
  COPY_CODE_TEXT,
  COPY_REFUSED_TEXT,
  openLinkTitle,
  pictureText,
  TASK_MARKS,
} from "./text.ts";

/** Who opens a web address a link in the reply points to, when one may be opened. */
const OpenContext = createContext<((address: string) => void) | undefined>(undefined);

/**
 * A model's reply drawn as Markdown (ADR-0045). The reply is read again
 * whole each time it grows, and each part is drawn by an element of ours,
 * its words always given to React as text, never as markup, so nothing in a
 * reply can run. A link and a picture show their address, and nothing is
 * fetched; a web address is handed to `open` when its words are clicked.
 */
export function MarkdownView({ text, open }: { text: string; open?: (address: string) => void }) {
  const blocks = useMemo(() => readMarkdown(text), [text]);
  return (
    <OpenContext value={open}>
      <div className="markdown">
        {each(blocks, (block) => (
          <BlockPart block={block} />
        ))}
      </div>
    </OpenContext>
  );
}

function BlockPart({ block }: { block: Block }): ReactNode {
  switch (block.kind) {
    case "paragraph":
      // Bold words alone stand in for a heading, and are set as a title.
      return (
        <p className={isBoldLine(block.children) ? "title" : undefined}>
          {inlines(block.children)}
        </p>
      );
    case "heading":
      return <Heading level={block.level}>{inlines(block.children)}</Heading>;
    case "code":
      return <CodeBlock language={block.language} text={block.text} />;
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

/** Code on lines of its own, under a bar with its language and a button that copies it. */
function CodeBlock({ language, text }: { language: string | undefined; text: string }) {
  return (
    <div className="codeblock">
      <div className="codebar">
        <span>{language}</span>
        <CopyButton text={text} />
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}

/** A button that copies a text, and says for two seconds whether it could. */
export function CopyButton(props: { text: string; label?: string; className?: string }) {
  const { text, label = COPY_CODE_TEXT, className } = props;
  const [said, setSaid] = useState<string>();
  useEffect(() => {
    if (said === undefined) return;
    const shown = setTimeout(() => setSaid(undefined), 2000);
    return () => clearTimeout(shown);
  }, [said]);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(CODE_COPIED_TEXT);
    } catch {
      setSaid(COPY_REFUSED_TEXT);
    }
  }
  return (
    <button type="button" className={className} onClick={() => void copy()}>
      {said ?? label}
    </button>
  );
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
      return (
        <LinkPart
          words={plainOf(inline.children) === inline.address ? undefined : inlines(inline.children)}
          address={inline.address}
        />
      );
    case "picture":
      return <LinkPart words={pictureText(inline.text)} address={inline.address} />;
  }
}

/**
 * A link's or a picture's words, then its address. When the address is a
 * web address and the reply has someone to open it, the words are a link:
 * a click hands the address to `open`, and the page never follows it itself.
 * Its `href` is there for the keyboard and the browser's own menu.
 */
function LinkPart({ words, address }: { words: ReactNode | undefined; address: string }) {
  const open = useContext(OpenContext);
  const opened = webAddress(address);
  const beside = words === undefined ? undefined : <span className="address">{address}</span>;
  if (open === undefined || opened === undefined) {
    return words === undefined ? (
      <span className="address">{address}</span>
    ) : (
      <>
        {words} {beside}
      </>
    );
  }
  return (
    <>
      <a
        className="link"
        href={opened}
        rel="noreferrer noopener"
        title={openLinkTitle(opened)}
        onClick={(event) => {
          event.preventDefault();
          open(opened);
        }}
      >
        {words ?? address}
      </a>
      {beside !== undefined && <> {beside}</>}
    </>
  );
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
