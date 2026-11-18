/**
 * How hard a model works on a reply: how much it thinks, and how many tool
 * calls it makes before it answers (ADR-0037). The levels are the Messages
 * API's, lowest first; a provider's list says which a model takes. Pure.
 */

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export type Effort = (typeof EFFORTS)[number];

/** Where an agent starts when nothing was chosen: the owner's choice, the same for every model. */
export const DEFAULT_EFFORT: Effort = "high";

export function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
}

/**
 * The level an agent's requests carry: the one chosen, when its model takes
 * it; else `high`; else the highest level the model takes below `high`, or
 * its lowest when it takes none below. None when its model's list gives no
 * levels, or no list has arrived: then nothing is sent.
 */
export function effortFor(
  chosen: Effort | undefined,
  levels: readonly Effort[] | undefined,
): Effort | undefined {
  if (levels === undefined || levels.length === 0) return undefined;
  if (chosen !== undefined && levels.includes(chosen)) return chosen;
  if (levels.includes(DEFAULT_EFFORT)) return DEFAULT_EFFORT;
  const ranked = [...levels].sort((a, b) => rank(a) - rank(b));
  return ranked.filter((level) => rank(level) < rank(DEFAULT_EFFORT)).at(-1) ?? ranked[0];
}

function rank(level: Effort): number {
  return EFFORTS.indexOf(level);
}
