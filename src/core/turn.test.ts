import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "./agent-event.ts";
import { NetworkError } from "./errors.ts";
import { createEventLog } from "./event-log.ts";
import type { CallOptions, ModelRequest, Provider } from "./provider.ts";
import type { StreamEvent } from "./stream-event.ts";
import { createTurns, type Submission, type TurnSettings } from "./turn.ts";
import { silentWireObserver, type WireObserver } from "./wire-observer.ts";

const SETTINGS: TurnSettings = { model: "m", maxTokens: 100, thinking: "summarized" };

/** A whole reply of one text block. */
const REPLY: readonly StreamEvent[] = [
  { type: "message_start", id: "msg_1", model: "m", usage: { inputTokens: 3 } },
  { type: "block_start", index: 0, block: { type: "text", text: "" } },
  { type: "text_delta", index: 0, text: "Hi" },
  { type: "block_stop", index: 0 },
  { type: "message_delta", stopReason: "end_turn", usage: { outputTokens: 1 } },
  { type: "message_end" },
];

type Asked = { readonly request: ModelRequest } & CallOptions;

/**
 * A provider that answers each call with the next script: events to yield,
 * then an error to throw if the script ends in one. `gate`, when given, is
 * awaited before the first event, so a test can hold a reply open.
 */
function standIn(scripts: ReadonlyArray<readonly (StreamEvent | Error)[]>, gate?: Promise<void>) {
  const asked: Asked[] = [];
  const provider: Provider = {
    async *stream(request, options) {
      const script = scripts[asked.length] ?? [];
      asked.push({ request, ...options });
      await gate;
      for (const step of script) {
        if (step instanceof Error) throw step;
        yield step;
      }
    },
  };
  return { provider, asked };
}

function setup(scripts: ReadonlyArray<readonly (StreamEvent | Error)[]>, gate?: Promise<void>) {
  const log = createEventLog(() => 0);
  const { provider, asked } = standIn(scripts, gate);
  return { log, asked, turns: createTurns({ log, provider, settings: SETTINGS }) };
}

function accepted(submission: Submission) {
  if ("refused" in submission) throw new Error("expected the prompt to be taken");
  return submission;
}

