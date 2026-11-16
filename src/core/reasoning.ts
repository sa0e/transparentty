/**
 * What a provider does with reasoning that is sent back to it.
 *
 * Providers differ, so no rule about it is a fact of the core. The core holds
 * each rule it knows as a named, pure function, and a provider's adapter says
 * which one is its own (`Provider.reasoning`). The policy in force is recorded
 * with every model call, so an interface can apply the same rule to a request
 * that has not been made yet (ADR-0019).
 *
 * - `while_unchanged`: reasoning is sent back only while what stood before
 *   it when it was written is unchanged, and only with the provider's own
 *   data. Anthropic's rule, tried against its API on 2026-11-12
 *   (`docs/research/2026-11-12-edited-history-probe.md`).
 * - `always`: reasoning may always be sent back.
 * - `never`: reasoning is never sent back. The OpenAI-compatible endpoint's
 *   server drops it anyway, measured on 2026-11-13
 *   (`docs/research/2026-11-13-openai-compatible-second-probe.md`).
 *
 * The names say whether reasoning is sent back, not what it costs. They were
 * `bound` and `free` until Milestone 4 (ADR-0022), and the owner read "free"
 * as "costs nothing".
 */
export type ReasoningPolicy = "while_unchanged" | "always" | "never";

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
 * - `not_sent_back`: its provider never takes reasoning back.
 * - `tools_changed`: the tools offered are not the ones offered when it was
 *   written, which its provider's data covers too (ADR-0027, decision 12).
 * - `system_changed`: the system prompt is not the one it was written under,
 *   which its provider's data covers too (ADR-0030, decision 11).
 */
export type ReasoningVerdict =
  | "unsigned"
  | "unbound"
  | "not_sent_back"
  | "tools_changed"
  | "system_changed"
  | undefined;

export type ReasoningQuestion<Id> = {
  /** Whether the block carries data of its provider. */
  readonly hasProviderData: boolean;
  /** What stood before the block when it was written. `undefined` when the log does not say. */
  readonly whenWritten: Before<Id> | undefined;
  /** What stands before it in the request being built. */
  readonly now: Before<Id>;
  /** Whether the user has taken anything out of what is sent, or edited anything in it. */
  readonly anythingChanged: boolean;
  /** Whether the tools offered now differ from those offered when it was written. */
  readonly toolsChanged: boolean;
  /** Whether the system prompt now differs from the one it was written under. */
  readonly systemChanged?: boolean;
};

const RULES: Record<ReasoningPolicy, <Id>(question: ReasoningQuestion<Id>) => ReasoningVerdict> = {
  while_unchanged({
    hasProviderData,
    whenWritten,
    now,
    anythingChanged,
    toolsChanged,
    systemChanged,
  }) {
    if (!hasProviderData) return "unsigned";
    if (toolsChanged) return "tools_changed";
    if (systemChanged === true) return "system_changed";
    // Without a record of what it was written with, it is taken to fit only an untouched conversation.
    if (whenWritten === undefined) return anythingChanged ? "unbound" : undefined;
    // Everything else before it must be exactly what was there. Earlier
    // reasoning may have gone from the front, oldest first, but what is left
    // must be an unbroken run that ends just before this block.
    const fits = same(now.plain, whenWritten.plain) && endsWith(whenWritten.thinking, now.thinking);
    return fits ? undefined : "unbound";
  },
  always: () => undefined,
  never: () => "not_sent_back",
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
