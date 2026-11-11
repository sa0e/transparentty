const INDENT = "    ";

/** Indents every line of a block of text by one level. */
export function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `${INDENT}${line}`)
    .join("\n");
}

/**
 * Indents one piece of a text that arrives in pieces, where a piece can stop
 * and start in the middle of a line. Unlike `indent`, empty lines stay empty.
 *
 * @param atLineStart whether the piece before this one ended with a line break
 *   (or there was none), so this piece opens a new line.
 */
export function indentPiece(text: string, atLineStart: boolean): string {
  const rest = text.replace(/\n(?=[^\r\n])/g, `\n${INDENT}`);
  return atLineStart && /^[^\r\n]/.test(text) ? `${INDENT}${rest}` : rest;
}
