/**
 * What a provider adapter emits while a reply is arriving.
 *
 * Each adapter translates its own wire format into this sequence:
 *
 *   message_start
 *   ( block_start  ( text_delta | thinking_delta | block_metadata )*  block_stop )*
 *   message_end
 *
 * `unrecognized` may appear anywhere. Blocks are addressed by `index`, which
 * also decides their order in the finished reply.
 */

import type { AssistantBlock } from "./reply.ts";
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
  /** Opaque provider data for a block (see `AssistantBlock`). Sent at most once per block. */
  | { readonly type: "block_metadata"; readonly index: number; readonly providerMetadata: unknown }
  | { readonly type: "block_stop"; readonly index: number }
  | { readonly type: "message_end"; readonly stopReason: string; readonly usage: UsageUpdate }
  /**
   * Something the adapter received and could not translate, passed on whole so
   * it can be shown. It does not become part of the accumulated reply.
   */
  | { readonly type: "unrecognized"; readonly providerType: string; readonly raw: unknown };
