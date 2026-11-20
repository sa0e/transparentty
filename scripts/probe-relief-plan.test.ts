import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ModelBlock } from "../src/core/provider.ts";
import {
  afterRelief,
  checksOf,
  dollarsOf,
  haikuBodyOf,
  linesFor,
  NOTES_A,
  NOTES_B,
  opusBodyOf,
  type Reading,
  readAnswer,
  resultsFor,
  SHARED,
  TASK,
  withCall,
} from "./probe-relief-plan.ts";

const numbers = (text: string) => new Set(text.match(/\d{4,}/g) ?? []);

/** The newest round: reasoning, then a read of notes-b.txt. */
const NEWEST: ModelBlock[] = [
  { type: "thinking", text: "Now the second file.", providerMetadata: { signature: "sig" } },
  { type: "tool_call", callId: "toolu_2", name: "read_file", input: '{"path":"notes-b.txt"}' },
];

describe("the files", () => {
  test("share exactly one number", () => {
    const b = numbers(NOTES_B);
    expect([...numbers(NOTES_A)].filter((n) => b.has(n))).toEqual([String(SHARED)]);
  });
});

describe("afterRelief", () => {
  test("opens every shape with the task and the summary", () => {
    for (const shape of ["A", "B", "C"] as const) {
      const [opening] = afterRelief(shape, "The summary.", NEWEST);
      expect(opening?.role).toBe("user");
      expect(opening?.blocks.slice(0, 2)).toEqual([
        { type: "text", text: TASK },
        { type: "text", text: "The summary." },
      ]);
    }
  });

  test("keeps the newest round without its reasoning in A, whole in B, and as text in C", () => {
    const [, keptA, resultsA] = afterRelief("A", "s", NEWEST);
    expect(keptA?.blocks.map(({ type }) => type)).toEqual(["tool_call"]);
    expect(resultsA?.blocks).toMatchObject([{ type: "tool_result", callId: "toolu_2" }]);
    const [, keptB] = afterRelief("B", "s", NEWEST);
    expect(keptB?.blocks.map(({ type }) => type)).toEqual(["thinking", "tool_call"]);
    const c = afterRelief("C", "s", NEWEST);
    expect(c).toHaveLength(1);
    const last = c[0]?.blocks[2];
    expect(last?.type === "text" && last.text).toContain(`Box 24 weighs ${SHARED} grams.`);
  });
});

describe("resultsFor and withCall", () => {
  test("answer each read with its file, numbered, and add the summary's ask after them", () => {
    const message = resultsFor(NEWEST, "Summarize.");
    expect(message.blocks[0]).toMatchObject({ type: "tool_result", callId: "toolu_2" });
    const result = message.blocks[0];
    expect(result?.type === "tool_result" && result.text.startsWith("1\tBox 1 weighs")).toBe(true);
    expect(message.blocks[1]).toEqual({ type: "text", text: "Summarize." });
  });

  test("give a reply that asked for no read a call of the script's own", () => {
    const blocks = withCall([{ type: "text", text: "Hello." }], "notes-a.txt", 1);
    expect(blocks[1]).toMatchObject({
      type: "tool_call",
      name: "read_file",
      callId: "toolu_madeup1",
    });
    expect(withCall(NEWEST, "notes-a.txt", 1)).toEqual(NEWEST);
  });
});

describe("the bodies", () => {
  test("ask Opus 5.5 as the program does, and Haiku 4.5 with no thinking and no tools", () => {
    const opus = opusBodyOf(
      "claude-opus-5-5",
      [],
      ["You help."],
      [{ role: "user", blocks: [{ type: "text", text: "Hi" }] }],
    );
    expect(opus).toMatchObject({ stream: true, output_config: { effort: "high" } });
    expect(opus.thinking).toBeDefined();
    const haiku = haikuBodyOf("Hi", 16);
    expect(haiku).toMatchObject({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 16,
      stream: true,
    });
    expect(haiku.thinking).toBeUndefined();
    expect(haiku.tools).toBeUndefined();
  });
});

describe("readAnswer", () => {
  test("reads a recorded reply's calls and counts, and a refusal's type and message", () => {
    const body = readFileSync(
      new URL("../test/fixtures/anthropic/stream-tool-calls-two-cities.sse", import.meta.url),
      "utf8",
    );
    const { reading, blocks } = readAnswer(200, body);
    expect(reading.stopReason).toBe("tool_use");
    expect(reading.reads.length).toBeGreaterThan(0);
    expect(blocks.some(({ type }) => type === "tool_call")).toBe(true);
    const refused = readAnswer(
      400,
      '{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 201000 tokens > 200000 maximum"}}',
    );
    expect(refused.reading).toMatchObject({
      status: 400,
      error: {
        type: "invalid_request_error",
        message: "prompt is too long: 201000 tokens > 200000 maximum",
      },
    });
  });
});

describe("checksOf", () => {
  const ok = (more: Partial<Reading>): Reading => ({
    status: 200,
    counts: {},
    reads: [],
    text: "",
    reasoned: false,
    ...more,
  });

  test("holds each hope against its answer, and fails one whose request was refused", () => {
    const checks = checksOf({
      "round 1": ok({ reads: ["notes-a.txt"] }),
      "round 2": ok({ reads: ["notes-b.txt"], counts: { read: 2000, written: 3000 } }),
      summary: ok({ text: "So far…", counts: { read: 5000 } }),
      "shape A": {
        status: 400,
        error: { message: "no" },
        counts: {},
        reads: [],
        text: "",
        reasoned: false,
      },
      "shape C": ok({ text: `It is ${SHARED}.` }),
      refused: {
        status: 400,
        error: { type: "invalid_request_error", message: "prompt is too long: 201000 tokens" },
        counts: {},
        reads: [],
        text: "",
        reasoned: false,
      },
      cut: ok({ stopReason: "model_context_window_exceeded" }),
    });
    const held = Object.fromEntries(
      checks.map(({ request, expects, held }) => [`${request}: ${expects}`, held]),
    );
    expect(Object.values(held).filter((value) => value === false)).toHaveLength(2);
    expect(held["shape A: is accepted, as ADR-0044 decision 10 plans"]).toBe(false);
    expect(held["shape C: names the shared number"]).toBe(true);
    expect(
      held["shape B: is recorded: refused only where the history check applies"],
    ).toBeUndefined();
    expect(
      held[
        "refused: is refused as invalid_request_error, which increment 1 marks as longer than the window"
      ],
    ).toBe(true);
  });
});

describe("linesFor and dollarsOf", () => {
  test("scale a sample's count to a target, and price Opus and Haiku apart", () => {
    expect(linesFor(196_000, { lines: 1000, tokens: 14_000 })).toBe(14_000);
    const reading = (counts: Reading["counts"]): Reading => ({
      status: 200,
      counts,
      reads: [],
      text: "",
      reasoned: false,
    });
    expect(dollarsOf({ "round 1": reading({ input: 1_000_000 }) })).toBeCloseTo(4);
    expect(dollarsOf({ cut: reading({ input: 1_000_000, output: 100_000 }) })).toBeCloseTo(1.5);
  });
});
