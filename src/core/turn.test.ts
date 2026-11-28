import { describe, expect, test } from "bun:test";
import { fakeClock, settled } from "../../test/fixtures/fake-clock.ts";
import type { Agent, AgentEvent } from "./agent-event.ts";
import { ApiError, NetworkError, SilenceError } from "./errors.ts";
import { createEventLog } from "./event-log.ts";
import { historyOf } from "./history.ts";
import { maskable, type Secret } from "./mask.ts";
import type { CallOptions, ModelRequest, Provider } from "./provider.ts";
import type { Question } from "./question.ts";
import type { Rule } from "./rules.ts";
import type { StreamEvent } from "./stream-event.ts";
import type { Tool } from "./tool.ts";
import {
  createTurns,
  LIVE_OUTPUT_CHARS,
  liveOutput,
  OUTPUT_LINE_CHARS,
  providersAvailable,
  SUBAGENTS_AT_ONCE,
  type Submission,
  type TurnSettings,
} from "./turn.ts";
import { silentWireObserver, type WireObserver } from "./wire-observer.ts";
import { createWireRecorder } from "./wire-recorder.ts";

/** The model asked, beside the settings every request carries: what a request and a call record. */
const SETTINGS = { model: "m", maxTokens: 100 } satisfies TurnSettings & { model: string };

/** The one provider a test's turns can ask, with the model it is asked for. */
const only = (provider: Provider) => [{ provider, model: SETTINGS.model }] as const;

/** A whole reply of one text block. */
const REPLY: readonly StreamEvent[] = [
  { type: "message_start", id: "msg_1", model: "m", usage: { inputTokens: 3 } },
  { type: "block_start", index: 0, block: { type: "text", text: "" } },
  { type: "text_delta", index: 0, text: "Hi" },
  { type: "block_stop", index: 0 },
  { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 1 } },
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
    name: "test",
    settings: { thinking: "summarized" },
    reasoning: "while_unchanged",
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
  return { log, asked, turns: createTurns({ log, providers: only(provider), settings: SETTINGS }) };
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
    expect(submission.accepted).toBe(2);
    expect(log.since()).toStrictEqual([
      { id: 1, time: 0, kind: "conversation_started", provider: "test", model: "m" },
      { id: 2, time: 0, parent: 1, kind: "prompt_submitted", text: "Say hi", source: "client" },
      {
        id: 3,
        time: 0,
        parent: 2,
        kind: "model_call_started",
        provider: "test",
        ...SETTINGS,
        settings: { thinking: "summarized" },
        reasoning: "while_unchanged",
      },
      { id: 4, time: 0, parent: 3, kind: "context_selected", sent: [2], omitted: [] },
      ...REPLY.map(
        (event, index): AgentEvent => ({
          id: index + 5,
          time: 0,
          parent: 3,
          kind: "reply",
          event,
        }),
      ),
      {
        id: 11,
        time: 0,
        parent: 3,
        kind: "reply_completed",
        stop: "end",
        stopReason: "end_turn",
        model: "m",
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
      "conversation_started",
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
    expect(log.since().find((event) => event.id === 14)).toStrictEqual({
      id: 14,
      time: 0,
      parent: 13,
      kind: "context_selected",
      sent: [2, 6, 12],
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
      sent: [2, 9],
      omitted: [{ id: 5, reason: "failed" }],
    });
  });

  test("starts from the conversation the log already holds, and starts no second one", async () => {
    const log = createEventLog(() => 0);
    const { id: conversation } = log.append({ kind: "conversation_started" });
    log.append({ kind: "prompt_submitted", text: "Earlier", source: "client" }, conversation);
    const { provider, asked } = standIn([REPLY]);
    const turns = createTurns({ log, providers: only(provider), settings: SETTINGS });

    await accepted(turns.submit("Now", "client")).finished;

    expect(asked[0]?.request.messages.map((message) => message.blocks)).toStrictEqual([
      [{ type: "text", text: "Earlier" }],
      [{ type: "text", text: "Now" }],
    ]);
    expect(log.since().filter((event) => event.kind === "conversation_started")).toHaveLength(1);
    expect(
      log.since().find((event) => event.kind === "prompt_submitted" && event.id > 2),
    ).toMatchObject({
      parent: conversation,
    });
  });

  test("starts no conversation until a prompt names none, then one with the first provider, leaving out a prompt said in none", async () => {
    const log = createEventLog(() => 0);
    log.append({ kind: "prompt_submitted", text: "Said in no conversation", source: "client" });
    const { provider, asked } = standIn([REPLY]);
    const turns = createTurns({ log, providers: only(provider), settings: SETTINGS });

    expect(log.since()).toHaveLength(1);
    expect(turns.remove(1)).toEqual({ refused: "unknown_conversation" });
    const submitted = accepted(turns.submit("Now", "client"));
    expect(log.since()[1]).toEqual({
      id: 2,
      time: 0,
      kind: "conversation_started",
      provider: "test",
      model: "m",
    });
    expect(turns.busy()).toBe(true);
    await submitted.finished;
    expect(turns.busy()).toBe(false);

    expect(asked[0]?.request.messages.map((message) => message.blocks)).toStrictEqual([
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
    expect(log.since()).toHaveLength(4);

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
      ["conversation_started", undefined],
      ["prompt_submitted", 1],
      ["model_call_started", 2],
      ["context_selected", 3],
      ["reply", 3],
      ["reply", 3],
      ["reply", 3],
      ["reply_failed", 3],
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

    expect(log.since().slice(4)).toMatchObject([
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
      providers: only(provider),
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
    name: "test",
    settings: { thinking: "summarized" },
    reasoning: "while_unchanged",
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
  return {
    log,
    asked,
    waiting,
    turns: createTurns({ log, providers: only(provider), settings: SETTINGS }),
  };
}

describe("createTurns, asked to stop", () => {
  test("stops the reply that is arriving, and records the request under the prompt and the outcome under the call", async () => {
    const { log, waiting, turns } = stoppable();
    const submission = accepted(turns.submit("Say hi", "client"));
    await waiting;

    const cancellation = turns.cancel("client");

    expect(cancellation).toEqual({ accepted: [8] });
    expect(await submission.finished).toEqual({ completed: false, cancelled: 8 });
    expect(log.since(7)).toStrictEqual([
      { id: 8, time: 0, parent: 2, kind: "cancel_requested", source: "client" },
      { id: 9, time: 0, parent: 3, kind: "reply_cancelled", by: 8 },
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

    expect(turns.cancel("client")).toEqual({ accepted: [5] });
    gate.resolve();

    expect(await submission.finished).toEqual({ completed: true });
    expect(log.since().at(-1)).toMatchObject({ kind: "reply_completed", parent: 3 });
  });

  test("calls the reply cancelled whatever was thrown once it was asked to stop", async () => {
    const gate = Promise.withResolvers<void>();
    const { log, turns } = setup([[new NetworkError("cut off", undefined)]], gate.promise);
    const submission = accepted(turns.submit("Say hi", "client"));

    turns.cancel("client");
    gate.resolve();

    expect(await submission.finished).toEqual({ completed: false, cancelled: 5 });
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
      log.since().find((event) => event.kind === "context_selected" && event.id > 9),
    ).toMatchObject({
      sent: [2, 10],
      omitted: [{ id: 5, reason: "cancelled" }],
    });
  });

  test("stops nothing of the next turn: its signal is a new one", async () => {
    const seen: Array<AbortSignal | undefined> = [];
    const provider: Provider = {
      name: "test",
      settings: { thinking: "summarized" },
      reasoning: "while_unchanged",
      async *stream(_request, options) {
        seen.push(options?.signal);
        if (seen.length === 1) {
          await stopped(options?.signal);
          throw options?.signal?.reason;
        }
        yield* REPLY;
      },
    };
    const turns = createTurns({
      log: createEventLog(() => 0),
      providers: only(provider),
      settings: SETTINGS,
    });
    const first = accepted(turns.submit("one", "client"));
    await Promise.resolve();
    turns.cancel("client");
    await first.finished;

    expect(await accepted(turns.submit("two", "client")).finished).toEqual({ completed: true });
    expect(seen.map((signal) => signal?.aborted)).toEqual([true, false]);
  });
});

const CUT = new NetworkError("refused", undefined);
const POLICY = { maxAttempts: 3, firstWaitMs: 1000, jitter: 0.25, longestAskedWaitMs: 60_000 };

function overloaded(retryAfterMs?: number): ApiError {
  return new ApiError({
    status: 529,
    message: "Overloaded",
    errorType: "overloaded_error",
    requestId: undefined,
    body: "",
    retryable: true,
    retryAfterMs,
  });
}

/** Turns that try again, with waits that are over at once and are written down. */
function retrying(scripts: ReadonlyArray<readonly (StreamEvent | Error)[]>) {
  const log = createEventLog(() => 0);
  const { provider, asked } = standIn(scripts);
  const waits: number[] = [];
  const turns = createTurns({
    log,
    providers: only(provider),
    settings: SETTINGS,
    retry: {
      policy: POLICY,
      wait: async (ms) => {
        waits.push(ms);
      },
      random: () => 0,
    },
  });
  const kinds = () => log.since().map((event) => event.kind);
  return { log, asked, waits, turns, kinds };
}

describe("createTurns, with a call that fails", () => {
  test("sends the same request again after a wait, and records each wait under the call before it begins", async () => {
    const { log, asked, waits, turns } = retrying([[CUT], [overloaded()], REPLY]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(asked).toHaveLength(3);
    expect(asked[1]?.request).toBe(asked[0]?.request as ModelRequest);
    expect(waits).toEqual([1000, 2000]);
    expect(log.since(4).slice(0, 2)).toStrictEqual([
      {
        id: 5,
        time: 0,
        parent: 3,
        kind: "retry_scheduled",
        attempt: 2,
        maxAttempts: 3,
        waitMs: 1000,
        waitFrom: "backoff",
        error: { name: "NetworkError", message: "refused" },
      },
      {
        id: 6,
        time: 0,
        parent: 3,
        kind: "retry_scheduled",
        attempt: 3,
        maxAttempts: 3,
        waitMs: 2000,
        waitFrom: "backoff",
        error: {
          name: "ApiError",
          message: "Overloaded",
          status: 529,
          errorType: "overloaded_error",
        },
      },
    ]);
    expect(log.since().at(-1)).toMatchObject({ kind: "reply_completed", parent: 3 });
  });

  test("chooses what to send once, however many times it is sent", async () => {
    const { kinds, turns } = retrying([[CUT], REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;

    expect(kinds().filter((kind) => kind === "context_selected")).toHaveLength(1);
    expect(kinds().filter((kind) => kind === "model_call_started")).toHaveLength(1);
  });

  test("gives up when the attempts are spent, and fails with the last error", async () => {
    const last = overloaded();
    const { asked, waits, turns, kinds } = retrying([[CUT], [CUT], [last], REPLY]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end).toEqual({ completed: false, error: last });
    expect(asked).toHaveLength(3);
    expect(waits).toHaveLength(2);
    expect(kinds().slice(-3)).toEqual(["retry_scheduled", "retry_scheduled", "reply_failed"]);
  });

  test("waits as long as the provider asked, and says who chose the wait", async () => {
    const { log, waits, turns } = retrying([[overloaded(3000)], REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;

    expect(waits).toEqual([3000]);
    expect(log.since().find((event) => event.kind === "retry_scheduled")).toMatchObject({
      waitMs: 3000,
      waitFrom: "provider",
      error: { retryAfterMs: 3000 },
    });
  });

  test("does not try again after an error that is not worth it", async () => {
    const refused = new ApiError({
      status: 400,
      message: "Bad request",
      errorType: "invalid_request_error",
      requestId: undefined,
      body: "",
    });
    const { asked, waits, turns, kinds } = retrying([[refused], REPLY]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end).toEqual({ completed: false, error: refused });
    expect(asked).toHaveLength(1);
    expect(waits).toEqual([]);
    expect(kinds()).not.toContain("retry_scheduled");
  });

  test("does not try again once any of the reply has arrived, and keeps what arrived", async () => {
    const { log, asked, turns, kinds } = retrying([[...REPLY.slice(0, 3), CUT], REPLY]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end).toEqual({ completed: false, error: CUT });
    expect(asked).toHaveLength(1);
    expect(kinds()).not.toContain("retry_scheduled");
    expect(log.since().filter((event) => event.kind === "reply")).toHaveLength(3);
  });

  test("does not try again when no way to wait was given", async () => {
    const { asked, turns } = setup([[CUT], REPLY]);

    const end = await accepted(turns.submit("Say hi", "client")).finished;

    expect(end).toEqual({ completed: false, error: CUT });
    expect(asked).toHaveLength(1);
  });

  test("names the request that failed, when its traffic is recorded", async () => {
    const log = createEventLog(() => 0);
    let calls = 0;
    const provider: Provider = {
      name: "test",
      settings: { thinking: "summarized" },
      reasoning: "while_unchanged",
      async *stream(_request, options) {
        options?.observer?.requestSent({ method: "POST", url: "u", headers: {}, body: "{}" });
        calls += 1;
        if (calls === 1) throw CUT;
        yield* REPLY;
      },
    };
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      observe: (call) => createWireRecorder(log, undefined, call),
      retry: { policy: POLICY, wait: async () => {}, random: () => 0 },
    });

    await accepted(turns.submit("Say hi", "client")).finished;

    const requests = log.since().filter((event) => event.kind === "wire_request_sent");
    expect(requests.map((event) => event.parent)).toEqual([3, 3]);
    expect(log.since().find((event) => event.kind === "retry_scheduled")).toMatchObject({
      after: requests[0]?.id,
    });
  });

  test("ends a wait at once when asked to stop, and ends the reply as cancelled", async () => {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn([[CUT], REPLY]);
    const waiting = Promise.withResolvers<void>();
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      retry: {
        policy: POLICY,
        // A wait that only a request to stop ends.
        wait: async (_ms, signal) => {
          waiting.resolve();
          await stopped(signal);
          throw signal.reason;
        },
        random: () => 0,
      },
    });
    const submission = accepted(turns.submit("Say hi", "client"));
    await waiting.promise;

    const cancellation = turns.cancel("client");

    expect(cancellation).toEqual({ accepted: [6] });
    expect(await submission.finished).toEqual({ completed: false, cancelled: 6 });
    expect(asked).toHaveLength(1);
    expect(log.since(4).map((event) => event.kind)).toEqual([
      "retry_scheduled",
      "cancel_requested",
      "reply_cancelled",
    ]);
  });

  test("does not try again a call that was stopped", async () => {
    const { log, waiting, turns } = stoppable();
    const submission = accepted(turns.submit("Say hi", "client"));
    await waiting;
    turns.cancel("client");
    await submission.finished;

    expect(log.since().map((event) => event.kind)).not.toContain("retry_scheduled");
  });
});

const LIMIT = 60_000;

/**
 * Turns watched for silence, on a clock the test moves. The first `quiet`
 * calls go quiet after `before` and throw what their signal was set off with;
 * later calls give `REPLY`.
 */
function watched(quiet: number, before: readonly StreamEvent[] = []) {
  const clock = fakeClock();
  const log = createEventLog(() => 0);
  const signals: Array<AbortSignal | undefined> = [];
  const provider: Provider = {
    name: "test",
    settings: { thinking: "summarized" },
    reasoning: "while_unchanged",
    async *stream(_request, options) {
      signals.push(options?.signal);
      if (signals.length > quiet) return yield* REPLY;
      yield* before;
      await stopped(options?.signal);
      throw options?.signal?.reason;
    },
  };
  const turns = createTurns({
    log,
    providers: [{ provider, model: SETTINGS.model, silence: { limitMs: LIMIT, ...clock } }],
    settings: SETTINGS,
    retry: { policy: POLICY, wait: clock.wait, random: () => 0 },
  });
  const kinds = () => log.since().map((event) => event.kind);
  return { clock, log, signals, turns, kinds };
}

describe("createTurns, with a call that goes quiet", () => {
  test("ends an attempt that receives nothing for the limit, and tries again like a dropped connection", async () => {
    const { clock, log, signals, turns } = watched(1);
    const submission = accepted(turns.submit("Say hi", "client"));

    await clock.advance(LIMIT);
    expect(signals).toHaveLength(1);
    expect(log.since().at(-1)).toMatchObject({
      kind: "retry_scheduled",
      parent: 3,
      attempt: 2,
      waitMs: 1000,
      error: { name: "SilenceError", message: "Nothing arrived for 60 s, so the call was ended" },
    });
    await clock.advance(1000);

    expect(await submission.finished).toEqual({ completed: true });
    expect(signals).toHaveLength(2);
    expect(signals[0]?.reason).toBeInstanceOf(SilenceError);
    expect(signals[1]?.aborted).toBe(false);
  });

  test("fails with the silence as its error when every attempt goes quiet", async () => {
    const { clock, turns, kinds } = watched(3);
    const submission = accepted(turns.submit("Say hi", "client"));

    await clock.advance(LIMIT);
    await clock.advance(1000);
    await clock.advance(LIMIT);
    await clock.advance(2000);
    await clock.advance(LIMIT);
    const end = await submission.finished;

    expect(end).toMatchObject({ completed: false, error: { name: "SilenceError" } });
    expect(kinds().slice(-3)).toEqual(["retry_scheduled", "retry_scheduled", "reply_failed"]);
  });

  test("does not try again when a reply that had started goes quiet, and keeps what arrived", async () => {
    const { clock, log, signals, turns, kinds } = watched(1, REPLY.slice(0, 3));
    const submission = accepted(turns.submit("Say hi", "client"));
    await settled();

    await clock.advance(LIMIT);
    const end = await submission.finished;

    expect(end).toMatchObject({ completed: false, error: { name: "SilenceError" } });
    expect(signals).toHaveLength(1);
    expect(kinds()).not.toContain("retry_scheduled");
    expect(log.since().filter((event) => event.kind === "reply")).toHaveLength(3);
    expect(log.since().at(-1)).toMatchObject({
      kind: "reply_failed",
      error: { name: "SilenceError" },
    });
  });

  test("counts each piece of a reply as an arrival, so a slow reply is not ended", async () => {
    const clock = fakeClock();
    const log = createEventLog(() => 0);
    const provider: Provider = {
      name: "test",
      settings: { thinking: "summarized" },
      reasoning: "while_unchanged",
      async *stream() {
        for (const event of REPLY) {
          await clock.wait(LIMIT - 1, new AbortController().signal);
          yield event;
        }
      },
    };
    const turns = createTurns({
      log,
      providers: [{ provider, model: SETTINGS.model, silence: { limitMs: LIMIT, ...clock } }],
      settings: SETTINGS,
    });
    const submission = accepted(turns.submit("Say hi", "client"));

    for (const _ of REPLY) await clock.advance(LIMIT - 1);

    expect(await submission.finished).toEqual({ completed: true });
  });

  test("stops watching when an attempt is over, however it ended", async () => {
    const { clock, turns } = watched(0);

    await accepted(turns.submit("Say hi", "client")).finished;
    await settled();

    expect(clock.waiting()).toBe(0);
  });

  test("calls a watched call that was asked to stop cancelled, not silent", async () => {
    const { clock, turns, kinds } = watched(1);
    const submission = accepted(turns.submit("Say hi", "client"));
    await clock.advance(LIMIT - 1);

    turns.cancel("client");

    expect(await submission.finished).toMatchObject({ completed: false, cancelled: 5 });
    expect(kinds().slice(-2)).toEqual(["cancel_requested", "reply_cancelled"]);
    expect(clock.waiting()).toBe(0);
  });
});

describe("createTurns, with items removed from what is sent", () => {
  test("records which rule for reasoning its provider has, with every call", async () => {
    const { log, turns } = setup([REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;

    expect(log.since().find((event) => event.kind === "model_call_started")).toMatchObject({
      reasoning: "while_unchanged",
    });
  });

  test("records a removal and a restore as events that name the item, under the first conversation", async () => {
    const { log, turns } = setup([REPLY]);
    await accepted(turns.submit("Say hi", "client")).finished;
    const before = log.since().length;

    expect(turns.remove(2)).toEqual({ accepted: before + 1 });
    expect(turns.restore(2)).toEqual({ accepted: before + 2 });
    expect(log.since(before)).toStrictEqual([
      { id: before + 1, time: 0, parent: 1, kind: "context_item_removed", item: 2 },
      { id: before + 2, time: 0, parent: 1, kind: "context_item_restored", item: 2 },
    ]);
  });

  test("builds the next request without what was removed, and with it again once it is restored", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY, REPLY]);
    await accepted(turns.submit("one", "client")).finished;
    const firstReply = log
      .since()
      .find((event) => event.kind === "reply" && event.event.type === "block_start");

    turns.remove(firstReply?.id as number);
    await accepted(turns.submit("two", "client")).finished;
    turns.restore(firstReply?.id as number);
    await accepted(turns.submit("three", "client")).finished;

    const roles = (at: number) => asked[at]?.request.messages.map(({ role }) => role);
    expect(roles(1)).toEqual(["user", "user"]);
    expect(roles(2)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    const choices = log.since().filter((event) => event.kind === "context_selected");
    expect(choices[1]).toMatchObject({
      omitted: [{ id: firstReply?.id, reason: "removed" }, { reason: "empty" }],
    });
    expect(choices[2]).toMatchObject({ omitted: [] });
  });

  test.each([
    ["an id the history does not hold", 99],
    ["the id of an event that is not an item", 3],
    ["the id of the conversation", 1],
  ])("refuses to remove or restore %s, and records nothing", async (_what, item) => {
    const { log, turns } = setup([REPLY]);
    await accepted(turns.submit("Say hi", "client")).finished;
    const before = log.since().length;

    expect(turns.remove(item)).toEqual({ refused: "unknown_item" });
    expect(turns.restore(item)).toEqual({ refused: "unknown_item" });
    expect(log.since()).toHaveLength(before);
  });

  test("refuses a removal or a restore that would change nothing", async () => {
    const { turns } = setup([REPLY]);
    await accepted(turns.submit("Say hi", "client")).finished;

    expect(turns.restore(2)).toEqual({ refused: "no_change" });
    turns.remove(2);
    expect(turns.remove(2)).toEqual({ refused: "no_change" });
  });

  test("takes a removal while a reply is arriving, and leaves the call that is being made as it is", async () => {
    const gate = Promise.withResolvers<void>();
    const { log, asked, turns } = setup([REPLY, REPLY], gate.promise);
    const first = accepted(turns.submit("one", "client"));
    await Promise.resolve();

    expect(turns.remove(2)).toMatchObject({ accepted: expect.any(Number) });
    gate.resolve();
    await first.finished;
    await accepted(turns.submit("two", "client")).finished;

    expect(asked[0]?.request.messages).toHaveLength(1);
    expect(asked[1]?.request.messages.map(({ role }) => role)).toEqual(["assistant", "user"]);
    expect(log.since().filter((event) => event.kind === "context_selected")[0]).toMatchObject({
      sent: [2],
      omitted: [],
    });
  });

  test("reads removals that are already in the log when it is created", async () => {
    const log = createEventLog(() => 0);
    const { id: conversation } = log.append({ kind: "conversation_started" });
    const earlier = log.append(
      { kind: "prompt_submitted", text: "earlier", source: "client" },
      conversation,
    );
    log.append({ kind: "context_item_removed", item: earlier.id }, conversation);
    const { provider, asked } = standIn([REPLY]);
    const turns = createTurns({ log, providers: only(provider), settings: SETTINGS });

    await accepted(turns.submit("now", "client")).finished;

    expect(asked[0]?.request.messages).toEqual([
      { role: "user", blocks: [{ type: "text", text: "now" }] },
    ]);
  });
});

/**
 * A provider whose every call starts a reply and then waits, until the test
 * lets it finish (`finish`, by the number of the call) or its signal is set off.
 */
function heldOpen() {
  const asked: Asked[] = [];
  const finishers: Array<() => void> = [];
  const provider: Provider = {
    name: "test",
    settings: { thinking: "summarized" },
    reasoning: "while_unchanged",
    async *stream(request, options) {
      asked.push({ request, ...options });
      const done = Promise.withResolvers<void>();
      finishers.push(done.resolve);
      yield* OPENING;
      await Promise.race([done.promise, stopped(options?.signal)]);
      if (options?.signal?.aborted) throw options.signal.reason;
      yield* REPLY.slice(OPENING.length);
    },
  };
  const log = createEventLog(() => 0);
  const turns = createTurns({ log, providers: only(provider), settings: SETTINGS });
  const finish = (call: number) => finishers[call]?.();
  return { log, asked, finish, turns };
}

/** What each message of a request says, block by block. */
const said = (request: ModelRequest | undefined) =>
  request?.messages.map(({ blocks }) =>
    blocks.map((block) => (block.type === "tool_call" ? block.input : block.text)),
  );

/** The id of the newest block of a reply: what a removal or a split names. */
const newestReplyBlock = (log: ReturnType<typeof createEventLog>) =>
  log.since().findLast((event) => event.kind === "reply" && event.event.type === "block_start")
    ?.id as number;

describe("createTurns, with more than one conversation", () => {
  test("starts a conversation after an item, and sends its prompts with the line it took over and nothing said since", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY, REPLY, REPLY]);
    await accepted(turns.submit("one", "client")).finished;
    const after = newestReplyBlock(log);
    await accepted(turns.submit("two", "client")).finished;

    const fork = turns.fork(after);
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    expect(log.since().at(-1)).toStrictEqual({
      id: fork.accepted,
      time: 0,
      kind: "conversation_started",
      from: { conversation: 1, after },
      removed: [],
      provider: "test",
      model: "m",
    });
    await accepted(turns.submit("two, another way", "client", fork.accepted)).finished;
    await accepted(turns.submit("three", "client")).finished;

    expect(said(asked[2]?.request)).toEqual([["one"], ["Hi"], ["two, another way"]]);
    expect(said(asked[3]?.request)).toEqual([["one"], ["Hi"], ["two"], ["Hi"], ["three"]]);
  });

  test("answers two conversations at once, and refuses a second prompt in each while its reply arrives", async () => {
    const { log, asked, finish, turns } = heldOpen();
    const opening = accepted(turns.submit("one", "client"));
    await settled();
    finish(0);
    await opening.finished;
    const fork = turns.fork(newestReplyBlock(log));
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");

    const first = accepted(turns.submit("two", "client"));
    const second = accepted(turns.submit("two, another way", "client", fork.accepted));
    await settled();

    expect(asked).toHaveLength(3);
    expect(turns.submit("again", "client")).toEqual({ refused: "busy" });
    expect(turns.submit("again", "client", fork.accepted)).toEqual({ refused: "busy" });
    finish(2);
    finish(1);
    expect(await second.finished).toEqual({ completed: true });
    expect(await first.finished).toEqual({ completed: true });
    const calls = log.since().filter((event) => event.kind === "model_call_started");
    const outcomes = log.since().filter((event) => event.kind === "reply_completed");
    // The second call's reply ended first, and each outcome hangs under its own call.
    expect(outcomes.map((event) => event.parent)).toEqual([
      calls[0]?.id,
      calls[2]?.id,
      calls[1]?.id,
    ]);
  });

  test("stops every reply that is arriving when no conversation is named, and only one when it is", async () => {
    const { log, finish, turns } = heldOpen();
    const opening = accepted(turns.submit("one", "client"));
    await settled();
    finish(0);
    await opening.finished;
    const fork = turns.fork(newestReplyBlock(log));
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");

    const a = accepted(turns.submit("two", "client"));
    const b = accepted(turns.submit("two, another way", "client", fork.accepted));
    await settled();
    const one = turns.cancel("client", fork.accepted);
    await b.finished;
    const c = accepted(turns.submit("two again", "client", fork.accepted));
    await settled();
    const every = turns.cancel("interrupt");

    expect(one).toMatchObject({ accepted: [expect.any(Number)] });
    expect(every).toMatchObject({ accepted: [expect.any(Number), expect.any(Number)] });
    expect(await a.finished).toMatchObject({ completed: false, cancelled: expect.any(Number) });
    expect(await c.finished).toMatchObject({ completed: false, cancelled: expect.any(Number) });
    const stops = log.since().filter((event) => event.kind === "cancel_requested");
    expect(stops.map((event) => event.parent)).toEqual([b.accepted, a.accepted, c.accepted]);
    expect(turns.cancel("client")).toEqual({ refused: "idle" });
  });

  test("refuses what names no conversation, no item or a reply still arriving, and records nothing", async () => {
    const { log, turns } = heldOpen();
    const arriving = accepted(turns.submit("one", "client"));
    await settled();
    const before = log.since().length;

    expect(turns.submit("hi", "client", 99)).toEqual({ refused: "unknown_conversation" });
    expect(turns.cancel("client", 99)).toEqual({ refused: "unknown_conversation" });
    expect(turns.fork(99)).toEqual({ refused: "unknown_item" });
    expect(turns.fork(3)).toEqual({ refused: "unknown_item" }); // the model call, not an item
    expect(turns.fork(newestReplyBlock(log))).toEqual({ refused: "arriving" });
    expect(log.since()).toHaveLength(before);

    turns.cancel("client");
    await arriving.finished;
    expect(turns.cancel("client", 1)).toEqual({ refused: "idle" });
  });

  test("lets a split start after a prompt, and takes over the whole message of a block it names", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY]);
    await accepted(turns.submit("one", "client")).finished;

    const fork = turns.fork(2);
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    await accepted(turns.submit("also", "client", fork.accepted)).finished;

    expect(said(asked[1]?.request)).toEqual([["one"], ["also"]]);
    expect(log.since().find((event) => event.id === fork.accepted)).toMatchObject({
      from: { conversation: 1, after: 2 },
    });
  });

  test("names a conversation while it answers, not its split, sends no name, and takes a name away", async () => {
    const { log, asked, finish, turns } = heldOpen();
    const opening = accepted(turns.submit("one", "client"));
    await settled();

    expect(turns.rename(1, "Reviewer")).toEqual({ accepted: expect.any(Number) });
    finish(0);
    await opening.finished;
    const fork = turns.fork(newestReplyBlock(log));
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    expect(turns.rename(1, "Reviewer")).toEqual({ refused: "no_change" });
    expect(turns.rename(999, "Reviewer")).toEqual({ refused: "unknown_conversation" });
    expect(historyOf(log.since()).names).toEqual(new Map([[1, "Reviewer"]]));
    const next = accepted(turns.submit("two", "client"));
    await settled();
    finish(1);
    await next.finished;
    expect(JSON.stringify(asked[1]?.request)).not.toContain("Reviewer");

    expect(turns.rename(1, "")).toEqual({ accepted: expect.any(Number) });
    expect(log.since().at(-1)).toStrictEqual({
      id: expect.any(Number),
      time: 0,
      kind: "agent_renamed",
      parent: 1,
    });
    expect(turns.rename(1, "")).toEqual({ refused: "no_change" });
    expect(historyOf(log.since()).names.size).toBe(0);
  });

  test("closes an idle conversation for good, not its split: no prompt, split, name or second close, and the split is first", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY]);
    await accepted(turns.submit("one", "client")).finished;
    const after = newestReplyBlock(log);
    const fork = turns.fork(after);
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");

    expect(turns.close(1)).toEqual({ accepted: expect.any(Number) });
    expect(log.since().at(-1)).toStrictEqual({
      id: expect.any(Number),
      time: 0,
      kind: "agent_closed",
      parent: 1,
    });
    expect(turns.close(1)).toEqual({ refused: "closed" });
    expect(turns.close(999)).toEqual({ refused: "unknown_conversation" });
    expect(turns.submit("two", "client", 1)).toEqual({ refused: "closed" });
    expect(turns.fork(after)).toEqual({ refused: "closed" });
    expect(turns.rename(1, "Old")).toEqual({ refused: "closed" });
    await accepted(turns.submit("two", "client")).finished;

    expect(log.since().findLast(({ kind }) => kind === "prompt_submitted")).toMatchObject({
      parent: fork.accepted,
    });
    expect(historyOf(log.since()).closed).toEqual(new Set([1]));
    expect(asked).toHaveLength(2);
  });
});

