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
