import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  BINDING_BETA,
  PROMPTS,
  type Probe,
  probesOf,
  readOutcome,
  redact,
  requestOf,
  type Turn,
} from "./probe-plan.ts";

const FIRST: Turn = {
  prompt: PROMPTS.first,
  thinking: { type: "thinking", thinking: "Short answer.", signature: "sig-one" },
  text: "A monad chains steps.",
};
const SECOND: Turn = {
  prompt: PROMPTS.second,
  thinking: { type: "thinking", thinking: "No: Const.", signature: "sig-two" },
  text: "No, for example Const.",
};
const PROBES = probesOf(FIRST, SECOND);

function probe(id: string): Probe {
  const found = PROBES.find((held) => held.id === id);
  if (found === undefined) throw new Error(`There is no probe ${id}`);
  return found;
}

/** A message as its role and the kinds of what it holds, e.g. "assistant: thinking, text". */
function shapeOf({ messages }: Probe): string[] {
  return messages.map(({ role, content }) => {
    const kinds = typeof content === "string" ? "text" : content.map((block) => block.type);
    return `${role}: ${[kinds].flat().join(", ")}`;
  });
}

/** Every thinking signature a probe sends, in order. */
function signaturesOf({ messages }: Probe): string[] {
  return messages.flatMap(({ content }) =>
    typeof content === "string"
      ? []
      : content.flatMap((block) => (block.type === "thinking" ? [block.signature] : [])),
  );
}

describe("probesOf", () => {
  test("makes eleven probes, numbered in order, each ending with the same new prompt", () => {
    expect(PROBES.map(({ id }) => id)).toEqual(Array.from({ length: 11 }, (_, at) => `${at + 1}`));
    for (const { messages } of PROBES) {
      expect(messages.at(-1)).toEqual({ role: "user", content: PROMPTS.last });
    }
  });

  test("sends the four shapes a removal can leave behind, as the harness would send them", () => {
    expect(shapeOf(probe("1"))).toEqual(["user: text", "user: text"]);
    expect(shapeOf(probe("2"))).toEqual(["assistant: text", "user: text"]);
    expect(shapeOf(probe("3"))).toEqual([
      "user: text",
      "assistant: text",
      "assistant: text",
      "user: text",
    ]);
    expect(shapeOf(probe("4"))).toEqual(["user: text", "assistant: thinking", "user: text"]);
    expect(["1", "2", "3", "4"].map((id) => probe(id).check)).toEqual(Array(4).fill("unset"));
  });

  test("sends the same edited conversation three times, differing only in what the check is set to", () => {
    const [unset, error, drop] = ["5", "6", "7"].map(probe) as [Probe, Probe, Probe];

    expect(error.messages).toEqual(unset.messages);
    expect(drop.messages).toEqual(unset.messages);
    expect([unset.check, error.check, drop.check]).toEqual(["unset", "error", "drop_block"]);
    expect(shapeOf(unset)).toEqual(["user: text", "assistant: thinking, text", "user: text"]);
    expect(unset.messages[0]).toEqual({ role: "user", content: PROMPTS.second });
    expect(signaturesOf(unset)).toEqual(["sig-two"]);
  });

  test("sends the whole conversation unchanged as the baseline", () => {
    expect(probe("8").messages).toEqual([
      { role: "user", content: FIRST.prompt },
      { role: "assistant", content: [FIRST.thinking, { type: "text", text: FIRST.text }] },
      { role: "user", content: SECOND.prompt },
      { role: "assistant", content: [SECOND.thinking, { type: "text", text: SECOND.text }] },
      { role: "user", content: PROMPTS.last },
    ]);
  });

  test("leaves out by itself the thinking block that a removal invalidates", () => {
    expect(shapeOf(probe("9"))).toEqual(["user: text", "assistant: text", "user: text"]);
    expect(probe("9").messages[0]).toEqual({ role: "user", content: PROMPTS.second });
    expect(signaturesOf(probe("9"))).toEqual([]);
  });

  test("keeps the earlier thinking block when the later turn is the one removed", () => {
    expect(shapeOf(probe("10"))).toEqual(["user: text", "assistant: thinking, text", "user: text"]);
    expect(signaturesOf(probe("10"))).toEqual(["sig-one"]);
  });

  test("removes the first thinking block alone and keeps everything after it", () => {
    expect(shapeOf(probe("11"))).toEqual([
      "user: text",
      "assistant: text",
      "user: text",
      "assistant: thinking, text",
      "user: text",
    ]);
    expect(signaturesOf(probe("11"))).toEqual(["sig-two"]);
  });

  test("asks for the provider's list of dropped blocks wherever our own rule is being checked", () => {
    expect(["8", "9", "10", "11"].map((id) => probe(id).check)).toEqual(
      Array(4).fill("drop_block"),
    );
  });

  test("hands a thinking block on exactly as it was given", () => {
    const sent = PROBES.flatMap(({ messages }) =>
      messages.flatMap(({ content }) => (typeof content === "string" ? [] : content)),
    ).filter((block) => block.type === "thinking");

    for (const block of sent) expect([FIRST.thinking, SECOND.thinking]).toContain(block);
  });
});

