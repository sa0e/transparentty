import { describe, expect, test } from "bun:test";
import type { ModelBlock, ModelMessage } from "../src/core/provider.ts";
import { offersOf } from "../src/core/tool.ts";
import { createClock } from "../src/tools/clock.ts";
import { createTimer } from "../src/tools/timer.ts";
import {
  conversationOf,
  EDITS,
  type EditProbe,
  editAt,
  MADE_UP_TIME,
  modelBlocksOf,
  PROMPTS,
  probesOf,
  problemsOf,
  requestOf,
  verdictOf,
  WANTS,
} from "./probe-edits-plan.ts";
import { BINDING_BETA, type Outcome, PROBE_MAX_TOKENS } from "./probe-plan.ts";

const signed = (text: string, signature: string): ModelBlock => ({
  type: "thinking",
  text,
  providerMetadata: { signature },
});
const call = (callId: string, zone: string): ModelBlock => ({
  type: "tool_call",
  callId,
  name: "clock",
  input: JSON.stringify({ zone }),
  providerMetadata: { caller: { type: "direct" } },
});

const FIRST: ModelBlock[] = [
  signed("Try the small primes.", "c2lnbmVkMQ=="),
  { type: "text", text: "No, 391 is 17 × 23, so it is not prime." },
];
const CALLED: ModelBlock[] = [
  signed("I need the clock.", "c2lnbmVkMg=="),
  call("toolu_01Oslo", "Europe/Oslo"),
];
const AFTER: ModelBlock[] = [
  signed("A Saturday afternoon.", "c2lnbmVkMw=="),
  { type: "text", text: "It is 14:05 on a Saturday, so the shops are likely open." },
];
// The tools the program offered when the probe ran: the clock and the timer.
const TOOLS = offersOf([createClock(() => new Date(0)), createTimer(async () => {})]);

const probesWith = (called: readonly ModelBlock[] = CALLED): EditProbe[] =>
  probesOf(conversationOf(FIRST, called, AFTER));
function probe(id: string, called?: readonly ModelBlock[]): EditProbe {
  const found = probesWith(called).find((each) => each.id === id);
  if (found === undefined) throw new Error(`no probe ${id}`);
  return found;
}

/** The places, as `message.block`, where two conversations of the same shape hold different blocks. */
function changed(a: readonly ModelMessage[], b: readonly ModelMessage[]): string[] {
  return a.flatMap((message, m) =>
    message.blocks.flatMap((block, at) =>
      JSON.stringify(block) === JSON.stringify(b[m]?.blocks[at]) ? [] : [`${m}.${at}`],
    ),
  );
}
const hasThinking = (message: ModelMessage | undefined): boolean =>
  message?.blocks.some((block) => block.type === "thinking") ?? false;

describe("conversationOf", () => {
  test("puts the replies in order, with the made-up time as the result of every call", () => {
    const { messages } = conversationOf(
      FIRST,
      [...CALLED, call("toolu_01Tokyo", "Asia/Tokyo")],
      AFTER,
    );
    expect(messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);
    expect(messages[4]?.blocks).toEqual([
      { type: "tool_result", callId: "toolu_01Oslo", text: MADE_UP_TIME, failed: false },
      { type: "tool_result", callId: "toolu_01Tokyo", text: MADE_UP_TIME, failed: false },
    ]);
  });

  test("places each edit on the block it changes", () => {
    const { messages, edits } = conversationOf(FIRST, CALLED, AFTER);
    const at = (kind: keyof typeof EDITS) =>
      messages[edits[kind].message]?.blocks[edits[kind].block];
    expect(at("prompt")).toEqual({ type: "text", text: PROMPTS.tool });
    expect(at("reply")).toEqual(FIRST[1]);
    expect(at("result")?.type).toBe("tool_result");
  });
});

describe("editAt", () => {
  const { messages } = conversationOf(FIRST, CALLED, AFTER);

  test("refuses reasoning, a call, a place with no block, and an edit that changes nothing", () => {
    expect(() => editAt(messages, { message: 1, block: 0 }, "x")).toThrow(
      "A thinking block cannot be edited.",
    );
    expect(() => editAt(messages, { message: 3, block: 1 }, "x")).toThrow(
      "A tool_call block cannot be edited.",
    );
    expect(() => editAt(messages, { message: 9, block: 0 }, "x")).toThrow("There is no block");
    expect(() => editAt(messages, { message: 2, block: 0 }, PROMPTS.tool)).toThrow(
      "changes nothing",
    );
  });

  test("keeps a result's call and failure mark when its text is cut", () => {
    expect(editAt(messages, { message: 4, block: 0 }, EDITS.result)[4]?.blocks).toEqual([
      { type: "tool_result", callId: "toolu_01Oslo", text: EDITS.result, failed: false },
    ]);
  });
});

