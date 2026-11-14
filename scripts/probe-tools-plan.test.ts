import { describe, expect, test } from "bun:test";
import {
  ANSWER_CAP,
  ANTHROPIC_CLOCK,
  ANTHROPIC_SHAPED_ID,
  type AnthropicReading,
  anthropicBodyOf,
  anthropicFollowUps,
  anthropicRecordingOf,
  CHAT_CLOCK,
  chatCallsOf,
  chatFollowUps,
  chatRecordingOf,
  ENDPOINT_SHAPED_ID,
  FIRST_ANTHROPIC,
  FIRST_CHAT,
  madeUpTime,
  readAnthropic,
  reportOf,
  SHORT_CAP,
  TOOL_PROMPT,
} from "./probe-tools-plan.ts";

/** A Messages API stream: one `event:` and `data:` pair per record. */
function anthropicStream(
  ...records: Array<{ readonly type: string; readonly [field: string]: unknown }>
): string {
  return records
    .map((record) => `event: ${record.type}\ndata: ${JSON.stringify(record)}\n\n`)
    .join("");
}
const start = (index: number, block: object) => ({
  type: "content_block_start",
  index,
  content_block: block,
});
const delta = (index: number, piece: object) => ({
  type: "content_block_delta",
  index,
  delta: piece,
});

/** Reasoning, then two calls whose input arrives in pieces split anywhere. */
const TWO_CALLS = anthropicStream(
  { type: "message_start", message: { id: "msg_01Abc", usage: { input_tokens: 612 } } },
  start(0, { type: "thinking", thinking: "", signature: "" }),
  delta(0, { type: "thinking_delta", thinking: "Two zones." }),
  delta(0, { type: "signature_delta", signature: "c2lnbmVk" }),
  { type: "content_block_stop", index: 0 },
  start(1, { type: "tool_use", id: "toolu_01Oslo", name: "clock", input: {} }),
  delta(1, { type: "input_json_delta", partial_json: "" }),
  delta(1, { type: "input_json_delta", partial_json: '{"zone": "Eur' }),
  delta(1, { type: "input_json_delta", partial_json: 'ope/Oslo"}' }),
  { type: "content_block_stop", index: 1 },
  start(2, { type: "tool_use", id: "toolu_01Tokyo", name: "clock", input: {} }),
  delta(2, { type: "input_json_delta", partial_json: '{"zone": "Asia/Tokyo"}' }),
  { type: "content_block_stop", index: 2 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 120 } },
  { type: "message_stop" },
);

describe("the Anthropic requests", () => {
  test("A1 offers the clock, with thinking set as the program sets it", () => {
    expect(anthropicBodyOf(FIRST_ANTHROPIC, "claude-opus-5-5")).toEqual({
      model: "claude-opus-5-5",
      max_tokens: ANSWER_CAP,
      stream: true,
      thinking: { type: "adaptive", display: "summarized" },
      tools: [ANTHROPIC_CLOCK],
      messages: [{ role: "user", content: TOOL_PROMPT }],
    });
  });
});

describe("readAnthropic", () => {
  const reading = readAnthropic(200, TWO_CALLS);

  test("puts each call together from its pieces, in the order of the reply", () => {
    expect(reading.calls).toEqual([
      { id: "toolu_01Oslo", name: "clock", input: '{"zone": "Europe/Oslo"}', pieces: 3 },
      { id: "toolu_01Tokyo", name: "clock", input: '{"zone": "Asia/Tokyo"}', pieces: 1 },
    ]);
    expect(reading).toMatchObject({ stopReason: "tool_use", inputTokens: 612, outputTokens: 120 });
  });

  test("gives back the reply as the API takes it: signed reasoning, then each call with its input parsed", () => {
    expect(reading.content).toEqual([
      { type: "thinking", thinking: "Two zones.", signature: "c2lnbmVk" },
      { type: "tool_use", id: "toolu_01Oslo", name: "clock", input: { zone: "Europe/Oslo" } },
      { type: "tool_use", id: "toolu_01Tokyo", name: "clock", input: { zone: "Asia/Tokyo" } },
    ]);
  });

  test("reads a refusal's error", () => {
    const body = JSON.stringify({ error: { type: "invalid_request_error", message: "no" } });

    expect(readAnthropic(400, body)).toEqual({
      status: 400,
      error: { type: "invalid_request_error", message: "no" },
      content: [],
      calls: [],
    });
  });
});

