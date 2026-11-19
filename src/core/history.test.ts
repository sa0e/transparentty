import { describe, expect, test } from "bun:test";
import { DONE_UTC, numbered, toolRound, toolRoundBodies } from "../../test/fixtures/tool-round.ts";
import type { AgentEvent, EventBody, UsageReport } from "./agent-event.ts";
import {
  applyHistoryEvent,
  EMPTY_HISTORY,
  historyOf,
  lineOf,
  type Message,
  toolsKey,
  toolsOfferedIn,
} from "./history.ts";
import type { StreamEvent } from "./stream-event.ts";
import type { ToolOutcome } from "./tool.ts";

const USAGE: UsageReport = { inputTokens: 15, outputTokens: 26 };

/** Numbers bodies as the log would: ids from 1, in order. */
function log(...bodies: Array<EventBody & { parent?: number }>): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const completed: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: USAGE,
};
const failed: EventBody = {
  kind: "reply_failed",
  error: { name: "NetworkError", message: "cut off" },
};

const CANCEL: EventBody = { kind: "cancel_requested", source: "client" };

const START = reply({ type: "message_start", id: "msg_1", model: "m", usage: {} });
const END = reply({ type: "message_end" });
const startText = (index: number): EventBody =>
  reply({ type: "block_start", index, block: { type: "text", text: "" } });
const startThinking = (index: number): EventBody =>
  reply({ type: "block_start", index, block: { type: "thinking", text: "" } });
const text = (index: number, piece: string): EventBody =>
  reply({ type: "text_delta", index, text: piece });
const thinking = (index: number, piece: string): EventBody =>
  reply({ type: "thinking_delta", index, text: piece });
const signature = (index: number): EventBody =>
  reply({ type: "block_metadata", index, providerMetadata: { signature: "sig" } });
const stop = (index: number): EventBody => reply({ type: "block_stop", index });