describe("createTurns, with removals in more than one conversation", () => {
  /** One answered turn, then a split after its reply. */
  async function splitAfterOneTurn(replies = 4) {
    const { log, asked, turns } = setup(Array.from({ length: replies }, () => REPLY));
    await accepted(turns.submit("one", "client")).finished;
    const text = newestReplyBlock(log);
    return { log, asked, turns, text };
  }
  const forked = (fork: ReturnType<ReturnType<typeof createTurns>["fork"]>): number => {
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    return fork.accepted;
  };

  test("lists on the split what its origin had thrown away of the line it takes over", async () => {
    const { log, turns, text } = await splitAfterOneTurn();
    turns.remove(text);

    const split = forked(turns.fork(text));

    expect(log.since().find((event) => event.id === split)).toMatchObject({
      from: { conversation: 1, after: text },
      removed: [text],
    });
  });

  test("keeps each side's desk apart once split, both ways", async () => {
    const { asked, turns, text } = await splitAfterOneTurn();
    turns.remove(text);
    const split = forked(turns.fork(text));

    expect(turns.restore(text, split)).toMatchObject({ accepted: expect.any(Number) });
    expect(turns.remove(2)).toMatchObject({ accepted: expect.any(Number) });
    await accepted(turns.submit("two", "client")).finished;
    await accepted(turns.submit("two, another way", "client", split)).finished;

    expect(said(asked[1]?.request)).toEqual([["two"]]);
    expect(said(asked[2]?.request)).toEqual([["one"], ["Hi"], ["two, another way"]]);
  });

  test("names the conversation it was done in as the parent of a removal", async () => {
    const { log, turns, text } = await splitAfterOneTurn();
    const split = forked(turns.fork(text));

    turns.remove(2, split);

    expect(log.since().at(-1)).toMatchObject({
      kind: "context_item_removed",
      item: 2,
      parent: split,
    });
  });

  test("refuses a removal of an item its conversation's line does not hold, or in a conversation the log does not hold", async () => {
    const { log, turns, text } = await splitAfterOneTurn();
    const split = forked(turns.fork(text));
    await accepted(turns.submit("only in the split", "client", split)).finished;
    const elsewhere = log.since().findLast((event) => event.kind === "prompt_submitted")
      ?.id as number;
    const before = log.since().length;

    expect(turns.remove(elsewhere)).toEqual({ refused: "unknown_item" });
    expect(turns.restore(elsewhere)).toEqual({ refused: "unknown_item" });
    expect(turns.remove(2, 99)).toEqual({ refused: "unknown_conversation" });
    expect(turns.restore(2, split)).toEqual({ refused: "no_change" });
    expect(log.since()).toHaveLength(before);
    expect(turns.remove(elsewhere, split)).toMatchObject({ accepted: expect.any(Number) });
  });

  test("splits the conversation named, with its own removals, and refuses one whose line lacks the item", async () => {
    const { log, turns, text } = await splitAfterOneTurn();
    const split = forked(turns.fork(text));
    turns.remove(2, split);
    await accepted(turns.submit("only in the split", "client", split)).finished;
    const elsewhere = log.since().findLast((event) => event.kind === "prompt_submitted")
      ?.id as number;

    const again = forked(turns.fork(text, split));

    expect(log.since().find((event) => event.id === again)).toMatchObject({
      from: { conversation: split, after: text },
      removed: [2],
    });
    expect(turns.fork(elsewhere, 1)).toEqual({ refused: "unknown_item" });
    expect(turns.fork(text, 99)).toEqual({ refused: "unknown_conversation" });
  });
});

/** A whole reply of a signed thinking block and a text. */
const THOUGHTFUL: readonly StreamEvent[] = [
  { type: "message_start", id: "msg_2", model: "m", usage: {} },
  { type: "block_start", index: 0, block: { type: "thinking", text: "Hm." } },
  { type: "block_metadata", index: 0, providerMetadata: { signature: "sig" } },
  { type: "block_stop", index: 0 },
  { type: "block_start", index: 1, block: { type: "text", text: "Hi" } },
  { type: "block_stop", index: 1 },
  { type: "message_delta", stop: "end", stopReason: "end_turn", usage: {} },
  { type: "message_end" },
];

/** Turns that can ask two providers: `first` answers what names none; `second` takes any reasoning back. */
function twoProviders() {
  const log = createEventLog(() => 0);
  const first = standIn([THOUGHTFUL, THOUGHTFUL, THOUGHTFUL]);
  const second = standIn([REPLY, REPLY]);
  const observed: string[] = [];
  const providers = [
    { provider: { ...first.provider, name: "first" }, model: "m1" },
    { provider: { ...second.provider, name: "second", reasoning: "always" as const }, model: "m2" },
  ] as const;
  const turns = createTurns({
    log,
    providers,
    settings: SETTINGS,
    observe: (_call, provider) => {
      observed.push(provider);
      return silentWireObserver;
    },
  });
  return { log, turns, providers, first: first.asked, second: second.asked, observed };
}

/** The `conversation_started` event of a conversation. */
const startOf = (log: ReturnType<typeof createEventLog>, conversation: number) =>
  log.since().find((event) => event.id === conversation);

