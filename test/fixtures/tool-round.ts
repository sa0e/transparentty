/**
 * One round of the loop as the log holds it (ADR-0023): a prompt, a model
 * call whose reply asks for the clock twice, and the two runs. The ids are
 * the log's, from 1, so a test can name a block by them:
 *
 * - 1 the conversation, 2 the prompt, 3 the model call;
 * - 5 and 8 the two calls' blocks, `call_utc` and `call_tokyo`;
 * - 13 and 15 the runs' starts; 14 and 16 their ends, which are the results.
 *
 * `ends` replaces the two runs' ends, so a test can make one fail or stop.
 */

import type { AgentEvent, EventBody, UsageReport } from "../../src/core/agent-event.ts";
import type { ToolOutcome } from "../../src/core/tool.ts";

const USAGE: UsageReport = { inputTokens: 1, outputTokens: 1 };

type Linked = EventBody & { readonly parent?: number };

const asks = (index: number, callId: string, input: string): Linked[] => [
  {
    kind: "reply",
    event: {
      type: "block_start",
      index,
      block: { type: "tool_call", callId, name: "clock", input: "" },
    },
    parent: 3,
  },
  { kind: "reply", event: { type: "tool_input_delta", index, text: input }, parent: 3 },
  { kind: "reply", event: { type: "block_stop", index }, parent: 3 },
];

export const DONE_UTC: ToolOutcome = { kind: "done", text: "12:00 in UTC" };
export const DONE_TOKYO: ToolOutcome = { kind: "done", text: "21:00 in Asia/Tokyo" };

/** The round's bodies, before they are numbered. */
export function toolRoundBodies(
  ends: readonly [ToolOutcome, ToolOutcome] = [DONE_UTC, DONE_TOKYO],
): Linked[] {
  return [
    { kind: "conversation_started", provider: "p", model: "m" },
    { kind: "prompt_submitted", text: "What time is it?", source: "client", parent: 1 },
    {
      kind: "model_call_started",
      provider: "p",
      model: "m",
      maxTokens: 100,
      settings: {},
      reasoning: "while_unchanged",
      parent: 2,
    },
    {
      kind: "reply",
      event: { type: "message_start", id: "msg_1", model: "m", usage: {} },
      parent: 3,
    },
    ...asks(0, "call_utc", '{"zone": "UTC"}'),
    ...asks(1, "call_tokyo", '{"zone": "Asia/Tokyo"}'),
    { kind: "reply", event: { type: "message_end" }, parent: 3 },
    {
      kind: "reply_completed",
      stop: "tool",
      stopReason: "tool_use",
      model: "m",
      usage: USAGE,
      parent: 3,
    },
    { kind: "tool_run_started", item: 5, name: "clock", parent: 3 },
    { kind: "tool_run_finished", outcome: ends[0], parent: 13 },
    { kind: "tool_run_started", item: 8, name: "clock", parent: 3 },
    { kind: "tool_run_finished", outcome: ends[1], parent: 15 },
  ];
}

/** Numbers bodies as the log would: ids from 1, in order. */
export function numbered(bodies: readonly Linked[]): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

/** The round, numbered, with `more` after it. */
export function toolRound(
  more: readonly Linked[] = [],
  ends?: readonly [ToolOutcome, ToolOutcome],
): AgentEvent[] {
  return numbered([...toolRoundBodies(ends), ...more]);
}
