import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf, lineOf } from "../../src/core/history.ts";
import type { StreamEvent } from "../../src/core/stream-event.ts";
import { DONE_UTC, toolRound } from "../../test/fixtures/tool-round.ts";
import {
  applyAgentEvent,
  blocksOf,
  type Conversation,
  count,
  EMPTY_CONVERSATION,
  EMPTY_TALLY,
  roundsOf,
  suggestionOf,
  toolStatesOf,
  turnsIn,
} from "./conversation.ts";

/** Folds bodies into a conversation, numbering them as a log would. */
function after(...bodies: EventBody[]): Conversation {
  return bodies
    .map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }))
    .reduce(applyAgentEvent, EMPTY_CONVERSATION);
}

const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const START = reply({ type: "message_start", id: "msg_1", model: "m", usage: {} });
const THINKING = reply({ type: "block_start", index: 0, block: { type: "thinking", text: "" } });
const TEXT = reply({ type: "block_start", index: 1, block: { type: "text", text: "" } });
const COMPLETED: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: { inputTokens: 3, outputTokens: 5 },
};

describe("applyAgentEvent", () => {
  test("opens a turn for each prompt, identified by the prompt's event", () => {
    const { turns } = after(prompt("first"), COMPLETED, prompt("second"));

    expect(turns.map((turn) => [turn.id, turn.prompt, turn.outcome.status])).toEqual([
      [1, "first", "completed"],
      [3, "second", "arriving"],
    ]);
  });

  test("builds the reply up from its events, block by block", () => {
    const { turns } = after(
      prompt("hi"),
      START,
      THINKING,
      reply({ type: "thinking_delta", index: 0, text: "Keep it " }),
      reply({ type: "thinking_delta", index: 0, text: "short." }),
      reply({ type: "block_stop", index: 0 }),
      TEXT,
      reply({ type: "text_delta", index: 1, text: "Hel" }),
      reply({ type: "text_delta", index: 1, text: "lo" }),
    );

    expect(turns).toHaveLength(1);
    expect(turns[0] && blocksOf(turns[0])).toEqual([
      { type: "thinking", text: "Keep it short." },
      { type: "text", text: "Hello" },
    ]);
  });

  test("returns blocks in index order, whatever order they started in", () => {
    const { turns } = after(prompt("hi"), START, TEXT, THINKING);

    expect(turns[0] && blocksOf(turns[0]).map((block) => block.type)).toEqual(["thinking", "text"]);
  });

  test("records how a reply ended: its stop reason and token counts, or its error", () => {
    const completed = after(prompt("a"), COMPLETED).turns[0];
    const error = { name: "NetworkError", message: "The stream broke off" };
    const failed = after(prompt("b"), START, { kind: "reply_failed", error }).turns[0];

    expect(completed?.outcome).toEqual({
      status: "completed",
      stop: "end",
      stopReason: "end_turn",
      usage: { inputTokens: 3, outputTokens: 5 },
    });
    expect(failed?.outcome).toEqual({ status: "failed", error });
  });

  test("keeps what arrived of a reply that failed", () => {
    const error = { name: "NetworkError", message: "broke" };
    const { turns } = after(
      prompt("hi"),
      START,
      TEXT,
      reply({ type: "text_delta", index: 1, text: "Hel" }),
      { kind: "reply_failed", error },
    );

    expect(turns[0] && blocksOf(turns[0])).toEqual([{ type: "text", text: "Hel" }]);
  });

  test("keeps what arrived of a reply that was cancelled, and takes the next prompt as a new turn", () => {
    const { turns } = after(
      prompt("hi"),
      START,
      TEXT,
      reply({ type: "text_delta", index: 1, text: "Hel" }),
      { kind: "cancel_requested", source: "client" },
      { kind: "reply_cancelled", by: 5 },
      prompt("again"),
    );

    expect(turns[0]?.outcome).toEqual({ status: "cancelled" });
    expect(turns[0] && blocksOf(turns[0])).toEqual([{ type: "text", text: "Hel" }]);
    expect(turns.map((turn) => turn.prompt)).toEqual(["hi", "again"]);
  });

  test("keeps each attempt that failed with its turn, in order, through to the reply", () => {
    const retry = (attempt: number): EventBody => ({
      kind: "retry_scheduled",
      attempt,
      maxAttempts: 3,
      waitMs: 1000 * (attempt - 1),
      waitFrom: "backoff",
      error: { name: "NetworkError", message: "refused" },
    });
    const { turns } = after(prompt("hi"), retry(2), retry(3), START, COMPLETED, prompt("again"));

    expect(turns[0]?.retries).toEqual([
      {
        attempt: 2,
        maxAttempts: 3,
        waitMs: 1000,
        waitFrom: "backoff",
        error: { name: "NetworkError", message: "refused" },
      },
      {
        attempt: 3,
        maxAttempts: 3,
        waitMs: 2000,
        waitFrom: "backoff",
        error: { name: "NetworkError", message: "refused" },
      },
    ]);
    expect(turns[0]?.outcome.status).toBe("completed");
    expect(turns[1]?.retries).toEqual([]);
  });

  test("is waiting from a failed attempt until the next request is sent", () => {
    const retry: EventBody = {
      kind: "retry_scheduled",
      attempt: 2,
      maxAttempts: 3,
      waitMs: 1000,
      waitFrom: "backoff",
      error: { name: "NetworkError", message: "refused" },
    };
    const request: EventBody = {
      kind: "wire_request_sent",
      request: { method: "POST", url: "u", headers: {}, body: "{}" },
    };

    expect(after(prompt("hi"), request).turns[0]?.waiting).toBe(false);
    expect(after(prompt("hi"), request, retry).turns[0]?.waiting).toBe(true);
    expect(after(prompt("hi"), request, retry, request).turns[0]?.waiting).toBe(false);
  });

  test("opens no turn for a request the log has no prompt for", () => {
    const request: EventBody = {
      kind: "wire_request_sent",
      request: { method: "POST", url: "u", headers: {}, body: "{}" },
    };

    expect(after(request)).toBe(EMPTY_CONVERSATION);
  });

  test("leaves the reply as it was when an event cannot follow what has arrived", () => {
    const { turns } = after(
      prompt("hi"),
      START,
      reply({ type: "text_delta", index: 9, text: "to a block that never started" }),
    );

    expect(turns[0]?.draft.id).toBe("msg_1");
    expect(turns[0] && blocksOf(turns[0])).toEqual([]);
  });

  test("counts stream events the harness did not recognize", () => {
    const unknown = reply({ type: "unrecognized", providerType: "new_thing", raw: {} });

    expect(after(prompt("hi"), START, unknown, unknown).turns[0]?.unrecognizedEvents).toBe(2);
  });

  test("opens a turn without a prompt for a reply the log has no prompt for", () => {
    const { turns } = after(START, COMPLETED);

    expect(turns.map((turn) => [turn.id, turn.prompt, turn.outcome.status])).toEqual([
      [1, undefined, "completed"],
    ]);
  });

  test("returns the same conversation for events this panel does not show", () => {
    const before = after(prompt("hi"));
    const wire: AgentEvent = { id: 9, time: 0, kind: "wire_response_chunk", text: "data: {}" };
    const server: AgentEvent = { id: 10, time: 0, kind: "server_started", host: "h", port: 1 };

    expect(applyAgentEvent(before, wire)).toBe(before);
    expect(applyAgentEvent(before, server)).toBe(before);
  });
});