describe("applyHistoryEvent", () => {
  test("makes a prompt a user message with one text block, both named after its event", () => {
    const history = historyOf(log(prompt("What is a monad?")));

    expect(history.messages).toStrictEqual([
      {
        role: "user",
        id: 1,
        blocks: [{ id: 1, type: "text", text: "What is a monad?" }],
        source: "client",
      },
    ]);
  });

  test("makes a reply an assistant message whose blocks are named after the events that started them", () => {
    const history = historyOf(
      log(
        prompt("why?"), // 1
        START, // 2
        startThinking(0), // 3
        thinking(0, "Be"),
        thinking(0, "cause."),
        signature(0),
        stop(0),
        startText(1), // 8
        text(1, "Because."),
        stop(1),
        reply({ type: "message_delta", stop: "end", stopReason: "end_turn", usage: USAGE }),
        END,
        completed, // 13
      ),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [
        { id: 3, type: "thinking", text: "Because.", providerMetadata: { signature: "sig" } },
        { id: 8, type: "text", text: "Because." },
      ],
      outcome: { status: "completed", stop: "end", stopReason: "end_turn", usage: USAGE },
    });
    expect(history.open.size).toBe(0);
  });

  test("shows a reply that is still arriving, as far as it has arrived", () => {
    const history = historyOf(log(prompt("hi"), START, startText(0), text(0, "Hel")));

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [{ id: 3, type: "text", text: "Hel" }],
      outcome: { status: "arriving" },
    });
    expect(history.messages).toHaveLength(2);
  });

  test("puts blocks in the order of their indexes, whatever order they started in", () => {
    const history = historyOf(
      log(START, startText(1), text(1, "second"), startText(0), text(0, "first")),
    );

    expect(history.messages[0]?.blocks).toStrictEqual([
      { id: 4, type: "text", text: "first" },
      { id: 2, type: "text", text: "second" },
    ]);
  });

  test("keeps a reply that failed as far as it arrived, and marks it failed", () => {
    const history = historyOf(
      log(prompt("why?"), START, startThinking(0), thinking(0, "Let me th"), failed),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [{ id: 3, type: "thinking", text: "Let me th" }],
      outcome: { status: "failed", error: { name: "NetworkError", message: "cut off" } },
    });
    expect(history.open.size).toBe(0);
  });

  test("keeps a reply that was cancelled as far as it arrived, and marks it cancelled", () => {
    const cancelled: EventBody = { kind: "reply_cancelled", by: 5 };
    const history = historyOf(
      log(prompt("why?"), START, startText(0), text(0, "Bec"), CANCEL, cancelled),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [{ id: 3, type: "text", text: "Bec" }],
      outcome: { status: "cancelled", by: 5 },
    });
    expect(history.messages).toHaveLength(2);
    expect(history.open.size).toBe(0);
  });

  test("records a reply that failed before anything arrived as a message with no blocks", () => {
    const history = historyOf(log(prompt("why?"), failed));

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [],
      outcome: { status: "failed", error: { name: "NetworkError", message: "cut off" } },
    });
  });

  test("keeps the turns in the order the log has them, a failed one included", () => {
    const history = historyOf(
      log(
        prompt("why?"),
        START,
        failed,
        prompt("again"),
        START,
        startText(0),
        stop(0),
        END,
        completed,
      ),
    );

    expect(history.messages.map((message) => [message.role, message.id])).toEqual([
      ["user", 1],
      ["assistant", 2],
      ["user", 4],
      ["assistant", 5],
    ]);
    expect(
      history.messages.flatMap((message) => ("outcome" in message ? [message.outcome.status] : [])),
    ).toEqual(["failed", "completed"]);
  });

  test("leaves the reply as it was when an event cannot follow what has arrived", () => {
    const before = historyOf(log(START, startText(0), text(0, "ok")));
    const stray: AgentEvent = { ...text(7, "lost"), id: 4, time: 0 };

    const after = applyHistoryEvent(before, stray);

    expect(after.messages).toStrictEqual(before.messages);
  });

  test("keeps a block of a kind the harness does not model", () => {
    const block = { type: "unrecognized", providerType: "tool_use", raw: { name: "x" } } as const;
    const history = historyOf(log(START, reply({ type: "block_start", index: 0, block })));

    expect(history.messages[0]?.blocks).toStrictEqual([{ id: 2, ...block }]);
  });

  test("starts a message for a reply that no prompt came before", () => {
    const history = historyOf(log(START, startText(0)));

    expect(history.messages.map((message) => message.role)).toEqual(["assistant"]);
  });

  test("records an outcome that no reply came before as a message of its own", () => {
    expect(historyOf(log(completed)).messages).toStrictEqual([
      {
        role: "assistant",
        id: 1,
        blocks: [],
        outcome: { status: "completed", stop: "end", stopReason: "end_turn", usage: USAGE },
      },
    ]);
  });

  test("keeps folding a reply into its own message when a prompt arrives in the middle of it", () => {
    const history = historyOf(
      log(
        START,
        startText(0),
        text(0, "one"),
        prompt("wait"),
        text(0, " two"),
        stop(0),
        END,
        completed,
      ),
    );

    expect(history.messages.map((message) => [message.role, message.id])).toEqual([
      ["assistant", 1],
      ["user", 4],
    ]);
    expect(history.messages[0]?.blocks).toStrictEqual([{ id: 2, type: "text", text: "one two" }]);
  });

  test("returns the very history it was given for an event that says nothing new", () => {
    const before = historyOf(log(prompt("hi")));
    const others: EventBody[] = [
      { kind: "wire_response_ended" },
      { kind: "server_started", host: "127.0.0.1", port: 1 },
      { kind: "context_sent", settings: [], items: [] },
      CANCEL,
    ];

    for (const body of others) {
      expect(applyHistoryEvent(before, { ...body, id: 9, time: 0 })).toBe(before);
    }
  });

  test("leaves earlier messages the same objects when a later one changes", () => {
    const [first, second, third] = log(prompt("hi"), START, startText(0)) as [
      AgentEvent,
      AgentEvent,
      AgentEvent,
    ];
    const before = [first, second].reduce(applyHistoryEvent, EMPTY_HISTORY);

    const after = applyHistoryEvent(before, third);

    expect(after.messages[0]).toBe(before.messages[0] as Message);
    expect(after.messages[1]).not.toBe(before.messages[1]);
  });

  test("holds messages that survive a trip through JSON unchanged", () => {
    const { messages } = historyOf(
      log(prompt("why?"), START, startThinking(0), signature(0), stop(0), END, completed, failed),
    );

    expect(JSON.parse(JSON.stringify(messages))).toStrictEqual(messages);
  });
});

