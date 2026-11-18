/**
 * The effort setting's live check (ADR-0037, increment 3): the pure part. It
 * builds each request with the program's own wire builder, its two cache
 * markers and an effort level, and sets what the provider says it read from
 * and wrote to its cache against what the documentation leads us to expect:
 * that a change of effort loses the cached messages and keeps the cached
 * start, the tools and the system prompt. `probe-effort.ts` sends them.
 */

import type { Effort } from "../src/core/effort.ts";
import type { ModelMessage, ToolOffer } from "../src/core/provider.ts";
import { type MessagesRequest, toMessagesRequest } from "../src/providers/anthropic/wire.ts";
import { type CacheCounts, type CacheOutcome, finalOf } from "./probe-cache-plan.ts";

/** The prompts: one conversation over three turns, and another first prompt. */
export const PROMPTS = {
  first: "Say hello in three words.",
  second: "Now say goodbye in three words.",
  third: "Now say thank you in three words.",
  other: "Say good morning in three words.",
} as const;

/** Enough for a short reply after some reasoning; each prompt asks for three words. */
export const PROBE_MAX_TOKENS = 512;

/**
 * The four requests, in the order sent: a prompt; the conversation a turn on,
 * at the same level; a turn further at another level; another first prompt
 * at that level, which can read only the start.
 */
export const PROBES = [
  { name: "first", effort: "high" },
  { name: "grown", effort: "high" },
  { name: "changed", effort: "low" },
  { name: "other", effort: "low" },
] as const satisfies ReadonlyArray<{ readonly name: string; readonly effort: Effort }>;

export type ProbeName = (typeof PROBES)[number]["name"];

/** The request body as the program sends it to a conversation: the wire builder's, with its markers and the level, streamed. */
export function bodyOf(
  model: string,
  tools: readonly ToolOffer[],
  system: readonly string[],
  messages: readonly ModelMessage[],
  effort: Effort,
): MessagesRequest {
  const request = toMessagesRequest(
    { model, maxTokens: PROBE_MAX_TOKENS, tools, system, messages, cache: "5m", effort },
    { thinking: "summarized" },
  );
  return { ...request, stream: true };
}

/** One expectation, and whether the provider's counts kept it. */
export type Check = { readonly probe: ProbeName; readonly expects: string; readonly held: boolean };

/**
 * What the documentation leads us to expect of each request, set against what
 * came back; a request that was not answered has no checks.
 */
export function checksOf(outcomes: Partial<Record<ProbeName, CacheOutcome>>): Check[] {
  const at = (name: ProbeName): CacheCounts | undefined => {
    const outcome = outcomes[name];
    return outcome?.status === 200 ? finalOf(outcome) : undefined;
  };
  const first = at("first");
  const grown = at("grown");
  const other = at("other");
  // What the grown request had cached beyond the start, which a change would lose.
  const beyond = (grown?.read ?? 0) + (grown?.written ?? 0) - (other?.read ?? 0);
  const rules: Array<[ProbeName, string, (counts: CacheCounts) => boolean]> = [
    [
      "first",
      "is taken with its level, writes, and reads nothing",
      (c) => (c.written ?? 0) > 0 && (c.read ?? 0) === 0,
    ],
    ["grown", "at the same level, reads all the first wrote", (c) => c.read === first?.written],
    [
      "other",
      "reads the start alone, though written at another level",
      (c) => (c.read ?? 0) > 0 && (c.read ?? 0) < (first?.written ?? 0),
    ],
    [
      "changed",
      "after the change, reads the start alone, as the other did",
      (c) => c.read === other?.read,
    ],
    [
      "changed",
      "and writes again all the grown had cached beyond the start",
      (c) => beyond > 0 && (c.written ?? 0) >= beyond,
    ],
  ];
  return rules.flatMap(([probe, expects, holds]) => {
    const counts = at(probe);
    return counts === undefined ? [] : [{ probe, expects, held: holds(counts) }];
  });
}

/**
 * What the change cost, in tokens: what the changed request wrote, beside
 * what the desk's note would have said, which is what the request would have
 * read had the level stayed: all the grown request was counted for up to its
 * last marker.
 */
export function changeCostOf(
  outcomes: Partial<Record<ProbeName, CacheOutcome>>,
): { readonly written: number; readonly deskSaid: number } | undefined {
  const grown = outcomes.grown;
  const changed = outcomes.changed;
  if (grown?.status !== 200 || changed?.status !== 200) return undefined;
  const before = finalOf(grown);
  return {
    written: finalOf(changed).written ?? 0,
    deskSaid: (before.read ?? 0) + (before.written ?? 0),
  };
}