describe("requestOf", () => {
  test("sends what the harness sends today when the check is not set: no beta header, no extra field", () => {
    expect(requestOf(probe("1"), "m")).toEqual({
      headers: {},
      body: {
        model: "m",
        max_tokens: 64,
        stream: true,
        thinking: { type: "adaptive", display: "summarized" },
        messages: probe("1").messages,
      },
    });
  });

  test.each([
    ["6", "error"],
    ["7", "drop_block"],
  ])("adds the beta header and the field when probe %s sets the check to %s", (id, behaviour) => {
    const { headers, body } = requestOf(probe(id), "m");

    expect(headers).toEqual({ "anthropic-beta": BINDING_BETA });
    expect(body).toMatchObject({
      thinking: {
        type: "adaptive",
        display: "summarized",
        block_binding: { prefix_mismatch_behavior: behaviour },
      },
    });
  });
});

describe("readOutcome", () => {
  const sse = (...records: object[]): string =>
    records
      .map(
        (record) =>
          `event: ${(record as { type: string }).type}\ndata: ${JSON.stringify(record)}\n\n`,
      )
      .join("");

  test("reads a refusal: its status, the error's type and its message", () => {
    const body = JSON.stringify({
      type: "error",
      error: { type: "invalid_request_error", message: "messages.1: Invalid `signature`" },
    });

    expect(readOutcome(400, body)).toEqual({
      status: 400,
      error: { type: "invalid_request_error", message: "messages.1: Invalid `signature`" },
    });
  });

  test("keeps the status of a refusal whose body is not the documented envelope", () => {
    expect(readOutcome(502, "<html>Bad Gateway</html>")).toEqual({
      status: 502,
      error: { type: undefined, message: undefined },
    });
  });

  test("reads the recorded stream: its records by type, why it stopped, and its token counts", () => {
    const recording = readFileSync(
      new URL("../test/fixtures/anthropic/stream-thinking-summarized.sse", import.meta.url),
      "utf8",
    );

    const outcome = readOutcome(200, recording);

    expect(outcome).toMatchObject({ status: 200, stopReason: "end_turn", inputTokens: 15 });
    expect(outcome.outputTokens).toBeGreaterThan(0);
    expect(outcome.events).toMatchObject({ message_start: 1, ping: 1, message_stop: 1 });
    expect(outcome.transformations).toBeUndefined();
  });

  test.each([
    [
      "on the record that starts the message",
      "message_start.message",
      (list: object[]) => ({ type: "message_start", message: { input_transformations: list } }),
    ],
    [
      "on a record of its own",
      "message_delta",
      (list: object[]) => ({ type: "message_delta", input_transformations: list, delta: {} }),
    ],
    [
      "inside the last delta",
      "message_delta.delta",
      (list: object[]) => ({ type: "message_delta", delta: { input_transformations: list } }),
    ],
  ])("finds the provider's list %s, and says where it was", (_where, found, record) => {
    const list = [{ type: "thinking_dropped", path: "messages.1.content.0" }];

    expect(readOutcome(200, sse(record(list))).transformations).toEqual({
      in: found,
      entries: list,
    });
  });

  test("tells an empty list apart from no list", () => {
    const empty = sse({ type: "message_start", message: { input_transformations: [] } });

    expect(readOutcome(200, empty).transformations).toEqual({
      in: "message_start.message",
      entries: [],
    });
    expect(readOutcome(200, sse({ type: "message_stop" })).transformations).toBeUndefined();
  });
});

describe("redact", () => {
  test("replaces every signature by its length, and leaves the text around it", () => {
    const body = JSON.stringify({ type: "thinking", thinking: "Hm.", signature: "abcdefgh" });

    expect(redact(body)).toBe(
      '{"type":"thinking","thinking":"Hm.","signature":"<signature, 8 characters>"}',
    );
  });

  test("replaces the provider's ids for messages and requests", () => {
    expect(redact('{"id":"msg_01AbC","request_id":"req_9zY"}')).toBe(
      '{"id":"msg_<redacted>","request_id":"req_<redacted>"}',
    );
  });

  test("finds a signature in indented JSON too, and redacts each one", () => {
    const body = JSON.stringify([{ signature: "one" }, { signature: "three" }], null, 2);

    expect(redact(body)).not.toMatch(/"one"|"three"/);
    expect(redact(body).match(/<signature, \d+ characters>/g)).toEqual([
      "<signature, 3 characters>",
      "<signature, 5 characters>",
    ]);
  });
});