describe("count", () => {
  test("counts refused requests, and notes a session that stopped being saved", () => {
    const refused: AgentEvent = {
      id: 2,
      time: 0,
      kind: "server_request_refused",
      reason: "token",
      method: "GET",
      path: "/events",
    };
    const started: AgentEvent = { id: 1, time: 0, kind: "server_started", host: "h", port: 1 };

    expect([started, refused, refused].reduce(count, EMPTY_TALLY)).toEqual({
      refused: 2,
      unsaved: false,
    });
    const failed: AgentEvent = {
      id: 4,
      time: 0,
      kind: "session_write_failed",
      session: "s",
      code: "ENOSPC",
      after: 3,
    };
    expect([started, failed].reduce(count, EMPTY_TALLY)).toMatchObject({ unsaved: true });
  });

  test("gives back the same tally for an event that changes no count, so the shell is not drawn again", () => {
    const started: AgentEvent = { id: 1, time: 0, kind: "server_started", host: "h", port: 1 };
    const delta: AgentEvent = {
      id: 2,
      time: 0,
      kind: "reply",
      event: { type: "text_delta", index: 0, text: "a" },
    };
    const failed: AgentEvent = {
      id: 3,
      time: 0,
      kind: "session_write_failed",
      session: "s",
      code: "ENOSPC",
      after: 2,
    };
    const unsaved = count(EMPTY_TALLY, failed);

    expect(count(EMPTY_TALLY, started)).toBe(EMPTY_TALLY);
    expect(count(EMPTY_TALLY, delta)).toBe(EMPTY_TALLY);
    // A second failed write changes nothing the line shows.
    expect(count(unsaved, { ...failed, id: 4 })).toBe(unsaved);
  });
});

