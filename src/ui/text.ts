const INDENT = "    ";

/** Indents every line of a block of text by one level. */
export function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `${INDENT}${line}`)
    .join("\n");
}