describe("probesOf", () => {
  test("gives the baseline, then for each edit the provider's list and the program's request", () => {
    const probes = probesWith();
    expect(probes.map(({ id, check }) => `${id} ${check}`)).toEqual([
      "E1 drop_block",
      "E2 drop_block",
      "E3 unset",
      "E4 drop_block",
      "E5 unset",
      "E6 drop_block",
      "E7 unset",
    ]);
    for (const { messages } of probes)
      expect(messages.at(-1)).toEqual({
        role: "user",
        blocks: [{ type: "text", text: PROMPTS.last }],
      });
  });

  test.each([
    ["E2", "2.0", EDITS.prompt],
    ["E4", "1.1", EDITS.reply],
    ["E6", "4.0", EDITS.result],
  ])("%s changes exactly one block of the baseline, to the edit", (id, place, text) => {
    const edited = probe(id).messages;
    expect(changed(edited, probe("E1").messages)).toEqual([place]);
    const [m, at] = place.split(".").map(Number);
    expect(edited[m ?? -1]?.blocks[at ?? -1]).toMatchObject({ text });
  });

  test("the program's request leaves out only the reasoning after the edit", () => {
    const kept = (id: string) => probe(id).messages.map(hasThinking);
    // Messages 1, 3 and 5 are the replies; the edits stand in 2, 1 and 4.
    expect(kept("E3")).toEqual([false, true, false, false, false, false, false]);
    expect(kept("E5")).toEqual([false, true, false, false, false, false, false]);
    expect(kept("E7")).toEqual([false, true, false, true, false, false, false]);
  });

  test("predicts what was written after each edit as dropped, and nothing before it", () => {
    const dropped = (id: string, called?: readonly ModelBlock[]) =>
      probe(id, called).expects.dropped;
    expect(dropped("E1")).toEqual([]);
    expect(dropped("E2")).toEqual(["messages.3.content.0", "messages.5.content.0"]);
    // The reasoning before the edited text, in the same reply, is predicted to fit.
    expect(dropped("E4")).toEqual(["messages.3.content.0", "messages.5.content.0"]);
    expect(dropped("E6")).toEqual(["messages.5.content.0"]);
    for (const id of ["E3", "E5", "E7"]) expect(dropped(id)).toEqual([]);
  });

  test("a call with no reasoning before it changes the predictions, not the probes", () => {
    const bare = CALLED.slice(1);
    expect(probe("E2", bare).expects.dropped).toEqual(["messages.5.content.0"]);
    expect(probe("E4", bare).expects.dropped).toEqual(["messages.5.content.0"]);
    expect(probe("E3", bare).messages[3]?.blocks).toEqual(bare);
  });
});

describe("requestOf", () => {
  test("sets the control and its header together, and only on the probes that ask for the list", () => {
    for (const each of probesWith()) {
      const { headers, body } = requestOf(each, "claude-opus-5-5", TOOLS);
      const asks = each.check === "drop_block";
      expect(headers).toEqual(asks ? { "anthropic-beta": BINDING_BETA } : {});
      expect(body.thinking).toEqual({
        type: "adaptive",
        display: "summarized",
        ...(asks ? { block_binding: { prefix_mismatch_behavior: "drop_block" } } : {}),
      });
    }
  });

  test("sends what the program sends: its tools, the reasoning signed, the call with its caller", () => {
    const { body } = requestOf(probe("E7"), "claude-opus-5-5", TOOLS);
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.max_tokens).toBe(PROBE_MAX_TOKENS);
    expect(body.stream).toBe(true);
    expect(body.tools?.map(({ name }) => name)).toEqual(["clock", "timer"]);
    expect(body.messages[0]).toEqual({ role: "user", content: PROMPTS.first });
    expect(body.messages[1]?.content).toContainEqual({
      type: "thinking",
      thinking: "Try the small primes.",
      signature: "c2lnbmVkMQ==",
    });
    expect(body.messages[3]?.content).toContainEqual({
      type: "tool_use",
      id: "toolu_01Oslo",
      name: "clock",
      input: { zone: "Europe/Oslo" },
      caller: { type: "direct" },
    });
    expect(body.messages[4]).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_01Oslo", content: EDITS.result }],
    });
    expect(requestOf(probe("E3"), "m", TOOLS).body.messages[2]?.content).toBe(EDITS.prompt);
  });
});

