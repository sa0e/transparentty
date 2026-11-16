/**
 * Cutting text to a length, as JavaScript counts it, in UTF-16 code units.
 * A character outside the first 65,536, such as an emoji, takes two units,
 * a surrogate pair. A cut between them leaves half a character, which is not
 * text: it shows as a broken glyph, and it goes to a provider as a lone
 * `\ud83c`. So a cut that would split a pair keeps one unit fewer.
 */

/** The first `n` units of `text`, or one fewer when the `n`th is the first half of a pair. */
export function headOf(text: string, n: number): string {
  if (n >= text.length) return text;
  if (n <= 0) return "";
  return splitsPair(text, n) ? text.slice(0, n - 1) : text.slice(0, n);
}

/** The last `n` units of `text`, or one fewer when the first of them is the second half of a pair. */
export function tailOf(text: string, n: number): string {
  if (n >= text.length) return text;
  if (n <= 0) return "";
  const from = text.length - n;
  return splitsPair(text, from) ? text.slice(from + 1) : text.slice(from);
}

/** Whether a cut before the unit at `at` falls between the two halves of a pair. */
function splitsPair(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}