describe("createTurns, with more than one provider", () => {
  test("puts each provider's name, model and rule on record for the log, and nothing else", () => {
    const { providers } = twoProviders();

    expect(providersAvailable(providers)).toStrictEqual({
      kind: "providers_available",
      providers: [
        { name: "first", model: "m1", reasoning: "while_unchanged" },
        { name: "second", model: "m2", reasoning: "always" },
      ],
    });
  });

  test("puts a provider's prices on record with it, when its adapter has a table", () => {
    const { providers } = twoProviders();
    const [first] = providers;
    if (first === undefined) throw new Error("no provider");
    const prices = { asOf: "2026-11-24", source: "a page", unlisted: "free", models: [] } as const;
    const priced = { ...first, provider: { ...first.provider, prices } };

    expect(providersAvailable([priced]).providers).toStrictEqual([
      { name: "first", model: "m1", reasoning: "while_unchanged", prices },
    ]);
  });

  test("answers the first conversation with the first provider and its model, and records who answers it", async () => {
    const { log, turns, first, observed } = twoProviders();

    await accepted(turns.submit("one", "client")).finished;

    expect(startOf(log, 1)).toMatchObject({ provider: "first", model: "m1" });
    expect(first.map(({ request }) => request.model)).toEqual(["m1"]);
    expect(observed).toEqual(["first"]);
  });

  test("answers a split with the provider it names, without the reasoning the other one wrote", async () => {
    const { log, turns, second, observed } = twoProviders();
    await accepted(turns.submit("one", "client")).finished;
    const text = newestReplyBlock(log);
    const thinking = text - 3;

    const fork = turns.fork(text, undefined, "second");
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    await accepted(turns.submit("two", "client", fork.accepted)).finished;

    expect(startOf(log, fork.accepted)).toMatchObject({ provider: "second", model: "m2" });
    expect(second[0]?.request.model).toBe("m2");
    expect(said(second[0]?.request)).toEqual([["one"], ["Hi"], ["two"]]);
    expect(log.since().findLast((event) => event.kind === "context_selected")).toMatchObject({
      omitted: [{ id: thinking, reason: "other_model" }],
    });
    expect(observed).toEqual(["first", "second"]);
  });

  test("answers a split that names no provider with the one that answers its origin", async () => {
    const { log, turns, second } = twoProviders();
    await accepted(turns.submit("one", "client")).finished;
    const fork = turns.fork(newestReplyBlock(log), undefined, "second");
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    await accepted(turns.submit("two", "client", fork.accepted)).finished;

    const again = turns.fork(newestReplyBlock(log));
    if (!("accepted" in again)) throw new Error("expected the second split to be taken");
    await accepted(turns.submit("three", "client", again.accepted)).finished;

    expect(startOf(log, again.accepted)).toMatchObject({ provider: "second", model: "m2" });
    expect(said(second[1]?.request)).toEqual([["one"], ["Hi"], ["two"], ["Hi"], ["three"]]);
  });

  test("starts a conversation from nothing, answered by the provider named or else the first", async () => {
    const { log, turns, second } = twoProviders();
    await accepted(turns.submit("one", "client")).finished;

    const named = turns.start("second");
    const unnamed = turns.start();
    if (!("accepted" in named) || !("accepted" in unnamed)) throw new Error("expected both starts");
    await accepted(turns.submit("fresh", "client", named.accepted)).finished;

    expect(startOf(log, named.accepted)).toStrictEqual({
      id: named.accepted,
      time: 0,
      kind: "conversation_started",
      provider: "second",
      model: "m2",
    });
    expect(startOf(log, unnamed.accepted)).toMatchObject({ provider: "first", model: "m1" });
    expect(said(second[0]?.request)).toEqual([["fresh"]]);
    expect(turns.start("third")).toEqual({ refused: "unknown_provider" });
  });

  test("starts a conversation with a model its provider listed, and answers it with that model, no reasoning asked of one that takes none", async () => {
    const { log, turns, second } = twoProviders();
    const asked = log.append({ kind: "models_asked", provider: "second", why: "start" }).id;
    log.append(
      {
        kind: "models_listed",
        provider: "second",
        models: [{ id: "m2-small", reasons: false }, { id: "m2-large" }],
      },
      asked,
    );

    const small = turns.start("second", "m2-small");
    if (!("accepted" in small)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("hi", "client", small.accepted)).finished;

    expect(startOf(log, small.accepted)).toMatchObject({ provider: "second", model: "m2-small" });
    expect(second[0]?.request).toMatchObject({ model: "m2-small", noReasoning: true });
    expect(turns.start("second", "m2")).toHaveProperty("accepted");
    expect(turns.start("second", "m1")).toEqual({ refused: "unknown_model" });
    expect(turns.start("first", "m2-large")).toEqual({ refused: "unknown_model" });
  });

  test("splits into a listed model, and refuses one no list holds", async () => {
    const { log, turns, second } = twoProviders();
    await accepted(turns.submit("one", "client")).finished;
    log.append({ kind: "models_listed", provider: "second", models: [{ id: "m2-large" }] });

    const fork = turns.fork(newestReplyBlock(log), undefined, "second", "m2-large");
    if (!("accepted" in fork)) throw new Error("expected the split to be taken");
    await accepted(turns.submit("two", "client", fork.accepted)).finished;

    expect(second[0]?.request.model).toBe("m2-large");
    expect(second[0]?.request).not.toHaveProperty("noReasoning");
    expect(turns.fork(newestReplyBlock(log), undefined, "second", "m9")).toEqual({
      refused: "unknown_model",
    });
  });

  test("refuses a prompt, and a split that names no provider, in a conversation whose provider is not set up; a split that names one goes on", async () => {
    const { log, turns, first } = twoProviders();
    // As a session saved by a run that had a provider this one has not.
    const gone = log.append({ kind: "conversation_started", provider: "gone", model: "g1" }).id;
    log.append({ kind: "prompt_submitted", text: "earlier", source: "client" }, gone);
    const count = log.since().length;

    expect(turns.submit("again", "client", gone)).toEqual({ refused: "provider_not_set_up" });
    expect(turns.fork(count, gone)).toEqual({ refused: "provider_not_set_up" });
    expect(log.since()).toHaveLength(count);

    const onward = turns.fork(count, gone, "first");
    if (!("accepted" in onward)) throw new Error("expected the split to be taken");
    await accepted(turns.submit("again", "client", onward.accepted)).finished;
    expect(first[0]?.request.model).toBe("m1");
    expect(said(first[0]?.request)).toEqual([["earlier"], ["again"]]);
  });

  test("with no provider set up, refuses whatever would ask a model, and records nothing", () => {
    const log = createEventLog(() => 0);
    const turns = createTurns({ log, providers: [], settings: SETTINGS });
    // As a session saved by a run that had a provider.
    const saved = log.append({ kind: "conversation_started", provider: "gone", model: "g1" }).id;
    const prompt = log.append(
      { kind: "prompt_submitted", text: "earlier", source: "client" },
      saved,
    );
    const count = log.since().length;

    expect(turns.submit("hello", "client")).toEqual({ refused: "no_provider" });
    expect(turns.submit("again", "client", saved)).toEqual({ refused: "no_provider" });
    expect(turns.start()).toEqual({ refused: "no_provider" });
    expect(turns.fork(prompt.id, saved)).toEqual({ refused: "no_provider" });
    expect(turns.summarize(prompt.id, prompt.id, saved)).toEqual({ refused: "no_provider" });
    expect(turns.setRationing(true, saved)).toEqual({ refused: "no_provider" });
    expect(turns.setEffort("high", saved)).toEqual({ refused: "no_provider" });
    expect(log.since()).toHaveLength(count);
  });

  test("refuses a split for a provider that is not set up, and records nothing", async () => {
    const { log, turns } = twoProviders();
    await accepted(turns.submit("one", "client")).finished;
    const count = log.since().length;

    expect(turns.fork(newestReplyBlock(log), undefined, "third")).toEqual({
      refused: "unknown_provider",
    });
    expect(log.since()).toHaveLength(count);
  });
});

describe("createTurns, with an effort (ADR-0037)", () => {
  /** One provider whose list gives `m1` three levels and `m1-small` none. */
  function listed() {
    const log = createEventLog(() => 0);
    const answers = standIn([REPLY, REPLY, REPLY, REPLY]);
    const turns = createTurns({
      log,
      providers: [{ provider: { ...answers.provider, name: "p" }, model: "m1" }],
      settings: SETTINGS,
    });
    log.append({
      kind: "models_listed",
      provider: "p",
      models: [{ id: "m1", efforts: ["low", "medium", "high"] }, { id: "m1-small" }],
    });
    return { log, turns, asked: answers.asked };
  }
  const levelOf = (log: ReturnType<typeof createEventLog>, call: number) =>
    log.since().filter((event) => event.kind === "model_call_started")[call];

  test("records the effort a start names, sends it, and refuses one the model's list does not give", async () => {
    const { log, turns, asked } = listed();
    const low = turns.start("p", "m1", undefined, undefined, "low");
    if (!("accepted" in low)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("hi", "client", low.accepted)).finished;

    expect(log.since().find((event) => event.kind === "effort_set")).toMatchObject({
      effort: "low",
      parent: low.accepted,
    });
    expect(asked[0]?.request.effort).toBe("low");
    expect(levelOf(log, 0)).toMatchObject({ effort: "low" });
    expect(turns.start("p", "m1", undefined, undefined, "max")).toEqual({
      refused: "unknown_effort",
    });
    expect(turns.start("p", "m1-small", undefined, undefined, "low")).toEqual({
      refused: "unknown_effort",
    });
  });

  test("sends high when none was chosen, and nothing to a model whose list gives no levels", async () => {
    const { log, turns, asked } = listed();
    const plain = turns.start("p", "m1");
    const small = turns.start("p", "m1-small");
    if (!("accepted" in plain) || !("accepted" in small)) throw new Error("expected both starts");
    await accepted(turns.submit("hi", "client", plain.accepted)).finished;
    await accepted(turns.submit("hi", "client", small.accepted)).finished;

    expect(asked[0]?.request.effort).toBe("high");
    expect(asked[1]?.request).not.toHaveProperty("effort");
    expect(levelOf(log, 1)).not.toHaveProperty("effort");
  });

  test("changes it between turns, refuses no change and a level not given, and a split keeps its origin's", async () => {
    const { log, turns, asked } = listed();
    const agent = turns.start("p", "m1");
    if (!("accepted" in agent)) throw new Error("expected the start to be taken");
    const conversation = agent.accepted;

    expect(turns.setEffort("high", conversation)).toEqual({ refused: "no_change" });
    expect(turns.setEffort("max", conversation)).toEqual({ refused: "unknown_effort" });
    expect(turns.setEffort("medium", 999)).toEqual({ refused: "unknown_conversation" });
    expect(turns.setEffort("medium", conversation)).toHaveProperty("accepted");
    await accepted(turns.submit("one", "client", conversation)).finished;

    const split = turns.fork(newestReplyBlock(log), conversation);
    if (!("accepted" in split)) throw new Error("expected the split to be taken");
    await accepted(turns.submit("two", "client", split.accepted)).finished;

    expect(asked.map(({ request }) => request.effort)).toEqual(["medium", "medium"]);
  });
});

describe("createTurns, with a system prompt", () => {
  const PROMPTS: Record<string, string> = {
    code: "Be brief.",
    review: "Review the code.",
    blank: "  \n",
  };
  const AGENTS: Record<string, Agent | "unusable_agent"> = {
    reviewer: {
      name: "reviewer",
      from: "project",
      file: "/a/reviewer.json",
      description: "Reviews a change",
      prompt: "review",
      provider: "test",
      model: SETTINGS.model,
    },
    elsewhere: {
      name: "elsewhere",
      from: "yours",
      file: "/a/e.json",
      description: "E",
      prompt: "review",
      provider: "other",
    },
    lost: {
      name: "lost",
      from: "yours",
      file: "/a/lost.json",
      description: "Lost",
      prompt: "missing",
    },
    broken: "unusable_agent",
  };
  function prompted() {
    const log = createEventLog(() => 0);
    const answers = standIn([THOUGHTFUL, THOUGHTFUL, THOUGHTFUL, THOUGHTFUL]);
    const turns = createTurns({
      log,
      providers: only(answers.provider),
      settings: SETTINGS,
      systemPrompt: (prompt) => {
        const name = prompt ?? "code";
        const text = PROMPTS[name];
        if (text === undefined) return undefined;
        return {
          prompt: name,
          parts: [
            { kind: "prompt", name, file: `/p/${name}.md`, text },
            { kind: "agents_md", name: "AGENTS.md", file: "/w/AGENTS.md", text: "Run the tests." },
          ],
        };
      },
      agent: (name) => AGENTS[name],
    });
    return { log, turns, asked: answers.asked };
  }

  test("starts a conversation with the prompt named, or the default, records it under the conversation, and sends its parts", async () => {
    const { log, turns, asked } = prompted();

    await accepted(turns.submit("one", "client")).finished;
    const review = turns.start(undefined, undefined, "review");
    if (!("accepted" in review)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("two", "client", review.accepted)).finished;

    const set = log.since().filter(({ kind }) => kind === "system_prompt_set");
    expect(set).toMatchObject([
      { prompt: "code", parent: 1 },
      { prompt: "review", parent: review.accepted },
    ]);
    expect(asked.map(({ request }) => request.system)).toEqual([
      ["Be brief.", "Run the tests."],
      ["Review the code.", "Run the tests."],
    ]);
    expect(turns.start(undefined, undefined, "missing")).toEqual({ refused: "unknown_prompt" });
  });

  test("records an empty prompt and sends only the parts that hold text", async () => {
    const { log, turns, asked } = prompted();
    const blank = turns.start(undefined, undefined, "blank");
    if (!("accepted" in blank)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("hi", "client", blank.accepted)).finished;

    expect(log.since().findLast(({ kind }) => kind === "system_prompt_set")).toMatchObject({
      parts: [{ name: "blank", text: "  \n" }, { name: "AGENTS.md" }],
    });
    expect(asked[0]?.request.system).toEqual(["Run the tests."]);
  });

  test("records each of the project's files that was not read under the conversation, after its system prompt", async () => {
    const log = createEventLog(() => 0);
    const answers = standIn([THOUGHTFUL]);
    const refused = {
      part: "agents_md",
      name: "AGENTS.md",
      file: "/w/AGENTS.md",
      why: "outside",
    } as const;
    const turns = createTurns({
      log,
      providers: only(answers.provider),
      settings: SETTINGS,
      systemPrompt: () => ({
        prompt: "code",
        parts: [{ kind: "prompt", name: "code", file: "/p/code.md", text: "Be brief." }],
        refused: [refused],
      }),
    });
    await accepted(turns.submit("hi", "client")).finished;

    const under = log.since().filter(({ parent }) => parent === 1);
    expect(under.slice(0, 2).map(({ kind }) => kind)).toEqual([
      "system_prompt_set",
      "prompt_file_refused",
    ]);
    expect(under[0]).not.toHaveProperty("refused");
    expect(under[1]).toMatchObject(refused);
    expect(answers.asked[0]?.request.system).toEqual(["Be brief."]);
  });

  test("keeps the origin's system prompt for a split, and leaves out the reasoning written under another when a split names one", async () => {
    const { log, turns, asked } = prompted();
    await accepted(turns.submit("one", "client")).finished;
    const text = newestReplyBlock(log);
    const thinking = text - 3;

    const same = turns.fork(text);
    const other = turns.fork(text, undefined, undefined, undefined, "review");
    if (!("accepted" in same) || !("accepted" in other)) throw new Error("expected both splits");
    await accepted(turns.submit("two", "client", same.accepted)).finished;
    await accepted(turns.submit("three", "client", other.accepted)).finished;

    expect(asked[1]?.request.system).toEqual(["Be brief.", "Run the tests."]);
    expect(said(asked[1]?.request)).toEqual([["one"], ["Hm.", "Hi"], ["two"]]);
    expect(asked[2]?.request.system).toEqual(["Review the code.", "Run the tests."]);
    expect(log.since().findLast((event) => event.kind === "context_selected")).toMatchObject({
      omitted: [{ id: thinking, reason: "system_changed" }],
    });
    expect(turns.fork(text, undefined, undefined, undefined, "missing")).toEqual({
      refused: "unknown_prompt",
    });
  });

  test("starts a conversation as an agent: its definition recorded first, then its prompt, provider and model used", async () => {
    const { log, turns, asked } = prompted();
    const started = turns.start(undefined, undefined, undefined, "reviewer");
    if (!("accepted" in started)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("hi", "client", started.accepted)).finished;

    const under = log.since().filter(({ parent }) => parent === started.accepted);
    expect(under.slice(0, 2).map(({ kind }) => kind)).toEqual(["agent_set", "system_prompt_set"]);
    expect(under[0]).toMatchObject({ agent: { name: "reviewer", file: "/a/reviewer.json" } });
    expect(log.since().find(({ id }) => id === started.accepted)).toMatchObject({
      provider: "test",
      model: SETTINGS.model,
    });
    expect(asked[0]?.request.system).toEqual(["Review the code.", "Run the tests."]);

    const as = (agent: string) => turns.start(undefined, undefined, undefined, agent);
    expect(as("nobody")).toEqual({ refused: "unknown_agent" });
    expect(as("broken")).toEqual({ refused: "unusable_agent" });
    expect(as("elsewhere")).toEqual({ refused: "unknown_provider" });
    expect(as("lost")).toEqual({ refused: "unknown_prompt" });
  });

  test("takes a profile's model as a preference: a provider or model named beside it replaces it, its prompt kept", async () => {
    const { log, turns, asked } = prompted();
    log.append({ kind: "models_listed", provider: "test", models: [{ id: "other-model" }] });
    const as = (provider?: string, model?: string, agent = "reviewer") =>
      turns.start(provider, model, undefined, agent);
    const started = [as("test", "other-model"), as(undefined, "other-model"), as("test")];
    const answered = started.map((start) => {
      if (!("accepted" in start)) throw new Error("expected the start to be taken");
      return log.since().find(({ id }) => id === start.accepted);
    });
    expect(answered).toMatchObject([
      { provider: "test", model: "other-model" },
      { provider: "test", model: "other-model" },
      { provider: "test", model: SETTINGS.model },
    ]);
    const first = started[0];
    if (first === undefined || !("accepted" in first)) throw new Error("expected the start");
    await accepted(turns.submit("hi", "client", first.accepted)).finished;
    expect(asked[0]?.request.system).toEqual(["Review the code.", "Run the tests."]);
    expect(asked[0]?.request.model).toBe("other-model");

    // The profile's definition, its own preference in it, is recorded as read.
    expect(
      log.since().find((event) => event.kind === "agent_set" && event.parent === first.accepted),
    ).toMatchObject({ agent: { provider: "test", model: SETTINGS.model } });
    // A preference this run cannot use is refused when nothing is named, and passed over when one is.
    expect(as(undefined, undefined, "elsewhere")).toEqual({ refused: "unknown_provider" });
    expect(as("test", undefined, "elsewhere")).toMatchObject({ accepted: expect.any(Number) });
    expect(as("test", "unlisted")).toEqual({ refused: "unknown_model" });

    const text = newestReplyBlock(log);
    const split = turns.fork(text, undefined, undefined, "other-model", undefined, "reviewer");
    if (!("accepted" in split)) throw new Error("expected the split to be taken");
    expect(log.since().find(({ id }) => id === split.accepted)).toMatchObject({
      model: "other-model",
    });
  });

  test("keeps the origin's agent for a split that keeps its system prompt, and none for one that names a prompt", async () => {
    const { log, turns } = prompted();
    const started = turns.start(undefined, undefined, undefined, "reviewer");
    if (!("accepted" in started)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("one", "client", started.accepted)).finished;
    const text = newestReplyBlock(log);

    const splits = [
      turns.fork(text),
      turns.fork(text, undefined, undefined, undefined, "code"),
      turns.fork(text, undefined, undefined, undefined, undefined, "reviewer"),
    ];
    const agentOf = (conversation: number) =>
      log.since().find((event) => event.kind === "agent_set" && event.parent === conversation);
    expect(
      splits.map((split) =>
        "accepted" in split ? agentOf(split.accepted) !== undefined : "refused",
      ),
    ).toEqual([true, false, true]);
    expect(turns.fork(text, undefined, undefined, undefined, undefined, "broken")).toEqual({
      refused: "unusable_agent",
    });
  });
});

