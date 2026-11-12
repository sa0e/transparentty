/**
 * The step from the history to what is sent: which of the conversation's
 * messages go into the next request.
 *
 * The history is the record of what was said. A request holds less: a reply
 * that failed or was cancelled is not sent back, and neither is anything that
 * could not be put on the wire as it was. This step decides, and it also
 * reports what it left out and why, so that the decision can be recorded.
 *
 * It leaves nothing out by the user's choice yet. That arrives with milestone
 * C1 and changes this one function (ADR-0013).
 */

import type { EventId } from "./agent-event.ts";
import type { History, HistoryBlock } from "./history.ts";
import type { ModelBlock, ModelMessage } from "./provider.ts";

/**
 * Why something in the history is not in the request.
 *
 * - `failed`: the reply was not obtained whole. Its prompt is still sent.
 * - `cancelled`: the reply was stopped on request. Its prompt is still sent.
 * - `arriving`: the reply's events are still coming in.
 * - `unmodelled`: a block of a kind the harness does not model. Its content
 *   was not kept whole, so it cannot be sent back as it was.
 * - `unsigned`: a thinking block with no provider data to send back with it,
 *   which the provider that wrote it would refuse.
 * - `empty`: a message with nothing left in it to send.
 */
export type OmissionReason =
  | "failed"
  | "cancelled"
  | "arriving"
  | "unmodelled"
  | "unsigned"
  | "empty";

/** One thing left out. `id` names a block, or a whole message when all of it was left out. */
export type Omission = { readonly id: EventId; readonly reason: OmissionReason };

export type Selection = {
  /** What to send, oldest first. */
  readonly messages: readonly ModelMessage[];
  /** The ids of the blocks in `messages`, in the order they are sent. */
  readonly sent: readonly EventId[];
  /** In the order the history has them. */
  readonly omitted: readonly Omission[];
};

export function selectContext(history: History): Selection {
  const messages: ModelMessage[] = [];
  const sent: EventId[] = [];
  const omitted: Omission[] = [];

  for (const message of history.messages) {
    if (message.role === "assistant" && message.outcome.status !== "completed") {
      omitted.push({ id: message.id, reason: message.outcome.status });
      continue;
    }
    const blocks: ModelBlock[] = [];
    for (const block of message.blocks) {
      const reason = whyNot(block);
      if (reason !== undefined) {
        omitted.push({ id: block.id, reason });
        continue;
      }
      // Rebuilt field by field: a block in a request carries no id.
      if (block.type === "text") blocks.push({ type: "text", text: block.text });
      if (block.type === "thinking") {
        const { text, providerMetadata } = block;
        blocks.push({ type: "thinking", text, providerMetadata });
      }
      sent.push(block.id);
    }
    if (blocks.length === 0) omitted.push({ id: message.id, reason: "empty" });
    else messages.push({ role: message.role, blocks });
  }
  return { messages, sent, omitted };
}

/** Why a block cannot be sent, or `undefined` when it can. */
function whyNot(block: HistoryBlock): OmissionReason | undefined {
  if (block.type === "unrecognized") return "unmodelled";
  // The core does not look inside provider data. It can only see that there is none.
  if (block.type === "thinking" && block.providerMetadata === undefined) return "unsigned";
  return undefined;
}
