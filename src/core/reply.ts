/**
 * One complete reply from a model, in provider-neutral terms.
 *
 * This is the assistant's side only. What a request sends is `ModelMessage`
 * in `provider.ts`, and what was said is the history in `history.ts`.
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
   * A tool the model asks the harness to run (ADR-0023). `callId` is the
   * provider's id for the call, which its result must name. `input` is the
   * JSON text as it arrived; once the block has ended, `parsed` says what it
   * holds. `providerMetadata` is whatever else the provider sent with the call
   * and needs back with it (for Anthropic, `caller`). The core never looks inside.
   */
  | {
      readonly type: "tool_call";
      readonly callId: string;
      readonly name: string;
      readonly input: string;
      readonly parsed?: ParsedInput;
      readonly providerMetadata?: unknown;
    }
  /**
   * A block type the harness does not model yet, kept whole as it first
   * arrived rather than dropped. Anything streamed into it afterwards is not
   * added to `raw`.
   */
  | { readonly type: "unrecognized"; readonly providerType: string; readonly raw: unknown };

/**
 * What a call's input holds, read once its block has ended. Input that is not
 * JSON is the model's mistake, not a broken stream: it is kept, and the call
 * is answered with an error result rather than run.
 */
export type ParsedInput =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly problem: string };

/**
 * Why a reply stopped, in words that are no provider's own (ADR-0022). Each
 * adapter maps its provider's word onto one of these, and keeps the word.
 *
 * - `end`: the model finished what it had to say.
 * - `length`: it reached the most tokens it was allowed.
 * - `refused`: it declined to answer.
 * - `tool`: it asks for tools to be run; the calls are among its blocks.
 * - `window`: it reached the end of the model's context window, so the reply
 *   is cut (ADR-0044); a provider that cannot tell this from `length` says `length`.
 * - `other`: anything else, such as a stop sequence; the provider's word says which.
 */
export type StopKind = "end" | "length" | "refused" | "tool" | "window" | "other";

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