describe("createTurns", () => {
  test("records the prompt, the call, every event of the reply, and its outcome, each under the call", async () => {
    const { log, turns } = setup([REPLY]);

    const submission = accepted(turns.submit("Say hi", "client"));
    const end = await submission.finished;

    expect(end).toEqual({ completed: true });
    expect(submission.accepted).toBe(1);
    expect(log.since()).toStrictEqual([
      { id: 1, time: 0, kind: "prompt_submitted", text: "Say hi", source: "client" },
      { id: 2, time: 0, parent: 1, kind: "model_call_started", ...SETTINGS },
      { id: 3, time: 0, parent: 2, kind: "context_selected", sent: [1], omitted: [] },
      ...REPLY.map(
        (event, index): AgentEvent => ({
          id: index + 4,
          time: 0,
          parent: 2,
          kind: "reply",
          event,
        }),
      ),
      {
        id: 10,
        time: 0,
        parent: 2,
        kind: "reply_completed",
        stopReason: "end_turn",
        usage: { inputTokens: 3, outputTokens: 1 },
      },
    ]);
  });

  test("asks the provider with the settings and the prompt as one user message", async () => {
    const { asked, turns } = setup([REPLY]);

    await accepted(turns.submit("Say hi", "command_line")).finished;

    expect(asked.map(({ request }) => request)).toStrictEqual([
      { ...SETTINGS, messages: [{ role: "user", blocks: [{ type: "text", text: "Say hi" }] }] },
    ]);
  });

  test("records the prompt, the call and what it chose to send before it returns, and before any reply", () => {
    const { log, asked, turns } = setup([REPLY]);

    turns.submit("Say hi", "client");

    expect(log.since().map((event) => event.kind)).toEqual([
      "prompt_submitted",
      "model_call_started",
      "context_selected",
    ]);
    expect(asked).toHaveLength(1);
  });

  test("sends the conversation so far with the second prompt", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;
    await accepted(turns.submit("Again", "client")).finished;

    expect(asked[1]?.request.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "Say hi" }] },
      { role: "assistant", blocks: [{ type: "text", text: "Hi" }] },
      { role: "user", blocks: [{ type: "text", text: "Again" }] },
    ]);
    expect(log.since().find((event) => event.id === 13)).toStrictEqual({
      id: 13,
      time: 0,
      parent: 12,
      kind: "context_selected",
      sent: [1, 5, 11],
      omitted: [],
    });
  });

  test("leaves a reply that failed out of the next request, sends its prompt, and records both", async () => {
    const error = new NetworkError("The connection broke", new Error("reset"));
    const { log, asked, turns } = setup([[...REPLY.slice(0, 3), error], REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;
    await accepted(turns.submit("Again", "client")).finished;

    expect(asked[1]?.request.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "Say hi" }] },
      { role: "user", blocks: [{ type: "text", text: "Again" }] },
    ]);
    expect(log.since().filter((event) => event.kind === "context_selected")[1]).toMatchObject({
      sent: [1, 8],
      omitted: [{ id: 4, reason: "failed" }],
    });
  });

  test("starts from the conversation the log already holds", async () => {
    const log = createEventLog(() => 0);
    log.append({ kind: "prompt_submitted", text: "Earlier", source: "client" });
    const { provider, asked } = standIn([REPLY]);
    const turns = createTurns({ log, provider, settings: SETTINGS });

    await accepted(turns.submit("Now", "client")).finished;

    expect(asked[0]?.request.messages.map((message) => message.blocks)).toStrictEqual([
      [{ type: "text", text: "Earlier" }],
      [{ type: "text", text: "Now" }],
    ]);
  });

  test("refuses a second prompt while the first is being answered, and records nothing for it", async () => {
    let open = (): void => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { log, turns } = setup([REPLY, REPLY], gate);

    const first = accepted(turns.submit("one", "client"));
    expect(turns.submit("two", "client")).toEqual({ refused: "busy" });
    expect(log.since()).toHaveLength(3);

    open();
    await first.finished;
    const third = accepted(turns.submit("three", "client"));
    expect(await third.finished).toEqual({ completed: true });
  });

  test("records a call that fails partway as failed, hands back what was thrown, and is free again", async () => {
    const error = new NetworkError("The connection broke", new Error("reset"));
    const { log, turns } = setup([[...REPLY.slice(0, 3), error], REPLY]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end).toEqual({ completed: false, error });
    expect(log.since().map((event) => [event.kind, event.parent])).toEqual([
      ["prompt_submitted", undefined],
      ["model_call_started", 1],
      ["context_selected", 2],
      ["reply", 2],
      ["reply", 2],
      ["reply", 2],
      ["reply_failed", 2],
    ]);
    expect(log.since().at(-1)).toMatchObject({
      error: { name: "NetworkError", message: "The connection broke" },
    });
    expect("accepted" in turns.submit("again", "client")).toBe(true);
  });

  test("treats a reply that stops without its end as failed", async () => {
    const { log, turns } = setup([REPLY.slice(0, 4)]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end.completed).toBe(false);
    expect(log.since().at(-1)).toMatchObject({
      kind: "reply_failed",
      error: { name: "StreamProtocolError" },
    });
  });

  test("records an event that cannot be assembled before failing on it", async () => {
    const stray: StreamEvent = { type: "text_delta", index: 5, text: "lost" };
    const { log, turns } = setup([[REPLY[0] as StreamEvent, stray, ...REPLY.slice(1)]]);

    await accepted(turns.submit("Say hi", "client")).finished;

    expect(log.since().slice(3)).toMatchObject([
      { kind: "reply", event: { type: "message_start" } },
      { kind: "reply", event: stray },
      { kind: "reply_failed", error: { name: "StreamProtocolError" } },
    ]);
  });

  test("hands back an error that is not a failed call just the same, for the caller to judge", async () => {
    const bug = new TypeError("undefined is not a function");
    const { turns } = setup([[bug]]);

    expect(await accepted(turns.submit("Say hi", "client")).finished).toEqual({
      completed: false,
      error: bug,
    });
  });

  test("hands the provider a signal of its own for each turn, which nothing has set off", async () => {
    const { asked, turns } = setup([REPLY, REPLY]);

    await accepted(turns.submit("one", "client")).finished;
    await accepted(turns.submit("two", "client")).finished;

    const [first, second] = asked.map(({ signal }) => signal);
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).not.toBe(first);
    expect([first?.aborted, second?.aborted]).toEqual([false, false]);
  });

  test("gives no observer when none is configured", async () => {
    const { asked, turns } = setup([REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;

    expect(asked[0]?.observer).toBeUndefined();
  });

  test("asks for one observer per call, by the call's id, and hands it to the provider", async () => {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn([REPLY, REPLY]);
    const made: Array<{ call: number; observer: WireObserver }> = [];
    const turns = createTurns({
      log,
      provider,
      settings: SETTINGS,
      observe: (call) => {
        const observer = { ...silentWireObserver };
        made.push({ call, observer });
        return observer;
      },
    });

    await accepted(turns.submit("one", "client")).finished;
    await accepted(turns.submit("two", "client")).finished;

    const calls = log.since().filter((event) => event.kind === "model_call_started");
    expect(made.map(({ call }) => call)).toEqual(calls.map((event) => event.id));
    expect(asked.map(({ observer }) => observer)).toEqual(made.map(({ observer }) => observer));
    expect(asked[0]?.observer).not.toBe(asked[1]?.observer);
  });

  test("starts a new call under each prompt", async () => {
    const { log, turns } = setup([REPLY, REPLY]);

    await accepted(turns.submit("one", "client")).finished;
    await accepted(turns.submit("two", "client")).finished;

    const prompts = log.since().filter((event) => event.kind === "prompt_submitted");
    const calls = log.since().filter((event) => event.kind === "model_call_started");
    expect(calls.map((event) => event.parent)).toEqual(prompts.map((event) => event.id));
  });
});

