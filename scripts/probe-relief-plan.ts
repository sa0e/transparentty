/**
 * A2's live probe (ADR-0044, increment 3): the pure part. On Opus 5.5 it
 * builds a conversation of two rounds, the summary call relief would make,
 * and the request after relief in three shapes; on Claude Haiku 4.5, a
 * request refused for length and one whose output limit runs past the
 * window. Each is built with the program's own wire builder, and each answer
 * is set against what the design hopes. `probe-relief.ts` sends them.
 */

import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { ModelBlock, ModelMessage, ToolOffer } from "../src/core/provider.ts";
import { createSseParser } from "../src/core/sse.ts";
import { stopKindOf, toStreamEvents } from "../src/providers/anthropic/stream.ts";
import {
  type MessagesRequest,
  refusedForWindow,
  toMessagesRequest,
} from "../src/providers/anthropic/wire.ts";
import { type CacheCounts, finalOf, readCache } from "./probe-cache-plan.ts";
import { modelBlocksOf, user } from "./probe-edits-plan.ts";

/** The one number both files hold, which an answer should name; no other line of either holds it. */
export const SHARED = 9417;

/** The first file: 240 shelves, each counted between 1,000 and 8,999, but one, which holds the shared number. */
export const NOTES_A = Array.from({ length: 240 }, (_, i) => {
  const count = i === 157 ? SHARED : 1000 + ((i * 7919) % 8000);
  return `Shelf ${String(i + 1).padStart(3, "0")} holds ${count} marbles.`;
}).join("\n");

/** The second file: 40 boxes, each weighed at 20,000 grams or more, but one. */
export const NOTES_B = Array.from({ length: 40 }, (_, i) => {
  const weight = i === 23 ? SHARED : 20_000 + i * 131;
  return `Box ${i + 1} weighs ${weight} grams.`;
}).join("\n");

export const FILES: Readonly<Record<string, string>> = {
  "notes-a.txt": NOTES_A,
  "notes-b.txt": NOTES_B,
};

/** Two files read one after the other, so the conversation has two rounds of tools. */
export const TASK =
  "Two files are in the folder, notes-a.txt and notes-b.txt. Read them one at a time: " +
  "notes-a.txt first, and notes-b.txt only after you have read it. Then tell me the one " +
  "number that is in both files.";

/** A draft of `relief.md`, which increment 4 writes: what the summary call is told, added after the newest results. */
export const RELIEF_DRAFT =
  "Your context is nearly full. Write a summary of your work on this task so far. It will " +
  "stand in place of everything before it, so that you can go on from the summary alone. " +
  "Say what the task is, what you have read and found, every number or name you will need, " +
  "and your next step. Answer with the summary as text, and ask for no tool.";

/** Room for a reply at effort high: its reasoning and one call, or a summary. */
export const OPUS_MAX_TOKENS = 2048;

/** The model whose window is 200,000 tokens, so a full one is cheap; the newest models' are 1,000,000. */
export const HAIKU = "claude-haiku-4-5-20251001";
export const HAIKU_WINDOW = 200_000;
/** Just past the window, the request asking for almost nothing, so only its input can be too long. */
export const REFUSED_TOKENS = 201_000;
export const REFUSED_MAX_TOKENS = 16;
/** Near the window, with an output limit that runs past it: room for about 4,000 tokens of reply. */
export const CUT_TOKENS = 196_000;
export const CUT_MAX_TOKENS = 64_000;
/** What the cut request asks for after its filler: more than the room left. */
export const CUT_ASK =
  "After the lines above, write the whole numbers from 1 to 20000 in English words, one per " +
  "line, and do not stop until you reach 20000.";

/** One line of filler. */
export function fillerLine(n: number): string {
  return `Line ${n}: the quick brown fox jumps over the lazy dog.`;
}

export function fillerOf(lines: number): string {
  return Array.from({ length: lines }, (_, i) => fillerLine(i + 1)).join("\n");
}

/** What a line of filler costs when no count could be had, as on a stand-in. */
export const ESTIMATED_LINE_TOKENS = 14;

/** How many lines of filler reach a target, from a count of a sample: never fewer than one. */
export function linesFor(target: number, sample: { lines: number; tokens: number }): number {
  return Math.max(1, Math.ceil((target * sample.lines) / sample.tokens));
}

/** A request on Opus 5.5 as the program sends one: its tools, system prompt, markers, effort high, streamed. */
export function opusBodyOf(
  model: string,
  tools: readonly ToolOffer[],
  system: readonly string[],
  messages: readonly ModelMessage[],
): MessagesRequest {
  const request = toMessagesRequest(
    { model, maxTokens: OPUS_MAX_TOKENS, tools, system, messages, cache: "5m", effort: "high" },
    { thinking: "summarized" },
  );
  return { ...request, stream: true };
}

