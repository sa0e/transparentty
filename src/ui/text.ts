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

/** A `write` that remembers where its output stands, for text that arrives in pieces. */
export type LineWriter = {
  /** Writes text exactly as given. */
  write(text: string): void;
  /** Writes text indented by one level, continuing a line an earlier piece left open. */
  writeIndented(text: string): void;
  /** Ends the current line, if one is open. */
  endLine(): void;
  /** Ends what was written with exactly one blank line. */
  endBlock(): void;
};

/** @param write where the text goes. Output is assumed to start at the beginning of a line. */
export function createLineWriter(write: (text: string) => void): LineWriter {
  /** The last two characters written: enough to tell an open line from a finished or blank one. */
  let tail = "\n";

  function emit(text: string): void {
    write(text);
    tail = (tail + text).slice(-2);
  }

  return {
    write: emit,
    writeIndented: (text) => emit(indentPiece(text, tail.endsWith("\n"))),
    endLine() {
      if (!tail.endsWith("\n")) emit("\n");
    },
    endBlock() {
      if (tail !== "\n\n") emit(tail.endsWith("\n") ? "\n" : "\n\n");
    },
  };
}

/** A control character written out the way JSON writes one, as `\u001b`. */
export function spelledOut(character: string): string {
  return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/**
 * Text with every control character but a line break and a tab written out,
 * so a reply, a tool's result or the wire cannot move the cursor, retitle the
 * window or write the clipboard (the review of 2026-11-14). A carriage return
 * just before a line break is dropped, since files often end lines that way;
 * one cut off from its line break by the end of a piece is written out.
 */
export function printable(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(UNPRINTABLE, spelledOut);
}

/** Every C0 and C1 control character and DEL, except a tab and a line break. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds.
const UNPRINTABLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