/** The start of a reply: one text block with a first piece in it. */
const OPENING = REPLY.slice(0, 3);

/** Settles when the signal is set off, or at once if it already was, which is how `fetch` treats one. */
async function stopped(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined || signal.aborted) return;
  await new Promise((resolve) => signal.addEventListener("abort", resolve));
}

/**
 * A provider whose first reply starts and then waits to be stopped, throwing
 * what its signal was set off with, as `fetch` does. Later calls get `REPLY`.
 */
function stoppable() {
  const asked: ModelRequest[] = [];
  const provider: Provider = {
    async *stream(request, options) {
      asked.push(request);
      if (asked.length > 1) return yield* REPLY;
      yield* OPENING;
      await stopped(options?.signal);
      throw options?.signal?.reason;
    },
  };
  const log = createEventLog(() => 0);
  /** Settles once the opening has been recorded, so the reply is known to be waiting. */
  const waiting = new Promise<void>((resolve) => {
    log.subscribe((event) => {
      if (event.kind === "reply" && event.event.type === "text_delta") resolve();
    });
  });
  return { log, asked, waiting, turns: createTurns({ log, provider, settings: SETTINGS }) };
}

describe("createTurns, asked to stop", () => {
  test("stops the reply that is arriving, and records the request under the prompt and the outcome under the call", async () => {
    const { log, waiting, turns } = stoppable();
    const submission = accepted(turns.submit("Say hi", "client"));
    await waiting;

    const cancellation = turns.cancel("client");

    expect(cancellation).toEqual({ accepted: 7 });
    expect(await submission.finished).toEqual({ completed: false, cancelled: 7 });
    expect(log.since(6)).toStrictEqual([
      { id: 7, time: 0, parent: 1, kind: "cancel_requested", source: "client" },
      { id: 8, time: 0, parent: 2, kind: "reply_cancelled", by: 7 },
    ]);
  });

  test("records who asked", async () => {
    const { log, waiting, turns } = stoppable();
    const submission = accepted(turns.submit("Say hi", "command_line"));
    await waiting;

    turns.cancel("interrupt");
    await submission.finished;

    expect(log.since().find((event) => event.kind === "cancel_requested")).toMatchObject({
      source: "interrupt",
    });
  });

  test("refuses when no prompt is being answered, before one and after one, and records nothing", async () => {
    const { log, turns } = setup([REPLY]);

    expect(turns.cancel("client")).toEqual({ refused: "idle" });
    await accepted(turns.submit("Say hi", "client")).finished;
    const events = log.since().length;

    expect(turns.cancel("client")).toEqual({ refused: "idle" });
    expect(log.since()).toHaveLength(events);
  });

  test("refuses a second request to stop the same turn, and records the first only", async () => {
    const { log, waiting, turns } = stoppable();
    const submission = accepted(turns.submit("Say hi", "client"));
    await waiting;

    turns.cancel("client");

    expect(turns.cancel("interrupt")).toEqual({ refused: "stopping" });
    await submission.finished;
    expect(log.since().filter((event) => event.kind === "cancel_requested")).toHaveLength(1);
  });

  test("records a reply that still arrived whole as completed, after the request to stop it", async () => {
    const gate = Promise.withResolvers<void>();
    // This stand-in does not look at its signal, like a reply whose last piece was already in.
    const { log, turns } = setup([REPLY], gate.promise);
    const submission = accepted(turns.submit("Say hi", "client"));

    expect(turns.cancel("client")).toEqual({ accepted: 4 });
    gate.resolve();

    expect(await submission.finished).toEqual({ completed: true });
    expect(log.since().at(-1)).toMatchObject({ kind: "reply_completed", parent: 2 });
  });

  test("calls the reply cancelled whatever was thrown once it was asked to stop", async () => {
    const gate = Promise.withResolvers<void>();
    const { log, turns } = setup([[new NetworkError("cut off", undefined)]], gate.promise);
    const submission = accepted(turns.submit("Say hi", "client"));

    turns.cancel("client");
    gate.resolve();

    expect(await submission.finished).toEqual({ completed: false, cancelled: 4 });
    expect(log.since().map((event) => event.kind)).not.toContain("reply_failed");
  });

  test("takes the next prompt, and sends it with the earlier prompt and without the stopped reply", async () => {
    const { log, asked, waiting, turns } = stoppable();
    const first = accepted(turns.submit("Say hi", "client"));
    await waiting;
    turns.cancel("client");
    await first.finished;

    const second = accepted(turns.submit("Again", "client"));

    expect(await second.finished).toEqual({ completed: true });
    expect(asked[1]?.messages).toEqual([
      { role: "user", blocks: [{ type: "text", text: "Say hi" }] },
      { role: "user", blocks: [{ type: "text", text: "Again" }] },
    ]);
    expect(
      log.since().find((event) => event.kind === "context_selected" && event.id > 8),
    ).toMatchObject({
      sent: [1, 9],
      omitted: [{ id: 4, reason: "cancelled" }],
    });
  });

  test("stops nothing of the next turn: its signal is a new one", async () => {
    const seen: Array<AbortSignal | undefined> = [];
    const provider: Provider = {
      async *stream(_request, options) {
        seen.push(options?.signal);
        if (seen.length === 1) {
          await stopped(options?.signal);
          throw options?.signal?.reason;
        }
        yield* REPLY;
      },
    };
    const turns = createTurns({ log: createEventLog(() => 0), provider, settings: SETTINGS });
    const first = accepted(turns.submit("one", "client"));
    await Promise.resolve();
    turns.cancel("client");
    await first.finished;

    expect(await accepted(turns.submit("two", "client")).finished).toEqual({ completed: true });
    expect(seen.map((signal) => signal?.aborted)).toEqual([true, false]);
  });
});
