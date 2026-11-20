/**
 * What each provider listed of its models in a session's log (ADR-0029), for
 * the page's picker and for the check of a model a command names. Pure: the
 * asking is the adapters' and `main.ts`'s.
 */

import type { AgentEvent } from "./agent-event.ts";
import type { ListedModel } from "./provider.ts";

/** A provider's newest answer in the log, and whether it is being asked again. */
export type ModelList = {
  /** What it listed; absent before an answer, or when its newest answer was none. */
  readonly models?: readonly ListedModel[];
  /** Why its newest answer was no list. */
  readonly problem?: string;
  /** When the newest answer was recorded. */
  readonly time?: number;
  readonly asking: boolean;
  /** Read again before a request (ADR-0044): not shown as asking, and a failure keeps the list. */
  readonly rereading?: boolean;
};

/** Each provider's list, by the provider's name. */
export type ModelLists = ReadonlyMap<string, ModelList>;

export const NO_MODEL_LISTS: ModelLists = new Map();

export function applyModelsEvent(lists: ModelLists, event: AgentEvent): ModelLists {
  switch (event.kind) {
    // Asked again, a list stays as it was until the answer arrives.
    case "models_asked": {
      const list = lists.get(event.provider);
      return new Map(lists).set(
        event.provider,
        event.why === "request"
          ? { ...list, asking: list?.asking ?? false, rereading: true }
          : { ...list, asking: true },
      );
    }
    case "models_listed":
      return new Map(lists).set(event.provider, {
        models: event.models,
        time: event.time,
        asking: false,
      });
    case "models_unlisted": {
      const list = lists.get(event.provider);
      // A read before a request that fails leaves the list as it was.
      if (list?.rereading === true) {
        return new Map(lists).set(event.provider, { ...list, rereading: false });
      }
      return new Map(lists).set(event.provider, {
        problem: event.error.message,
        time: event.time,
        asking: false,
      });
    }
    default:
      return lists;
  }
}

/** What a provider's newest list says of one of its models; `undefined` when it does not list it. */
export function listedModel(
  lists: ModelLists,
  provider: string,
  model: string,
): ListedModel | undefined {
  return lists.get(provider)?.models?.find(({ id }) => id === model);
}
