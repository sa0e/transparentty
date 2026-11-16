/**
 * An event log built the way the turn builds one, for tests of anything that
 * reads what a request will hold: before each reply the selection is made
 * from the log so far and recorded under the call, so every reply's reasoning
 * has on record what it was written with. A reply is a signed thinking block
 * and a text.
 */

import type { AgentEvent, EventBody, ToolListing } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import type { ReasoningPolicy } from "../../src/core/reasoning.ts";
import {
  applyEditEvent,
  EMPTY_EDIT_RECORD,
  editsIn,
  type Selection,
  selectContext,
} from "../../src/core/selection.ts";
import type { StreamEvent } from "../../src/core/stream-event.ts";

const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });

export function conversation(reasoning: ReasoningPolicy = "while_unchanged") {
  const events: AgentEvent[] = [];
  const add = (body: EventBody, parent?: number): number => {
    const id = events.length + 1;
    events.push({ ...body, id, time: 0, ...(parent === undefined ? {} : { parent }) });
    return id;
  };
  /** What the next request would hold. */
  const next = (): Selection =>
    selectContext(historyOf(events), {
      // The prompts here name no conversation, and neither do the removals.
      ...editsIn(events.reduce(applyEditEvent, EMPTY_EDIT_RECORD), undefined),
      reasoning,
    });

  /** A prompt, the call made for it, and the choice recorded under that call. */
  function ask(said: string): { asked: number; call: number } {
    const asked = add({ kind: "prompt_submitted", text: said, source: "client" });
    const call = add(
      {
        kind: "model_call_started",
        model: "m",
        maxTokens: 1,
        provider: "test",
        settings: {},
        reasoning,
      },
      asked,
    );
    const { sent, edited, omitted } = next();
    add(
      { kind: "context_selected", sent, ...(edited.length === 0 ? {} : { edited }), omitted },
      call,
    );
    add(reply({ type: "message_start", id: "msg_1", model: "m", usage: {} }), call);
    return { asked, call };
  }

  return {
    /** The log so far. */
    events: events as readonly AgentEvent[],
    next,
    /** Asks and is answered. Returns the ids of the turn's three items. */
    turn(
      said: string,
      wrote: { thought?: string; answer?: string } = {},
    ): { prompt: number; thinking: number; text: number } {
      const { asked, call } = ask(said);
      const thought = wrote.thought ?? "Hm.";
      const thinking = add(
        reply({ type: "block_start", index: 0, block: { type: "thinking", text: thought } }),
        call,
      );
      add(
        reply({ type: "block_metadata", index: 0, providerMetadata: { signature: "sig" } }),
        call,
      );
      add(reply({ type: "block_stop", index: 0 }), call);
      const answer = wrote.answer ?? `Reply to ${said}`;
      const text = add(
        reply({ type: "block_start", index: 1, block: { type: "text", text: answer } }),
        call,
      );
      add(reply({ type: "block_stop", index: 1 }), call);
      add(reply({ type: "message_end" }), call);
      add(
        {
          kind: "reply_completed",
          stop: "end",
          stopReason: "end_turn",
          model: "m",
          usage: { inputTokens: 1, outputTokens: 1 },
        },
        call,
      );
      return { prompt: asked, thinking, text };
    },
    /** Asks, and the reply fails after a first piece of text. Returns the ids of the prompt and that piece. */
    failedTurn(said: string): { prompt: number; text: number } {
      const { asked, call } = ask(said);
      const text = add(
        reply({ type: "block_start", index: 0, block: { type: "text", text: "Bec" } }),
        call,
      );
      add({ kind: "reply_failed", error: { name: "NetworkError", message: "cut" } }, call);
      return { prompt: asked, text };
    },
    remove(...items: number[]): void {
      for (const item of items) add({ kind: "context_item_removed", item });
    },
    restore(...items: number[]): void {
      for (const item of items) add({ kind: "context_item_restored", item });
    },
    /** Gives an item a new text. Returns the id of the version it makes. */
    edit(item: number, text: string): number {
      return add({ kind: "context_item_edited", item, text });
    },
    revert(item: number): void {
      add({ kind: "context_item_reverted", item });
    },
    /** Lists the tools every request offers from here on, as a session's start does. */
    offer(...tools: ToolListing[]): void {
      add({
        kind: "tools_available",
        tools,
        folder: "/work",
        resultChars: 30_000,
        searchSeconds: 10,
        commandSeconds: 120,
        withheldFromCommands: [],
        secretsMasked: [],
      });
    },
  };
}
