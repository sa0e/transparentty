/**
 * Rate limits and spend limits, as the provider's responses said them
 * (ADR-0056). Anthropic sends `anthropic-ratelimit-*` headers with every
 * response, and the log holds them whole; this fold keeps the newest of each
 * model's. A request refused at a spend limit says so in its body, which the
 * log holds as the response's chunks; the fold reads it, and an answered
 * request after it clears it. Nothing is sent for any of this. Pure.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
import type { WireHeaders } from "./wire-observer.ts";

/** One limit: the most allowed, what was left, and when it is full again (RFC 3339). */
export type Limit = { readonly limit: number; readonly remaining: number; readonly reset: string };

/** The four limits a response gives, by the header's middle word. */
export const LIMIT_KINDS = ["requests", "tokens", "input-tokens", "output-tokens"] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/** A model's limits, as the newest response for it gave them. */
export type RateLimits = {
  readonly provider: string;
  readonly model: string;
  /** When that response began to arrive. */
  readonly at: number;
  readonly limits: Readonly<Partial<Record<LimitKind, Limit>>>;
};

/** A request refused at a spend limit: the tier's monthly cap, or one the user set below it. */
export type LimitReached = {
  readonly kind: "spend_cap" | "own_limit";
  readonly at: number;
  /** When access returns, as the refusal said it: `2026-12-01 00:00 UTC`. */
  readonly until?: string;
  readonly message: string;
};

type Caller = { readonly provider: string; readonly model: string };

export type RateLimitState = {
  /** Each call's provider and model, and the call each request was sent for. */
  readonly calls: ReadonlyMap<EventId, Caller>;
  readonly requests: ReadonlyMap<EventId, Caller>;
  /** The bodies of refusals still arriving, by request. */
  readonly refusals: ReadonlyMap<EventId, string>;
  /** The newest limits of each model, by `provider model`. */
  readonly newest: ReadonlyMap<string, RateLimits>;
  readonly reached: LimitReached | undefined;
};

export const NO_RATE_LIMITS: RateLimitState = {
  calls: new Map(),
  requests: new Map(),
  refusals: new Map(),
  newest: new Map(),
  reached: undefined,
};

/** The most of a refusal's body kept; Anthropic's are a few hundred characters. */
const BODY_KEPT = 8_000;

export function applyRateLimitEvent(state: RateLimitState, event: AgentEvent): RateLimitState {
  const { parent } = event;
  switch (event.kind) {
    case "model_call_started":
    case "ration_started":
    case "summary_started":
    case "relief_started": {
      const caller = { provider: event.provider, model: event.model };
      return { ...state, calls: new Map(state.calls).set(event.id, caller) };
    }
    case "wire_request_sent": {
      const caller = parent === undefined ? undefined : state.calls.get(parent);
      if (caller === undefined) return state;
      return { ...state, requests: new Map(state.requests).set(event.id, caller) };
    }
    case "wire_response_started": {
      const caller = parent === undefined ? undefined : state.requests.get(parent);
      if (caller === undefined || parent === undefined) return state;
      const limits = limitsOf(event.headers);
      const newest =
        Object.keys(limits).length === 0
          ? state.newest
          : new Map(state.newest).set(`${caller.provider} ${caller.model}`, {
              ...caller,
              at: event.time,
              limits,
            });
      const answered = event.status >= 200 && event.status < 300;
      const refused = event.status === 400 || event.status === 429;
      return {
        ...state,
        newest,
        reached: answered ? undefined : state.reached,
        refusals: refused ? new Map(state.refusals).set(parent, "") : state.refusals,
      };
    }
    case "wire_response_chunk": {
      const body = parent === undefined ? undefined : state.refusals.get(parent);
      if (body === undefined || parent === undefined || body.length >= BODY_KEPT) return state;
      return { ...state, refusals: new Map(state.refusals).set(parent, body + event.text) };
    }
    case "wire_response_ended": {
      const body = parent === undefined ? undefined : state.refusals.get(parent);
      if (body === undefined || parent === undefined) return state;
      const refusals = new Map(state.refusals);
      refusals.delete(parent);
      return { ...state, refusals, reached: reachedOf(body, event.time) ?? state.reached };
    }
    default:
      return state;
  }
}

/** Each model's newest limits, the newest response first. */
export function rateLimitsOf(state: RateLimitState): readonly RateLimits[] {
  return [...state.newest.values()].sort((a, b) => b.at - a.at);
}

/** The limits a response's headers give; a limit missing a part, or with a part not a count, is left out. */
export function limitsOf(headers: WireHeaders): Partial<Record<LimitKind, Limit>> {
  const limits: Partial<Record<LimitKind, Limit>> = {};
  for (const kind of LIMIT_KINDS) {
    const of = (part: string) => headers[`anthropic-ratelimit-${kind}-${part}`];
    const limit = Number(of("limit"));
    const remaining = Number(of("remaining"));
    const reset = of("reset");
    if (
      Number.isFinite(limit) &&
      Number.isFinite(remaining) &&
      reset !== undefined &&
      of("limit") !== undefined
    )
      limits[kind] = { limit, remaining, reset };
  }
  return limits;
}

/**
 * A refusal's body read for a spend limit, as Anthropic's documentation
 * gives them: the tier's cap answers 429 with `error_code`
 * `enforced_spend_limit_reached`; a limit the user set answers 400 with a
 * message that starts "You have reached your specified". Either says when
 * access returns. Anything else is not a spend limit.
 */
export function reachedOf(body: string, at: number): LimitReached | undefined {
  let error: { message?: unknown; details?: { error_code?: unknown } } | undefined;
  try {
    ({ error } = JSON.parse(body) as { error?: typeof error });
  } catch {
    return undefined;
  }
  const message = typeof error?.message === "string" ? error.message : "";
  const kind =
    error?.details?.error_code === "enforced_spend_limit_reached"
      ? "spend_cap"
      : message.startsWith("You have reached your specified")
        ? "own_limit"
        : undefined;
  if (kind === undefined) return undefined;
  const when = /(\d{4}-\d{2}-\d{2})(?: at |T| )(\d{2}:\d{2})(?::\d{2})?\s*(UTC|Z)?/.exec(message);
  return {
    kind,
    at,
    message,
    ...(when === null ? {} : { until: `${when[1]} ${when[2]} UTC` }),
  };
}
