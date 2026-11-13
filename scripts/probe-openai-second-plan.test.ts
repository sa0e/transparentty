import { describe, expect, test } from "bun:test";
import type { ChatTurn } from "./probe-openai-plan.ts";
import {
  chunkRunsOf,
  overlapOf,
  reasoningCountProbes,
  recordingOf,
  shapeOf,
  TIME_TOOL,
  TOOL_PROMPT,
  TOOL_RESULT,
  toolAnswerProbe,
  toolCallOf,
  WITH_USAGE,
} from "./probe-openai-second-plan.ts";
import { PROMPTS } from "./probe-plan.ts";

/** A stream as the endpoint sends it: one `data:` line per chunk, then the marker. */
function stream(...chunks: object[]): string {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
}
const delta = (fields: object, more: object = {}): object => ({
  id: "chatcmpl-abc123",
  object: "chat.completion.chunk",
  choices: [{ index: 0, delta: fields, ...more }],
});

const REASONED: ChatTurn = {
  prompt: PROMPTS.first,
  text: "A monad chains steps.",
  reasoning: { field: "reasoning_content", text: "Let me think." },
};

describe("reasoningCountProbes", () => {
  test("sends one conversation twice, with and without the reasoning, asking for counts and a short reply", () => {
    const [withIt, without] = reasoningCountProbes(REASONED);

    expect(withIt.messages).toEqual([
      { role: "user", content: PROMPTS.first },
      { role: "assistant", content: "A monad chains steps.", reasoning_content: "Let me think." },
      { role: "user", content: PROMPTS.second },
    ]);
    expect(without.messages[1]).toEqual({ role: "assistant", content: "A monad chains steps." });
    expect([withIt.extra, without.extra]).toEqual([WITH_USAGE, WITH_USAGE]);
    expect([withIt.maxTokens, without.maxTokens]).toEqual([16, 16]);
  });

  test("sends the same twice when the turn had no reasoning", () => {
    const [withIt, without] = reasoningCountProbes({ prompt: "hi", text: "hello" });

    expect(withIt.messages).toEqual(without.messages);
  });
});

describe("toolCallOf", () => {
  test("puts together a tool call whose name and arguments are split over chunks", () => {
    const body = stream(
      delta({ role: "assistant", content: "" }),
      delta({
        tool_calls: [{ index: 0, id: "call_9x", type: "function", function: { name: "get_" } }],
      }),
      delta({ tool_calls: [{ index: 0, function: { name: "time", arguments: '{"ci' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: 'ty":"Oslo"}' } }] }),
      delta({}, { finish_reason: "tool_calls" }),
    );

    expect(toolCallOf(body)).toEqual({
      id: "call_9x",
      name: "get_time",
      arguments: '{"city":"Oslo"}',
    });
  });

  test("finds none in a stream that asked for no tool", () => {
    expect(toolCallOf(stream(delta({ content: "It is noon." })))).toBeUndefined();
  });
});

describe("toolAnswerProbe", () => {
  test("sends the call back as the assistant's, and the made-up result as the tool's", () => {
    const probe = toolAnswerProbe({
      id: "call_9x",
      name: "get_time",
      arguments: '{"city":"Oslo"}',
    });

    expect(probe.messages).toEqual([
      { role: "user", content: TOOL_PROMPT },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call_9x",
            type: "function",
            function: { name: "get_time", arguments: '{"city":"Oslo"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_9x", content: JSON.stringify(TOOL_RESULT) },
    ]);
    expect(probe.extra).toEqual({ ...WITH_USAGE, tools: [TIME_TOOL] });
  });
});

describe("chunkRunsOf", () => {
  test("says where the reply started, where its parts changed, and where the counts came", () => {
    const body = stream(
      delta({ role: "assistant", content: "" }),
      delta({ reasoning_content: "Hm" }),
      delta({ reasoning_content: "m." }),
      delta({ content: "Hi" }),
      delta({ content: " there" }),
      delta({}, { finish_reason: "stop" }),
      { id: "chatcmpl-abc123", choices: [], usage: { prompt_tokens: 9, completion_tokens: 5 } },
    );

    expect(chunkRunsOf(body)).toEqual({
      runs: [
        { shape: "role", count: 1 },
        { shape: "reasoning_content", count: 2 },
        { shape: "content", count: 2 },
        { shape: "finish:stop", count: 1 },
        { shape: "usage", count: 1 },
      ],
      done: true,
    });
  });

  test("says when the marker never came", () => {
    expect(chunkRunsOf(`data: ${JSON.stringify(delta({ content: "x" }))}\n\n`).done).toBe(false);
  });
});

describe("shapeOf", () => {
  test("names every field that carried something, and nothing for an empty chunk", () => {
    expect(shapeOf(delta({ role: "assistant", content: "Hi" }))).toBe("role+content");
    expect(shapeOf(delta({ content: "" }))).toBe("empty");
    expect(shapeOf("not a chunk")).toBe("not json");
  });
});

describe("recordingOf", () => {
  test("takes out the endpoint's ids for a completion, a tool call, and a tool result's reference", () => {
    const body = stream(delta({ tool_calls: [{ index: 0, id: "l2DIsCiGL6n1X0T8" }] }));
    const result = JSON.stringify({ role: "tool", tool_call_id: "l2DIsCiGL6n1X0T8" }, null, 2);

    expect(recordingOf(body)).not.toContain("abc123");
    expect(recordingOf(body)).not.toContain("l2DIsCiGL6n1X0T8");
    expect(recordingOf(body)).toContain('"id":"chatcmpl-<redacted>"');
    expect(recordingOf(body)).toContain('"id": "<redacted>"');
    expect(recordingOf(result)).not.toContain("l2DIsCiGL6n1X0T8");
  });
});

describe("overlapOf", () => {
  test("tells two responses written at the same time from two written one after the other", () => {
    const a = { sent: 0, firstByte: 100, end: 2000 };

    expect(overlapOf(a, { sent: 5, firstByte: 150, end: 2100 })).toBe("at the same time");
    expect(overlapOf(a, { sent: 5, firstByte: 2100, end: 4000 })).toBe("one after the other");
  });
});