describe("createTurns, with cache markers", () => {
  function cached(takesMarkers: boolean) {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn([THOUGHTFUL, THOUGHTFUL, THOUGHTFUL, THOUGHTFUL]);
    const marking: Provider = takesMarkers ? { ...provider, cacheMarkers: true } : provider;
    const turns = createTurns({
      log,
      providers: only(marking),
      settings: SETTINGS,
      systemPrompt: (prompt) => ({
        prompt: prompt ?? "code",
        parts: [{ kind: "prompt", name: "code", file: "/p/s.md", text: "Be brief." }],
      }),
    });
    return { log, turns, asked };
  }

  test("asks for 5 minutes and records both markers, the second on the last item sent (ADR-0031)", async () => {
    const { log, turns, asked } = cached(true);
    await accepted(turns.submit("one", "client")).finished;

    expect(asked[0]?.request.cache).toBe("5m");
    const selected = log.since().find((event) => event.kind === "context_selected");
    const sent = selected?.kind === "context_selected" ? selected.sent : [];
    expect(selected).toMatchObject({ cache: { lifetime: "5m", after: ["system", sent.at(-1)] } });
  });

  test("keeps a lifetime set for a conversation from its next request on, and gives a split its origin's", async () => {
    const { log, turns, asked } = cached(true);
    await accepted(turns.submit("one", "client")).finished;
    expect(turns.setCache("1h")).toMatchObject({ accepted: expect.any(Number) });
    expect(turns.setCache("1h")).toEqual({ refused: "no_change" });
    expect(turns.setCache("1h", 999)).toEqual({ refused: "unknown_conversation" });
    await accepted(turns.submit("two", "client")).finished;
    const split = turns.fork(newestReplyBlock(log));
    if (!("accepted" in split)) throw new Error("expected the split");
    await accepted(turns.submit("three", "client", split.accepted)).finished;

    expect(asked.map(({ request }) => request.cache)).toEqual(["5m", "1h", "1h"]);
  });

  test("asks a provider that takes no markers for none, and records none", async () => {
    const { log, turns, asked } = cached(false);
    await accepted(turns.submit("one", "client")).finished;

    expect(asked[0]?.request.cache).toBeUndefined();
    expect(log.since().find((event) => event.kind === "context_selected")).not.toHaveProperty(
      "cache",
    );
  });
});

describe("createTurns, summaries", () => {
  const SUMMARY_REPLY: readonly StreamEvent[] = [
    { type: "message_start", id: "msg_s", model: "m", usage: { inputTokens: 80 } },
    { type: "block_start", index: 0, block: { type: "text", text: "" } },
    { type: "text_delta", index: 0, text: "The user said one; the model said Hi." },
    { type: "block_stop", index: 0 },
    { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 9 } },
    { type: "message_end" },
  ];
  /** Lets a summarizing call, which runs on its own, reach its end. */
  const settle = async () => {
    for (let tick = 0; tick < 20; tick++) await new Promise((done) => setTimeout(done, 0));
  };

  function summarized() {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn([
      THOUGHTFUL,
      THOUGHTFUL,
      SUMMARY_REPLY,
      THOUGHTFUL,
      THOUGHTFUL,
    ]);
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      summaryPrompt: () => "Summarize.",
    });
    return { log, turns, asked };
  }

  test("sends an accepted summary first in the next prompt's message, in place of its turns, and the turns again once undone (ADR-0032)", async () => {
    const { log, turns, asked } = summarized();
    const one = accepted(turns.submit("one", "client"));
    await one.finished;
    await accepted(turns.submit("two", "client")).finished;

    const asking = turns.summarize(one.accepted, one.accepted);
    if (!("accepted" in asking)) throw new Error("expected the summary to be asked for");
    await settle();
    // Told the prompt file, and the turn as text.
    expect(asked[2]?.request.system).toEqual(["Summarize."]);
    expect(said(asked[2]?.request)).toEqual([["User: one\n\nAssistant: Hi"]]);
    const proposed = log.since().find((event) => event.kind === "summary_proposed");
    if (proposed === undefined) throw new Error("expected a proposal");
    const taken = turns.acceptSummary(proposed.id, "They said one, and Hi.");
    if (!("accepted" in taken)) throw new Error("expected the summary to be accepted");

    await accepted(turns.submit("three", "client")).finished;
    expect(said(asked[3]?.request)).toEqual([["They said one, and Hi.", "two"], ["Hi"], ["three"]]);
    expect(log.since().findLast((event) => event.kind === "context_selected")).toMatchObject({
      omitted: expect.arrayContaining([{ id: one.accepted, reason: "summarized" }]),
    });

    expect(turns.undoSummary(taken.accepted)).toMatchObject({ accepted: expect.any(Number) });
    await accepted(turns.submit("four", "client")).finished;
    expect(said(asked[4]?.request)?.[0]).toEqual(["one"]);
  });

  test("will not summarize turns that hold a pinned item, nor a prompt it does not know", async () => {
    const { turns } = summarized();
    const one = accepted(turns.submit("one", "client"));
    await one.finished;
    expect(turns.pin(one.accepted, true)).toMatchObject({ accepted: expect.any(Number) });
    expect(turns.pin(one.accepted, true)).toEqual({ refused: "no_change" });
    expect(turns.summarize(one.accepted, one.accepted)).toEqual({ refused: "pinned" });
    expect(turns.summarize(999, 999)).toEqual({ refused: "unknown_item" });
    turns.pin(one.accepted, false);
    expect(turns.summarize(one.accepted, one.accepted)).toMatchObject({
      accepted: expect.any(Number),
    });
  });
});

