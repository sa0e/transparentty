import { describe, expect, test } from "bun:test";
import type { StreamEvent } from "../core/stream-event.ts";
import { createStreamRenderer } from "./stream-renderer.ts";

/** A renderer whose two outputs accumulate in strings the test can read. */
function capturingRenderer() {
  let answer = "";
  let notes = "";
  const renderer = createStreamRenderer({
    answer: (text) => {
      answer += text;
    },
    notes: (text) => {
      notes += text;
    },
  });
  return { renderer, answer: () => answer, notes: () => notes };
}

const THINKING_START: StreamEvent = {
  type: "block_start",
  index: 0,
  block: { type: "thinking", text: "" },
};
const TEXT_START: StreamEvent = {
  type: "block_start",
  index: 1,
  block: { type: "text", text: "" },
};

const thinking = (text: string): StreamEvent => ({ type: "thinking_delta", index: 0, text });
const text = (piece: string): StreamEvent => ({ type: "text_delta", index: 1, text: piece });
const stop = (index: number): StreamEvent => ({ type: "block_stop", index });

describe("createStreamRenderer: the answer", () => {
  test("writes each piece the moment it arrives, cut wherever it was cut", () => {
    const { renderer, answer, notes } = capturingRenderer();
    renderer.render(TEXT_START);

    renderer.render(text("Hello the"));
    expect(answer()).toBe("Hello the");

    renderer.render(text("re, how are you?"));
    expect(answer()).toBe("Hello there, how are you?");
    expect(notes()).toBe("");
  });

  test("ends the answer's last line when its block stops", () => {
    const { renderer, answer } = capturingRenderer();

    for (const event of [TEXT_START, text("Hi"), stop(1)]) renderer.render(event);

    expect(answer()).toBe("Hi\n");
  });

  test("adds no line break to an answer that already ends with one", () => {
    const { renderer, answer } = capturingRenderer();

    for (const event of [TEXT_START, text("Hi\n"), stop(1)]) renderer.render(event);
    renderer.end();

    expect(answer()).toBe("Hi\n");
  });

  test("shows text a block already holds when it starts", () => {
    const { renderer, answer } = capturingRenderer();

    renderer.render({ type: "block_start", index: 0, block: { type: "text", text: "Hi" } });

    expect(answer()).toBe("Hi");
  });
});

describe("createStreamRenderer: thinking", () => {
  test("prints a header once, then the summary indented as it arrives", () => {
    const { renderer, answer, notes } = capturingRenderer();
    renderer.render(THINKING_START);
    expect(notes()).toBe("");

    renderer.render(thinking("I'm ke"));
    expect(notes()).toBe("[thinking]\n    I'm ke");

    renderer.render(thinking("eping it simple.\nJust a gree"));
    renderer.render(thinking("ting."));
    expect(notes()).toBe("[thinking]\n    I'm keeping it simple.\n    Just a greeting.");
    expect(answer()).toBe("");
  });

  test("ends the summary with exactly one blank line, however it ended", () => {
    const endings = ["Done.", "Done.\n", "Done.\n\n"];

    for (const ending of endings) {
      const { renderer, notes } = capturingRenderer();
      for (const event of [THINKING_START, thinking(ending), stop(0)]) renderer.render(event);

      expect(notes()).toBe("[thinking]\n    Done.\n\n");
    }
  });

  test("says so when a thinking block ends without any text", () => {
    const { renderer, notes } = capturingRenderer();

    for (const event of [THINKING_START, stop(0)]) renderer.render(event);

    expect(notes()).toBe("[thinking] not returned by the provider\n");
  });

  test("drops whitespace before the first word, and counts only-whitespace as no text", () => {
    const padded = capturingRenderer();
    for (const event of [THINKING_START, thinking("\n\n"), thinking("  Plan."), stop(0)]) {
      padded.renderer.render(event);
    }
    expect(padded.notes()).toBe("[thinking]\n    Plan.\n\n");

    const blank = capturingRenderer();
    for (const event of [THINKING_START, thinking(" \n"), stop(0)]) blank.renderer.render(event);
    expect(blank.notes()).toBe("[thinking] not returned by the provider\n");
  });

  test("keeps thinking and the answer on their own outputs", () => {
    const { renderer, answer, notes } = capturingRenderer();
    const events = [THINKING_START, thinking("Plan."), stop(0), TEXT_START, text("Hi"), stop(1)];

    for (const event of events) renderer.render(event);
    renderer.end();

    expect(notes()).toBe("[thinking]\n    Plan.\n\n");
    expect(answer()).toBe("Hi\n");
  });
});

