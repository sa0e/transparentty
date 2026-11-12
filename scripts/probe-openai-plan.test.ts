import { describe, expect, test } from "bun:test";
import {
  type ChatProbe,
  type ChatTurn,
  chatBodyOf,
  chatProbesOf,
  isLocalHost,
  readChatOutcome,
  readModelIds,
  redactChat,
  turnOf,
} from "./probe-openai-plan.ts";
import { PROMPTS } from "./probe-plan.ts";

const FIRST: ChatTurn = { prompt: PROMPTS.first, text: "A monad chains steps." };
const SECOND: ChatTurn = { prompt: PROMPTS.second, text: "No, for example Const." };
const REASONED: ChatTurn = { ...FIRST, reasoning: { field: "reasoning_content", text: "Short." } };

function probe(probes: ChatProbe[], id: string): ChatProbe {
  const found = probes.find((held) => held.id === id);
  if (found === undefined) throw new Error(`There is no probe ${id}`);
  return found;
}
const rolesOf = ({ messages }: ChatProbe): string => messages.map(({ role }) => role[0]).join("");

/** A stream as the endpoint sends it: one `data:` line per chunk, then the marker. */
function stream(...chunks: object[]): string {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
}
const delta = (fields: object, more: object = {}): object => ({
  object: "chat.completion.chunk",
  choices: [{ index: 0, delta: fields, ...more }],
});