describe("createTurns, with tools", () => {
  /** A reply that asks for each tool named, with the input given, and stops for them. */
  const asking = (...calls: ReadonlyArray<readonly [string, string]>): readonly StreamEvent[] => [
    { type: "message_start", id: "msg_t", model: "m", usage: {} },
    ...calls.flatMap(([name, input], index): StreamEvent[] => [
      {
        type: "block_start",
        index,
        block: { type: "tool_call", callId: `call_${index}`, name, input: "" },
      },
      { type: "tool_input_delta", index, text: input },
      { type: "block_stop", index },
    ]),
    { type: "message_delta", stop: "tool", stopReason: "tool_use", usage: {} },
    { type: "message_end" },
  ];

  /** A read-only tool whose check passes anything, and whose run does what it is given. */
  function fakeTool(name: string, run: Tool["run"]): Tool {
    return {
      name,
      description: `The ${name} tool`,
      inputSchema: { type: "object" },
      check: (input) => ({ ok: true, value: input }),
      readOnly: true,
      run,
    };
  }
  const clock = fakeTool("clock", async (input) => ({
    text: `noon ${JSON.stringify(input)}`,
    failed: false,
  }));

  function loop(
    scripts: ReadonlyArray<readonly StreamEvent[]>,
    tools: readonly Tool[],
    maxRounds?: number,
    secrets?: readonly Secret[] | (() => readonly Secret[]),
    canAsk?: boolean,
    rules?: readonly Rule[],
  ) {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn(scripts);
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      tools,
      ...(maxRounds === undefined ? {} : { maxRounds }),
      ...(secrets === undefined ? {} : { secrets }),
      ...(canAsk === undefined ? {} : { canAsk }),
      ...(rules === undefined ? {} : { rules }),
    });
    return { log, asked, turns };
  }

  /** Every event's kind and parent, from the first model call on. */
  const outline = (log: ReturnType<typeof createEventLog>) =>
    log
      .since()
      .filter(({ kind }) => kind !== "reply")
      .map(({ id, kind, parent }) => [id, kind, parent]);

  /** A reply of text alone, as a rationing model gives it. */
  const saying = (text: string): readonly StreamEvent[] => [
    { type: "message_start", id: "msg_r", model: "m", usage: { inputTokens: 50 } },
    { type: "block_start", index: 0, block: { type: "text", text: "" } },
    { type: "text_delta", index: 0, text },
    { type: "block_stop", index: 0 },
    { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 3 } },
    { type: "message_end" },
  ];

  function rationed(
    results: readonly string[],
    scripts: ReadonlyArray<readonly (StreamEvent | Error)[]>,
  ) {
    const log = createEventLog(() => 0);
    let read = 0;
    const reader = fakeTool("read_file", async () => ({
      text: results[read++] ?? "",
      failed: false,
    }));
    const { provider, asked } = standIn(scripts);
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      tools: [reader],
      rationPrompt: () => "Ration it.",
    });
    const started = turns.start();
    if (!("accepted" in started)) throw new Error("expected the start");
    return { log, turns, asked, conversation: started.accepted };
  }

  test("rations each long result of a turn that ended, by the model chosen, and sends the shorter text next (ADR-0032)", async () => {
    const long = "x".repeat(1500);
    const { log, turns, asked, conversation } = rationed(
      [long, "short"],
      [
        asking(["read_file", '{"path": "a"}'], ["read_file", '{"path": "b"}']),
        REPLY,
        saying("the gist"),
        REPLY,
      ],
    );
    expect(turns.setRationing(true, conversation)).toMatchObject({ accepted: expect.any(Number) });
    await accepted(turns.submit("Read a and b", "client", conversation)).finished;

    // One rationing call, for the long result alone, told the prompt file and the task, the call and the result.
    expect(asked).toHaveLength(3);
    expect(asked[2]?.request.system).toEqual(["Ration it."]);
    const told = (said(asked[2]?.request) ?? []).flat().join("");
    expect(told).toContain("The task:\nRead a and b");
    expect(told).toContain('The call: read_file {"path": "a"}');
    expect(told).toContain(`Its result:\n${long}`);
    const started = log.since().find((event) => event.kind === "ration_started");
    const edit = log.since().find((event) => event.kind === "context_item_edited");
    expect(log.since().find((event) => event.kind === "ration_finished")).toMatchObject({
      text: "the gist",
      applied: true,
      parent: started?.id,
    });
    expect(edit).toMatchObject({ text: "the gist", ration: started?.id, parent: conversation });

    await accepted(turns.submit("Go on", "client", conversation)).finished;
    const next = (said(asked[3]?.request) ?? []).flat();
    expect(next).toContain("the gist");
    expect(next).not.toContain(long);
  });

  test("rations nothing while the option is off, and refuses a provider or model it does not know", async () => {
    const { log, turns, asked, conversation } = rationed(
      ["x".repeat(1500)],
      [asking(["read_file", "{}"]), REPLY],
    );
    await accepted(turns.submit("Read", "client", conversation)).finished;
    expect(asked).toHaveLength(2);
    expect(log.since().some((event) => event.kind === "ration_started")).toBe(false);
    expect(turns.setRationing(true, conversation, "nope")).toEqual({ refused: "unknown_provider" });
    expect(turns.setRationing(true, conversation, "test", "nope")).toEqual({
      refused: "unknown_model",
    });
    expect(turns.setRationing(true, 999)).toEqual({ refused: "unknown_conversation" });
  });

  test("leaves a result whole when the rationing gives nothing shorter, or fails", async () => {
    const long = "y".repeat(1200);
    const { log, turns, conversation } = rationed(
      [long],
      [asking(["read_file", "{}"]), REPLY, saying(`${long} and more`)],
    );
    turns.setRationing(true, conversation);
    await accepted(turns.submit("Read", "client", conversation)).finished;
    expect(log.since().find((event) => event.kind === "ration_finished")).toMatchObject({
      applied: false,
    });
    expect(log.since().some((event) => event.kind === "context_item_edited")).toBe(false);

    const failing = rationed(
      [long],
      [asking(["read_file", "{}"]), REPLY, [new NetworkError("refused", undefined)]],
    );
    failing.turns.setRationing(true, failing.conversation);
    await accepted(failing.turns.submit("Read", "client", failing.conversation)).finished;
    expect(failing.log.since().find((event) => event.kind === "ration_failed")).toMatchObject({
      error: { name: "NetworkError" },
    });
  });

  test("offers an agent's memory tool only where there is a memory, and runs it there without asking, handed that memory's file", async () => {
    const log = createEventLog(() => 0);
    const handed: (string | undefined)[] = [];
    const remember: Tool = {
      ...fakeTool("remember", async (_input, _signal, context) => {
        handed.push(context.memory);
        return { text: "kept", failed: false };
      }),
      readOnly: false,
      memory: true,
    };
    const { provider, asked } = standIn([REPLY, asking(["remember", '{"note": "n"}']), REPLY]);
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      tools: [clock, remember],
      canAsk: true,
      systemPrompt: (prompt, agent) => ({
        prompt: prompt ?? "code",
        parts: [
          { kind: "prompt", name: prompt ?? "code", file: "/p/p.md", text: "Be brief." },
          ...(agent === undefined
            ? []
            : [{ kind: "memory" as const, name: "memory", file: "/m/reviewer.md", text: "" }]),
        ],
      }),
      agent: (name) => ({
        name,
        from: "yours",
        file: "/a/reviewer.json",
        description: "D",
        prompt: "p",
      }),
    });

    await accepted(turns.submit("plain", "client")).finished;
    const agent = turns.start(undefined, undefined, undefined, "reviewer");
    if (!("accepted" in agent)) throw new Error("expected the start to be taken");
    await accepted(turns.submit("as an agent", "client", agent.accepted)).finished;

    const offered = asked.map(({ request }) => request.tools?.map(({ name }) => name));
    expect(offered).toEqual([["clock"], ["clock", "remember"], ["clock", "remember"]]);
    expect(log.since().some(({ kind }) => kind === "permission_asked")).toBe(false);
    expect(handed).toEqual(["/m/reviewer.md"]);
  });

  test("runs what the reply asks for under its call, then asks again with the call and its result", async () => {
    const { log, asked, turns } = loop([asking(["clock", '{"zone": "UTC"}']), REPLY], [clock]);

    const end = await accepted(turns.submit("Time?", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(outline(log)).toEqual([
      [1, "conversation_started", undefined],
      [2, "prompt_submitted", 1],
      [3, "model_call_started", 2],
      [4, "context_selected", 3],
      [11, "reply_completed", 3],
      [12, "tool_run_started", 3],
      [13, "tool_run_finished", 12],
      [14, "model_call_started", 2],
      [15, "context_selected", 14],
      [22, "reply_completed", 14],
    ]);
    expect(log.since()[12]).toMatchObject({
      outcome: { kind: "done", text: 'noon {"zone":"UTC"}' },
    });
    expect(log.since()[14]).toMatchObject({ sent: [2, 6, 13] });
    const [first, second] = asked.map(({ request }) => request);
    expect(first?.tools).toEqual([
      { name: "clock", description: "The clock tool", inputSchema: { type: "object" } },
    ]);
    expect(second?.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "Time?" }] },
      {
        role: "assistant",
        blocks: [
          {
            type: "tool_call",
            callId: "call_0",
            name: "clock",
            input: '{"zone": "UTC"}',
            providerMetadata: undefined,
          },
        ],
      },
      {
        role: "tool",
        blocks: [
          { type: "tool_result", callId: "call_0", text: 'noon {"zone":"UTC"}', failed: false },
        ],
      },
    ]);
  });

  test("runs calls that stand together and only read side by side, starting them in the reply's order", async () => {
    const order: string[] = [];
    const slow = fakeTool("slow", async (input) => {
      order.push(`start ${JSON.stringify(input)}`);
      await Promise.resolve();
      order.push(`end ${JSON.stringify(input)}`);
      return { text: "ok", failed: false };
    });
    const { turns } = loop([asking(["slow", "1"], ["slow", "2"]), REPLY], [slow]);

    await accepted(turns.submit("Go", "client")).finished;

    expect(order).toEqual(["start 1", "start 2", "end 1", "end 2"]);
  });

  test("runs a call whose tool does not only read on its own, between the groups before and after it", async () => {
    const reader = fakeTool("reader", async () => ({ text: "read", failed: false }));
    const writer = {
      ...fakeTool("writer", async () => ({ text: "wrote", failed: false })),
      readOnly: false,
    };
    const { log, turns } = loop(
      [asking(["reader", "1"], ["writer", "2"], ["reader", "3"]), REPLY],
      [reader, writer],
    );

    await accepted(turns.submit("Go", "client")).finished;

    // With nobody to ask, the writer is asked about and denied at once, between the two reads.
    const runs = log
      .since()
      .filter(({ kind }) => kind.startsWith("tool_run_") || kind.startsWith("permission_"));
    expect(
      runs.map((event) => ("name" in event ? `${event.kind} ${event.name}` : event.kind)),
    ).toEqual([
      "tool_run_started reader",
      "tool_run_finished",
      "permission_asked writer",
      "permission_answered",
      "tool_run_skipped writer",
      "tool_run_started reader",
      "tool_run_finished",
    ]);
  });

  test("sends a round's results in the order of the calls, whichever run ended first", async () => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const late = fakeTool("late", async () => {
      await held;
      return { text: "late", failed: false };
    });
    const early = fakeTool("early", async () => {
      release();
      return { text: "early", failed: false };
    });
    const { log, asked, turns } = loop(
      [asking(["late", "{}"], ["early", "{}"]), REPLY],
      [late, early],
    );

    await accepted(turns.submit("Go", "client")).finished;

    const finished = log.since().filter(({ kind }) => kind === "tool_run_finished");
    expect(
      finished.map(
        (event) => "outcome" in event && event.outcome.kind === "done" && event.outcome.text,
      ),
    ).toEqual(["early", "late"]);
    expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
      { text: "late" },
      { text: "early" },
    ]);
  });

  test("masks the program's own secrets in a result before it is recorded, and says how many", async () => {
    const key = { name: "ANTHROPIC_API_KEY", value: "sk-ant-not-a-real-key" };
    const short = { name: "OPENAI_API_KEY", value: "none" };
    const leaky = fakeTool("cat", async () => ({
      text: `ANTHROPIC_API_KEY=${key.value}\nOPENAI_API_KEY=none\nagain ${key.value}`,
      failed: false,
    }));
    const { log, asked, turns } = loop([asking(["cat", "{}"]), REPLY], [leaky], undefined, [
      key,
      short,
    ]);

    await accepted(turns.submit("Show me", "client")).finished;

    const masked =
      "ANTHROPIC_API_KEY=[the value of ANTHROPIC_API_KEY]\nOPENAI_API_KEY=none\nagain [the value of ANTHROPIC_API_KEY]";
    expect(log.since().find(({ kind }) => kind === "tool_run_finished")).toMatchObject({
      outcome: { kind: "done", text: masked },
      masked: 2,
    });
    expect(JSON.stringify(log.since())).not.toContain(key.value);
    expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([{ text: masked }]);
  });

  test("asks for its providers and its round limit each time, so a save counts from the next call", async () => {
    const log = createEventLog(() => 0);
    const first = standIn([REPLY]);
    const second = standIn([asking(["clock", "{}"]), REPLY]);
    let providers: readonly { provider: Provider; model: string }[] = [];
    let maxRounds: number | undefined;
    const turns = createTurns({
      log,
      providers: () => providers,
      settings: SETTINGS,
      tools: [fakeTool("clock", async () => ({ text: "noon", failed: false }))],
      maxRounds: () => maxRounds,
    });
    expect(turns.submit("none yet", "client")).toEqual({ refused: "no_provider" });

    providers = only(first.provider);
    await accepted(turns.submit("one", "client")).finished;
    // The same provider built again, as a saved key builds it, and a limit of one round.
    providers = only(second.provider);
    maxRounds = 1;
    await accepted(turns.submit("two", "client")).finished;

    expect([first.asked.length, second.asked.length]).toEqual([1, 1]);
    expect(log.since().find(({ kind }) => kind === "tool_run_skipped")).toMatchObject({
      reason: "round_limit",
      rounds: 1,
    });
  });

  test("masks a secret given while the harness runs, from then on", async () => {
    const known: Secret[] = [];
    const key = { name: "OPENAI_API_KEY", value: "saved-from-the-page-0123" };
    const leaky = fakeTool("cat", async () => ({ text: `key ${key.value}`, failed: false }));
    const { log, turns } = loop(
      [asking(["cat", "{}"]), REPLY, asking(["cat", "{}"]), REPLY],
      [leaky],
      undefined,
      () => known,
    );
    await accepted(turns.submit("Before", "client")).finished;
    known.push(key);
    await accepted(turns.submit("After", "client")).finished;

    const runs = log.since().filter(({ kind }) => kind === "tool_run_finished");
    expect(runs).toMatchObject([
      { outcome: { text: `key ${key.value}` } },
      { outcome: { text: "key [the value of OPENAI_API_KEY]" }, masked: 1 },
    ]);
  });

  test("records a command's main argument with the program's own secrets masked", async () => {
    const key = { name: "ANTHROPIC_API_KEY", value: "sk-ant-not-a-real-key" };
    const shell: Tool = {
      ...fakeTool("shell", async () => ({ text: "ok", failed: false })),
      target: async (input) => ({ command: (input as { command: string }).command }),
    };
    const { log, turns } = loop(
      [
        asking(["shell", JSON.stringify({ command: `curl -H "x-api-key: ${key.value}" x` })]),
        REPLY,
      ],
      [shell],
      undefined,
      [key],
    );

    await accepted(turns.submit("Go", "client")).finished;

    expect(log.since().find(({ kind }) => kind === "call_target")).toMatchObject({
      name: "shell",
      target: { command: 'curl -H "x-api-key: [the value of ANTHROPIC_API_KEY]" x' },
    });
  });

  test("records no count when a result holds no secret", async () => {
    const key = { name: "ANTHROPIC_API_KEY", value: "sk-ant-not-a-real-key" };
    const { log, turns } = loop([asking(["clock", "{}"]), REPLY], [clock], undefined, [key]);

    await accepted(turns.submit("Time?", "client")).finished;

    expect(log.since().find(({ kind }) => kind === "tool_run_finished")).not.toHaveProperty(
      "masked",
    );
  });

  describe("asking first", () => {
    const wrote: unknown[] = [];
    const writer: Tool = {
      ...fakeTool("writer", async (input) => {
        wrote.push(input);
        return { text: "wrote", failed: false };
      }),
      readOnly: false,
    };
    /** The id of the newest `permission_asked`, once the turn has reached it. */
    async function waitingAsk(log: ReturnType<typeof createEventLog>): Promise<number> {
      for (;;) {
        const ask = log.since().findLast(({ kind }) => kind === "permission_asked");
        if (ask !== undefined) return ask.id;
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    }

    test("with nobody to ask, denies at once, says why, and goes on", async () => {
      const { log, asked, turns } = loop([asking(["writer", "{}"]), REPLY], [writer]);

      const end = await accepted(turns.submit("Write", "client")).finished;

      expect(end).toEqual({ completed: true });
      expect(wrote).toEqual([]);
      const ask = log.since().find(({ kind }) => kind === "permission_asked");
      expect(log.since().find(({ kind }) => kind === "permission_answered")).toMatchObject({
        parent: ask?.id,
        answer: "deny",
        by: "nobody",
      });
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
        {
          text: "Not run: this tool asks the user first, and nobody can answer in this run.",
          failed: true,
        },
      ]);
    });

    test("waits for Allow, then runs the call once", async () => {
      wrote.length = 0;
      const { log, turns } = loop(
        [asking(["writer", '{"n": 1}']), REPLY],
        [writer],
        undefined,
        undefined,
        true,
      );
      const finished = accepted(turns.submit("Write", "client")).finished;
      const ask = await waitingAsk(log);
      expect(wrote).toEqual([]);

      const answered = turns.allow(ask);
      await finished;

      expect(answered).toEqual({ accepted: ask + 1 });
      expect(wrote).toEqual([{ n: 1 }]);
      expect(
        log
          .since()
          .slice(ask - 1, ask + 2)
          .map(({ kind }) => kind),
      ).toEqual(["permission_asked", "permission_answered", "tool_run_started"]);
      expect(turns.allow(ask)).toEqual({ refused: "not_waiting" });
    });

    test("on Deny runs nothing, and the model reads the user's words", async () => {
      wrote.length = 0;
      const { log, asked, turns } = loop(
        [asking(["writer", "{}"]), REPLY],
        [writer],
        undefined,
        undefined,
        true,
      );
      const finished = accepted(turns.submit("Write", "client")).finished;
      const ask = await waitingAsk(log);

      turns.deny(ask, "Use git mv instead");
      await finished;

      expect(wrote).toEqual([]);
      expect(log.since().find(({ kind }) => kind === "tool_run_skipped")).toMatchObject({
        reason: "denied",
        said: "Use git mv instead",
      });
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
        {
          text: 'The user did not allow this to run. They said: "Use git mv instead"',
          failed: true,
        },
      ]);
    });

    test("a stop ends the wait, the call is not run, and a late answer is refused", async () => {
      wrote.length = 0;
      const { log, turns } = loop([asking(["writer", "{}"])], [writer], undefined, undefined, true);
      const finished = accepted(turns.submit("Write", "client")).finished;
      const ask = await waitingAsk(log);

      turns.cancel("client");
      const end = await finished;

      expect(end).toMatchObject({ completed: false });
      expect(wrote).toEqual([]);
      expect(log.since().find(({ kind }) => kind === "tool_run_skipped")).toMatchObject({
        reason: "stopped",
      });
      expect(log.since().some(({ kind }) => kind === "permission_answered")).toBe(false);
      expect(turns.deny(ask)).toEqual({ refused: "not_waiting" });
    });

    test("works out what the call would do first, and puts it on the ask, masked", async () => {
      const key = { name: "ANTHROPIC_API_KEY", value: "sk-ant-not-a-real-key" };
      const previewing: Tool = {
        ...writer,
        preview: async () => ({
          ok: true,
          preview: {
            summary: "Writes a.txt: a new file of 1 line.",
            change: { path: "a.txt", after: "h", diff: `+KEY=${key.value}` },
          },
        }),
      };
      const { log, turns } = loop(
        [asking(["writer", "{}"]), REPLY],
        [previewing],
        undefined,
        [key],
        true,
      );
      const finished = accepted(turns.submit("Write", "client")).finished;
      const ask = await waitingAsk(log);
      turns.deny(ask);
      await finished;

      expect(log.since().find(({ kind }) => kind === "permission_asked")).toMatchObject({
        preview: {
          summary: "Writes a.txt: a new file of 1 line.",
          change: { path: "a.txt", diff: "+KEY=[the value of ANTHROPIC_API_KEY]" },
        },
        masked: 1,
      });
    });

    test("does not ask when the preview says the call would fail, and the model reads why", async () => {
      wrote.length = 0;
      const refusing: Tool = {
        ...writer,
        preview: async () => ({
          ok: false,
          text: "a.txt changed since you last read it. Read it again before changing it.",
        }),
      };
      const { log, asked, turns } = loop(
        [asking(["writer", "{}"]), REPLY],
        [refusing],
        undefined,
        undefined,
        true,
      );

      await accepted(turns.submit("Write", "client")).finished;

      expect(wrote).toEqual([]);
      expect(log.since().some(({ kind }) => kind === "permission_asked")).toBe(false);
      expect(log.since().find(({ kind }) => kind === "tool_run_finished")).toMatchObject({
        outcome: { kind: "failed", reason: "tool_failed" },
      });
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
        {
          text: "a.txt changed since you last read it. Read it again before changing it.",
          failed: true,
        },
      ]);
    });

    test("does not ask about a call whose input does not fit, and refuses an answer to no ask", async () => {
      const strict: Tool = {
        ...writer,
        check: () => ({ ok: false, problems: ['"path" is missing'] }),
      };
      const { log, turns } = loop(
        [asking(["writer", "{}"]), REPLY],
        [strict],
        undefined,
        undefined,
        true,
      );

      await accepted(turns.submit("Write", "client")).finished;

      expect(log.since().some(({ kind }) => kind === "permission_asked")).toBe(false);
      expect(log.since().find(({ kind }) => kind === "tool_run_finished")).toMatchObject({
        outcome: { kind: "failed", reason: "input_refused" },
      });
      expect(turns.allow(999)).toEqual({ refused: "not_waiting" });
    });
  });

  describe("decided by rules", () => {
    const wrote: unknown[] = [];
    let previews = 0;
    /** A tool that changes a file: its path is its target, and its preview is counted. */
    const editor: Tool = {
      ...fakeTool("editor", async (input) => {
        wrote.push(input);
        return { text: "edited", failed: false };
      }),
      readOnly: false,
      argument: "path",
      target: async (input) => ({ path: (input as { path: string }).path }),
      preview: async () => {
        previews += 1;
        return { ok: true, preview: { summary: "Edits a file." } };
      },
    };
    const allowSrc: Rule = { id: "edit-src", effect: "allow", path: "src/**" };
    const noLock: Rule = {
      id: "no-lockfile",
      effect: "deny",
      path: "bun.lock",
      reason: "The lockfile changes only through bun install.",
    };
    /** Every permission event and run, with what names its maker. */
    const decisions = (log: ReturnType<typeof createEventLog>) =>
      log
        .since()
        .filter(({ kind }) => kind.startsWith("permission_") || kind.startsWith("tool_run_"))
        .map((event) => {
          const { id: _, time: __, parent: ___, ...rest } = event;
          return rest;
        });

    test("an allow rule runs the call without waiting, its answer after the ask and its preview", async () => {
      wrote.length = 0;
      const { log, turns } = loop(
        [asking(["editor", '{"path": "src/a.ts"}']), REPLY],
        [editor],
        undefined,
        undefined,
        true,
        [noLock, allowSrc],
      );

      const end = await accepted(turns.submit("Edit", "client")).finished;

      expect(end).toEqual({ completed: true });
      expect(wrote).toEqual([{ path: "src/a.ts" }]);
      expect(decisions(log)).toEqual([
        {
          kind: "permission_asked",
          item: 6,
          name: "editor",
          preview: { summary: "Edits a file." },
        },
        { kind: "permission_answered", answer: "allow", by: "rule", rule: "edit-src" },
        { kind: "tool_run_started", item: 6, name: "editor" },
        { kind: "tool_run_finished", outcome: { kind: "done", text: "edited" } },
      ]);
    });

    test("records the call's main argument under its model call, before anything is decided", async () => {
      const { log, turns } = loop(
        [asking(["editor", '{"path": "src/a.ts"}']), REPLY],
        [editor],
        undefined,
        undefined,
        true,
        [noLock, allowSrc],
      );

      await accepted(turns.submit("Edit", "client")).finished;

      const kinds = log.since().map(({ kind }) => kind);
      const targeted = log.since().find(({ kind }) => kind === "call_target");
      expect(targeted).toMatchObject({ item: 6, name: "editor", target: { path: "src/a.ts" } });
      expect(kinds.indexOf("call_target")).toBeLessThan(kinds.indexOf("permission_asked"));
      expect(targeted?.parent).toBe(
        log.since().find(({ kind }) => kind === "model_call_started")?.id,
      );
    });

    test("a deny rule ends the call before its preview, and the model reads the rule and its reason", async () => {
      wrote.length = 0;
      previews = 0;
      const { log, asked, turns } = loop(
        [asking(["editor", '{"path": "bun.lock"}']), REPLY],
        [editor],
        undefined,
        undefined,
        true,
        [allowSrc, { ...noLock, path: "*.lock" }, noLock],
      );

      await accepted(turns.submit("Edit", "client")).finished;

      expect(wrote).toEqual([]);
      expect(previews).toBe(0);
      const reason = "The lockfile changes only through bun install.";
      expect(decisions(log)).toEqual([
        { kind: "permission_asked", item: 6, name: "editor" },
        {
          kind: "permission_answered",
          answer: "deny",
          by: "rule",
          rule: "no-lockfile",
          text: reason,
        },
        {
          kind: "tool_run_skipped",
          item: 6,
          name: "editor",
          reason: "denied",
          rule: "no-lockfile",
          said: reason,
          rounds: 1,
        },
      ]);
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
        { text: `Denied by rule no-lockfile: ${reason}`, failed: true },
      ]);
    });

    test("a deny rule stops a call that only reads, and each run is told what its walk leaves out", async () => {
      const hidings: unknown[] = [];
      const reader: Tool = {
        ...fakeTool("reader", async (_, __, context) => {
          hidings.push(context.hiding);
          return { text: "read", failed: false };
        }),
        target: async (input) => ({ path: (input as { path: string }).path }),
      };
      const noSecrets: Rule = { id: "no-secrets", effect: "deny", path: "secrets" };
      const { log, asked, turns } = loop(
        [asking(["reader", '{"path": "secrets/key"}'], ["reader", '{"path": "a.txt"}']), REPLY],
        [reader],
        undefined,
        undefined,
        false,
        [noSecrets, { id: "reads", effect: "allow", tool: "reader" }],
      );

      await accepted(turns.submit("Read", "client")).finished;

      expect(hidings).toEqual([[{ rule: "no-secrets", path: "secrets" }]]);
      expect(log.since().find(({ kind }) => kind === "permission_answered")).toMatchObject({
        answer: "deny",
        by: "rule",
        rule: "no-secrets",
      });
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
        { text: "Denied by rule no-secrets.", failed: true },
        { text: "read", failed: false },
      ]);
    });

    test("calls that read side by side start in the reply's order, however long their targets take", async () => {
      const reader: Tool = {
        ...fakeTool("reader", async () => ({ text: "read", failed: false })),
        target: async (input) => {
          const { path } = input as { path: string };
          if (path === "slow") await new Promise((resolve) => setTimeout(resolve, 5));
          return { path };
        },
      };
      const { log, turns } = loop(
        [asking(["reader", '{"path": "slow"}'], ["reader", '{"path": "quick"}']), REPLY],
        [reader],
        undefined,
        undefined,
        false,
        [],
      );

      await accepted(turns.submit("Read", "client")).finished;

      const starts = log.since().filter(({ kind }) => kind === "tool_run_started");
      expect(starts.map((start) => (start.kind === "tool_run_started" ? start.item : 0))).toEqual([
        6, 9,
      ]);
    });

    /** The id of the open `permission_asked` that follows `after`, once the turn has reached it. */
    async function askAfter(log: ReturnType<typeof createEventLog>, after = 0): Promise<number> {
      for (;;) {
        const ask = log.since().find(({ id, kind }) => kind === "permission_asked" && id > after);
        if (ask !== undefined) return ask.id;
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    }

    test("Always allow runs the call, and its rule for the folder decides the next without asking", async () => {
      wrote.length = 0;
      const { log, turns } = loop(
        [
          asking(["editor", '{"path": "src/core/a.ts"}']),
          asking(["editor", '{"path": "src/core/deep/b.ts"}']),
          REPLY,
        ],
        [editor],
        undefined,
        undefined,
        true,
        [{ id: "run-1", effect: "deny", tool: "clock" }],
      );
      const finished = accepted(turns.submit("Edit twice", "client")).finished;
      const ask = await askAfter(log);

      expect(turns.alwaysAllow(ask)).toEqual({ accepted: ask + 1 });
      await finished;

      expect(wrote).toEqual([{ path: "src/core/a.ts" }, { path: "src/core/deep/b.ts" }]);
      expect(log.since().filter(({ kind }) => kind === "permission_answered")).toMatchObject([
        { parent: ask, answer: "allow", by: "client", always: true },
        { answer: "allow", by: "rule", rule: "run-2" },
      ]);
      // The file's rules took run-1, so the first made is run-2.
      expect(log.since().find(({ kind }) => kind === "rule_added")).toMatchObject({
        parent: ask + 1,
        rule: { id: "run-2", effect: "allow", tool: "editor", path: "src/core/**" },
      });
      expect(turns.alwaysAllow(ask)).toEqual({ refused: "not_waiting" });
    });

    test("a rule for a command takes the words named, and a refusal leaves the wait open", async () => {
      const ran: unknown[] = [];
      const runner: Tool = {
        ...fakeTool("runner", async (input) => {
          ran.push(input);
          return { text: "ran", failed: false };
        }),
        readOnly: false,
        argument: "command",
        target: async (input) => ({ command: (input as { command: string }).command }),
      };
      const { log, turns } = loop(
        [
          asking(["runner", '{"command": "bun test src/core"}']),
          asking(["runner", '{"command": "bun test src/tools"}']),
          REPLY,
        ],
        [runner],
        undefined,
        undefined,
        true,
      );
      const finished = accepted(turns.submit("Test", "client")).finished;
      const ask = await askAfter(log);

      expect(turns.alwaysAllow(ask)).toEqual({ refused: "needs_words" });
      expect(turns.alwaysAllow(ask, "bun run")).toEqual({ refused: "not_its_words" });
      expect(ran).toEqual([]);
      expect(turns.alwaysAllow(ask, "bun test")).toMatchObject({ accepted: ask + 1 });
      await finished;

      expect(ran).toEqual([{ command: "bun test src/core" }, { command: "bun test src/tools" }]);
      expect(log.since().find(({ kind }) => kind === "rule_added")).toMatchObject({
        rule: { id: "run-1", effect: "allow", tool: "runner", command: "bun test" },
      });
    });

    test("a rule whose path is not a glob refuses the turns at once", () => {
      expect(() =>
        loop([], [editor], undefined, undefined, true, [{ id: "bad", effect: "deny", path: "{a" }]),
      ).toThrow(SyntaxError);
    });
  });

  test("tells each run what its conversation last saw of a file, and a split starts knowing nothing", async () => {
    const told: (string | undefined)[] = [];
    const reader = fakeTool("reader", async () => ({
      text: "read",
      failed: false,
      seen: { path: "src/a.ts", sha256: "hash-1" },
    }));
    const checker = fakeTool("checker", async (_input, _signal, context) => {
      told.push(context.seen("src/a.ts"));
      return { text: "checked", failed: false };
    });
    const { log, turns } = loop(
      [
        asking(["checker", "{}"]),
        REPLY,
        asking(["reader", "{}"]),
        REPLY,
        asking(["checker", "{}"]),
        REPLY,
        asking(["checker", "{}"]),
        REPLY,
      ],
      [reader, checker],
    );

    await accepted(turns.submit("Check", "client")).finished;
    await accepted(turns.submit("Read", "client")).finished;
    await accepted(turns.submit("Check again", "client")).finished;
    const prompt = log.since().findLast(({ kind }) => kind === "prompt_submitted");
    const split = turns.fork(prompt?.id ?? 0);
    if (!("accepted" in split)) throw new Error("The split was refused");
    await accepted(turns.submit("Check in the split", "client", split.accepted)).finished;

    expect(told).toEqual([undefined, "hash-1", undefined]);
  });

  test("records what a run saw and changed, the diff masked like the text", async () => {
    const key = { name: "ANTHROPIC_API_KEY", value: "sk-ant-not-a-real-key" };
    const writer = fakeTool("writer", async () => ({
      text: "wrote",
      failed: false,
      seen: { path: "a.txt", sha256: "after" },
      change: { path: "a.txt", before: "before", after: "after", diff: `+KEY=${key.value}` },
    }));
    const { log, turns } = loop([asking(["writer", "{}"]), REPLY], [writer], undefined, [key]);

    await accepted(turns.submit("Write", "client")).finished;

    expect(log.since().find(({ kind }) => kind === "tool_run_finished")).toMatchObject({
      seen: { path: "a.txt", sha256: "after" },
      change: { path: "a.txt", diff: "+KEY=[the value of ANTHROPIC_API_KEY]" },
      masked: 1,
    });
  });

  describe("output as it arrives", () => {
    const key = { name: "ANTHROPIC_API_KEY", value: "sk-ant-not-a-real-key" };

    function recorded() {
      const log = createEventLog(() => 0);
      const run = log.append({ kind: "tool_run_started", item: 1, name: "run_command" });
      const live = liveOutput(log, run.id, maskable([key]));
      const output = () =>
        log
          .since()
          .filter((event) => event.kind === "tool_run_output")
          .map((event) => ("text" in event ? event.text : ""));
      return { log, live, output };
    }

    test("is recorded a line at a time, by stream, and what is left at the end", () => {
      const { live, output } = recorded();

      live.write("one\ntw", "stdout");
      live.write("o\nthr", "stdout");
      live.write("err\n", "stderr");
      live.flush();

      expect(output()).toEqual(["one\n", "two\n", "err\n", "thr"]);
    });

    test("masks a secret that arrives cut in two pieces", () => {
      const { log, live, output } = recorded();

      live.write("KEY=sk-ant-not-a-", "stdout");
      live.write("real-key\n", "stdout");

      expect(output()).toEqual(["KEY=[the value of ANTHROPIC_API_KEY]\n"]);
      expect(log.since().at(-1)).toMatchObject({ masked: 1 });
    });

    test("masks a secret in a line with no end, whichever way the line is cut", () => {
      for (const before of [OUTPUT_LINE_CHARS - 520, OUTPUT_LINE_CHARS - 500, OUTPUT_LINE_CHARS]) {
        const { live, output } = recorded();

        live.write(`${"x".repeat(before)}${key.value}${"y".repeat(OUTPUT_LINE_CHARS)}`, "stdout");
        live.flush();

        expect(output().join("")).not.toContain("sk-ant");
        expect(output().join("")).toContain("[the value of ANTHROPIC_API_KEY]");
      }
    });

    test("stops being recorded live past its cap, and says so once", () => {
      const { live, output, log } = recorded();
      const line = `${"z".repeat(999)}\n`;

      for (let n = 0; n < LIVE_OUTPUT_CHARS / 1000 + 5; n += 1) live.write(line, "stdout");

      expect(output()).toHaveLength(LIVE_OUTPUT_CHARS / 1000 + 1);
      expect(log.since().at(-1)).toMatchObject({ kind: "tool_run_output", text: "", capped: true });
    });
  });

  test("answers a call for a tool it does not have with a failure, which goes back to the model", async () => {
    const { log, asked, turns } = loop([asking(["clocks", "{}"]), REPLY], [clock]);

    await accepted(turns.submit("Time?", "client")).finished;

    expect(log.since().find(({ kind }) => kind === "tool_run_finished")).toMatchObject({
      outcome: { kind: "failed", reason: "no_such_tool" },
    });
    expect(asked[1]?.request.messages[2]?.blocks).toEqual([
      {
        type: "tool_result",
        callId: "call_0",
        text: 'There is no tool named "clocks". The tools are: clock.',
        failed: true,
      },
    ]);
  });

  test("stops a running tool, ends the turn as cancelled, and sends what became of it with the next prompt", async () => {
    let started = (): void => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const timer = fakeTool("timer", (_input, signal) => {
      started();
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const { log, asked, turns } = loop([asking(["timer", '{"seconds": 30}']), REPLY], [timer]);

    const submission = accepted(turns.submit("Wait.", "client"));
    await running;
    const cancel = turns.cancel("client");
    const end = await submission.finished;

    expect(cancel).toEqual({ accepted: [13] });
    expect(end).toEqual({ completed: false, cancelled: 13 });
    expect(log.since().at(-1)).toMatchObject({
      kind: "tool_run_finished",
      outcome: { kind: "cancelled" },
    });
    expect(asked).toHaveLength(1);

    await accepted(turns.submit("Never mind.", "client")).finished;
    expect(said(asked[1]?.request)).toEqual([
      ["Wait."],
      ['{"seconds": 30}'],
      ["The run was stopped before it finished."],
      ["Never mind."],
    ]);
  });

  test("runs none of the reply's other calls once the turn is stopped, and says so for each", async () => {
    const turnsRef: { current?: ReturnType<typeof createTurns> } = {};
    const stopping = fakeTool("stop", async () => {
      turnsRef.current?.cancel("client");
      return { text: "finished anyway", failed: false };
    });
    // A tool that does not only read runs in a group of its own, after the stop.
    const writer = {
      ...fakeTool("clock", async () => ({ text: "never", failed: false })),
      readOnly: false,
    };
    const { log, turns } = loop([asking(["stop", "{}"], ["clock", "{}"])], [stopping, writer]);
    turnsRef.current = turns;

    const end = await accepted(turns.submit("Go", "client")).finished;

    expect(end).toMatchObject({ completed: false });
    const runs = log.since().filter(({ kind }) => kind.startsWith("tool_run_"));
    expect(runs.map((event) => event.kind)).toEqual([
      "tool_run_started",
      "tool_run_finished",
      "tool_run_skipped",
    ]);
    expect(runs[1]).toMatchObject({ outcome: { kind: "done", text: "finished anyway" } });
    expect(runs[2]).toMatchObject({ item: 9, name: "clock", reason: "stopped", rounds: 1 });
  });

  test("stops at the limit of rounds: the last reply's calls are not run, and the prompt says so", async () => {
    const { log, asked, turns } = loop(
      [asking(["clock", "{}"]), asking(["clock", "{}"])],
      [clock],
      2,
    );

    const end = await accepted(turns.submit("Time?", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(asked).toHaveLength(2);
    expect(log.since().slice(-2)).toMatchObject([
      { kind: "tool_run_skipped", parent: 14, reason: "round_limit", rounds: 2 },
      { kind: "round_limit_reached", parent: 2, rounds: 2 },
    ]);
  });

  test("with no limit set, goes on past ten rounds until a reply asks for nothing more (ADR-0043)", async () => {
    const rounds = 25;
    const { log, asked, turns } = loop(
      [...Array.from({ length: rounds }, () => asking(["clock", "{}"])), REPLY],
      [clock],
    );

    const end = await accepted(turns.submit("Time?", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(asked).toHaveLength(rounds + 1);
    const kinds = log.since().map(({ kind }) => kind);
    expect(kinds.filter((kind) => kind === "tool_run_finished")).toHaveLength(rounds);
    expect(kinds).not.toContain("tool_run_skipped");
    expect(kinds).not.toContain("round_limit_reached");
  });

  describe("the output limit (ADR-0043)", () => {
    /** A reply its output limit cut off, after some text and in the middle of a call. */
    const CUT: readonly StreamEvent[] = [
      { type: "message_start", id: "msg_c", model: "m", usage: {} },
      { type: "block_start", index: 0, block: { type: "text", text: "" } },
      { type: "text_delta", index: 0, text: "Writing it" },
      { type: "block_stop", index: 0 },
      {
        type: "block_start",
        index: 1,
        block: { type: "tool_call", callId: "call_cut", name: "clock", input: "" },
      },
      { type: "tool_input_delta", index: 1, text: '{"zo' },
      { type: "block_stop", index: 1 },
      { type: "message_delta", stop: "length", stopReason: "max_tokens", usage: {} },
      { type: "message_end" },
    ];

    function cutting(scripts: ReadonlyArray<readonly StreamEvent[]>, prompt?: string) {
      const log = createEventLog(() => 0);
      const { provider, asked } = standIn(scripts);
      const turns = createTurns({
        log,
        providers: only(provider),
        settings: SETTINGS,
        tools: [clock],
        ...(prompt === undefined ? {} : { outputLimitPrompt: () => prompt }),
      });
      return { log, asked, turns };
    }

    test("asks for the model's listed output limit, and for the setting where the list gives none", async () => {
      const { log, asked, turns } = cutting([REPLY, REPLY]);
      await accepted(turns.submit("one", "client")).finished;
      log.append({
        kind: "models_listed",
        provider: "test",
        models: [{ id: "m", outputLimit: 500 }],
      });
      await accepted(turns.submit("two", "client")).finished;

      expect(asked.map(({ request }) => request.maxTokens)).toEqual([100, 500]);
      const calls = log.since().filter((event) => event.kind === "model_call_started");
      expect(calls.map((call) => call.maxTokens)).toEqual([100, 500]);
    });

    test("reads a list again before each request where windows change, and asks by what it listed (ADR-0044)", async () => {
      const log = createEventLog(() => 0);
      const { provider: fixed, asked } = standIn([REPLY, REPLY]);
      const provider: Provider = { ...fixed, windowsChange: true };
      const reads: { provider: string; under: number }[] = [];
      const turns = createTurns({
        log,
        providers: only(provider),
        settings: SETTINGS,
        rereadModels: async ({ name }, under) => {
          reads.push({ provider: name, under });
          const models = [{ id: "m", outputLimit: 200 + reads.length }];
          log.append({ kind: "models_listed", provider: name, models });
        },
      });

      await accepted(turns.submit("one", "client")).finished;
      await accepted(turns.submit("two", "client")).finished;

      const prompts = log.since().filter((event) => event.kind === "prompt_submitted");
      expect(reads).toEqual(prompts.map(({ id }) => ({ provider: "test", under: id })));
      expect(asked.map(({ request }) => request.maxTokens)).toEqual([201, 202]);
    });

    test("leaves the list alone where windows are fixed", async () => {
      const log = createEventLog(() => 0);
      const { provider } = standIn([REPLY]);
      let reads = 0;
      const turns = createTurns({
        log,
        providers: only(provider),
        settings: SETTINGS,
        rereadModels: async () => {
          reads += 1;
        },
      });

      await accepted(turns.submit("one", "client")).finished;

      expect(reads).toBe(0);
    });

    test("tells a cut reply so from the prompt file, runs none of its calls, and goes on", async () => {
      const { log, asked, turns } = cutting([CUT, REPLY], "Go on.");

      const end = await accepted(turns.submit("Write it", "client")).finished;

      expect(end).toEqual({ completed: true });
      expect(asked).toHaveLength(2);
      const kinds = log.since().map(({ kind }) => kind);
      expect(kinds).not.toContain("tool_run_started");
      const firstCall = log.since().find((event) => event.kind === "model_call_started")?.id;
      expect(log.since().find((event) => event.kind === "harness_message_sent")).toMatchObject({
        parent: firstCall,
        prompt: "output-limit",
        text: "Go on.",
        reason: "output_limit",
        count: 1,
      });
      // The cut call has no result, so it is left out; the harness's message comes after the reply's text.
      expect(said(asked[1]?.request)).toEqual([["Write it"], ["Writing it"], ["Go on."]]);
    });

    test("tells a turn's cut replies so at most three times, then ends the turn", async () => {
      const { log, asked, turns } = cutting([CUT, CUT, CUT, CUT, REPLY], "Go on.");

      const end = await accepted(turns.submit("Write it", "client")).finished;

      expect(end).toEqual({ completed: true });
      expect(asked).toHaveLength(4);
      const sent = log.since().filter((event) => event.kind === "harness_message_sent");
      expect(sent.map((event) => event.count)).toEqual([1, 2, 3]);
    });

    test("ends the turn as before when the prompt file gives no text", async () => {
      const { log, asked, turns } = cutting([CUT, REPLY], "  \n");

      await accepted(turns.submit("Write it", "client")).finished;

      expect(asked).toHaveLength(1);
      expect(log.since().map(({ kind }) => kind)).not.toContain("harness_message_sent");
    });
  });

  test("goes on when the next prompt comes, its request holding the call that was not run and why", async () => {
    const { asked, turns } = loop([asking(["clock", "{}"]), REPLY], [clock], 1);

    await accepted(turns.submit("Time?", "client")).finished;
    await accepted(turns.submit("Again.", "client")).finished;

    expect(said(asked[1]?.request)).toEqual([
      ["Time?"],
      ["{}"],
      ["Not run: this prompt reached its limit of 1 rounds."],
      ["Again."],
    ]);
  });

  describe("asking the user (ADR-0038)", () => {
    const question: Question = {
      question: "Which?",
      options: [{ label: "A" }, { label: "B" }],
      multiple: false,
    };
    /** Puts the questions it is given to the user, and gives back what came of it. */
    const askUser = fakeTool("ask_user", async (input, _signal, { ask }) => {
      if (ask === undefined) return { text: "nothing can ask", failed: true };
      const answered = await ask((input as { readonly questions: Question[] }).questions);
      return { text: JSON.stringify(answered), failed: false };
    });
    const asks = (count = 1) =>
      JSON.stringify({ questions: Array.from({ length: count }, () => question) });
    const kinds = (log: ReturnType<typeof createEventLog>, kind: string) =>
      log.since().filter((event) => event.kind === kind);

    /** The id of the newest `question_asked` after `after`, once the turn has put it. */
    async function waitingQuestion(log: ReturnType<typeof createEventLog>, after = 0) {
      for (;;) {
        const put = log.since().findLast(({ id, kind }) => kind === "question_asked" && id > after);
        if (put !== undefined) return put.id;
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    }

    test("puts the questions under the run, waits, records the answers under them, and the run goes on", async () => {
      const { log, asked, turns } = loop(
        [asking(["ask_user", asks()]), REPLY],
        [askUser],
        undefined,
        undefined,
        true,
      );
      const finished = accepted(turns.submit("Choose", "client")).finished;
      const put = await waitingQuestion(log);

      expect(log.since()[put - 2]).toMatchObject({ id: put - 1, kind: "tool_run_started" });
      expect(log.since()[put - 1]).toMatchObject({ questions: [question], parent: put - 1 });
      const answered = turns.answer(put, [{ chosen: ["B"] }]);
      await finished;

      expect(answered).toEqual({ accepted: put + 1 });
      expect(log.since()[put]).toMatchObject({
        kind: "question_answered",
        by: "client",
        answers: [{ chosen: ["B"] }],
        parent: put,
      });
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([
        { text: '{"by":"client","answers":[{"chosen":["B"]}]}', failed: false },
      ]);
      expect(turns.answer(put, [{ chosen: ["B"] }])).toEqual({ refused: "not_waiting" });
    });

    test("refuses answers that do not fit, records nothing for them, and leaves the questions open", async () => {
      const { log, turns } = loop(
        [asking(["ask_user", asks()]), REPLY],
        [askUser],
        undefined,
        undefined,
        true,
      );
      const finished = accepted(turns.submit("Choose", "client")).finished;
      const put = await waitingQuestion(log);

      expect(turns.answer(put, [])).toEqual({ refused: "wrong_count" });
      expect(turns.answer(put, [{ chosen: ["C"] }])).toEqual({ refused: "unknown_option" });
      expect(turns.answer(put, [{ chosen: ["A"], text: "or B" }])).toEqual({ refused: "one_only" });
      expect(turns.answer(999, [{ chosen: ["A"] }])).toEqual({ refused: "not_waiting" });
      expect(kinds(log, "question_answered")).toEqual([]);
      expect(turns.answer(put, [{ chosen: [], text: "Neither" }])).toEqual({ accepted: put + 1 });
      await finished;
    });

    test("with nobody to ask, records the questions and that nobody answered, at once", async () => {
      const { log, asked, turns } = loop([asking(["ask_user", asks()]), REPLY], [askUser]);

      await accepted(turns.submit("Choose", "client")).finished;

      const put = kinds(log, "question_asked")[0]?.id ?? 0;
      expect(kinds(log, "question_answered")).toEqual([
        {
          id: put + 1,
          time: 0,
          kind: "question_answered",
          by: "nobody",
          parent: put,
        },
      ]);
      expect(asked[1]?.request.messages[2]?.blocks).toMatchObject([{ text: '{"by":"nobody"}' }]);
    });

    test("a stop ends the wait with no answer, the run ends cancelled, and a late answer is refused", async () => {
      const { log, turns } = loop(
        [asking(["ask_user", asks()])],
        [askUser],
        undefined,
        undefined,
        true,
      );
      const finished = accepted(turns.submit("Choose", "client")).finished;
      const put = await waitingQuestion(log);

      turns.cancel("client");
      const end = await finished;

      expect(end).toMatchObject({ completed: false });
      expect(kinds(log, "tool_run_finished")).toMatchObject([{ outcome: { kind: "cancelled" } }]);
      expect(kinds(log, "question_answered")).toEqual([]);
      expect(turns.answer(put, [{ chosen: ["A"] }])).toEqual({ refused: "not_waiting" });
    });

    test("puts a second call's questions once the first call's are answered, and none after a stop", async () => {
      const twice = asking(["ask_user", asks()], ["ask_user", asks(2)]);
      const answering = loop([twice, REPLY], [askUser], undefined, undefined, true);
      const finished = accepted(answering.turns.submit("Choose", "client")).finished;
      const first = await waitingQuestion(answering.log);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(kinds(answering.log, "question_asked")).toHaveLength(1);

      answering.turns.answer(first, [{ chosen: ["A"] }]);
      const second = await waitingQuestion(answering.log, first);
      expect(answering.turns.answer(second, [{ chosen: ["B"] }, { chosen: ["A"] }])).toMatchObject({
        accepted: expect.any(Number),
      });
      await finished;
      expect(kinds(answering.log, "question_answered").map(({ parent }) => parent)).toEqual([
        first,
        second,
      ]);
      const [one, two] = kinds(answering.log, "tool_run_started").map(({ id }) => id);
      expect(kinds(answering.log, "question_asked").map(({ parent }) => parent)).toEqual([
        one,
        two,
      ]);

      const stopping = loop([twice], [askUser], undefined, undefined, true);
      const ended = accepted(stopping.turns.submit("Choose", "client")).finished;
      await waitingQuestion(stopping.log);
      stopping.turns.cancel("client");
      await ended;
      expect(kinds(stopping.log, "question_asked")).toHaveLength(1);
      expect(kinds(stopping.log, "tool_run_finished")).toMatchObject([
        { outcome: { kind: "cancelled" } },
        { outcome: { kind: "cancelled" } },
      ]);
    });
  });

  describe("a suggested next prompt (ADR-0055)", () => {
    const suggesting = saying("Done.\n\n<next-prompt>Run it</next-prompt>");

    test("records what the reply that ended a turn suggests, under its call, after its outcome", async () => {
      const { log, asked, turns } = setup([suggesting, suggesting]);

      await accepted(turns.submit("Do it", "client")).finished;

      const events = log.since();
      const completed = events.findIndex(({ kind }) => kind === "reply_completed");
      expect(events[completed + 1]).toMatchObject({
        kind: "prompt_suggested",
        text: "Run it",
        parent: events[completed]?.parent,
      });
      // The reply stays in the history as written, so the next request sends the tag back.
      await accepted(turns.submit("Again", "client")).finished;
      expect(said(asked[1]?.request)?.flat()).toContain(
        "Done.\n\n<next-prompt>Run it</next-prompt>",
      );
    });

    test("records nothing for a reply without the tag", async () => {
      const { log, turns } = setup([REPLY]);
      await accepted(turns.submit("Do it", "client")).finished;
      expect(log.since().map(({ kind }) => kind)).not.toContain("prompt_suggested");
    });
  });

  describe("a session's title (ADR-0059)", () => {
    const CODE = { kind: "prompt", name: "code", file: "/code.md", text: "Be brief." } as const;
    const ASKING = { file: "/session-title.md", text: "Title it." };
    function titled(scripts: ReadonlyArray<readonly StreamEvent[]>) {
      const log = createEventLog(() => 0);
      const { provider, asked } = standIn(scripts);
      const turns = createTurns({
        log,
        providers: only(provider),
        settings: SETTINGS,
        systemPrompt: (prompt) => ({ prompt: prompt ?? "code", parts: [CODE] }),
        titlePrompt: () => ASKING,
      });
      return { log, asked, turns };
    }
    const systemsOf = (log: ReturnType<typeof createEventLog>) =>
      log.since().flatMap((event) => (event.kind === "system_prompt_set" ? [event.parts] : []));

    test("asks a new session's first agent, after its own prompt, and no agent started once a prompt was sent", async () => {
      const { log, turns } = titled([REPLY]);
      await accepted(turns.submit("Do it", "client")).finished;
      if (!("accepted" in turns.start())) throw new Error("expected the start");

      expect(systemsOf(log)).toEqual([
        [CODE, { kind: "prompt", name: "session-title", ...ASKING }],
        [CODE],
      ]);
    });

    test("asks every agent started before the session's first prompt", () => {
      const { log, turns } = titled([]);
      turns.start();
      turns.start();
      expect(systemsOf(log).map((parts) => parts.length)).toEqual([2, 2]);
    });

    test("records the title once, under the call, before the suggestion, and keeps the reply as written", async () => {
      const first = "Done.\n<session-title>Fix It</session-title>\n<next-prompt>Go</next-prompt>";
      const { log, asked, turns } = titled([
        saying(first),
        saying("Again.\n<session-title>Other</session-title>"),
      ]);

      await accepted(turns.submit("Do it", "client")).finished;
      await accepted(turns.submit("And more", "client")).finished;

      const events = log.since();
      const completed = events.findIndex(({ kind }) => kind === "reply_completed");
      expect(events.slice(completed + 1, completed + 3)).toMatchObject([
        { kind: "session_titled", title: "Fix It", parent: events[completed]?.parent },
        { kind: "prompt_suggested", text: "Go", parent: events[completed]?.parent },
      ]);
      expect(events.filter(({ kind }) => kind === "session_titled")).toHaveLength(1);
      expect(said(asked[1]?.request)?.flat()).toContain(first);
    });

    test("records no title for a reply without the tag", async () => {
      const { log, turns } = titled([REPLY]);
      await accepted(turns.submit("Do it", "client")).finished;
      expect(log.since().map(({ kind }) => kind)).not.toContain("session_titled");
    });
  });

  describe("with subagents (ADR-0039)", () => {
    /** Starts a subagent on the task it is given, and gives back what came of it, as JSON. */
    const delegating: Tool = {
      ...fakeTool("delegate", async (input, _signal, { delegate }) => {
        if (delegate === undefined) return { text: "nothing can delegate", failed: true };
        const { task, profile } = input as { readonly task: string; readonly profile?: string };
        return { text: JSON.stringify(await delegate(task, profile)), failed: false };
      }),
      delegates: true,
    };
    /** Speaks to the subagent it is given again, and gives back what came of it, as JSON. */
    const messaging: Tool = {
      ...fakeTool("message_subagent", async (input, _signal, { message }) => {
        if (message === undefined) return { text: "nothing can message", failed: true };
        const { subagent, text } = input as { readonly subagent: number; readonly text: string };
        return { text: JSON.stringify(await message(subagent, text)), failed: false };
      }),
      delegates: true,
    };
    const task = (text: string, profile?: string) =>
      JSON.stringify({ task: text, ...(profile === undefined ? {} : { profile }) });
    const reader = {
      name: "reader",
      from: "yours" as const,
      file: "/a/reader.json",
      description: "Reads.",
      prompt: "reader-prompt",
    };
    /** A profile that always allows its own writing tool (ADR-0046), and that tool, which asks first. */
    const writer: Agent = { ...reader, name: "writer", rules: { write: "allow" } };
    /** A profile that never lets its tool write. */
    const careful: Agent = { ...reader, name: "careful", rules: { write: "deny" } };
    const writing: Tool = {
      ...fakeTool("write", async () => ({ text: "wrote", failed: false })),
      readOnly: false,
    };

    /**
     * Turns whose provider answers a subagent's task (a first prompt that
     * begins "Task:") once `held` settles, or throws when it is stopped; a
     * task "Task: nest" asks for `delegate` itself; the boss's prompt asks for
     * the calls given; anything after results gets `REPLY`.
     */
    function boss(
      calls: ReadonlyArray<readonly [string, string]>,
      held: Promise<void> = Promise.resolve(),
      more: readonly Tool[] = [],
      titled = false,
    ) {
      const asked: ModelRequest[] = [];
      const provider: Provider = {
        name: "test",
        settings: {},
        reasoning: "while_unchanged",
        async *stream(request, options) {
          asked.push(request);
          const textOf = (at: number) => {
            const block = request.messages.at(at)?.blocks[0];
            return block?.type === "text" ? block.text : "";
          };
          const said = textOf(0);
          const latest = textOf(-1);
          const last = request.messages.at(-1);
          if (last?.role === "tool") return yield* REPLY;
          if (latest === "Hold") {
            await stopped(options?.signal);
            throw options?.signal?.reason;
          }
          if (said === "Task: nest") return yield* asking(["delegate", task("Task: deeper")]);
          if (said === "Task: write") return yield* asking(["write", "{}"]);
          if (said === "Task: suggest") {
            return yield* saying("Done.\n\n<next-prompt>Ask again</next-prompt>");
          }
          if (said === "Task: title") {
            return yield* saying("Done.\n\n<session-title>Sub Title</session-title>");
          }
          if (said.startsWith("Task:")) {
            await Promise.race([held, stopped(options?.signal)]);
            options?.signal?.throwIfAborted();
            return yield* saying(`Done: ${latest}`);
          }
          if (latest.startsWith("Again ")) {
            const subagent = Number(latest.slice("Again ".length));
            return yield* asking(["message_subagent", JSON.stringify({ subagent, text: "More" })]);
          }
          return yield* asking(...calls);
        },
      };
      const log = createEventLog(() => 0);
      const turns = createTurns({
        log,
        providers: only(provider),
        settings: SETTINGS,
        tools: [delegating, messaging, ...more],
        canAsk: true,
        agent: (name) =>
          name === "reader"
            ? reader
            : name === "writer"
              ? writer
              : name === "careful"
                ? careful
                : name === "broken"
                  ? "unusable_agent"
                  : undefined,
        systemPrompt: (prompt) => ({
          prompt: prompt ?? "code",
          parts: [{ kind: "prompt", name: prompt ?? "code", file: "/p.md", text: "Be brief." }],
        }),
        ...(titled
          ? { titlePrompt: () => ({ file: "/session-title.md", text: "Title it." }) }
          : {}),
      });
      return { log, asked, turns };
    }
    const kinds = (log: ReturnType<typeof createEventLog>, kind: string) =>
      log.since().filter((event) => event.kind === kind);
    /** Settles once `holds` says the log holds what it looks for. */
    async function until(holds: () => boolean) {
      while (!holds()) await new Promise((resolve) => setTimeout(resolve, 1));
    }

    test("starts a subagent under the call's run, as the profile named, gives it its task, and the boss reads its last reply", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: count", "reader")]]);

      await accepted(turns.submit("Do it", "client")).finished;

      const [first, subagent] = kinds(log, "conversation_started");
      const [run] = kinds(log, "tool_run_started");
      expect(subagent).toMatchObject({
        boss: first?.id,
        provider: "test",
        model: "m",
        parent: run?.id,
      });
      expect(log.since().filter(({ parent }) => parent === subagent?.id)).toMatchObject([
        { kind: "agent_set", agent: reader },
        { kind: "system_prompt_set", prompt: "reader-prompt" },
        { kind: "prompt_submitted", text: "Task: count", source: "agent" },
      ]);
      const result = asked.at(-1)?.messages.at(-1)?.blocks[0];
      expect(result).toMatchObject({ type: "tool_result", failed: false });
      expect(JSON.parse(result?.type === "tool_result" ? result.text : "")).toEqual({
        ended: "answered",
        subagent: subagent?.id,
        model: "m",
        profile: "reader",
        text: "Done: Task: count",
      });
      // The boss is offered delegate; its subagent is not.
      const offered = asked.map(({ tools }) => tools?.map(({ name }) => name));
      const both = ["delegate", "message_subagent"];
      expect(offered).toEqual([both, undefined, both]);
    });

    test("records no next prompt for a subagent's turn, and its boss reads the reply without the tag (ADR-0055)", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: suggest")]]);

      await accepted(turns.submit("Do it", "client")).finished;

      expect(kinds(log, "prompt_suggested")).toEqual([]);
      const result = asked.at(-1)?.messages.at(-1)?.blocks[0];
      expect(JSON.parse(result?.type === "tool_result" ? result.text : "")).toMatchObject({
        ended: "answered",
        text: "Done.",
      });
    });

    test("asks the boss for the session's title and not its subagent, records none for the subagent's, and the boss reads its reply without the tag (ADR-0059)", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: title")]], undefined, [], true);

      await accepted(turns.submit("Do it", "client")).finished;

      const [first, subagent] = kinds(log, "conversation_started");
      const systems = kinds(log, "system_prompt_set");
      const namesOf = (conversation: number | undefined) =>
        systems.flatMap((event) =>
          event.kind === "system_prompt_set" && event.parent === conversation
            ? event.parts.map(({ name }) => name)
            : [],
        );
      expect(namesOf(first?.id)).toEqual(["code", "session-title"]);
      expect(namesOf(subagent?.id)).toEqual(["code"]);
      expect(kinds(log, "session_titled")).toEqual([]);
      const result = asked.at(-1)?.messages.at(-1)?.blocks[0];
      expect(JSON.parse(result?.type === "tool_result" ? result.text : "")).toMatchObject({
        ended: "answered",
        text: "Done.",
      });
    });

    test("decides the calls of an agent you start by its profile's rules, named by the profile and the tool (ADR-0046)", async () => {
      const { log, turns } = boss([["write", "{}"]], Promise.resolve(), [writing]);
      const started = turns.start(undefined, undefined, undefined, "writer");
      if (!("accepted" in started)) throw new Error("expected the start to be taken");

      await accepted(turns.submit("Do it", "client", started.accepted)).finished;

      expect(kinds(log, "permission_answered")).toMatchObject([
        { answer: "allow", by: "rule", rule: "writer:write" },
      ]);
      expect(kinds(log, "tool_run_finished")).toMatchObject([{ outcome: { kind: "done" } }]);
    });

    test("lets a subagent do without asking what its boss's profile allows, the rule named by the boss's profile", async () => {
      const { log, turns } = boss([["delegate", task("Task: write")]], Promise.resolve(), [
        writing,
      ]);
      const started = turns.start(undefined, undefined, undefined, "writer");
      if (!("accepted" in started)) throw new Error("expected the start to be taken");

      await accepted(turns.submit("Do it", "client", started.accepted)).finished;

      expect(kinds(log, "permission_answered")).toMatchObject([
        { answer: "allow", by: "rule", rule: "writer:write" },
      ]);
      expect(kinds(log, "tool_run_finished").at(0)).toMatchObject({ outcome: { kind: "done" } });
    });

    test("lets the profile a boss names deny what its boss's profile allows", async () => {
      const { log, turns } = boss(
        [["delegate", task("Task: write", "careful")]],
        Promise.resolve(),
        [writing],
      );
      const started = turns.start(undefined, undefined, undefined, "writer");
      if (!("accepted" in started)) throw new Error("expected the start to be taken");

      await accepted(turns.submit("Do it", "client", started.accepted)).finished;

      expect(kinds(log, "permission_answered")).toMatchObject([
        { answer: "deny", by: "rule", rule: "careful:write" },
      ]);
    });

    test("gives a subagent started as that profile none of its allow rules when its boss has none, so it still asks you", async () => {
      const { log, turns } = boss(
        [["delegate", task("Task: write", "writer")]],
        Promise.resolve(),
        [writing],
      );
      const ended = accepted(turns.submit("Do it", "client")).finished;
      await until(() => kinds(log, "permission_asked").length === 1);

      expect(kinds(log, "permission_answered")).toEqual([]);
      const [ask] = kinds(log, "permission_asked");
      turns.deny(ask?.id ?? 0, "Not now");
      await ended;
      expect(kinds(log, "permission_answered")).toMatchObject([
        { answer: "deny", by: "client", text: "Not now" },
      ]);
    });

    test("refuses a profile that is not there or does not fit, and starts nothing", async () => {
      const { log, asked, turns } = boss([
        ["delegate", task("Task: a", "nobody")],
        ["delegate", task("Task: b", "broken")],
      ]);

      await accepted(turns.submit("Do it", "client")).finished;

      expect(kinds(log, "conversation_started")).toHaveLength(1);
      const results = asked.at(-1)?.messages.at(-1)?.blocks ?? [];
      expect(
        results.map((block) => (block.type === "tool_result" ? JSON.parse(block.text) : block)),
      ).toEqual([
        { ended: "unknown_profile", profile: "nobody" },
        { ended: "unusable_profile", profile: "broken" },
      ]);
    });

    test("runs one with no profile like its boss, and gives a subagent that calls delegate none to call", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: nest")]]);

      await accepted(turns.submit("Do it", "client")).finished;

      expect(kinds(log, "conversation_started")).toHaveLength(2);
      expect(kinds(log, "agent_set")).toEqual([]);
      const nested = asked.find(
        ({ messages }) =>
          messages[0]?.blocks[0]?.type === "text" && messages.at(-1)?.role === "tool",
      );
      expect(nested?.messages.at(-1)?.blocks).toMatchObject([
        { type: "tool_result", text: "nothing can delegate", failed: true },
      ]);
    });

    test("stops its subagents when the boss is stopped, as the boss's, and the call ends cancelled", async () => {
      const { log, turns } = boss([["delegate", task("Task: long")]], new Promise(() => {}));
      const finished = accepted(turns.submit("Do it", "client")).finished;
      await until(() => kinds(log, "prompt_submitted").length === 2);
      const [first] = kinds(log, "conversation_started");

      turns.cancel("client", first?.id);
      await finished;

      const [, task_] = kinds(log, "prompt_submitted");
      expect(kinds(log, "cancel_requested")).toMatchObject([
        { source: "client" },
        { source: "boss", parent: task_?.id },
      ]);
      expect(kinds(log, "tool_run_finished")).toMatchObject([{ outcome: { kind: "cancelled" } }]);
      expect(turns.busy()).toBe(false);
    });

    test("speaks to its subagent again, which keeps its history, and the boss reads its new reply", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: count")]]);
      await accepted(turns.submit("Do it", "client")).finished;
      const [first, subagent] = kinds(log, "conversation_started");

      await accepted(turns.submit(`Again ${subagent?.id}`, "client", first?.id)).finished;

      const runs = kinds(log, "tool_run_started").map(({ id }) => id);
      expect(
        log
          .since()
          .filter(({ kind, parent }) => kind === "prompt_submitted" && parent === subagent?.id),
      ).toMatchObject([
        { text: "Task: count", source: "agent", run: runs[0] },
        { text: "More", source: "agent", run: runs[1] },
      ]);
      expect(kinds(log, "conversation_started")).toHaveLength(2);
      const again = asked.findLast((request) => said(request)?.at(-1)?.[0] === "More");
      expect(said(again)).toEqual([["Task: count"], ["Done: Task: count"], ["More"]]);
      const result = asked.at(-1)?.messages.at(-1)?.blocks[0];
      expect(JSON.parse(result?.type === "tool_result" ? result.text : "")).toEqual({
        ended: "answered",
        subagent: subagent?.id,
        model: "m",
        text: "Done: More",
      });
    });

    test("refuses a subagent that is not there, that another boss started, or that is busy", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: count")]]);
      await accepted(turns.submit("Do it", "client")).finished;
      const [first, subagent] = kinds(log, "conversation_started");
      const other = turns.start();
      if (!("accepted" in other)) throw new Error("expected the start to be taken");
      const resultOf = () => {
        const block = asked.at(-1)?.messages.at(-1)?.blocks[0];
        return JSON.parse(block?.type === "tool_result" ? block.text : "");
      };

      await accepted(turns.submit("Again 999", "client", first?.id)).finished;
      expect(resultOf()).toEqual({
        ended: "unknown_subagent",
        subagent: 999,
        yours: [subagent?.id],
      });
      await accepted(turns.submit(`Again ${subagent?.id}`, "client", other.accepted)).finished;
      expect(resultOf()).toEqual({ ended: "not_yours", subagent: subagent?.id, yours: [] });

      // The user speaks to the subagent, and it is still answering when its boss would.
      const held = accepted(turns.submit("Hold", "client", subagent?.id)).finished;
      await accepted(turns.submit(`Again ${subagent?.id}`, "client", first?.id)).finished;
      expect(resultOf()).toEqual({ ended: "busy", subagent: subagent?.id });
      turns.cancel("client", subagent?.id);
      await held;
    });

    test("runs four at once for a boss, and starts a fifth once one ends, after recording its wait", async () => {
      let release = (): void => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const calls = [1, 2, 3, 4, 5].map((n) => ["delegate", task(`Task: ${n}`)] as const);
      const { log, turns } = boss(calls, held);
      const finished = accepted(turns.submit("Do it", "client")).finished;
      await until(() => kinds(log, "subagent_waiting").length === 1);

      expect(kinds(log, "conversation_started")).toHaveLength(1 + SUBAGENTS_AT_ONCE);
      const runs = kinds(log, "tool_run_started").map(({ id }) => id);
      expect(kinds(log, "subagent_waiting")).toMatchObject([{ running: 4, parent: runs[4] }]);
      release();
      await finished;

      expect(kinds(log, "conversation_started")).toHaveLength(6);
      expect(
        kinds(log, "tool_run_finished").every(
          (event) => "outcome" in event && event.outcome.kind === "done",
        ),
      ).toBe(true);
    });

    test("closes a boss with its subagent while both answer, and stops both, each as closed", async () => {
      const { log, turns } = boss([["delegate", task("Task: long")]], new Promise(() => {}));
      const finished = accepted(turns.submit("Do it", "client")).finished;
      await until(() => kinds(log, "prompt_submitted").length === 2);
      const [first, subagent] = kinds(log, "conversation_started");
      const [prompt, task_] = kinds(log, "prompt_submitted");

      const closed = turns.close(first?.id ?? 0);
      if (!("accepted" in closed)) throw new Error("expected the close to be taken");

      expect(await finished).toMatchObject({ completed: false, cancelled: expect.any(Number) });
      expect(
        log.since().filter(({ kind }) => kind === "agent_closed" || kind === "cancel_requested"),
      ).toMatchObject([
        { kind: "agent_closed", parent: first?.id },
        { kind: "agent_closed", parent: subagent?.id, by: closed.accepted },
        { kind: "cancel_requested", source: "closed", parent: prompt?.id },
        { kind: "cancel_requested", source: "closed", parent: task_?.id },
      ]);
      expect(kinds(log, "agent_closed")[0]).not.toHaveProperty("by");
      expect(turns.close(subagent?.id ?? 0)).toEqual({ refused: "closed" });
      expect(turns.busy()).toBe(false);
    });

    test("tells a boss that waits on its subagent that the user closed it, and refuses to speak to it after", async () => {
      const { log, asked, turns } = boss([["delegate", task("Task: long")]], new Promise(() => {}));
      const finished = accepted(turns.submit("Do it", "client")).finished;
      await until(() => kinds(log, "prompt_submitted").length === 2);
      const [first, subagent] = kinds(log, "conversation_started");
      const resultOf = () => {
        const block = asked.at(-1)?.messages.at(-1)?.blocks[0];
        return JSON.parse(block?.type === "tool_result" ? block.text : "");
      };

      expect(turns.close(subagent?.id ?? 0)).toEqual({ accepted: expect.any(Number) });
      expect(await finished).toEqual({ completed: true });
      expect(resultOf()).toEqual({ ended: "closed", subagent: subagent?.id });
      expect(kinds(log, "cancel_requested")).toMatchObject([{ source: "closed" }]);

      await accepted(turns.submit(`Again ${subagent?.id}`, "client", first?.id)).finished;
      expect(resultOf()).toEqual({ ended: "closed", subagent: subagent?.id });
      await accepted(turns.submit("Again 999", "client", first?.id)).finished;
      expect(resultOf()).toEqual({ ended: "unknown_subagent", subagent: 999, yours: [] });
    });
  });
});