describe("verdictOf", () => {
  const listed = (...entries: Array<[string, string]>): Outcome => ({
    status: 200,
    stopReason: "max_tokens",
    transformations: {
      in: "message_start.message",
      entries: entries.map(([type, path]) => ({ type, path, reason: "prefix_binding_mismatch" })),
    },
  });
  const dropped = (path: string): [string, string] => ["thinking_dropped", path];

  test("agrees when the provider drops exactly what the rule predicts", () => {
    const verdict = verdictOf(probe("E6"), listed(dropped("messages.5.content.0")));
    expect(verdict.asPredicted).toBe(true);
    expect(verdict.said).toBe(
      "accepted, listed messages.5.content.0 (thinking_dropped, prefix_binding_mismatch)",
    );
    expect(verdictOf(probe("E1"), listed())).toEqual({
      asPredicted: true,
      said: "accepted, nothing dropped",
    });
  });

  test("says what was predicted when the list differs", () => {
    const more = ["messages.1.content.0", "messages.3.content.0", "messages.5.content.0"];
    const verdict = verdictOf(probe("E4"), listed(...more.map(dropped)));
    expect(verdict.asPredicted).toBe(false);
    expect(verdict.said).toEndWith(
      "; the rule predicted messages.3.content.0, messages.5.content.0",
    );
  });

  test("an entry of another kind, a missing list and a refusal all differ", () => {
    const allowed = listed(["thinking_mismatch_allowed", "messages.5.content.0"]);
    expect(verdictOf(probe("E1"), allowed).asPredicted).toBe(false);
    expect(verdictOf(probe("E1"), { status: 200 }).said).toBe("accepted, and no list came back");
    expect(
      verdictOf(probe("E3"), {
        status: 400,
        error: {
          type: "invalid_request_error",
          message: "messages.1.content.0: Invalid `signature`",
        },
      }),
    ).toEqual({
      asPredicted: false,
      said: "refused, 400 invalid_request_error: messages.1.content.0: Invalid `signature`",
    });
  });

  test("the program's request agrees when it is accepted", () => {
    expect(verdictOf(probe("E5"), { status: 200, stopReason: "end_turn" })).toEqual({
      asPredicted: true,
      said: "accepted, stop end_turn",
    });
  });
});

describe("problemsOf and modelBlocksOf", () => {
  test("names what a reply lacks", () => {
    expect(problemsOf({ stop: "end", blocks: FIRST }, WANTS.first)).toEqual([]);
    expect(problemsOf({ stop: "tool", blocks: CALLED }, WANTS.call)).toEqual([]);
    const unsigned: ModelBlock[] = [
      { type: "thinking", text: "Hm.", providerMetadata: { signature: "" } },
    ];
    expect(problemsOf({ stop: "length", blocks: unsigned }, WANTS.after)).toEqual([
      'it stopped as "length", not "end"',
      "it holds no signed reasoning",
      "it holds no text",
    ]);
    expect(problemsOf({ stop: "end", blocks: FIRST }, WANTS.call)).toEqual([
      'it stopped as "end", not "tool"',
      "it holds no call",
    ]);
  });

  test("rebuilds a reply's blocks as the selection does", () => {
    expect(
      modelBlocksOf([
        { type: "thinking", text: "Hm.", providerMetadata: { signature: "c2ln" } },
        { type: "unrecognized", providerType: "server_tool_use", raw: {} },
        {
          type: "tool_call",
          callId: "toolu_01A",
          name: "clock",
          input: "{}",
          parsed: { ok: true, value: {} },
          providerMetadata: { caller: { type: "direct" } },
        },
      ]),
    ).toEqual([
      { type: "thinking", text: "Hm.", providerMetadata: { signature: "c2ln" } },
      {
        type: "tool_call",
        callId: "toolu_01A",
        name: "clock",
        input: "{}",
        providerMetadata: { caller: { type: "direct" } },
      },
    ]);
  });
});