describe("applyHistoryEvent, with events that name their model call", () => {
  const under = (parent: number, body: EventBody): EventBody & { parent: number } => ({
    ...body,
    parent,
  });
  const call: EventBody = {
    kind: "model_call_started",
    model: "m",
    maxTokens: 1,
    provider: "test",
    settings: {},
    reasoning: "while_unchanged",
  };

  test("holds a message the harness added as the harness's, in the conversation of the call it answers (ADR-0043)", () => {
    const sent: EventBody = {
      kind: "harness_message_sent",
      prompt: "output-limit",
      text: "Go on.",
      reason: "output_limit",
      count: 1,
    };
    const history = historyOf(
      log(
        { kind: "conversation_started", provider: "test", model: "m" },
        under(1, prompt("write it")),
        under(2, call),
        under(3, sent),
      ),
    );

    expect(history.messages.at(-1)).toStrictEqual({
      role: "user",
      id: 4,
      blocks: [{ id: 4, type: "text", text: "Go on." }],
      source: "harness",
      prompt: "output-limit",
      conversation: 1,
    });
  });

  test("gives a reply the call its events name", () => {
    const history = historyOf(
      log(prompt("why?"), under(1, call), under(2, START), under(2, completed)),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 3,
      call: 2,
      blocks: [],
      outcome: { status: "completed", stop: "end", stopReason: "end_turn", usage: USAGE },
    });
  });

  test("keeps two replies apart when their events arrive mixed", () => {
    const history = historyOf(
      log(
        under(1, START), // 1, the reply of call 1
        under(2, START), // 2, the reply of call 2
        under(1, startText(0)), // 3
        under(2, startText(0)), // 4
        under(2, text(0, "two")),
        under(1, text(0, "one")),
      ),
    );

    expect(history.messages.map((message) => [message.id, message.blocks])).toStrictEqual([
      [1, [{ id: 3, type: "text", text: "one" }]],
      [2, [{ id: 4, type: "text", text: "two" }]],
    ]);
  });

  test("ends only the reply of the call an outcome names", () => {
    const history = historyOf(
      log(under(1, START), under(2, START), under(2, failed), under(1, startText(0))),
    );

    expect(
      history.messages.flatMap((message) => ("outcome" in message ? [message.outcome.status] : [])),
    ).toEqual(["arriving", "failed"]);
    expect([...history.open.keys()]).toEqual([1]);
  });

  test("records who was asked for the event that starts a call, and changes no message", () => {
    const before = historyOf(log(prompt("why?")));

    const after = applyHistoryEvent(before, { ...call, id: 2, time: 0, parent: 1 });

    expect(after.messages).toBe(before.messages);
    expect(after.writtenBy.get(2)).toEqual({ provider: "test", model: "m" });
  });
});

describe("applyHistoryEvent, with conversations that name who answers them", () => {
  test("records the provider and model a conversation names, and nothing for one that names none", () => {
    const history = historyOf([
      { id: 1, time: 0, kind: "conversation_started", provider: "test", model: "m" },
      { id: 2, time: 0, kind: "conversation_started" },
    ]);

    expect(history.answeredBy.get(1)).toEqual({ provider: "test", model: "m" });
    expect(history.answeredBy.has(2)).toBe(false);
    expect([...history.conversations.keys()]).toEqual([1, 2]);
  });
});

describe("historyOf", () => {
  test("is empty for an empty log", () => {
    expect(historyOf([])).toBe(EMPTY_HISTORY);
  });
});