describe("createTurns, with items edited", () => {
  /** The id an accepted edit, revert or split was recorded with. */
  const idOf = (outcome: { accepted: number } | { refused: string }): number => {
    if (!("accepted" in outcome))
      throw new Error(`expected it to be taken, not ${outcome.refused}`);
    return outcome.accepted;
  };

  test("records an edit and a revert as events that name the item, under the first conversation", async () => {
    const { log, turns } = setup([REPLY]);
    await accepted(turns.submit("Say hi", "client")).finished;
    const before = log.since().length;

    expect(turns.edit(2, "Say hello")).toEqual({ accepted: before + 1 });
    expect(turns.revert(2)).toEqual({ accepted: before + 2 });
    expect(log.since(before)).toStrictEqual([
      {
        id: before + 1,
        time: 0,
        parent: 1,
        kind: "context_item_edited",
        item: 2,
        text: "Say hello",
      },
      { id: before + 2, time: 0, parent: 1, kind: "context_item_reverted", item: 2 },
    ]);
  });

  test("sends the edited text in the next request, and records which version went out", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY]);
    await accepted(turns.submit("one", "client")).finished;
    const text = newestReplyBlock(log);

    const version = idOf(turns.edit(text, "Hello"));
    await accepted(turns.submit("two", "client")).finished;

    expect(said(asked[1]?.request)).toEqual([["one"], ["Hello"], ["two"]]);
    const choices = log.since().filter((event) => event.kind === "context_selected");
    expect(choices[1]).toMatchObject({
      sent: expect.arrayContaining([2, text]),
      edited: [{ item: text, version }],
    });
    // A request that sent no edited version records none, so its event is as before.
    expect(choices[0]).not.toHaveProperty("edited");
  });

  test("refuses reasoning, which is signed, an item no line holds, and a conversation the log does not hold", async () => {
    const { log, turns } = setup([THOUGHTFUL]);
    await accepted(turns.submit("one", "client")).finished;
    const reasoning = log
      .since()
      .find(
        (event) =>
          event.kind === "reply" &&
          event.event.type === "block_start" &&
          event.event.block.type === "thinking",
      )?.id as number;
    const before = log.since().length;

    expect(turns.edit(reasoning, "Something else.")).toEqual({ refused: "not_editable" });
    expect(turns.revert(reasoning)).toEqual({ refused: "not_editable" });
    expect(turns.edit(99, "x")).toEqual({ refused: "unknown_item" });
    expect(turns.edit(2, "x", 99)).toEqual({ refused: "unknown_conversation" });
    expect(log.since()).toHaveLength(before);
  });

  test("refuses an edit that changes nothing, and a revert of an item with no edit", async () => {
    const { turns } = setup([REPLY]);
    await accepted(turns.submit("Say hi", "client")).finished;

    expect(turns.edit(2, "Say hi")).toEqual({ refused: "no_change" });
    expect(turns.revert(2)).toEqual({ refused: "no_change" });
    turns.edit(2, "Say hello");
    expect(turns.edit(2, "Say hello")).toEqual({ refused: "no_change" });
  });

  test("refuses an edit while its conversation is answering, and takes it once the turn has ended", async () => {
    const gate = Promise.withResolvers<void>();
    const { turns } = setup([REPLY], gate.promise);
    const first = accepted(turns.submit("one", "client"));
    await Promise.resolve();

    expect(turns.edit(2, "uno")).toEqual({ refused: "busy" });
    expect(turns.revert(2)).toEqual({ refused: "busy" });
    gate.resolve();
    await first.finished;
    expect(turns.edit(2, "uno")).toMatchObject({ accepted: expect.any(Number) });
  });

  test("lists on a split the versions it takes over, and keeps each side's edits apart", async () => {
    const { log, asked, turns } = setup([REPLY, REPLY, REPLY]);
    await accepted(turns.submit("one", "client")).finished;
    const text = newestReplyBlock(log);
    const version = idOf(turns.edit(text, "Hello"));

    const split = idOf(turns.fork(text));
    turns.revert(text);
    await accepted(turns.submit("two", "client")).finished;
    await accepted(turns.submit("two, another way", "client", split)).finished;

    expect(log.since().find((event) => event.id === split)).toMatchObject({ edited: [version] });
    expect(said(asked[1]?.request)).toEqual([["one"], ["Hi"], ["two"]]);
    expect(said(asked[2]?.request)).toEqual([["one"], ["Hello"], ["two, another way"]]);
  });
});