describe("createStreamRenderer: a tool call", () => {
  const call = (index: number, name: string): StreamEvent => ({
    type: "block_start",
    index,
    block: { type: "tool_call", callId: `toolu_${index}`, name, input: "" },
  });
  const input = (index: number, piece: string): StreamEvent => ({
    type: "tool_input_delta",
    index,
    text: piece,
  });

  test("prints nothing while the input arrives, then one line with the whole input", () => {
    const { renderer, answer, notes } = capturingRenderer();

    for (const event of [call(0, "clock"), input(0, '{"zone": "Eu'), input(0, 'rope/Oslo"}')]) {
      renderer.render(event);
    }
    expect(notes()).toBe("");
    renderer.render(stop(0));

    expect(notes()).toBe('[asks for clock {"zone": "Europe/Oslo"}]\n');
    expect(answer()).toBe("");
  });

  test("gives each of two calls its own line, in the order they end, and a call without input its name", () => {
    const { renderer, notes } = capturingRenderer();

    for (const event of [call(0, "clock"), call(1, "timer"), input(0, "{}"), stop(1), stop(0)]) {
      renderer.render(event);
    }

    expect(notes()).toBe("[asks for timer]\n[asks for clock {}]\n");
  });
});

describe("createStreamRenderer: what it cannot show", () => {
  test("flags a block of an unknown type where it starts", () => {
    const { renderer, notes } = capturingRenderer();

    renderer.render({
      type: "block_start",
      index: 0,
      block: { type: "unrecognized", providerType: "server_tool_use", raw: {} },
    });

    expect(notes()).toBe(
      '[unrecognized content block "server_tool_use": run with --wire to see it]\n',
    );
  });

  test("holds unknown events back until the end, then reports each type with its count", () => {
    const { renderer, answer, notes } = capturingRenderer();
    const unknown = (providerType: string): StreamEvent => ({
      type: "unrecognized",
      providerType,
      raw: {},
    });
    renderer.render(TEXT_START);

    renderer.render(text("Hello the"));
    renderer.render(unknown("citations_delta"));
    renderer.render(text("re"));
    renderer.render(unknown("citations_delta"));
    renderer.render(unknown("heartbeat"));
    expect(notes()).toBe("");

    renderer.end();
    expect(answer()).toBe("Hello there\n");
    expect(notes()).toBe(
      [
        '[unrecognized stream event "citations_delta" ×2: run with --wire to see it]',
        '[unrecognized stream event "heartbeat": run with --wire to see it]',
        "",
      ].join("\n"),
    );
  });

  test("prints nothing for events that carry no text", () => {
    const { renderer, answer, notes } = capturingRenderer();
    const silent: StreamEvent[] = [
      { type: "message_start", id: "msg_1", model: "m", usage: { inputTokens: 1 } },
      { type: "block_metadata", index: 0, providerMetadata: { signature: "sig" } },
      { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 2 } },
      { type: "message_end" },
    ];

    for (const event of silent) renderer.render(event);
    renderer.end();

    expect(answer() + notes()).toBe("");
  });
});

describe("createStreamRenderer: a stream that breaks off", () => {
  test("closes a line of the answer left open", () => {
    const { renderer, answer } = capturingRenderer();
    for (const event of [TEXT_START, text("Hello the")]) renderer.render(event);

    renderer.end();

    expect(answer()).toBe("Hello the\n");
  });

  test("closes a line of thinking left open", () => {
    const { renderer, notes } = capturingRenderer();
    for (const event of [THINKING_START, thinking("I'm ke")]) renderer.render(event);

    renderer.end();

    expect(notes()).toBe("[thinking]\n    I'm ke\n");
  });
});