describe("applyAgentEvent, with replies of two calls arriving at once", () => {
  /** Numbers bodies as a log would, each with the parent given beside it. */
  const linked = (...entries: Array<[EventBody, number?]>): AgentEvent[] =>
    entries.map(([body, parent], index) => ({
      ...body,
      id: index + 1,
      time: 0,
      ...(parent === undefined ? {} : { parent }),
    }));
  const CALL: EventBody = {
    kind: "model_call_started",
    model: "m",
    maxTokens: 1,
    provider: "test",
    settings: {},
    reasoning: "while_unchanged",
  };
  const text = (piece: string): EventBody => reply({ type: "text_delta", index: 1, text: piece });
  const events = linked(
    [{ kind: "conversation_started" }], // 1
    [prompt("one"), 1], // 2
    [{ kind: "conversation_started", from: { conversation: 1, after: 2 }, removed: [] }], // 3
    [prompt("two"), 3], // 4
    [CALL, 2], // 5
    [CALL, 4], // 6
    [START, 5],
    [START, 6],
    [TEXT, 5],
    [TEXT, 6],
    [text("A"), 5],
    [text("B"), 6],
    [COMPLETED, 6],
  );

  test("gives each reply to the turn of its own call", () => {
    const { turns } = events.reduce(applyAgentEvent, EMPTY_CONVERSATION);

    expect(turns.map((turn) => [turn.id, turn.call, turn.outcome.status])).toEqual([
      [2, 5, "arriving"],
      [4, 6, "completed"],
    ]);
    expect(
      turns.map((turn) => blocksOf(turn).map((block) => block.type === "text" && block.text)),
    ).toEqual([["A"], ["B"]]);
  });

  test("shows a split's line: the prompt it took over without the reply it did not, then its own", () => {
    const conversation = events.reduce(applyAgentEvent, EMPTY_CONVERSATION);
    const history = historyOf(events);

    expect(
      turnsIn(conversation, lineOf(history, 3), 3).map(({ turn, reply, takenOver }) => [
        turn.id,
        reply,
        takenOver,
      ]),
    ).toEqual([
      [2, false, true],
      [4, true, false],
    ]);
    expect(turnsIn(conversation, lineOf(history, 1), 1).map(({ turn }) => turn.id)).toEqual([2]);
    // A log made before conversations shows every turn; one whose agents are all closed, none.
    expect(turnsIn(conversation, lineOf(historyOf([]), undefined), undefined)).toHaveLength(2);
    expect(turnsIn(conversation, lineOf(history, undefined), undefined)).toHaveLength(0);
  });

  test("keeps a turn waiting while a call that is not its own sends a request", () => {
    const request: EventBody = {
      kind: "wire_request_sent",
      request: { method: "POST", url: "u", headers: {}, body: "{}" },
    };
    const retry: EventBody = {
      kind: "retry_scheduled",
      attempt: 2,
      maxAttempts: 3,
      waitMs: 1000,
      waitFrom: "backoff",
      error: { name: "NetworkError", message: "refused" },
    };
    const log = linked(
      [{ kind: "conversation_started" }], // 1
      [prompt("one"), 1], // 2
      [{ kind: "conversation_started", from: { conversation: 1, after: 2 }, removed: [] }], // 3
      [prompt("two"), 3], // 4
      [CALL, 2], // 5
      [CALL, 4], // 6
      [request, 6], // 7
      [retry, 6], // 8
      // The first conversation rations a tool result: the request is the rationing call's.
      [{ kind: "ration_started", item: 5, provider: "test", model: "m" }, 2], // 9
      [request, 9], // 10
      // So is the request of a list of models, asked for in between.
      [{ kind: "models_asked", provider: "test", why: "request" }], // 11
      [request, 11], // 12
      // The waiting call's own next attempt.
      [request, 6], // 13
    );
    const waitingAfter = (events: number): boolean[] =>
      log
        .slice(0, events)
        .reduce(applyAgentEvent, EMPTY_CONVERSATION)
        .turns.map((turn) => turn.waiting);

    expect(waitingAfter(8)).toEqual([false, true]);
    expect(waitingAfter(12)).toEqual([false, true]);
    expect(waitingAfter(13)).toEqual([false, false]);
  });
});

