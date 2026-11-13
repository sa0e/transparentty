/**
 * The port through which the core asks a model for a reply.
 *
 * A request is stated in the harness's own terms. Each provider adapter turns
 * it into its own wire format and turns what comes back into `StreamEvent`s,
 * so nothing in the core knows a provider's format.
 */

import type { ReasoningPolicy } from "./reasoning.ts";
import type { StreamEvent } from "./stream-event.ts";
import type { WireObserver } from "./wire-observer.ts";

/**
 * One piece of a message as it can be sent to a model. `providerMetadata` is
 * what the provider that wrote a thinking block needs back unchanged with it
 * (for Anthropic, the signature). The core carries it and never looks inside.
 */
export type ModelBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string; readonly providerMetadata?: unknown };

export type ModelMessage = {
  readonly role: "user" | "assistant";
  readonly blocks: readonly ModelBlock[];
};

export type ModelRequest = {
  readonly model: string;
  /** The most tokens the reply may have. */
  readonly maxTokens: number;
  readonly system?: string;
  /** The conversation to answer, oldest first. */
  readonly messages: readonly ModelMessage[];
};

/** What belongs to one call and not to the request it sends. */
export type CallOptions = {
  /** Ends the call early. The iteration then throws the runtime's `AbortError`. */
  readonly signal?: AbortSignal | undefined;
  /**
   * Told about every HTTP exchange this call makes. It is given per call, not
   * per provider, so that whoever records the traffic knows which call it
   * belongs to.
   */
  readonly observer?: WireObserver | undefined;
};

export interface Provider {
  /** The provider's name, recorded with every model call: `anthropic`, say. */
  readonly name: string;
  /**
   * The adapter's own settings, which core passes through unread and records
   * with every model call (ADR-0022). Anthropic's thinking display is one.
   */
  readonly settings: Readonly<Record<string, string>>;
  /**
   * What this provider does with reasoning that is sent back to it. The core
   * holds the rules; the adapter only says which one is its provider's.
   */
  readonly reasoning: ReasoningPolicy;
  /**
   * Asks for a reply and yields its events as they arrive. Nothing is sent
   * until the first event is asked for, and every failure is thrown from the
   * iteration: a `NetworkError`, an `ApiError`, or an error of the adapter's own.
   */
  stream(request: ModelRequest, options?: CallOptions): AsyncIterable<StreamEvent>;
}
