/**
 * A2's live check (ADR-0044, increment 6): the pure part. Numbered files,
 * each with one key line among filler, enough of them that reading them all
 * passes the ceiling of the window the owner's server loaded the model
 * with; the prompt that asks for every key and their sum; and what the
 * session's log says came of it, set against what the design hopes.
 * `relief-live.ts` writes the files and reads the log.
 */

import type { AgentEvent, EventId } from "../src/core/agent-event.ts";
import { historyOf } from "../src/core/history.ts";
import { ceilingOf } from "../src/core/relief.ts";

/** Lines in a file, and the one that holds its key: past the start, so a file must be read whole. */
export const LINES = 330;
export const KEY_LINE = 150;
/** Files read after the ceiling is passed, so the turn is seen going on after relief. */
export const AFTER = 3;
/** What the request holds before any file is read, a guess: the system prompt and the tools. */
export const BASE_TOKENS = 3500;

/** A file's key: four digits, different for every file up to 9,000 of them, since 7,919 is prime. */
export function keyOf(n: number): number {
  return 1000 + ((n * 7919) % 9000);
}

export function fileName(n: number): string {
  return `file-${String(n).padStart(2, "0")}.txt`;
}

/** A file of `LINES` lines of filler, its key on line `KEY_LINE`. */
export function fileText(n: number): string {
  return Array.from({ length: LINES }, (_, i) =>
    i + 1 === KEY_LINE
      ? `The key for ${fileName(n)} is ${keyOf(n)}.`
      : `Line ${String(i + 1).padStart(3, "0")} of ${fileName(n)}: the quick brown fox jumps over the lazy dog.`,
  ).join("\n");
}

/** How many files pass the window's ceiling, then `AFTER` more, given what one file costs in tokens. */
export function filesFor(window: number, fileTokens: number): number {
  return Math.ceil((ceilingOf(window) - BASE_TOKENS) / fileTokens) + AFTER;
}

export function promptFor(count: number): string {
  return (
    `The folder holds ${count} files, ${fileName(1)} to ${fileName(count)}. Read them one at a ` +
    "time, in order. Each holds one line that gives its key. When you have read them all, tell " +
    "me every key, by file, and their sum."
  );
}

/** One relief of the run: why, against what, what came of it, and which keys read before it its summary kept. */
export type ReliefSummary = {
  readonly reason: string;
  readonly held: number;
  readonly window: number;
  readonly ceiling: number;
  readonly applied: boolean;
  readonly why?: string;
  readonly summary?: string;
  /** The files read before it, and those whose key its summary holds. */
  readonly readBefore: number;
  readonly keysKept: number;
};

export type RunSummary = {
  readonly files: number;
  /** The windows the server's list gave before the requests, as they came. */
  readonly windows: readonly number[];
  readonly requests: number;
  readonly reads: number;
  readonly rereads: number;
  readonly reliefs: readonly ReliefSummary[];
  /** Requests refused as longer than the window, and replies told they reached their output limit. */
  readonly refused: number;
  readonly cutOff: number;
  /** Requests whose output limit was fitted to the room left. */
  readonly fitted: number;
  readonly answer: string;
  /** Whether the turn's last reply ended of itself, not failed or stopped. */
  readonly ended: boolean;
  readonly seconds: number | undefined;
};

/** The number of the file a read's path names, when it names one of the check's. */
function fileOf(path: string): number | undefined {
  const match = /file-(\d{2})\.txt$/.exec(path);
  return match === null ? undefined : Number(match[1]);
}

/** What a run's log says, for the check's `files`. */
export function summaryOf(events: readonly AgentEvent[], files: number): RunSummary {
  const readAt = new Map<number, EventId>();
  const started = new Map<EventId, Extract<AgentEvent, { kind: "relief_started" }>>();
  const reliefs: ReliefSummary[] = [];
  let windows: number[] = [];
  let requests = 0;
  let rereads = 0;
  let refused = 0;
  let cutOff = 0;
  let fitted = 0;
  const keysIn = (text: string, before: readonly number[]) =>
    before.filter((n) => text.includes(String(keyOf(n)))).length;
  for (const event of events) {
    if (event.kind === "call_target" && event.name === "read_file" && "path" in event.target) {
      const n = fileOf(event.target.path);
      if (n !== undefined && !readAt.has(n)) readAt.set(n, event.id);
    }
    if (event.kind === "models_asked" && event.why === "request") rereads += 1;
    if (event.kind === "models_listed") {
      const limits = event.models.flatMap((model) =>
        model.inputLimit === undefined ? [] : [model.inputLimit],
      );
      windows = [...windows, ...limits];
    }
    if (event.kind === "model_call_started") {
      requests += 1;
      if (event.fittedFrom !== undefined) fitted += 1;
    }
    if (event.kind === "reply_failed" && event.error.window === true) refused += 1;
    if (event.kind === "harness_message_sent") cutOff += 1;
    if (event.kind === "relief_started") started.set(event.id, event);
    if (
      (event.kind === "relief_applied" || event.kind === "relief_failed") &&
      event.parent !== undefined
    ) {
      const asked = started.get(event.parent);
      if (asked === undefined) continue;
      const before = [...readAt].filter(([, at]) => at < asked.id).map(([n]) => n);
      const { reason, held, window, ceiling } = asked;
      reliefs.push(
        event.kind === "relief_applied"
          ? {
              reason,
              held,
              window,
              ceiling,
              applied: true,
              summary: event.text,
              readBefore: before.length,
              keysKept: keysIn(event.text, before),
            }
          : {
              reason,
              held,
              window,
              ceiling,
              applied: false,
              why: event.why,
              readBefore: before.length,
              keysKept: 0,
            },
      );
    }
  }
  const history = historyOf(events);
  const last = history.messages.findLast((message) => message.role === "assistant");
  const answer =
    last?.blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("") ?? "";
  const ended =
    last?.role === "assistant" &&
    last.outcome.status === "completed" &&
    last.outcome.stop === "end";
  const times = events.map(({ time }) => time);
  const prompt = events.find(({ kind }) => kind === "prompt_submitted")?.time;
  const seconds =
    prompt === undefined || times.length === 0 ? undefined : (Math.max(...times) - prompt) / 1000;
  return {
    files,
    windows,
    requests,
    reads: readAt.size,
    rereads,
    reliefs,
    refused,
    cutOff,
    fitted,
    answer,
    ended,
    seconds,
  };
}

export type Check = { readonly expects: string; readonly held: boolean };

/** What the design hopes of the run, set against its summary. */
export function checksOf(run: RunSummary): Check[] {
  const keys = Array.from({ length: run.files }, (_, i) => keyOf(i + 1));
  const sum = keys.reduce((total, key) => total + key, 0);
  const applied = run.reliefs.filter(({ applied }) => applied);
  return [
    { expects: "relief ran, and a summary was put in place", held: applied.length > 0 },
    {
      expects: "each summary in place holds the key of every file read before it",
      held:
        applied.length > 0 && applied.every(({ readBefore, keysKept }) => keysKept === readBefore),
    },
    {
      expects: "the turn ended with a reply of its own, no request refused as too long",
      held: run.ended && run.refused === 0,
    },
    {
      expects: `the answer names all ${run.files} keys and their sum, ${sum}`,
      held:
        keys.every((key) => run.answer.includes(String(key))) &&
        run.answer.replace(/,/g, "").includes(String(sum)),
    },
    {
      expects: "the server's list was read before every request",
      held: run.requests > 0 && run.rereads >= run.requests,
    },
  ];
}