describe("anthropicFollowUps", () => {
  const reading: AnthropicReading = readAnthropic(200, TWO_CALLS);
  const [a2, a3, a4, a5, a6, a7] = anthropicFollowUps(reading);
  const asked = { role: "user", content: TOOL_PROMPT };
  const reply = { role: "assistant", content: reading.content };

  test("A2 sends the reply back whole and answers every call by its id", () => {
    expect(a2?.messages).toEqual([
      asked,
      reply,
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_01Oslo", content: "2026-11-13 14:05 CET" },
          { type: "tool_result", tool_use_id: "toolu_01Tokyo", content: "2026-11-13 22:05 JST" },
        ],
      },
    ]);
    expect(a2?.maxTokens).toBe(ANSWER_CAP);
  });

  test("A3 leaves the reasoning out and nothing else", () => {
    expect(a3?.messages[1]).toEqual({ role: "assistant", content: reading.content.slice(1) });
    expect(a3?.messages[2]).toEqual(a2?.messages[2]);
  });

  test("A4 marks the first result as an error", () => {
    const [results] = (a4?.messages ?? []).slice(2);
    expect(results).toMatchObject({
      content: [{ tool_use_id: "toolu_01Oslo", is_error: true }, { tool_use_id: "toolu_01Tokyo" }],
    });
  });

  test("A5 follows the calls with a plain prompt; A6 answers a call that is not there", () => {
    expect(a5?.messages).toEqual([asked, reply, { role: "user", content: "Never mind. Say hi." }]);
    expect(JSON.stringify(a6?.messages)).not.toContain('tool_use"');
    expect([a5?.maxTokens, a6?.maxTokens]).toEqual([SHORT_CAP, SHORT_CAP]);
  });

  test("A7 is a round another model began: the endpoint's id shape and no reasoning", () => {
    expect(a7?.messages[1]).toEqual({
      role: "assistant",
      content: [
        { type: "tool_use", id: ENDPOINT_SHAPED_ID, name: "clock", input: { zone: "Europe/Oslo" } },
      ],
    });
    expect(ENDPOINT_SHAPED_ID).toMatch(/^[A-Za-z0-9]{32}$/);
  });
});

/** A Chat Completions stream: one `data:` line per chunk, then the marker. */
function chatStream(...deltas: object[]): string {
  const chunks = deltas.map((fields) => ({
    id: "chatcmpl-abc123",
    choices: [{ index: 0, delta: fields }],
  }));
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
}

