/**
 * What each provider listed of its models in a session's log (ADR-0029), for
 * the page's picker and for the check of a model a command names. Pure: the
 * asking is the adapters' and `main.ts`'s.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
import type { ListedModel } from "./provider.ts";

/** A provider's newest answer in the log, and whether it is being asked again. */
export type ModelList = {
  /** What it listed; absent before an answer, or when its newest answer was none. */
  readonly models?: readonly ListedModel[];
  /** Why its newest answer was no list. */
  readonly problem?: string;
  /** When the newest answer was recorded. */
  readonly time?: number;
  /** Whether an asking has no answer yet: the newest one, or one older than the answer shown. */
  readonly asking: boolean;
  /** The id of the newest asking. */
  readonly asked?: EventId;
  /** The id of the asking the answer shown belongs to, when the answer names one. */
  readonly answered?: EventId;
};

/** Each provider's list, by the provider's name. */
export type ModelLists = ReadonlyMap<string, ModelList>;

export const NO_MODEL_LISTS: ModelLists = new Map();

export function applyModelsEvent(lists: ModelLists, event: AgentEvent): ModelLists {
  switch (event.kind) {
    // Asked again, a list stays as it was until the answer arrives.
    case "models_asked":
      return new Map(lists).set(event.provider, {
        ...lists.get(event.provider),
        asking: true,
        asked: event.id,
      });
    case "models_listed":
      return answered(lists, event, event.provider, { models: event.models });
    case "models_unlisted":
      return answered(lists, event, event.provider, { problem: event.error.message });
    default:
      return lists;
  }
}

/**
 * An answer, under the asking it answers. Askings can overlap, as a Refresh
 * while the start's asking still waits: an answer to an older asking than
 * the one shown is too late to count, and the provider is still being asked
 * until its newest asking has answered.
 */
function answered(
  lists: ModelLists,
  event: AgentEvent,
  provider: string,
  answer: Pick<ModelList, "models" | "problem">,
): ModelLists {
  const before = lists.get(provider);
  const asking = event.parent;
  if (asking !== undefined && before?.answered !== undefined && asking < before.answered) {
    return lists;
  }
  const { asked } = before ?? {};
  return new Map(lists).set(provider, {
    ...answer,
    time: event.time,
    asking: asking !== undefined && asked !== undefined && asking < asked,
    ...(asked === undefined ? {} : { asked }),
    ...(asking === undefined ? {} : { answered: asking }),
  });
}

/** What a provider's newest list says of one of its models; `undefined` when it does not list it. */
export function listedModel(
  lists: ModelLists,
  provider: string,
  model: string,
): ListedModel | undefined {
  return lists.get(provider)?.models?.find(({ id }) => id === model);
}
