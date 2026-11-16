/**
 * Milestone 10's live probe (ADR-0031, decision 9): the pure part. It puts
 * the two markers the harness will place on a request the program's own wire
 * builder made, reads what the provider says it read from and wrote to its
 * cache, and sets each answer against what the documentation leads us to
 * expect. `probe-cache.ts` sends the requests.
 */

import { createSseParser } from "../src/core/sse.ts";
import type { MessagesRequest } from "../src/providers/anthropic/wire.ts";

/** The prompts: one conversation, its next turn, a split of it, and an edit of its first prompt. */
export const PROMPTS = {
  first: "Say hello in three words.",
  second: "Now say goodbye in three words.",
  split: "Say thank you in three words.",
  edited: "Say good morning in three words.",
} as const;

/** A line added to the system prompt for the probes of an hour, so their start is not the one already cached. */
export const HOUR_LINE = "This start is kept for an hour.";

export type Lifetime = "5m" | "1h";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a marker is on the wire: the provider's 5 minutes unless an hour is asked for. */
export function markerOf(lifetime: Lifetime): Json {
  return lifetime === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
}

/**
 * The request with the harness's two markers (ADR-0031, decision 1): on the
 * last block of the system prompt, and on the last block of the last message.
 * A message sent as plain text becomes one text block, which can carry one.
 */
export function withMarkers(request: MessagesRequest, lifetime: Lifetime): Json {
  const marker = markerOf(lifetime);
  const system = (request.system ?? []).map((block, index, all) =>
    index === all.length - 1 ? { ...block, cache_control: marker } : { ...block },
  );
  const messages = request.messages.map((message, index, all) => {
    if (index !== all.length - 1) return message;
    const blocks =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : [...message.content];
    const last = blocks.length - 1;
    return {
      ...message,
      content: blocks.map((block, at) =>
        at === last ? { ...block, cache_control: marker } : block,
      ),
    };
  });
  return { ...request, ...(system.length === 0 ? {} : { system }), messages, stream: true };
}

/** What one usage record said about the cache; a count it left out is absent. */
export type CacheCounts = {
  readonly input?: number;
  readonly read?: number;
  readonly written?: number;
  readonly written5m?: number;
  readonly written1h?: number;
  readonly output?: number;
};

/** What a probe's response said: its counts as the stream began and as it ended, or a refusal. */
export type CacheOutcome = {
  readonly status: number;
  readonly error?: string;
  readonly start?: CacheCounts;
  readonly end?: CacheCounts;
  readonly stopReason?: string;
};

/** Reads a response: an error envelope, or the usage of `message_start` and of the last `message_delta`. */
export function readCache(status: number, body: string): CacheOutcome {
  if (status !== 200) {
    const parsed = parse(body);
    const { error } = parsed;
    const { message } = isObject(error) ? error : {};
    return { status, error: typeof message === "string" ? message : body.slice(0, 300) };
  }
  let outcome: CacheOutcome = { status };
  for (const record of createSseParser().push(body)) {
    const json = parse(record.data);
    const { type, message, usage, delta } = json;
    if (type === "message_start" && isObject(message)) {
      const { usage: started } = message;
      outcome = { ...outcome, start: countsOf(started) };
    }
    if (type === "message_delta") {
      outcome = { ...outcome, end: countsOf(usage) };
      const { stop_reason: stop } = isObject(delta) ? delta : {};
      if (typeof stop === "string") outcome = { ...outcome, stopReason: stop };
    }
  }
  return outcome;
}

function countsOf(usage: unknown): CacheCounts {
  if (!isObject(usage)) return {};
  const number = (value: unknown): number | undefined =>
    typeof value === "number" ? value : undefined;
  const {
    input_tokens: input,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: written,
    output_tokens: output,
    cache_creation: split,
  } = usage;
  const { ephemeral_5m_input_tokens: written5m, ephemeral_1h_input_tokens: written1h } = isObject(
    split,
  )
    ? split
    : {};
  const counts: Record<string, number | undefined> = {
    input: number(input),
    read: number(read),
    written: number(written),
    written5m: number(written5m),
    written1h: number(written1h),
    output: number(output),
  };
  return Object.fromEntries(Object.entries(counts).filter(([, value]) => value !== undefined));
}

/** A response's final counts: the end's where it has them, else the start's. */
export function finalOf(outcome: CacheOutcome): CacheCounts {
  return { ...outcome.start, ...outcome.end };
}

/** All the input a request was counted for: sent at the full price, read and written. */
export function totalOf(counts: CacheCounts): number {
  return (counts.input ?? 0) + (counts.read ?? 0) + (counts.written ?? 0);
}

export const PROBES = ["first", "again", "grown", "split", "edited", "hour", "hour again"] as const;
export type ProbeName = (typeof PROBES)[number];

/** One expectation, and whether the provider's counts kept it. */
export type Check = { readonly probe: ProbeName; readonly expects: string; readonly held: boolean };

/**
 * What the documentation leads us to expect of each probe, set against what
 * came back; a probe that was not answered has no checks.
 */
export function checksOf(outcomes: Partial<Record<ProbeName, CacheOutcome>>): Check[] {
  const at = (name: ProbeName) => {
    const outcome = outcomes[name];
    return outcome?.status === 200 ? finalOf(outcome) : undefined;
  };
  const first = at("first");
  const split = at("split");
  const hour = at("hour");
  const rules: Array<[ProbeName, string, (counts: CacheCounts) => boolean]> = [
    ["first", "writes, and reads nothing", (c) => (c.written ?? 0) > 0 && (c.read ?? 0) === 0],
    [
      "first",
      "writes for 5 minutes alone",
      (c) => c.written5m === undefined || c.written5m === c.written,
    ],
    [
      "again",
      "reads all the first wrote, and writes nothing",
      (c) => c.read === first?.written && (c.written ?? 0) === 0,
    ],
    ["grown", "reads all the first wrote, up to its last marker", (c) => c.read === first?.written],
    ["grown", "writes the new turn", (c) => (c.written ?? 0) > 0],
    [
      "split",
      "reads the tools and the system prompt alone",
      (c) => (c.read ?? 0) > 0 && (c.read ?? 0) < (first?.written ?? 0),
    ],
    [
      "edited",
      "reads as much as the split: the start before the edit",
      (c) => c.read === split?.read,
    ],
    [
      "hour",
      "writes for an hour alone, and reads nothing",
      (c) => (c.written1h ?? 0) > 0 && c.written1h === c.written && (c.read ?? 0) === 0,
    ],
    ["hour again", "reads all the hour wrote", (c) => c.read === hour?.written],
  ];
  return rules.flatMap(([probe, expects, holds]) => {
    const counts = at(probe);
    return counts === undefined ? [] : [{ probe, expects, held: holds(counts) }];
  });
}

function parse(data: string): Json {
  try {
    const value: unknown = JSON.parse(data);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}