describe("createTurns, with relief (ADR-0044)", () => {
  /** A reply that asks for the clock once, its request counted at `input` tokens, with reasoning when `thought`. */
  const asking = (input: number, n: number, thought = false): readonly StreamEvent[] => [
    { type: "message_start", id: `msg_${n}`, model: "m", usage: { inputTokens: input } },
    ...(thought
      ? ([
          { type: "block_start", index: 0, block: { type: "thinking", text: "Hm." } },
          { type: "block_metadata", index: 0, providerMetadata: { signature: "sig" } },
          { type: "block_stop", index: 0 },
        ] as const)
      : []),
    {
      type: "block_start",
      index: thought ? 1 : 0,
      block: { type: "tool_call", callId: `call_${n}`, name: "clock", input: "" },
    },
    { type: "tool_input_delta", index: thought ? 1 : 0, text: "{}" },
    { type: "block_stop", index: thought ? 1 : 0 },
    { type: "message_delta", stop: "tool", stopReason: "tool_use", usage: { outputTokens: 5 } },
    { type: "message_end" },
  ];
  /** A reply of one text: a summary call's, or a turn's last. */
  const saying = (text: string): readonly StreamEvent[] => [
    { type: "message_start", id: "msg_s", model: "m", usage: { inputTokens: 10 } },
    { type: "block_start", index: 0, block: { type: "text", text: "" } },
    { type: "text_delta", index: 0, text },
    { type: "block_stop", index: 0 },
    { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 3 } },
    { type: "message_end" },
  ];
  /** What the clock answers: long enough that a summary is shorter than a round. */
  const NOON = `noon${".".repeat(300)}`;
  const clock: Tool = {
    name: "clock",
    description: "The clock",
    inputSchema: { type: "object" },
    check: (input) => ({ ok: true, value: input }),
    readOnly: true,
    run: async () => ({ text: NOON, failed: false }),
  };

  /** Turns whose model's list gives the window, and the limit when given, with relief.md's text. */
  function relieving(
    scripts: ReadonlyArray<readonly (StreamEvent | Error)[]>,
    window: number,
    { prompt = "Summarize.", limit }: { prompt?: string | null; limit?: number } = {},
  ) {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn(scripts);
    const models = [
      { id: "m", inputLimit: window, ...(limit === undefined ? {} : { outputLimit: limit }) },
    ];
    log.append({ kind: "models_listed", provider: "test", models });
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      tools: [clock],
      ...(prompt === null
        ? {}
        : { reliefPrompt: () => prompt, reliefStartPrompt: () => "Summarize before." }),
    });
    return { log, asked, turns };
  }

  const kinds = (log: ReturnType<typeof createEventLog>, kind: AgentEvent["kind"]) =>
    log.since().filter((event) => event.kind === kind);

  test("summarizes the turn so far past the ceiling, and sends it after the prompt, the newest round kept", async () => {
    // A window of 8,448 has its ceiling at 4,224, which the second round's count passes.
    const { log, asked, turns } = relieving(
      [asking(100, 1), asking(5000, 2, true), saying("The summary."), saying("Done.")],
      8448,
    );

    const end = await accepted(turns.submit("Tell the time twice", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(asked).toHaveLength(4);
    // The summary call: the conversation as it stands, relief.md after the newest result.
    expect(said(asked[2]?.request)?.at(-1)).toEqual([NOON, "Summarize."]);
    // After it: the prompt and the summary, then the newest round, its reasoning left out, and its result.
    expect(said(asked[3]?.request)).toEqual([
      ["Tell the time twice", "The summary."],
      ["{}"],
      [NOON],
    ]);
    const [started] = kinds(log, "relief_started");
    expect(started).toMatchObject({ reason: "ceiling", window: 8448, ceiling: 4224 });
    expect(started).toMatchObject({ prompt: "relief", text: "Summarize." });
    expect(kinds(log, "relief_applied")).toMatchObject([
      { parent: started?.id, text: "The summary." },
    ]);
  });

  test("puts no summary in place that is no longer shorter, and asks for none again this turn", async () => {
    const { log, asked, turns } = relieving(
      [asking(100, 1), asking(5000, 2), saying("x".repeat(5000)), asking(6000, 3), saying("Done.")],
      8448,
    );

    await accepted(turns.submit("Tell the time", "client")).finished;

    expect(asked).toHaveLength(5);
    expect(kinds(log, "relief_started")).toHaveLength(1);
    expect(kinds(log, "relief_failed")).toMatchObject([{ why: "not_shorter" }]);
    expect(kinds(log, "relief_applied")).toHaveLength(0);
  });

  test("asks for nothing without relief.md, and the request goes as it stands", async () => {
    const { log, asked, turns } = relieving(
      [asking(100, 1), asking(5000, 2), saying("Done.")],
      8448,
      { prompt: null },
    );

    await accepted(turns.submit("Tell the time", "client")).finished;

    expect(asked).toHaveLength(3);
    expect(kinds(log, "relief_started")).toHaveLength(0);
  });

  test("brings relief once after a refusal for length, and asks again", async () => {
    const refusal = new ApiError({
      status: 400,
      message: "Anthropic API error 400: prompt is too long: 212509 tokens > 200000 maximum",
      errorType: "invalid_request_error",
      requestId: undefined,
      body: "{}",
      window: true,
    });
    const { log, asked, turns } = relieving(
      [asking(100, 1), asking(200, 2), [refusal], saying("The summary."), saying("Done.")],
      1_000_000,
    );

    const end = await accepted(turns.submit("Tell the time", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(asked).toHaveLength(5);
    expect(kinds(log, "relief_started")).toMatchObject([{ reason: "refused" }]);
    expect(said(asked[4]?.request)?.[0]).toEqual(["Tell the time", "The summary."]);
  });

  test("edits and undoes the relief in force between turns, and sends what they leave (ADR-0044)", async () => {
    const { log, asked, turns } = relieving(
      [
        asking(100, 1),
        asking(5000, 2),
        saying("The summary."),
        saying("Done."),
        saying("Again."),
        saying("Once more."),
      ],
      8448,
    );
    await accepted(turns.submit("Tell the time twice", "client")).finished;
    const relief = kinds(log, "relief_applied")[0]?.id ?? 0;

    expect(turns.editRelief(999, "Mine.")).toEqual({ refused: "unknown_item" });
    expect(turns.editRelief(relief, "The summary.")).toEqual({ refused: "no_change" });
    expect(turns.editRelief(relief, "Mine.")).toMatchObject({ accepted: expect.any(Number) });
    await accepted(turns.submit("And now?", "client")).finished;
    expect(said(asked[4]?.request)?.[0]).toEqual(["Tell the time twice", "Mine."]);

    expect(turns.undoRelief(relief)).toMatchObject({ accepted: expect.any(Number) });
    expect(turns.undoRelief(relief)).toEqual({ refused: "unknown_item" });
    // Undone, the turn's rounds go out again; this one is past the ceiling, but between turns relief waits.
    const later = accepted(turns.submit("Once more?", "client"));
    await later.finished;
    expect(said(asked.at(-1)?.request)?.[0]).toEqual(["Tell the time twice"]);
  });

  /** A turn's last reply, its request counted at `input` tokens. */
  const ending = (input: number, text: string): readonly StreamEvent[] => [
    { type: "message_start", id: "msg_e", model: "m", usage: { inputTokens: input } },
    { type: "block_start", index: 0, block: { type: "text", text: "" } },
    { type: "text_delta", index: 0, text },
    { type: "block_stop", index: 0 },
    { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 3 } },
    { type: "message_end" },
  ];

  test("relieves a turn whose first request is past the ceiling, the summary ahead of the new prompt (increment 7)", async () => {
    const { log, asked, turns } = relieving(
      [asking(100, 1), ending(5000, "Noon."), saying("The summary."), saying("Done.")],
      8448,
    );
    await accepted(turns.submit("Tell the time", "client")).finished;

    await accepted(turns.submit("Again?", "client")).finished;

    expect(asked).toHaveLength(4);
    // The summary call: everything as it stands, relief-start.md after the new prompt.
    expect(said(asked[2]?.request)?.at(-1)).toEqual(["Again?", "Summarize before."]);
    // After it: one message, the summary ahead of the new prompt, nothing older.
    expect(said(asked[3]?.request)).toEqual([["The summary.", "Again?"]]);
    expect(kinds(log, "relief_started")).toMatchObject([
      { reason: "ceiling", shape: "start", prompt: "relief-start", text: "Summarize before." },
    ]);
  });

  test("reads the list again after a refusal, so a window that came with the refused request brings relief", async () => {
    const refusal = new ApiError({
      status: undefined,
      message: "OpenAI-compatible endpoint error during the stream: Message too long",
      errorType: "invalid_request_error",
      requestId: undefined,
      body: "{}",
      window: true,
    });
    const log = createEventLog(() => 0);
    const { provider: fixed, asked } = standIn([
      asking(100, 1),
      ending(5000, "Noon."),
      [refusal],
      saying("The summary."),
      saying("Done."),
    ]);
    const provider: Provider = { ...fixed, windowsChange: true };
    let reads = 0;
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      tools: [clock],
      reliefStartPrompt: () => "Summarize before.",
      // The server gives the model's window only once the refused request has loaded it: the fourth read.
      rereadModels: async ({ name }) => {
        reads += 1;
        if (reads >= 4)
          log.append({
            kind: "models_listed",
            provider: name,
            models: [{ id: "m", inputLimit: 8448 }],
          });
      },
    });
    await accepted(turns.submit("Tell the time", "client")).finished;

    const end = await accepted(turns.submit("Again?", "client")).finished;

    expect(end).toEqual({ completed: true });
    expect(kinds(log, "relief_started")).toMatchObject([{ reason: "refused", shape: "start" }]);
    expect(said(asked[4]?.request)).toEqual([["The summary.", "Again?"]]);
  });

  test("asks for no more output than the window has room for, and records the limit it fitted", async () => {
    const { log, asked, turns } = relieving([REPLY], 2000, { limit: 5000 });

    await accepted(turns.submit("Hi", "client")).finished;

    const maxTokens = asked[0]?.request.maxTokens ?? 0;
    expect(maxTokens).toBeLessThan(2000);
    expect(maxTokens).toBeGreaterThanOrEqual(1024);
    expect(kinds(log, "model_call_started")).toMatchObject([{ maxTokens, fittedFrom: 5000 }]);
  });
});