describe("chatProbesOf", () => {
  const probes = chatProbesOf(FIRST, SECOND);

  test("sends the shapes a removal can leave behind, each ending with the same new prompt", () => {
    expect(["1", "2", "3", "4"].map((id) => rolesOf(probe(probes, id)))).toEqual([
      "uu",
      "au",
      "uaau",
      "uau",
    ]);
    for (const id of ["1", "2", "3", "4"]) {
      expect(probe(probes, id).messages.at(-1)).toEqual({ role: "user", content: PROMPTS.last });
    }
  });

  test("removes the first turn whole for the probe that asks what ties a reply to its past", () => {
    expect(probe(probes, "4").messages).toEqual([
      { role: "user", content: SECOND.prompt },
      { role: "assistant", content: SECOND.text },
      { role: "user", content: PROMPTS.last },
    ]);
  });

  test("leaves the reasoning probe out when the endpoint returned no reasoning", () => {
    expect(probes.map(({ id }) => id)).toEqual(["1", "2", "3", "4", "6", "7"]);
  });

  test("sends reasoning back under the field it arrived in, when there was any", () => {
    const withReasoning = chatProbesOf(REASONED, SECOND);

    expect(withReasoning.map(({ id }) => id)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(probe(withReasoning, "5").messages[1]).toEqual({
      role: "assistant",
      content: FIRST.text,
      reasoning_content: "Short.",
    });
  });

  test("asks for a refusal with a model that cannot exist, and for token counts with one extra field", () => {
    expect(probe(probes, "6").model).toBe("transparentty-probe-no-such-model");
    expect(probe(probes, "7").extra).toEqual({ stream_options: { include_usage: true } });
    expect(
      probes.filter(({ model, extra }) => model !== undefined || extra !== undefined),
    ).toHaveLength(2);
  });
});

describe("chatBodyOf", () => {
  const messages = [{ role: "user", content: "hi" }] as const;

  test.each(["max_tokens", "max_completion_tokens"] as const)(
    "puts the cap in %s and nowhere else",
    (cap) => {
      expect(chatBodyOf(messages, { model: "m", cap, maxTokens: 64 })).toEqual({
        model: "m",
        stream: true,
        [cap]: 64,
        messages,
      });
    },
  );

  test("adds a probe's extra fields", () => {
    const extra = { stream_options: { include_usage: true } };

    expect(
      chatBodyOf(messages, { model: "m", cap: "max_tokens", maxTokens: 64, extra }),
    ).toMatchObject(extra);
  });
});

describe("readChatOutcome", () => {
  test("joins the text of a stream, and notes how it ended", () => {
    const body = stream(
      delta({ role: "assistant", content: "" }),
      delta({ content: "Hel" }),
      delta({ content: "lo" }),
      delta({}, { finish_reason: "stop" }),
    );

    expect(readChatOutcome(200, body)).toEqual({
      status: 200,
      chunks: 4,
      done: true,
      chunkFields: ["choices", "object"],
      deltaFields: ["content", "role"],
      texts: { content: "Hello" },
      finishReason: "stop",
    });
  });

  test("keeps the text of every other field a delta carries, by its name", () => {
    const body = stream(
      delta({ reasoning_content: "Hm. " }),
      delta({ reasoning_content: "Yes." }),
      delta({ content: "Yes" }),
    );

    expect(readChatOutcome(200, body).texts).toEqual({
      reasoning_content: "Hm. Yes.",
      content: "Yes",
    });
  });

  test("keeps the usage object as it arrived, on a chunk with no choices", () => {
    const usage = { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 };
    const body = stream(delta({ content: "Hi" }), {
      object: "chat.completion.chunk",
      choices: [],
      usage,
    });

    expect(readChatOutcome(200, body)).toMatchObject({
      usage,
      chunkFields: ["choices", "object", "usage"],
    });
  });

  test("says so when the stream ended without its marker", () => {
    const body = `data: ${JSON.stringify(delta({ content: "Hi" }))}\n\n`;

    expect(readChatOutcome(200, body)).toMatchObject({ done: false, chunks: 1 });
  });

  test("reads a refusal's error object", () => {
    const error = {
      message: "The model does not exist",
      type: "invalid_request_error",
      param: null,
      code: "model_not_found",
    };

    expect(readChatOutcome(404, JSON.stringify({ error }))).toEqual({ status: 404, error });
  });

  test("keeps the start of a refusal that is not the documented object", () => {
    expect(readChatOutcome(502, "<html>Bad Gateway</html>")).toEqual({
      status: 502,
      error: "<html>Bad Gateway</html>",
    });
  });

  test("reads an error sent inside a stream that had started", () => {
    const body = stream(delta({ content: "Hi" }), { error: { message: "overloaded" } });

    expect(readChatOutcome(200, body)).toMatchObject({
      error: { message: "overloaded" },
      texts: { content: "Hi" },
    });
  });
});

describe("turnOf", () => {
  test("is the text alone when no other field carried any", () => {
    expect(turnOf("hi", { status: 200, texts: { content: "Hello" } })).toEqual({
      prompt: "hi",
      text: "Hello",
    });
  });

  test("names the field reasoning arrived in", () => {
    const outcome = { status: 200, texts: { content: "Yes", reasoning: "Hm." } };

    expect(turnOf("hi", outcome)).toEqual({
      prompt: "hi",
      text: "Yes",
      reasoning: { field: "reasoning", text: "Hm." },
    });
  });

  test("has an empty text for a reply that held none", () => {
    expect(turnOf("hi", { status: 200, texts: { reasoning: "Hm." } }).text).toBe("");
    expect(turnOf("hi", { status: 400 })).toEqual({ prompt: "hi", text: "" });
  });
});

describe("readModelIds", () => {
  test("lists the ids, and skips entries without one", () => {
    const body = JSON.stringify({
      object: "list",
      data: [{ id: "a" }, { name: "no id" }, { id: "b" }],
    });

    expect(readModelIds(body)).toEqual(["a", "b"]);
  });

  test("is empty for an answer of another shape", () => {
    expect(readModelIds("not json")).toEqual([]);
    expect(readModelIds(JSON.stringify({ models: [] }))).toEqual([]);
  });
});

describe("isLocalHost", () => {
  test.each(["localhost", "127.0.0.1", "[::1]", "192.168.1.0", "192.168.1.42", "192.168.1.255"])(
    "counts %s as local",
    (host) => {
      expect(isLocalHost(host)).toBe(true);
    },
  );

  test.each([
    "api.openai.com",
    "openrouter.ai",
    "192.168.2.1",
    "192.168.1.256",
    "192.168.1",
    "192.168.1.5.example.com",
    "192.168.1.x",
    "10.0.0.1",
    "127.0.0.2",
    "localhost.example.com",
    "",
  ])("does not count %p as local", (host) => {
    expect(isLocalHost(host)).toBe(false);
  });
});

describe("redactChat", () => {
  test("replaces the endpoint's ids for completions", () => {
    expect(redactChat('{"id":"chatcmpl-AbC_12-x","model":"m"}')).toBe(
      '{"id":"chatcmpl-<redacted>","model":"m"}',
    );
  });
});