describe("a turn that used tools", () => {
  /** The fixture's round, then a second model call for the same prompt that answers. */
  const twoRounds = (): AgentEvent[] =>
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
        kind: "reply",
        event: { type: "block_start", index: 0, block: { type: "text", text: "" } },
        parent: 17,
      },
      { kind: "reply", event: { type: "text_delta", index: 0, text: "It is noon." }, parent: 17 },
      { kind: "reply", event: { type: "block_stop", index: 0 }, parent: 17 },
      { ...COMPLETED, parent: 17 },
    ]);

  test("keeps every round's reply, the first's calls and the second's answer", () => {
    const [turn] = twoRounds().reduce(applyAgentEvent, EMPTY_CONVERSATION).turns;
    if (turn === undefined) throw new Error("expected a turn");
    const rounds = roundsOf(turn);

    expect(rounds.map((round) => [round.call, round.outcome.status])).toEqual([
      [3, "completed"],
      [17, "completed"],
    ]);
    expect(blocksOf(rounds[0] ?? turn).map((block) => block.type)).toEqual([
      "tool_call",
      "tool_call",
    ]);
    expect(blocksOf(turn)).toEqual([{ type: "text", text: "It is noon." }]);
    expect(turn.outcome).toMatchObject({ status: "completed", stop: "end" });
  });

  test("keeps what the harness told the model under the round whose reply it answered (ADR-0043)", () => {
    const call: EventBody = {
      kind: "model_call_started",
      model: "m",
      maxTokens: 1,
      provider: "test",
      settings: {},
      reasoning: "while_unchanged",
    };
    const bodies: Array<EventBody & { parent?: number }> = [
      prompt("Write it"),
      { ...call, parent: 1 },
      { ...COMPLETED, stop: "length", stopReason: "max_tokens", parent: 2 },
      {
        kind: "harness_message_sent",
        prompt: "output-limit",
        text: "Go on.",
        reason: "output_limit",
        count: 1,
        parent: 2,
      },
      { ...call, parent: 1 },
      { ...COMPLETED, parent: 5 },
    ];
    const events = bodies.map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }));
    const [turn] = events.reduce(applyAgentEvent, EMPTY_CONVERSATION).turns;
    if (turn === undefined) throw new Error("expected a turn");

    expect(roundsOf(turn).map((round) => round.sent)).toEqual([
      { prompt: "output-limit", text: "Go on." },
      undefined,
    ]);
  });

  test("keeps a suggested next prompt with the round whose reply ended its turn, until the next prompt (ADR-0055)", () => {
    const call: EventBody = {
      kind: "model_call_started",
      model: "m",
      maxTokens: 1,
      provider: "test",
      settings: {},
      reasoning: "while_unchanged",
    };
    const bodies: Array<EventBody & { parent?: number }> = [
      prompt("Write it"),
      { ...call, parent: 1 },
      { ...COMPLETED, parent: 2 },
      { kind: "prompt_suggested", text: "Run the tests", parent: 2 },
    ];
    const events = bodies.map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }));
    const suggested = events.reduce(applyAgentEvent, EMPTY_CONVERSATION);
    const shown = (conversation: Conversation, reply = true) =>
      conversation.turns.map((turn) => ({ turn, reply, takenOver: false }));
    const [turn] = suggested.turns;
    if (turn === undefined) throw new Error("expected a turn");

    expect(roundsOf(turn).map((round) => round.suggested)).toEqual(["Run the tests"]);
    expect(suggestionOf(shown(suggested))).toBe("Run the tests");
    // A turn taken over without its reply suggests nothing, and a new prompt ends the suggestion.
    expect(suggestionOf(shown(suggested, false))).toBeUndefined();
    const next = applyAgentEvent(suggested, { ...prompt("Again"), id: 5, time: 0 });
    expect(suggestionOf(shown(next))).toBeUndefined();
  });

  test("marks the round whose reply gave the session its title (ADR-0059)", () => {
    const call: EventBody = {
      kind: "model_call_started",
      model: "m",
      maxTokens: 1,
      provider: "test",
      settings: {},
      reasoning: "while_unchanged",
    };
    const bodies: Array<EventBody & { parent?: number }> = [
      prompt("Write it"),
      { ...call, parent: 1 },
      { ...COMPLETED, parent: 2 },
      { kind: "session_titled", title: "Write It", parent: 2 },
      prompt("Again"),
      { ...call, parent: 5 },
      { ...COMPLETED, parent: 6 },
    ];
    const events = bodies.map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }));
    const [first, second] = events.reduce(applyAgentEvent, EMPTY_CONVERSATION).turns;
    if (first === undefined || second === undefined) throw new Error("expected two turns");

    expect(roundsOf(first).map((round) => round.titled)).toEqual([true]);
    expect(roundsOf(second).map((round) => round.titled)).toEqual([undefined]);
  });

  test("keeps relief under the round whose results set it off, from writing to in force (ADR-0044)", () => {
    const call: EventBody = {
      kind: "model_call_started",
      model: "m",
      maxTokens: 1,
      provider: "test",
      settings: {},
      reasoning: "while_unchanged",
    };
    const started: EventBody & { parent?: number } = {
      kind: "relief_started",
      conversation: 9,
      reason: "ceiling",
      shape: "round",
      held: 4434,
      window: 3000,
      ceiling: 1500,
      through: 3,
      provider: "test",
      model: "m",
      prompt: "relief",
      text: "Summarize.",
      parent: 1,
    };
    const bodies: Array<EventBody & { parent?: number }> = [
      prompt("Read it twice"),
      { ...call, parent: 1 },
      { ...COMPLETED, stop: "tool", stopReason: "tool_use", parent: 2 },
      started,
      { kind: "relief_applied", text: "The summary.", usage: {}, parent: 4 },
      { ...call, parent: 1 },
      { ...COMPLETED, parent: 6 },
    ];
    const events = bodies.map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }));
    const writing = events.slice(0, 4).reduce(applyAgentEvent, EMPTY_CONVERSATION).turns[0];
    expect(writing?.relief).toMatchObject({ id: 4, state: "writing", held: 4434 });
    const [turn] = events.reduce(applyAgentEvent, EMPTY_CONVERSATION).turns;
    if (turn === undefined) throw new Error("expected a turn");

    expect(roundsOf(turn).map((round) => round.relief?.state)).toEqual(["applied", undefined]);
    expect(roundsOf(turn)[0]?.relief?.text).toBe("The summary.");
  });

  test("opens a turn with a relief made before its first request (increment 7)", () => {
    const events = [
      prompt("Again?"),
      {
        kind: "relief_started",
        conversation: 9,
        reason: "ceiling",
        shape: "start",
        held: 5000,
        window: 8448,
        ceiling: 4224,
        through: 0,
        provider: "test",
        model: "m",
        prompt: "relief-start",
        text: "Summarize before.",
        parent: 1,
      },
      { kind: "relief_applied", text: "The summary.", usage: {}, parent: 2 },
    ].map((body, index) => ({ ...body, id: index + 1, time: 0 }) as AgentEvent);
    const [turn] = events.reduce(applyAgentEvent, EMPTY_CONVERSATION).turns;

    expect(turn?.opening).toMatchObject({ shape: "start", state: "applied", text: "The summary." });
    expect(turn?.relief).toBeUndefined();
  });

  test("remembers which event started each block, which is what a run names", () => {
    const [turn] = twoRounds().reduce(applyAgentEvent, EMPTY_CONVERSATION).turns;

    expect([...(turn?.earlier[0]?.starts ?? [])]).toEqual([
      [0, 5],
      [1, 8],
    ]);
    expect([...(turn?.starts ?? [])]).toEqual([[0, 19]]);
  });

  test("reads what became of each call from core's history", () => {
    const states = toolStatesOf(historyOf(toolRound([], [DONE_UTC, { kind: "cancelled" }])));

    expect(states.get(5)).toEqual({ state: "done", text: "12:00 in UTC" });
    expect(states.get(8)).toEqual({
      state: "cancelled",
      text: "The run was stopped before it finished.",
    });
  });

  test("calls a run that has started and not ended running, and a call never run not run", () => {
    const started = toolRound().slice(0, 13);
    expect(toolStatesOf(historyOf(started)).get(5)).toEqual({ state: "running" });

    const skipped = [
      ...toolRound().slice(0, 12),
      {
        id: 13,
        time: 0,
        parent: 3,
        kind: "tool_run_skipped",
        item: 5,
        name: "clock",
        reason: "round_limit",
        rounds: 1,
      } satisfies AgentEvent,
    ];
    expect(toolStatesOf(historyOf(skipped)).get(5)).toMatchObject({ state: "not_run" });
    expect(toolStatesOf(historyOf(skipped)).has(8)).toBe(false);
  });
});
