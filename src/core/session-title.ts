/**
 * The session's title a reply gives (ADR-0059). A new session's first agent
 * is asked, by the harness's `session-title.md`, to end its first reply with
 * `<session-title>…</session-title>` alone on a line, before a next prompt
 * if it gives one (ADR-0055). Core reads both when a turn ends, and the page
 * reads them to draw the reply without the tags, by this one function, so
 * the two never disagree.
 */

import { nameOf } from "./command.ts";
import { NEXT_PROMPT_CLOSE, nextPromptOf } from "./next-prompt.ts";

export const SESSION_TITLE_OPEN = "<session-title>";
export const SESSION_TITLE_CLOSE = "</session-title>";

/** What a reply's text ends with, for the harness: the tags read, and the text before them. */
export type ReplyEnd = {
  /** The text before the tags taken, its trailing space trimmed; the text as it is when none was. */
  readonly said: string;
  /** The next prompt it suggests (ADR-0055). */
  readonly suggested?: string;
  /** The session's title it gives, as a name is cleaned up (`nameOf`). */
  readonly title?: string;
};

/** Which tags may be taken off; the page takes only those the log recorded for the reply. */
export type ReplyTags = { readonly suggested: boolean; readonly title: boolean };

const BOTH: ReplyTags = { suggested: true, title: true };

/**
 * The tags a reply's text ends with: a next prompt and a session's title,
 * each at most once, in either order. Each is taken off the end in turn; a
 * tag that does not hold what it should, or is not among `take`, stops it
 * there, and it and everything before it stay as written.
 */
export function replyEndOf(text: string, take: ReplyTags = BOTH): ReplyEnd {
  let said = text;
  let suggested: string | undefined;
  let title: string | undefined;
  for (;;) {
    const trimmed = said.trimEnd();
    if (take.suggested && suggested === undefined && trimmed.endsWith(NEXT_PROMPT_CLOSE)) {
      const next = nextPromptOf(trimmed);
      if (next === undefined) break;
      ({ said, suggested } = next);
      continue;
    }
    if (take.title && title === undefined && trimmed.endsWith(SESSION_TITLE_CLOSE)) {
      const given = titleAtEnd(trimmed);
      if (given === undefined) break;
      ({ said, title } = given);
      continue;
    }
    break;
  }
  return {
    said,
    ...(suggested === undefined ? {} : { suggested }),
    ...(title === undefined ? {} : { title }),
  };
}

/**
 * The title `text` ends with, its tag the last thing in it, and the text
 * before it. `undefined` when what the last tag holds is empty, more than
 * one line, or no name (`nameOf`: over 80 characters, or a control character).
 */
function titleAtEnd(text: string): { said: string; title: string } | undefined {
  const body = text.slice(0, -SESSION_TITLE_CLOSE.length);
  const at = body.lastIndexOf(SESSION_TITLE_OPEN);
  if (at === -1) return undefined;
  const held = body.slice(at + SESSION_TITLE_OPEN.length);
  if (/[\r\n]/.test(held.trim())) return undefined;
  const title = nameOf(held);
  if (title === undefined || title === "") return undefined;
  return { said: body.slice(0, at).trimEnd(), title };
}