/** A request on Claude Haiku 4.5: one prompt, no tools, no thinking, which it takes only with a budget. */
export function haikuBodyOf(text: string, maxTokens: number): MessagesRequest {
  const request = toMessagesRequest(
    { model: HAIKU, maxTokens, messages: [user(text)], noReasoning: true },
    { thinking: "omitted" },
  );
  return { ...request, stream: true };
}

/** A file as the read tool gives it: its lines numbered from 1. */
export function readResultOf(path: string): string {
  const text = FILES[path];
  if (text === undefined) return `${path} does not exist.`;
  return text
    .split("\n")
    .map((line, i) => `${i + 1}\t${line}`)
    .join("\n");
}

type Call = Extract<ModelBlock, { type: "tool_call" }>;

/** The calls among a reply's blocks. */
export function callsIn(blocks: readonly ModelBlock[]): Call[] {
  return blocks.filter((block): block is Call => block.type === "tool_call");
}

/** The path a read asks for, when its input names one. */
export function pathOf(call: Call): string | undefined {
  try {
    const { path } = JSON.parse(call.input) as { path?: unknown };
    return typeof path === "string" ? path.replace(/^\.\//, "") : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A reply that asked for no read, as the stand-in's never does, gets a call
 * of the script's own in its place, so every request can still be sent.
 */
export function withCall(blocks: readonly ModelBlock[], path: string, n: number): ModelBlock[] {
  if (callsIn(blocks).length > 0) return [...blocks];
  const input = JSON.stringify({ path });
  return [...blocks, { type: "tool_call", callId: `toolu_madeup${n}`, name: "read_file", input }];
}

/** The results of a reply's calls, each the file it names; and, for the summary call, a text after them. */
export function resultsFor(blocks: readonly ModelBlock[], after?: string): ModelMessage {
  const results = callsIn(blocks).map(
    (call): ModelBlock => ({
      type: "tool_result",
      callId: call.callId,
      text: readResultOf(pathOf(call) ?? ""),
      failed: false,
    }),
  );
  return {
    role: "tool",
    blocks: after === undefined ? results : [...results, { type: "text", text: after }],
  };
}

/** The three shapes of the request after relief, by their letters in the brief. */
export const SHAPES = ["A", "B", "C"] as const;
export type Shape = (typeof SHAPES)[number];

/**
 * The request after relief. Each opens with the task and the summary in one
 * user message. A keeps the newest round without its reasoning (ADR-0044,
 * decision 10), B keeps it whole, and C sends its results as text in that
 * message, keeping no assistant turn at all.
 */
export function afterRelief(
  shape: Shape,
  summary: string,
  newest: readonly ModelBlock[],
): ModelMessage[] {
  const opening = (more: readonly string[]): ModelMessage => ({
    role: "user",
    blocks: [TASK, summary, ...more].map((text): ModelBlock => ({ type: "text", text })),
  });
  if (shape === "C") {
    const results = callsIn(newest).map(
      (call) =>
        `The result of your newest call, ${call.name} ${pathOf(call) ?? ""}:\n\n${readResultOf(pathOf(call) ?? "")}`,
    );
    return [opening(results)];
  }
  const kept = shape === "A" ? newest.filter(({ type }) => type !== "thinking") : [...newest];
  return [opening([]), { role: "assistant", blocks: kept }, resultsFor(newest)];
}

/** What one answer said: its status and error, how it stopped, its counts, and what it asked for or wrote. */
export type Reading = {
  readonly status: number;
  readonly error?: { readonly type?: string; readonly message?: string };
  readonly stopReason?: string;
  readonly counts: CacheCounts;
  readonly reads: readonly string[];
  readonly text: string;
  readonly reasoned: boolean;
};

/** Reads an answer, and the reply's blocks as a later request holds them. */
export function readAnswer(
  status: number,
  body: string,
): { readonly reading: Reading; readonly blocks: ModelBlock[] } {
  const cache = readCache(status, body);
  if (status !== 200) {
    const error = errorOf(body);
    const reading = { status, error, counts: {}, reads: [], text: "", reasoned: false };
    return { reading, blocks: [] };
  }
  let draft = EMPTY_DRAFT;
  for (const record of createSseParser().push(body)) {
    for (const event of toStreamEvents(record)) draft = applyStreamEvent(draft, event);
  }
  let blocks: ModelBlock[] = [];
  try {
    blocks = modelBlocksOf(completeReply(draft).blocks);
  } catch {
    // A stream that did not end as a reply leaves no blocks; its counts still say what it cost.
  }
  const reading: Reading = {
    status,
    ...(cache.stopReason === undefined ? {} : { stopReason: cache.stopReason }),
    counts: finalOf(cache),
    reads: callsIn(blocks).map((call) => pathOf(call) ?? call.name),
    text: blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
    reasoned: blocks.some(({ type }) => type === "thinking"),
  };
  return { reading, blocks };
}

function errorOf(body: string): NonNullable<Reading["error"]> {
  try {
    const { error } = JSON.parse(body) as { error?: { type?: unknown; message?: unknown } };
    return {
      ...(typeof error?.type === "string" ? { type: error.type } : {}),
      ...(typeof error?.message === "string" ? { message: error.message } : {}),
    };
  } catch {
    return { message: body.slice(0, 300) };
  }
}

/** The requests, in the order sent. */
export const REQUESTS = [
  "round 1",
  "round 2",
  "summary",
  "shape A",
  "shape B",
  "shape C",
  "refused",
  "cut",
] as const;
export type RequestName = (typeof REQUESTS)[number];

/** One hope, and whether the answer kept it; `undefined` when the request was not answered or there is only a record. */
export type Check = {
  readonly request: RequestName;
  readonly expects: string;
  readonly held: boolean | undefined;
};

/** What the design hopes of each answer, set against what came back. */
export function checksOf(readings: Partial<Record<RequestName, Reading>>): Check[] {
  const answered = (name: RequestName) => {
    const reading = readings[name];
    return reading?.status === 200 ? reading : undefined;
  };
  const round2 = answered("round 2");
  const cached = (round2?.counts.read ?? 0) + (round2?.counts.written ?? 0);
  const names = (reading: Reading) => reading.text.includes(String(SHARED));
  const rules: Array<[RequestName, string, (reading: Reading) => boolean | undefined]> = [
    ["round 1", "asks to read notes-a.txt", (r) => r.reads.includes("notes-a.txt")],
    ["round 2", "asks to read notes-b.txt", (r) => r.reads.includes("notes-b.txt")],
    [
      "summary",
      "reads from the cache all that round 2 read and wrote",
      (r) => cached > 0 && (r.counts.read ?? 0) >= cached,
    ],
    [
      "summary",
      "answers in text and asks for no tool",
      (r) => r.reads.length === 0 && r.text !== "",
    ],
    ["shape A", "is accepted, as ADR-0044 decision 10 plans", () => true],
    ["shape A", "names the shared number", names],
    ["shape B", "is recorded: refused only where the history check applies", () => undefined],
    ["shape C", "is accepted", () => true],
    ["shape C", "names the shared number", names],
    [
      "cut",
      "is answered, not refused, and stops at the window, which increment 1 reads as window",
      (r) => r.stopReason !== undefined && stopKindOf(r.stopReason) === "window",
    ],
  ];
  const refused = readings.refused;
  return [
    ...rules.map(([request, expects, test]): Check => {
      const reading = answered(request);
      if (reading !== undefined) return { request, expects, held: test(reading) };
      // An answer that is not 200 fails every hope that it be answered.
      const held = readings[request] === undefined ? undefined : false;
      return { request, expects, held: request === "shape B" ? undefined : held };
    }),
    {
      request: "refused",
      expects:
        "is refused as invalid_request_error, which increment 1 marks as longer than the window",
      held:
        refused === undefined
          ? undefined
          : refused.status === 400 &&
            refusedForWindow({
              errorType: refused.error?.type,
              message: refused.error?.message,
              requestId: undefined,
              code: undefined,
            }),
    },
  ];
}

/** Prices in dollars per million tokens, of 2026-11-19, for the run's budget only: the program shows no money. */
const PRICES = {
  opus: { input: 4, read: 0.2, written: 5, output: 20 },
  haiku: { input: 1, read: 0.1, written: 1.25, output: 5 },
} as const;

/** What the answers cost, as counted; a refused request is counted for nothing. */
export function dollarsOf(readings: Partial<Record<RequestName, Reading>>): number {
  return Object.entries(readings).reduce((sum, [name, reading]) => {
    if (reading === undefined) return sum;
    const price = name === "refused" || name === "cut" ? PRICES.haiku : PRICES.opus;
    const { input = 0, read = 0, written = 0, output = 0 } = reading.counts;
    return (
      sum +
      (input * price.input + read * price.read + written * price.written + output * price.output) /
        1_000_000
    );
  }, 0);
}