describe("createTurns, before a start or a prompt is recorded", () => {
  /** A hook that notes how many events the log held each time it ran. */
  function counting(log: ReturnType<typeof createEventLog>) {
    const ran: number[] = [];
    return { ran, hook: () => void ran.push(log.since().length) };
  }

  test("runs a start's hook only once the start is accepted, before anything of it is recorded", () => {
    const { log, turns } = twoProviders();
    const { ran, hook } = counting(log);

    expect(turns.start("third", undefined, undefined, undefined, undefined, hook)).toEqual({
      refused: "unknown_provider",
    });
    expect(turns.start("second", "m1", undefined, undefined, undefined, hook)).toEqual({
      refused: "unknown_model",
    });
    expect(turns.start(undefined, undefined, undefined, undefined, "high", hook)).toEqual({
      refused: "unknown_effort",
    });
    expect(turns.start(undefined, undefined, "missing", undefined, undefined, hook)).toEqual({
      refused: "unknown_prompt",
    });
    expect(ran).toEqual([]);

    const before = log.since().length;
    expect(turns.start("second", undefined, undefined, undefined, undefined, hook)).toHaveProperty(
      "accepted",
    );
    expect(ran).toEqual([before]);
  });

  test("runs a profile's start's hook too, and a first prompt's not before its prompt is found", () => {
    const log = createEventLog(() => 0);
    const { provider } = standIn([]);
    const reviewer: Agent = {
      name: "reviewer",
      from: "project",
      file: "/a/reviewer.json",
      description: "Reviews a change",
      prompt: "review",
    };
    const turns = createTurns({
      log,
      providers: only(provider),
      settings: SETTINGS,
      systemPrompt: (prompt) => (prompt === "review" ? { prompt, parts: [] } : undefined),
      agent: (name) => (name === "reviewer" ? reviewer : undefined),
    });
    const { ran, hook } = counting(log);

    expect(turns.submit("one", "client", undefined, hook)).toEqual({ refused: "unknown_prompt" });
    expect(ran).toEqual([]);
    const before = log.since().length;
    expect(
      turns.start(undefined, undefined, undefined, "reviewer", undefined, hook),
    ).toHaveProperty("accepted");
    expect(ran).toEqual([before]);
  });

  test("runs a prompt's hook only once it is taken, before the prompt or the conversation it starts", async () => {
    const { log, turns } = setup([REPLY, REPLY]);
    const { ran, hook } = counting(log);

    expect(turns.submit("one", "client", 999, hook)).toEqual({ refused: "unknown_conversation" });
    expect(ran).toEqual([]);
    const before = log.since().length;
    const first = accepted(turns.submit("one", "client", undefined, hook));
    expect(ran).toEqual([before]);
    expect(turns.submit("two", "client", undefined, hook)).toEqual({ refused: "busy" });
    await first.finished;
    expect(ran).toEqual([before]);

    const conversation = log.since().find(({ kind }) => kind === "conversation_started")?.id;
    const again = log.since().length;
    await accepted(turns.submit("two", "client", conversation, hook)).finished;
    expect(ran).toEqual([before, again]);
    // As a session saved by a run that had a provider this one has not.
    const gone = log.append({ kind: "conversation_started", provider: "gone", model: "g1" }).id;
    expect(turns.submit("three", "client", gone, hook)).toEqual({ refused: "provider_not_set_up" });
    expect(ran).toEqual([before, again]);

    const none = createTurns({ log: createEventLog(() => 0), providers: [], settings: SETTINGS });
    expect(none.submit("one", "client", undefined, hook)).toEqual({ refused: "no_provider" });
    expect(ran).toEqual([before, again]);
  });
});
