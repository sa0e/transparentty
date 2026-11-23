/**
 * What each provider listed of its models in a session's log (ADR-0029), for
 * the page's picker and for the check of a model a command names. Pure: the
 * asking is the adapters' and `main.ts`'s.
 */

import type { AgentEvent, EventBody, EventId } from "./agent-event.ts";
import type { ListedModel } from "./provider.ts";

/** Why a provider was asked for its models. */
type Why = Extract<EventBody, { readonly kind: "models_asked" }>["why"];

/** A provider's newest answer in the log, and whether it is being asked again. */
export type ModelList = {
  /** What it listed; absent before an answer, or when its newest answer was none. */
  readonly models?: readonly ListedModel[];
  /** Why its newest answer was no list. */
  readonly problem?: string;
  /** When the newest answer was recorded. */
  readonly time?: number;
  /** Whether an ask other than a read before a request (ADR-0044) waits for its answer. */
  readonly asking: boolean;
  /**
   * The asks that wait for their answer, by their `models_asked` id, with why
   * each was made; absent when none does. Each answer settles the ask it is
   * recorded under, so asks that overlap keep their answers apart.
   */
  readonly open?: ReadonlyMap<EventId, Why>;
};

/** Each provider's list, by the provider's name. */
export type ModelLists = ReadonlyMap<string, ModelList>;

export const NO_MODEL_LISTS: ModelLists = new Map();

export function applyModelsEvent(lists: ModelLists, event: AgentEvent): ModelLists {
  switch (event.kind) {
    // Asked again, a list stays as it was until the answer arrives.
    case "models_asked": {
      const list = lists.get(event.provider);
      const open = new Map(list?.open).set(event.id, event.why);
      return new Map(lists).set(event.provider, { ...answerOf(list), ...asksOf(open) });
    }
    case "models_listed": {
      const { left } = settle(lists.get(event.provider), event.parent);
      return new Map(lists).set(event.provider, {
        models: event.models,
        time: event.time,
        ...asksOf(left),
      });
    }
    case "models_unlisted": {
      const list = lists.get(event.provider);
      const { why, left } = settle(list, event.parent);
      // A read before a request that fails leaves the list as it was.
      if (why === "request") {
        return new Map(lists).set(event.provider, { ...answerOf(list), ...asksOf(left) });
      }
      return new Map(lists).set(event.provider, {
        problem: event.error.message,
        time: event.time,
        ...asksOf(left),
      });
    }
    // A saved session opened again: the asks of the run that wrote it are never answered.
    case "session_started": {
      if (event.resumedAfter === undefined) return lists;
      return new Map(
        [...lists].map(([provider, list]) => [provider, { ...answerOf(list), asking: false }]),
      );
    }
    default:
      return lists;
  }
}

/** A list's newest answer, without its asks. */
function answerOf(list: ModelList | undefined): Omit<ModelList, "asking" | "open"> {
  if (list === undefined) return {};
  const { asking: _, open: __, ...answer } = list;
  return answer;
}

/** The asks that wait, and whether that shows as asking. */
function asksOf(open: ReadonlyMap<EventId, Why>): Pick<ModelList, "asking" | "open"> {
  const asking = [...open.values()].some((why) => why !== "request");
  return open.size === 0 ? { asking } : { asking, open };
}

/**
 * Why the ask an answer is recorded under was made, and the asks left
 * waiting. An answer under none of them, as a log written by hand may have,
 * settles them all; while a read before a request waits, it counts as that read's.
 */
function settle(
  list: ModelList | undefined,
  parent: EventId | undefined,
): { readonly why: Why | undefined; readonly left: ReadonlyMap<EventId, Why> } {
  const open = list?.open ?? new Map<EventId, Why>();
  const why = parent === undefined ? undefined : open.get(parent);
  if (parent === undefined || why === undefined) {
    const reread = [...open.values()].includes("request");
    return { why: reread ? "request" : undefined, left: new Map() };
  }
  const left = new Map(open);
  left.delete(parent);
  return { why, left };
}

/** What a provider's newest list says of one of its models; `undefined` when it does not list it. */
export function listedModel(
  lists: ModelLists,
  provider: string,
  model: string,
): ListedModel | undefined {
  return lists.get(provider)?.models?.find(({ id }) => id === model);
}
