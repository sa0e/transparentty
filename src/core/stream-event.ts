/**
 * What a provider adapter emits while a reply is arriving.
 *
 * Each adapter translates its own wire format into this sequence:
 *
 *   message_start
 *   ( block_start  ( text_delta | thinking_delta | tool_input_delta | block_metadata )*  block_stop )*
 *   message_delta+
 *   message_end
 *
 * `unrecognized` may appear anywhere, and `message_delta` may also arrive earlier. Blocks are addressed by `index`, which
 * also decides their order in the finished reply. More than one block may be
 * open at a time: an endpoint may send the pieces of two calls in turn.
 */

import type { AssistantBlock, StopKind } from "./reply.ts";
import type { UsageUpdate } from "./usage.ts";

export type StreamEvent =
  | {
      readonly type: "message_start";
      readonly id: string;
      readonly model: string;
      readonly usage: UsageUpdate;
    }
  /** A block begins. `block` is its content so far: usually empty, sometimes already complete. */
  | { readonly type: "block_start"; readonly index: number; readonly block: AssistantBlock }
  | { readonly type: "text_delta"; readonly index: number; readonly text: string }
  | { readonly type: "thinking_delta"; readonly index: number; readonly text: string }
  /** A piece of a call's input: JSON text, split anywhere. */
  | { readonly type: "tool_input_delta"; readonly index: number; readonly text: string }
  /** Opaque provider data for a block (see `AssistantBlock`). Sent at most once per block. */
  | { readonly type: "block_metadata"; readonly index: number; readonly providerMetadata: unknown }
  | { readonly type: "block_stop"; readonly index: number }
  /**
   * News about the reply as a whole: why it stopped, if this event says, and
   * the usage counts it reports. Providers may send several (the stop reason
   * in one, usage in another), so each is merged into what is already known.
   */
  | {
      readonly type: "message_delta";
      /** Why the reply stopped, in core's words and in the provider's, when this event says. */
      readonly stop?: StopKind;
      readonly stopReason?: string;
      readonly usage: UsageUpdate;
    }
  /** The provider declared the reply finished. Always last; a stream without it was cut off. */
  | { readonly type: "message_end" }
  /**
   * Something the adapter received and could not translate, passed on whole so
   * it can be shown. It does not become part of the accumulated reply.
   */
  | { readonly type: "unrecognized"; readonly providerType: string; readonly raw: unknown };
