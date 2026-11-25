/**
 * The port through which the core asks a model for a reply.
 *
 * A request is stated in the harness's own terms. Each provider adapter turns
 * it into its own wire format and turns what comes back into `StreamEvent`s,
 * so nothing in the core knows a provider's format.
 */

import type { CacheLifetime } from "./cache.ts";
import type { PriceTable } from "./cost.ts";
import type { Effort } from "./effort.ts";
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
  | { readonly type: "thinking"; readonly text: string; readonly providerMetadata?: unknown }
  /**
   * A tool the model asked for (ADR-0023). `input` is the JSON text as it
   * arrived; `providerMetadata` is what else the provider sent with the call.
   */
  | {
      readonly type: "tool_call";
      readonly callId: string;
      readonly name: string;
      readonly input: string;
      readonly providerMetadata?: unknown;
    }
  /** What a run gave back for the call `callId` names, and whether it failed. */
  | {
      readonly type: "tool_result";
      readonly callId: string;
      readonly text: string;
      readonly failed: boolean;
    };

/**
 * `tool` is a message of tool results, one round's (ADR-0023, decision 14):
 * neither the user nor the model wrote it. Each adapter sends it in its
 * provider's own form.
 */
export type ModelMessage = {
  readonly role: "user" | "assistant" | "tool";
  readonly blocks: readonly ModelBlock[];
};

/** A tool as a request offers it: what the model reads about it. */
export type ToolOffer = {
  readonly name: string;
  readonly description: string;
  /** The JSON Schema of its input, sent as it is. */
  readonly inputSchema: { readonly [keyword: string]: unknown };
};

export type ModelRequest = {
  readonly model: string;
  /** The most tokens the reply may have. */
  readonly maxTokens: number;
  /**
   * The system prompt, part by part, in the order sent (ADR-0030): each
   * adapter sends the parts in its provider's own form. Absent when the
   * conversation has none.
   */
  readonly system?: readonly string[];
  /** The tools the model may ask for. Absent when none are offered. */
  readonly tools?: readonly ToolOffer[];
  /** The conversation to answer, oldest first. */
  readonly messages: readonly ModelMessage[];
  /**
   * Asks for no reasoning: the provider's list said the model does not take
   * the reasoning setting the adapter asks for (ADR-0029). Absent, the
   * adapter asks as its settings say.
   */
  readonly noReasoning?: true;
  /**
   * Asks the provider to keep the request's start in its cache, for the
   * lifetime given (ADR-0031): one marker after the system prompt, one on the
   * last block. Only a provider that takes markers is asked.
   */
  readonly cache?: CacheLifetime;
  /** How hard the model is to work on the reply (ADR-0037); absent, the request names no level. */
  readonly effort?: Effort;
};

/** A model a provider offers, as its list gave it (ADR-0029). */
export type ListedModel = {
  /** What a request names it by. */
  readonly id: string;
  /** The name the provider shows for it, when its list gives one. */
  readonly name?: string;
  /**
   * Whether it takes the reasoning setting the adapter asks for; `false`
   * means a request to it asks for none. Absent when the list does not say.
   */
  readonly reasons?: boolean;
  /**
   * How many tokens of input one request to it may hold, its context window
   * (ADR-0036). Absent when the list does not say: Anthropic's says, and the
   * owner's server says for a model it has loaded (ADR-0044).
   */
  readonly inputLimit?: number;
  /**
   * The most input the model itself takes, when a server loads it with a
   * smaller window: shown beside `inputLimit`, never used in its place.
   */
  readonly nativeLimit?: number;
  /**
   * The most tokens one reply from it may hold, reasoning included, which a
   * request asks for in its place of the setting (ADR-0043, decision 6).
   * Absent when the list does not say.
   */
  readonly outputLimit?: number;
  /** The effort levels it takes, lowest first (ADR-0037); absent when the list gives none. */
  readonly efforts?: readonly Effort[];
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
  /** Whether it takes cache markers (ADR-0031); one that caches by itself, or not at all, leaves it out. */
  readonly cacheMarkers?: true;
  /**
   * Whether the window its list gives can change between requests, as a
   * server's does when it loads a model with what its memory holds, so the
   * list is read again before each request (ADR-0044). Fixed windows leave it out.
   */
  readonly windowsChange?: true;
  /**
   * Asks for a reply and yields its events as they arrive. Nothing is sent
   * until the first event is asked for, and every failure is thrown from the
   * iteration: a `NetworkError`, an `ApiError`, or an error of the adapter's own.
   */
  stream(request: ModelRequest, options?: CallOptions): AsyncIterable<StreamEvent>;
  /**
   * Asks the provider which models it offers (ADR-0029), reporting each
   * exchange to the call's observer. Throws as `stream` does. A provider
   * that has no such list leaves it out.
   */
  listModels?(options?: CallOptions): Promise<readonly ListedModel[]>;
  /** Its list prices, dated (ADR-0056); a provider with no table leaves it out, and its calls have no price. */
  readonly prices?: PriceTable;
}
