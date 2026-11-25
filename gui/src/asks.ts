/**
 * The ask an agent's call waits on, answered in its prompt box's place like its
 * questions (ADR-0025, ADR-0038). Which ask waits is read from the log. Like
 * the other view models it holds no display text.
 */

import type { EventId } from "../../src/core/agent-event.ts";
import type { History } from "../../src/core/history.ts";
import type { Argument } from "../../src/core/rules.ts";
import type { Preview } from "../../src/core/tool.ts";
import type { CallsView } from "./calls.ts";

/** An ask that waits: its `permission_asked`, the call it is about, and what the call would do. */
export type WaitingAsk = {
  readonly id: EventId;
  readonly item: EventId;
  readonly name: string;
  /** The call's input as the model wrote it, which holds a command's words. */
  readonly input: string;
  readonly preview?: Preview;
  /** What a rule made from it would match. */
  readonly argument?: Argument;
};

/**
 * The ask the agent's calls wait on, the first call's first; nothing when
 * none waits. A tool that asks runs alone, so at most one waits at a time.
 */
export function waitingAskIn(
  history: History,
  conversation: EventId,
  calls: CallsView,
): WaitingAsk | undefined {
  for (const message of history.messages) {
    if (message.role !== "assistant" || message.conversation !== conversation) continue;
    for (const block of message.blocks) {
      if (block.type !== "tool_call") continue;
      const ask = calls.byItem.get(block.id)?.ask;
      if (ask?.open !== true) continue;
      return {
        id: ask.id,
        item: block.id,
        name: block.name,
        input: block.input,
        ...(ask.preview === undefined ? {} : { preview: ask.preview }),
        ...(ask.argument === undefined ? {} : { argument: ask.argument }),
      };
    }
  }
  return undefined;
}
