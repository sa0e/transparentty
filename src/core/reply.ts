/**
 * One complete reply from a model, in provider-neutral terms.
 *
 * This is the assistant's side only. Roles, user messages and conversation
 * history arrive with the canonical message model in Milestone 3.
 */

import type { Usage } from "./usage.ts";

/** One piece of a reply's content. */
export type AssistantBlock =
  | { readonly type: "text"; readonly text: string }
  /**
   * The model's reasoning: a summary, or an empty string when the provider
   * withheld it. `providerMetadata` is data the provider needs back unchanged
   * if the block is ever replayed (for Anthropic, the signature). The core
   * carries it and never looks inside.
   */
  | { readonly type: "thinking"; readonly text: string; readonly providerMetadata?: unknown }
  /**
   * A block type the harness does not model yet, kept whole as it first
   * arrived rather than dropped. Anything streamed into it afterwards is not
   * added to `raw`.
   */
  | { readonly type: "unrecognized"; readonly providerType: string; readonly raw: unknown };

/**
 * Why a reply stopped, in words that are no provider's own (ADR-0022). Each
 * adapter maps its provider's word onto one of these, and keeps the word.
 *
 * - `end`: the model finished what it had to say.
 * - `length`: it reached the most tokens it was allowed.
 * - `refused`: it declined to answer.
 * - `other`: anything else, such as a stop sequence; the provider's word says which.
 */
export type StopKind = "end" | "length" | "refused" | "other";

export type AssistantReply = {
  /** The provider's identifier for this reply. */
  readonly id: string;
  /** The model that produced the reply, as the provider names it. */
  readonly model: string;
  readonly blocks: readonly AssistantBlock[];
  /** Why the model stopped. */
  readonly stop: StopKind;
  /** The same in the provider's own word, kept for the record. */
  readonly stopReason: string;
  readonly usage: Usage;
};