describe("lineOf", () => {
  const started: EventBody = { kind: "conversation_started" };
  const call: EventBody = {
    kind: "model_call_started",
    model: "m",
    maxTokens: 100,
    provider: "test",
    settings: {},
    reasoning: "while_unchanged",
  };
  const under = (body: EventBody, parent: number) => ({ ...body, parent });
  /** One conversation with a prompt, a reply and a second prompt; then a split after the reply, and a prompt on each side. */
  const split = log(
    started, // 1
    under(prompt("one"), 1), // 2
    under(call, 2), // 3
    under(START, 3), // 4: the reply
    under(startText(0), 3), // 5: its one block
    under(text(0, "Hi"), 3),
    under(stop(0), 3),
    under(END, 3),
    under(completed, 3), // 9
    under(prompt("two"), 1), // 10
    { kind: "conversation_started", from: { conversation: 1, after: 5 } }, // 11
    under(prompt("two, another way"), 11), // 12
    under(prompt("three"), 1), // 13
  );
  const ids = (events: AgentEvent[], conversation: number | undefined) =>
    lineOf(historyOf(events), conversation).messages.map(({ id }) => id);

  test("says which conversation a prompt was said in, and a reply through the prompt of its call", () => {
    const history = historyOf(split);

    expect(history.messages.map(({ id, conversation }) => [id, conversation])).toEqual([
      [2, 1],
      [4, 1],
      [10, 1],
      [12, 11],
      [13, 1],
    ]);
    expect([...history.conversations]).toEqual([
      [1, undefined],
      [11, { conversation: 1, after: 5 }],
    ]);
  });

  test("gives a conversation that began from nothing what was said in it, and nothing of a split from it", () => {
    expect(ids(split, 1)).toEqual([2, 4, 10, 13]);
  });

  test("gives a split the other line up to the whole message its origin names, then what was said in it", () => {
    expect(ids(split, 11)).toEqual([2, 4, 12]);
  });

  test("follows a split of a split back to the beginning", () => {
    const again = log(
      ...split,
      { kind: "conversation_started", from: { conversation: 11, after: 12 } }, // 14
      under(prompt("and on"), 14), // 15
    );

    expect(ids(again, 14)).toEqual([2, 4, 12, 15]);
  });

  test("takes over nothing when the origin names a message the other line does not hold", () => {
    const lost = log(
      started,
      under(prompt("one"), 1),
      { kind: "conversation_started", from: { conversation: 1, after: 99 } }, // 3
      under(prompt("alone"), 3), // 4
    );

    expect(ids(lost, 3)).toEqual([4]);
  });

  test("does not follow an origin that names itself or a later conversation", () => {
    const loop = log(
      { kind: "conversation_started", from: { conversation: 1, after: 2 } },
      under(prompt("one"), 1),
    );

    expect(ids(loop, 1)).toEqual([2]);
  });

  test("gives, for no conversation, the messages that name none", () => {
    const mixed = log(prompt("said in none"), started, under(prompt("said in one"), 2));

    expect(ids(mixed, undefined)).toEqual([1]);
    expect(ids(mixed, 2)).toEqual([3]);
  });

  test("keeps everything that was said in the history itself, whatever the conversation", () => {
    expect(historyOf(split).messages).toHaveLength(5);
  });
});

describe("tool results", () => {
  const STOPPED: ToolOutcome = { kind: "cancelled" };
  const NO_ZONE: ToolOutcome = { kind: "failed", reason: "tool_failed", text: "No such zone." };

  test("makes one round's results one message of role tool, after the reply, each naming its call", () => {
    const history = historyOf(toolRound());

    expect(history.messages.map(({ role }) => role)).toEqual(["user", "assistant", "tool"]);
    expect(history.messages[2]).toStrictEqual({
      role: "tool",
      id: 14,
      call: 3,
      conversation: 1,
      blocks: [
        {
          id: 14,
          type: "tool_result",
          answers: 5,
          callId: "call_utc",
          name: "clock",
          text: "12:00 in UTC",
          failed: false,
          ended: "done",
        },
        {
          id: 16,
          type: "tool_result",
          answers: 8,
          callId: "call_tokyo",
          name: "clock",
          text: "21:00 in Asia/Tokyo",
          failed: false,
          ended: "done",
        },
      ],
    });
  });

  test("marks a failed run's result as failed, with the text the runner gave", () => {
    const [, tool] = lineOf(historyOf(toolRound([], [NO_ZONE, STOPPED])), 1).messages.slice(1);
    expect(
      tool?.blocks.map((block) => block.type === "tool_result" && [block.text, block.failed]),
    ).toEqual([
      ["No such zone.", true],
      ["The run was stopped before it finished.", true],
    ]);
    expect(tool?.blocks.map((block) => block.type === "tool_result" && block.ended)).toEqual([
      "failed",
      "cancelled",
    ]);
  });

  test("gives a call that was never run a result that says why", () => {
    const events = numbered([
      ...toolRoundBodies().slice(0, 12),
      { kind: "tool_run_skipped", item: 5, name: "clock", reason: "stopped", rounds: 1, parent: 3 },
      {
        kind: "tool_run_skipped",
        item: 8,
        name: "clock",
        reason: "round_limit",
        rounds: 10,
        parent: 3,
      },
    ]);
    const tool = historyOf(events).messages.at(-1);

    expect(tool?.role).toBe("tool");
    expect(
      tool?.blocks.map((block) => block.type === "tool_result" && [block.answers, block.text]),
    ).toEqual([
      [5, "Not run: the user stopped the turn first."],
      [8, "Not run: this prompt reached its limit of 10 rounds."],
    ]);
  });

  test("keeps a round's results in its conversation's line, and the next round's reply after them", () => {
    const history = historyOf(
      toolRound([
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
          event: { type: "message_start", id: "msg_2", model: "m", usage: {} },
          parent: 17,
        },
        {
          kind: "reply_completed",
          stop: "end",
          stopReason: "end_turn",
          model: "m",
          usage: USAGE,
          parent: 17,
        },
      ]),
    );

    expect(lineOf(history, 1).messages.map(({ role, id }) => [role, id])).toEqual([
      ["user", 2],
      ["assistant", 4],
      ["tool", 14],
      ["assistant", 18],
    ]);
  });

  test("leaves the history as it was for a run that names no start it knows", () => {
    const history = historyOf(toolRound().slice(0, 12));
    const orphan: AgentEvent = {
      id: 99,
      time: 0,
      parent: 50,
      kind: "tool_run_finished",
      outcome: DONE_UTC,
    };

    expect(applyHistoryEvent(history, orphan)).toBe(history);
  });
});

