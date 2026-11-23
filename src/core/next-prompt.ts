/**
 * The next prompt a reply suggests (ADR-0055). The model ends a reply, when
 * the user's next step is clear, with it alone on the last line as
 * `<next-prompt>…</next-prompt>`. Core reads it when a turn ends, and the
 * page reads it to draw the reply without the tag, by this one function, so
 * the two never disagree.
 */

export const NEXT_PROMPT_OPEN = "<next-prompt>";
export const NEXT_PROMPT_CLOSE = "</next-prompt>";

/** The longest suggestion taken, in characters: a longer one is not a suggestion. */
export const NEXT_PROMPT_MAX = 300;

export type NextPrompt = {
  /** The reply's text before the tag, its trailing space trimmed. */
  readonly said: string;
  /** What the tag holds, trimmed. */
  readonly suggested: string;
};

/**
 * The suggestion a reply's text ends with, and the text before it.
 * `undefined` when the text, its trailing space trimmed, does not end with
 * the tag, or what the tag holds is empty, more than one line, or longer
 * than `NEXT_PROMPT_MAX`: such a tag is left in the reply as written.
 */
export function nextPromptOf(text: string): NextPrompt | undefined {
  const trimmed = text.trimEnd();
  if (!trimmed.endsWith(NEXT_PROMPT_CLOSE)) return undefined;
  const body = trimmed.slice(0, -NEXT_PROMPT_CLOSE.length);
  const at = body.lastIndexOf(NEXT_PROMPT_OPEN);
  if (at === -1) return undefined;
  const suggested = body.slice(at + NEXT_PROMPT_OPEN.length).trim();
  if (suggested === "" || /[\r\n]/.test(suggested) || suggested.length > NEXT_PROMPT_MAX) {
    return undefined;
  }
  return { said: body.slice(0, at).trimEnd(), suggested };
}
