/**
 * What a request to a provider held, in words that fit any provider: its
 * settings, and the items the model was given to read.
 *
 * An outline describes a request that was already sent. It is read back out of
 * the bytes that went out, by the adapter that knows their format, so it can
 * only show what was really in the request. It is for looking at: what goes
 * into a request is decided before it is sent, in `selection.ts`, and recorded
 * as `context_selected`; this is the other side, recorded as `context_sent`.
 */

import type { WireRequest } from "./wire-observer.ts";

/** One field of the request that is not something for the model to read: the model's name, a limit. */
export type ContextSetting = {
  /** The field's name as the provider spells it. */
  readonly name: string;
  /** Its value as JSON text, so that the number 1 and the text "1" stay apart. */
  readonly value: string;
};

/**
 * One thing the model was given to read. `tool` is a tool the request
 * offered, `tool_call` a call the model made and `tool_result` what came back
 * for one (ADR-0023). `other` is whatever the adapter does not model: it is
 * kept, with the provider's name for it, never left out.
 */
export type ContextItem = {
  /** Who the provider is told it comes from: `system`, `user`, `assistant`, `tool`, or its own word. Empty for a tool offered. */
  readonly role: string;
  readonly kind: "text" | "thinking" | "tool" | "tool_call" | "tool_result" | "other";
  /** For `other`: the provider's own name for this kind of item, when it has one. */
  readonly providerKind?: string;
  /**
   * The item's text. For `other` and `tool`, the item as it was sent, as JSON
   * text; for `tool_call`, the call's input as JSON text; for `tool_result`,
   * the text the model reads.
   */
  readonly text: string;
  /** For `tool` and `tool_call`: the tool's name. */
  readonly name?: string;
  /** For `tool_call` and `tool_result`: the provider's id of the call, which pairs a result with its call. */
  readonly callId?: string;
  /** For `thinking`: it carries the provider's signature, so it cannot be changed, only dropped. */
  readonly signed?: true;
  /** For `tool_result`: the request marked it as a failure, where the provider's format can say so. */
  readonly failed?: true;
};

export type RequestOutline = {
  readonly settings: readonly ContextSetting[];
  /** In the order the provider reads them. */
  readonly items: readonly ContextItem[];
  /** Why the request could not be read, when it could not. Settings and items are then empty. */
  readonly unread?: string;
};

/** Reads the outline back out of a request. Each provider adapter supplies its own. */
export type RequestReader = (request: WireRequest) => RequestOutline;
