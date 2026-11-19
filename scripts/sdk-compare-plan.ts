// Milestone 12's live comparison (ADR-0040, increment 3), its pure part: the
// three cases, what is kept of each exchange, the replay of one adapter's bytes
// through the other, and how the two are compared and written down. The script
// that sends is `sdk-compare.ts`.

import { ApiError } from "../src/core/errors.ts";
import type { ModelRequest, ToolOffer } from "../src/core/provider.ts";
import type { StreamEvent } from "../src/core/stream-event.ts";
import { mergeUsage, type UsageUpdate } from "../src/core/usage.ts";
import type {
  WireHeaders,
  WireObserver,
  WireRequest,
  WireResponseStart,
} from "../src/core/wire-observer.ts";
import type { FetchLike } from "../src/providers/sse-stream.ts";
import { reportOf } from "./probe-tools-plan.ts";

export type CaseName = "text" | "tool_call" | "reasoning";

/** The program's own limit on a reply (`config.ts`). */
const PROGRAM_MAX_TOKENS = 16_000;

/** Each case is a new agent's first prompt; nothing runs a tool. */
export const CASES: readonly { name: CaseName; prompt: string; maxTokens: number }[] = [
  { name: "text", prompt: "Say hi in five words.", maxTokens: PROGRAM_MAX_TOKENS },
  { name: "tool_call", prompt: "What time is it? Use the clock.", maxTokens: PROGRAM_MAX_TOKENS },
  // C3's probe had reasoning from this prompt; the cap bounds what two replies may cost.
  {
    name: "reasoning",
    prompt: "Is 391 a prime number? Answer in one sentence.",
    maxTokens: 2_000,
  },
];

/** A model no list holds: a request for it is refused before anything is billed. */
export const NO_SUCH_MODEL = "claude-no-such-model";

/** What every request shares: the model, the stock system prompt and every tool. */
export type Base = {
  readonly model: string;
  readonly system: readonly string[];
  readonly tools: readonly ToolOffer[];
};

/** A request as a new agent sends its first prompt: cache markers for 5 minutes, at high effort. */
export function requestOf(prompt: string, maxTokens: number, base: Base): ModelRequest {
  return {
    model: base.model,
    maxTokens,
    system: base.system,
    tools: base.tools,
    messages: [{ role: "user", blocks: [{ type: "text", text: prompt }] }],
    cache: "5m",
    effort: "high",
  };
}

/** One exchange as an observer saw it, with when its body began and ended. */
export type Exchange = {
  readonly request: WireRequest;
  response?: WireResponseStart;
  readonly chunks: string[];
  end?: "ended" | "failed";
  /** Milliseconds from sending to the body's first piece, and to its end. */
  firstChunkMs?: number;
  endMs?: number;
};

/** An observer that keeps every exchange whole. */
export function recorder(now: () => number): { observer: WireObserver; exchanges: Exchange[] } {
  const exchanges: Exchange[] = [];
  const sentAt = new Map<WireRequest, number>();
  const find = (request: WireRequest) => exchanges.find((each) => each.request === request);
  const since = (request: WireRequest) => now() - (sentAt.get(request) ?? now());
  const end = (request: WireRequest, how: "ended" | "failed") => {
    const exchange = find(request);
    if (exchange === undefined) return;
    exchange.end = how;
    exchange.endMs = since(request);
  };
  const observer: WireObserver = {
    requestSent(request) {
      sentAt.set(request, now());
      exchanges.push({ request, chunks: [] });
    },
    responseStarted(request, response) {
      const exchange = find(request);
      if (exchange !== undefined) exchange.response = response;
    },
    responseChunk(request, text) {
      const exchange = find(request);
      if (exchange === undefined) return;
      exchange.firstChunkMs ??= since(request);
      exchange.chunks.push(text);
    },
    responseEnded: (request) => end(request, "ended"),
    requestFailed: (request) => end(request, "failed"),
  };
  return { observer, exchanges };
}

/**
 * A `fetch` that answers with what an exchange received: its status, its
 * headers and the same pieces in the same order. The pieces were decoded
 * already, so the headers that describe an encoding are left out.
 */