describe("the endpoint", () => {
  const body = chatStream(
    { role: "assistant", content: "" },
    { tool_calls: [{ index: 0, id: "AbC123", type: "function", function: { name: "clo" } }] },
    { tool_calls: [{ index: 0, function: { name: "ck", arguments: '{"zone":"Eur' } }] },
    { tool_calls: [{ index: 1, id: "XyZ789", type: "function", function: { name: "clock" } }] },
    { tool_calls: [{ index: 0, function: { arguments: 'ope/Oslo"}' } }] },
    { tool_calls: [{ index: 1, function: { arguments: '{"zone":"Asia/Tokyo"}' } }] },
  );

  test("chatCallsOf puts every call together by its index, however the pieces interleave", () => {
    expect(chatCallsOf(body)).toEqual([
      { index: 0, id: "AbC123", name: "clock", input: '{"zone":"Europe/Oslo"}', pieces: 3 },
      { index: 1, id: "XyZ789", name: "clock", input: '{"zone":"Asia/Tokyo"}', pieces: 2 },
    ]);
  });

  test("E1 offers the clock and asks for counts", () => {
    expect(FIRST_CHAT.extra).toEqual({
      stream_options: { include_usage: true },
      tools: [CHAT_CLOCK],
    });
  });

  test("E2 answers each call with a tool message naming it; it is left out when there were no calls", () => {
    const [e2] = chatFollowUps(chatCallsOf(body));
    expect(e2?.messages.slice(1)).toEqual([
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "AbC123",
            type: "function",
            function: { name: "clock", arguments: '{"zone":"Europe/Oslo"}' },
          },
          {
            id: "XyZ789",
            type: "function",
            function: { name: "clock", arguments: '{"zone":"Asia/Tokyo"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "AbC123", content: "2026-11-13 14:05 CET" },
      { role: "tool", tool_call_id: "XyZ789", content: "2026-11-13 22:05 JST" },
    ]);
    expect(chatFollowUps([]).map(({ id }) => id)).toEqual(["E3", "E4", "E5"]);
  });

  test("E3 switches reasoning off, and E4 sends a call with Anthropic's id shape", () => {
    const [, e3, e4] = chatFollowUps(chatCallsOf(body));
    expect(e3?.extra).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
    expect(e4?.messages[2]).toMatchObject({ role: "tool", tool_call_id: ANTHROPIC_SHAPED_ID });
  });
});

describe("what is written down", () => {
  test("a zone the probe does not know gets a time in UTC, and so does input that is not JSON", () => {
    expect([madeUpTime('{"zone":"America/Lima"}'), madeUpTime("{")]).toEqual([
      "2026-11-13 13:05 UTC",
      "2026-11-13 13:05 UTC",
    ]);
  });

  test("an Anthropic recording keeps no signature, message id or call id, and a call keeps its own placeholder", () => {
    const kept = anthropicRecordingOf(TWO_CALLS);

    expect(kept).not.toMatch(/c2lnbmVk|msg_01Abc|toolu_01Oslo|toolu_01Tokyo/);
    // The empty signature a thinking block starts with stays empty, as the stream sent it.
    expect(kept).toContain('"thinking":"","signature":""');
    expect(chatCallsOf(kept)).toEqual([]);
    expect(readAnthropic(200, kept).calls.map(({ id }) => id)).toEqual([
      "toolu_01Recorded1",
      "toolu_01Recorded2",
    ]);
  });

  test("an endpoint recording gives each call its own placeholder and keeps the completion's prefix", () => {
    const body = chatStream({
      tool_calls: [{ index: 0, id: "AbC123", function: { name: "clock" } }],
    });
    const kept = chatRecordingOf(`${body}{"tool_call_id": "AbC123"}`);

    expect(kept).toContain('"id":"recordedCall1"');
    expect(kept).toContain('"tool_call_id": "recordedCall1"');
    expect(kept).toContain("chatcmpl-<redacted>");
  });

  test("a call's id quoted in a refusal's message gets the placeholder its field got", () => {
    const text = JSON.stringify({
      a: { id: "toolu_01Oslo" },
      b: { message: "ids were found without `tool_result` blocks: toolu_01Oslo, toolu_01Tokyo." },
    });

    expect(JSON.parse(reportOf(text))).toEqual({
      a: { id: "toolu_<1>" },
      b: { message: "ids were found without `tool_result` blocks: toolu_<1>, toolu_<2>." },
    });
    expect(reportOf(reportOf(text))).toBe(reportOf(text));
  });

  test("the report keeps the shape of an id, and the ids the probe made up itself", () => {
    const text = JSON.stringify({
      a: { id: "toolu_01Oslo" },
      b: { tool_use_id: "toolu_01Oslo" },
      c: { id: "AbC123" },
      d: { id: ENDPOINT_SHAPED_ID },
      e: { signature: "c2lnbmVk" },
    });

    expect(JSON.parse(reportOf(text))).toEqual({
      a: { id: "toolu_<1>" },
      b: { tool_use_id: "toolu_<1>" },
      c: { id: "<id 2, 6 characters>" },
      d: { id: ENDPOINT_SHAPED_ID },
      e: { signature: "<signature, 8 characters>" },
    });
  });
});
