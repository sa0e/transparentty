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

export type AssistantReply = {
  /** The provider's identifier for this reply. */
  readonly id: string;
  /** The model that produced the reply, as the provider names it. */
  readonly model: string;
  readonly blocks: readonly AssistantBlock[];
  /** Why the model stopped, in the provider's own words until Milestone 4 normalizes it. */
  readonly stopReason: string;
  readonly usage: Usage;
};