describe("toolsOfferedIn", () => {
  test("offers an agent's memory tool only where the system prompt holds a memory, and keeps each call's tools so", () => {
    const listing = (name: string, memory?: true) => ({
      name,
      description: name,
      inputSchema: { type: "object" },
      readOnly: false,
      ...(memory === undefined ? {} : { memory }),
    });
    const call: EventBody = {
      kind: "model_call_started",
      provider: "p",
      model: "m",
      maxTokens: 1,
      settings: {},
      reasoning: "never",
    };
    const history = historyOf(
      log(
        {
          kind: "tools_available",
          tools: [listing("clock"), listing("remember", true)],
          folder: "/w",
          resultChars: 1,
          searchSeconds: 1,
          commandSeconds: 1,
          withheldFromCommands: [],
          secretsMasked: [],
        },
        { kind: "conversation_started", provider: "p", model: "m" },
        { kind: "conversation_started", provider: "p", model: "m" },
        {
          kind: "system_prompt_set",
          prompt: "p",
          parts: [{ kind: "memory", name: "memory", file: "/m/a.md", text: "" }],
          parent: 3,
        },
        { ...prompt("plain"), parent: 2 },
        { ...call, parent: 5 },
        { ...prompt("as an agent"), parent: 3 },
        { ...call, parent: 7 },
      ),
    );

    const bare = toolsKey([listing("clock")]);
    expect(toolsOfferedIn(history, 2)).toBe(bare);
    expect(toolsOfferedIn(history, 3)).toBe(history.tools);
    expect([history.toolsAt.get(6), history.toolsAt.get(8)]).toEqual([bare, history.tools]);
  });

  test("keeps each subagent's boss, and offers a subagent no tool that starts subagents (ADR-0039)", () => {
    const tool = (name: string, delegates?: true) => ({
      name,
      description: name,
      inputSchema: { type: "object" },
      readOnly: true,
      ...(delegates === undefined ? {} : { delegates }),
    });
    const history = historyOf(
      log(
        {
          kind: "tools_available",
          tools: [tool("clock"), tool("delegate", true)],
          folder: "/w",
          resultChars: 1,
          searchSeconds: 1,
          commandSeconds: 1,
          withheldFromCommands: [],
          secretsMasked: [],
        },
        { kind: "conversation_started", provider: "p", model: "m" },
        { kind: "conversation_started", provider: "p", model: "m", boss: 2 },
      ),
    );

    expect(history.bosses).toEqual(new Map([[3, 2]]));
    expect(toolsOfferedIn(history, 2)).toBe(history.tools);
    expect(toolsOfferedIn(history, 3)).toBe(toolsKey([tool("clock")]));
  });
});
