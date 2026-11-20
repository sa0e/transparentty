/**
 * Which addresses a link in a reply may open (ADR-0045, increment 2): the
 * one rule the page uses to draw a link it can open, and the agent uses to
 * check the command before anything runs. Pure.
 */

/** The longest address opened; a longer one stays text. */
export const MAX_ADDRESS = 2_048;

/**
 * The address as it is opened, when it is a web address: http or https, with
 * a host, and nothing a program could read as more than one argument or as an
 * option. Anything else, `javascript:`, `file:` and a relative path among
 * them, is not opened.
 */
export function webAddress(text: string): string | undefined {
  // Whitespace and control characters are refused, not encoded: a model's link holds none.
  if (text.length > MAX_ADDRESS || /[\s\p{Cc}]/u.test(text)) return undefined;
  if (!URL.canParse(text)) return undefined;
  const { protocol, hostname, href } = new URL(text);
  if ((protocol !== "http:" && protocol !== "https:") || hostname === "") return undefined;
  return href;
}
