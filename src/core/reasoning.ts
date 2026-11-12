/**
 * What a provider does with reasoning that is sent back to it.
 *
 * Providers differ, so no rule about it is a fact of the core. The core holds
 * each rule it knows as a named, pure function, and a provider's adapter says
 * which one is its own (`Provider.reasoning`). The policy in force is recorded
 * with every model call, so an interface can apply the same rule to a request
 * that has not been made yet (ADR-0019).
 *
 * - `bound`: a piece of reasoning fits only the conversation it was written
 *   in. It must go back with the provider's own data, and it stops fitting
 *   when what stood before it has changed. Anthropic's rule, tried against
 *   its API on 2026-11-12 (`docs/research/2026-11-12-edited-history-probe.md`).
 * - `free`: reasoning may always go back.
 */
export type ReasoningPolicy = "bound" | "free";

/**
 * What stands before a piece of reasoning, by the ids of the blocks: the
 * reasoning, and everything else, each in order. A provider that binds
 * reasoning treats the two differently.
 */
export type Before<Id> = { readonly plain: readonly Id[]; readonly thinking: readonly Id[] };

/**
 * Why a piece of reasoning cannot be sent back, or `undefined` when it can.
 *
 * - `unsigned`: it has none of the provider's data that must go back with it.
 * - `unbound`: what stands before it is no longer what stood there when it
 *   was written.
 */
export type ReasoningVerdict = "unsigned" | "unbound" | undefined;

export type ReasoningQuestion<Id> = {
  /** Whether the block carries data of its provider. */
  readonly hasProviderData: boolean;
  /** What stood before the block when it was written. `undefined` when the log does not say. */
  readonly whenWritten: Before<Id> | undefined;
  /** What stands before it in the request being built. */
  readonly now: Before<Id>;
  /** Whether the user has taken anything out of what is sent. */
  readonly anythingRemoved: boolean;
};

const RULES: Record<ReasoningPolicy, <Id>(question: ReasoningQuestion<Id>) => ReasoningVerdict> = {
  bound({ hasProviderData, whenWritten, now, anythingRemoved }) {
    if (!hasProviderData) return "unsigned";
    // Without a record of what it was written with, it is taken to fit only an untouched conversation.
    if (whenWritten === undefined) return anythingRemoved ? "unbound" : undefined;
    // Everything else before it must be exactly what was there. Earlier
    // reasoning may have gone from the front, oldest first, but what is left
    // must be an unbroken run that ends just before this block.
    const fits = same(now.plain, whenWritten.plain) && endsWith(whenWritten.thinking, now.thinking);
    return fits ? undefined : "unbound";
  },
  free: () => undefined,
};

/** Applies a provider's policy to one piece of reasoning. */
export function judgeReasoning<Id>(
  policy: ReasoningPolicy,
  question: ReasoningQuestion<Id>,
): ReasoningVerdict {
  return RULES[policy](question);
}

function same<Id>(a: readonly Id[], b: readonly Id[]): boolean {
  return a.length === b.length && a.every((id, at) => id === b[at]);
}

/** Whether `tail` is what `whole` ends with. An empty tail always is. */
function endsWith<Id>(whole: readonly Id[], tail: readonly Id[]): boolean {
  return tail.length <= whole.length && same(whole.slice(whole.length - tail.length), tail);
}
