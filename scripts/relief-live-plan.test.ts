import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../src/core/agent-event.ts";
import {
  checksOf,
  fileName,
  filesFor,
  fileText,
  KEY_LINE,
  keyOf,
  LINES,
  promptFor,
  type RunSummary,
  summaryOf,
} from "./relief-live-plan.ts";

describe("the files", () => {
  test("give each file its own key, on its key line, and stay under the read tool's cap when numbered", () => {
    const keys = Array.from({ length: 40 }, (_, i) => keyOf(i + 1));
    expect(new Set(keys).size).toBe(40);
    const lines = fileText(3).split("\n");
    expect(lines).toHaveLength(LINES);
    expect(lines[KEY_LINE - 1]).toBe(`The key for file-03.txt is ${keyOf(3)}.`);
    // The read tool numbers each line in seven characters before it, within its 30,000.
    expect(lines.reduce((sum, line) => sum + line.length + 8, 0)).toBeLessThan(30_000);
  });

  test("are as many as pass the window's ceiling, then three more", () => {
    // A window of 164,096 has its ceiling at 139,482.
    expect(filesFor(164_096, 6000)).toBe(Math.ceil((139_482 - 3500) / 6000) + 3);
    expect(promptFor(26)).toContain("file-01.txt to file-26.txt");
    expect(fileName(9)).toBe("file-09.txt");
  });
});

describe("summaryOf and checksOf", () => {
  const numbered = (bodies: Array<EventBody & { parent?: number }>): AgentEvent[] =>
    bodies.map((body, index) => ({ ...body, id: index + 1, time: index * 1000 }));
  const call: EventBody = {
    kind: "model_call_started",
    provider: "openai-compatible",
    model: "m",
    maxTokens: 16_000,
    settings: {},
    reasoning: "never",
  };
  const read = (n: number): EventBody => ({
    kind: "call_target",
    item: 0,
    name: "read_file",
    target: { path: `/scratch/${fileName(n)}` },
  });

  test("reads which files came before each relief, which keys its summary kept, and the answer", () => {
    const events = numbered([
      { kind: "conversation_started" },
      { kind: "prompt_submitted", text: promptFor(2), source: "command_line", parent: 1 },
      { kind: "models_asked", provider: "openai-compatible", why: "request", parent: 2 },
      {
        kind: "models_listed",
        provider: "openai-compatible",
        models: [{ id: "m", inputLimit: 164_096 }],
      },
      { ...call, parent: 2 },
      read(1),
      read(2),
      {
        kind: "relief_started",
        conversation: 1,
        reason: "ceiling",
        shape: "round",
        held: 140_000,
        window: 164_096,
        ceiling: 139_482,
        through: 3,
        provider: "openai-compatible",
        model: "m",
        prompt: "relief",
        text: "Summarize.",
        parent: 2,
      },
      {
        kind: "relief_applied",
        text: `Keys so far: ${keyOf(1)}, ${keyOf(2)}.`,
        usage: {},
        parent: 8,
      },
      { kind: "models_asked", provider: "openai-compatible", why: "request", parent: 2 },
      { ...call, parent: 2 },
    ]);
    const run = summaryOf(events, 2);

    expect(run).toMatchObject({
      requests: 2,
      reads: 2,
      rereads: 2,
      windows: [164_096],
      refused: 0,
    });
    expect(run.reliefs).toEqual([
      {
        reason: "ceiling",
        held: 140_000,
        window: 164_096,
        ceiling: 139_482,
        applied: true,
        summary: `Keys so far: ${keyOf(1)}, ${keyOf(2)}.`,
        readBefore: 2,
        keysKept: 2,
      },
    ]);
  });

  test("holds each hope against the run", () => {
    const run: RunSummary = {
      files: 2,
      windows: [164_096],
      requests: 3,
      reads: 2,
      rereads: 3,
      reliefs: [
        {
          reason: "ceiling",
          held: 1,
          window: 2,
          ceiling: 1,
          applied: true,
          summary: "s",
          readBefore: 2,
          keysKept: 2,
        },
      ],
      refused: 0,
      cutOff: 0,
      fitted: 0,
      answer: `file-01: ${keyOf(1)}, file-02: ${keyOf(2)}; the sum is ${(keyOf(1) + keyOf(2)).toLocaleString("en")}.`,
      ended: true,
      seconds: 10,
    };
    expect(checksOf(run).map(({ held }) => held)).toEqual([true, true, true, true, true]);
    expect(checksOf({ ...run, reliefs: [] }).map(({ held }) => held)).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
  });
});
