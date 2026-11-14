/**
 * The program's own secrets, kept out of what tools give back (the review of
 * 2026-11-14, finding 4). A command the user allows can read the keys and the
 * server's token. Masking their exact values keeps them out of the model's
 * view, the log and every client, and the event that records a result says
 * how many were masked.
 */

/** A value the program holds and no result may carry, under the name of the setting it came from. */
export type Secret = { readonly name: string; readonly value: string };

/** A shorter value is not masked: "none" masked in every file would ruin results, and is no secret. */
export const MIN_SECRET_CHARS = 8;

/** The secrets worth masking, longest first, so that one inside another is masked whole. */
export function maskable(secrets: readonly Secret[]): readonly Secret[] {
  return secrets
    .filter(({ value }) => value.length >= MIN_SECRET_CHARS)
    .toSorted((a, b) => b.value.length - a.value.length);
}

/** The text with every exact value replaced by `[the value of NAME]`, and how many were. */
export function mask(
  text: string,
  secrets: readonly Secret[],
): { readonly text: string; readonly count: number } {
  let count = 0;
  let masked = text;
  for (const { name, value } of secrets) {
    const pieces = masked.split(value);
    count += pieces.length - 1;
    masked = pieces.join(`[the value of ${name}]`);
  }
  return { text: masked, count };
}
