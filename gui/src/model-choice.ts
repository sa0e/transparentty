/**
 * The choice of who answers a conversation (ADR-0029): each provider set up,
 * with every model its newest list holds and always the model set up for it,
 * which comes first. Like the other view models these are pure functions and
 * hold no display text.
 */

import type { Answerer, ProviderOffer } from "../../src/core/agent-event.ts";
import type { ModelLists } from "../../src/core/models.ts";

/** One model as the picker offers it. */
export type ModelOption = Answerer & {
  /** The name its provider shows for it, when its list gives one. */
  readonly name?: string;
  /** It is the model set up for its provider in `.env`. */
  readonly setUp: boolean;
  /** Its list says it takes no reasoning setting, so none is asked of it. */
  readonly noReasoning: boolean;
};

/** A provider's models, and what is known of its list. */
export type ModelGroup = {
  readonly provider: string;
  readonly options: readonly ModelOption[];
  /** How many models its newest list holds; `undefined` before an answer, or with none. */
  readonly listed: number | undefined;
  /** Why its newest answer was no list. */
  readonly problem: string | undefined;
  readonly asking: boolean;
};

export function groupsOf(
  providers: readonly ProviderOffer[],
  lists: ModelLists,
): readonly ModelGroup[] {
  return providers.map(({ name: provider, model: setUp }) => {
    const list = lists.get(provider);
    const models = list?.models ?? [];
    const own = models.find(({ id }) => id === setUp) ?? { id: setUp };
    const options = [own, ...models.filter(({ id }) => id !== setUp)].map(
      ({ id, name, reasons }): ModelOption => ({
        provider,
        model: id,
        ...(name === undefined ? {} : { name }),
        setUp: id === setUp,
        noReasoning: reasons === false,
      }),
    );
    return {
      provider,
      options,
      listed: list?.models?.length,
      problem: list?.problem,
      asking: list?.asking ?? false,
    };
  });
}

/** What the picker chooses before the reader does: the first provider, with its model set up. */
export function firstChoice(providers: readonly ProviderOffer[]): Answerer | undefined {
  const [first] = providers;
  return first === undefined ? undefined : { provider: first.name, model: first.model };
}

/**
 * The choice the picker shows, and so the one a command sends: `value` while
 * the picker offers it, else the first choice. A model the newest list no
 * longer holds is not offered, and a list box whose value is none of its
 * options shows its first one; sending `value` then would send a model other
 * than the one on screen.
 */
export function offeredOr(
  groups: readonly ModelGroup[],
  value: Answerer | undefined,
  providers: readonly ProviderOffer[],
): Answerer | undefined {
  const offered =
    value !== undefined &&
    groups.some(({ options }) =>
      options.some(({ provider, model }) => provider === value.provider && model === value.model),
    );
  return offered ? value : firstChoice(providers);
}

/** A choice as one string, for an option's value. */
export function keyOf({ provider, model }: Answerer): string {
  return JSON.stringify([provider, model]);
}

/** A choice back from its key. */
export function choiceOf(key: string): Answerer {
  const [provider, model] = JSON.parse(key) as [string, string];
  return { provider, model };
}