export function replayOf(exchange: Exchange): FetchLike {
  return async () => {
    const pieces = [...exchange.chunks];
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = pieces.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(encoder.encode(next));
      },
    });
    const headers = Object.entries(exchange.response?.headers ?? {}).filter(
      ([name]) => !/^(content-encoding|content-length)$/i.test(name),
    );
    return new Response(body, { status: exchange.response?.status ?? 200, headers });
  };
}

/** How two sets of headers differ, by name, without regard to case. */
export type HeaderComparison = {
  readonly same: readonly string[];
  readonly differ: readonly { name: string; ours: string; sdk: string }[];
  readonly onlyOurs: WireHeaders;
  readonly onlySdk: WireHeaders;
};

export function compareHeaders(ours: WireHeaders, sdk: WireHeaders): HeaderComparison {
  const lower = (headers: WireHeaders) =>
    new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const [a, b] = [lower(ours), lower(sdk)];
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  const onlyOf = (from: Map<string, string>, other: Map<string, string>) =>
    Object.fromEntries(names.flatMap((n) => (other.has(n) ? [] : [[n, from.get(n) ?? ""]])));
  return {
    same: names.filter((n) => a.has(n) && a.get(n) === b.get(n)),
    differ: names.flatMap((name) => {
      const [x, y] = [a.get(name), b.get(name)];
      return x !== undefined && y !== undefined && x !== y ? [{ name, ours: x, sdk: y }] : [];
    }),
    onlyOurs: onlyOf(a, b),
    onlySdk: onlyOf(b, a),
  };
}

/** Whether two lists (of events, or of models) say the same, key order aside; where they first part, when not. */
export type EventComparison =
  | { readonly same: true; readonly events: number }
  | {
      readonly same: false;
      readonly at: number;
      readonly expected?: unknown;
      readonly got?: unknown;
    };

export function compareEvents(
  expected: readonly unknown[],
  got: readonly unknown[],
): EventComparison {
  for (let at = 0; at < Math.max(expected.length, got.length); at++) {
    if (canonical(expected[at]) !== canonical(got[at])) {
      return { same: false, at, expected: expected[at], got: got[at] };
    }
  }
  return { same: true, events: expected.length };
}

/** JSON with every object's keys sorted, so two equal values give the same text. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

/** What a reply was, in brief: its blocks, why it stopped and what it counted. */
export function shapeOf(events: readonly StreamEvent[]): {
  blocks: string[];
  stop?: string;
  usage: UsageUpdate;
} {
  let usage: UsageUpdate = {};
  let stop: string | undefined;
  const blocks: string[] = [];
  for (const event of events) {
    if (event.type === "block_start") {
      blocks.push(
        event.block.type === "tool_call" ? `tool_call ${event.block.name}` : event.block.type,
      );
    }
    if (event.type === "message_start" || event.type === "message_delta") {
      usage = mergeUsage(usage, event.usage);
    }
    if (event.type === "message_delta" && event.stopReason !== undefined) stop = event.stopReason;
  }
  return { blocks, ...(stop === undefined ? {} : { stop }), usage };
}

/** What an adapter threw, as the core sees it. */
export function errorFactsOf(error: unknown): Record<string, unknown> {
  if (error instanceof ApiError) {
    const { name, status, errorType, requestId, retryable, message } = error;
    return { name, status, errorType, requestId, retryable, message };
  }
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: String(error) };
}

/** Cents at Opus 5.5's prices per million: $4 in, $0.20 read from the cache, $5 written, $20 out. */
export function centsOf(usage: UsageUpdate): number {
  const { inputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, outputTokens = 0 } = usage;
  const dollars =
    (inputTokens * 4 + cacheReadTokens * 0.2 + cacheWriteTokens * 5 + outputTokens * 20) / 1e6;
  return dollars * 100;
}

/**
 * The results file: signatures as their length, the provider's ids as
 * placeholders. The script puts in no response header's value, since one
 * names the account (`anthropic-organization-id`).
 */
export function writtenOf(report: unknown): string {
  return `${reportOf(JSON.stringify(report, null, 2))}\n`;
}
