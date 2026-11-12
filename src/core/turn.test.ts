import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "./agent-event.ts";
import { NetworkError } from "./errors.ts";
import { createEventLog } from "./event-log.ts";
import type { ModelRequest, Provider } from "./provider.ts";
import type { StreamEvent } from "./stream-event.ts";
import { createTurns, type Submission, type TurnSettings } from "./turn.ts";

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

type Asked = { readonly request: ModelRequest; readonly signal: AbortSignal | undefined };

/**
 * A provider that answers each call with the next script: events to yield,
 * then an error to throw if the script ends in one. `gate`, when given, is
 * awaited before the first event, so a test can hold a reply open.
 */
function standIn(scripts: ReadonlyArray<readonly (StreamEvent | Error)[]>, gate?: Promise<void>) {
  const asked: Asked[] = [];
  const provider: Provider = {
    async *stream(request, signal) {
      const script = scripts[asked.length] ?? [];
      asked.push({ request, signal });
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
  test("records the prompt, every event of the reply, and its outcome, in that order", async () => {
    const { log, turns } = setup([REPLY]);

    const submission = accepted(turns.submit("Say hi", "client"));
    const end = await submission.finished;

    expect(end).toEqual({ completed: true });
    expect(submission.accepted).toBe(1);
    expect(log.since()).toStrictEqual([
      { id: 1, time: 0, kind: "prompt_submitted", text: "Say hi", source: "client" },
      { id: 2, time: 0, kind: "context_selected", sent: [1], omitted: [] },
      ...REPLY.map(
        (event, index): AgentEvent => ({ id: index + 3, time: 0, kind: "reply", event }),
      ),
      {
        id: 9,
        time: 0,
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

  test("records the prompt and what it chose to send before it returns, and before any reply", () => {
    const { log, asked, turns } = setup([REPLY]);

    turns.submit("Say hi", "client");

    expect(log.since().map((event) => event.kind)).toEqual([
      "prompt_submitted",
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
    expect(log.since().find((event) => event.id === 11)).toStrictEqual({
      id: 11,
      time: 0,
      kind: "context_selected",
      sent: [1, 4, 10],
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
      sent: [1, 7],
      omitted: [{ id: 3, reason: "failed" }],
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
    expect(log.since()).toHaveLength(2);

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
    expect(log.since().map((event) => event.kind)).toEqual([
      "prompt_submitted",
      "context_selected",
      "reply",
      "reply",
      "reply",
      "reply_failed",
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

    expect(log.since().slice(2)).toMatchObject([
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

  test("asks for one signal per turn and hands it to the provider", async () => {
    const log = createEventLog(() => 0);
    const { provider, asked } = standIn([REPLY, REPLY]);
    const made: AbortSignal[] = [];
    const turns = createTurns({
      log,
      provider,
      settings: SETTINGS,
      signal: () => {
        const { signal } = new AbortController();
        made.push(signal);
        return signal;
      },
    });

    await accepted(turns.submit("one", "client")).finished;
    await accepted(turns.submit("two", "client")).finished;

    expect(made).toHaveLength(2);
    expect(asked.map(({ signal }) => signal)).toEqual(made);
  });

  test("gives no signal when none is configured", async () => {
    const { asked, turns } = setup([REPLY]);

    await accepted(turns.submit("Say hi", "client")).finished;

    expect(asked[0]?.signal).toBeUndefined();
  });
});
