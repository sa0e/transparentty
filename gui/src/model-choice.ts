/**
 * The choice of who answers a conversation (ADR-0029): each provider set up,
 * with every model its newest list holds and always the model set up for it,
 * which comes first. Like the other view models these are pure functions and
 * hold no display text.
 */

import type { Answerer, ProviderOffer } from "../../src/core/agent-event.ts";
import type { Effort } from "../../src/core/effort.ts";
import type { ModelLists } from "../../src/core/models.ts";

/** One model as the picker offers it. */
export type ModelOption = Answerer & {
  /** The name its provider shows for it, when its list gives one. */
  readonly name?: string;
  /** It is the model set up for its provider in `.env`. */
  readonly setUp: boolean;
  /** Its list says it takes no reasoning setting, so none is asked of it. */
  readonly noReasoning: boolean;
  /** The effort levels its list gives (ADR-0037); absent when it gives none. */
  readonly efforts?: readonly Effort[];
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
      ({ id, name, reasons, efforts }): ModelOption => ({
        provider,
        model: id,
        ...(name === undefined ? {} : { name }),
        setUp: id === setUp,
        noReasoning: reasons === false,
        ...(efforts === undefined ? {} : { efforts }),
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

/**
 * The effort levels a choice's model takes (ADR-0037), or why there are
 * none: its provider has given no list yet, or its list gives the model none.
 */
export type Levels =
  | { readonly levels: readonly Effort[] }
  | { readonly none: "no_list" | "not_offered" };

export function levelsOf(groups: readonly ModelGroup[], choice: Answerer | undefined): Levels {
  const group = groups.find(({ provider }) => provider === choice?.provider);
  if (group === undefined || group.listed === undefined) return { none: "no_list" };
  const levels = group.options.find(({ model }) => model === choice?.model)?.efforts ?? [];
  return levels.length === 0 ? { none: "not_offered" } : { levels };
}

/** What the picker chooses before the reader does: the first provider, with its model set up. */
export function firstChoice(providers: readonly ProviderOffer[]): Answerer | undefined {
  const [first] = providers;
  return first === undefined ? undefined : { provider: first.name, model: first.model };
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

/** What a profile prefers to be answered by: a provider and model, a provider alone, or nothing. */
export type Preference = { readonly provider?: string; readonly model?: string };

/**
 * What a new agent from a profile is answered by before the reader chooses
 * (ADR-0030, decision 6): its preferred model when the picker offers it, a
 * provider alone meaning the model set up for it; else the first choice, and
 * then the preference is said to be passed over.
 */
export function startingChoice(
  groups: readonly ModelGroup[],
  { provider, model }: Preference,
): { readonly chosen: Answerer | undefined; readonly passedOver: boolean } {
  const first = groups[0]?.options[0];
  const fallback =
    first === undefined ? undefined : { provider: first.provider, model: first.model };
  if (provider === undefined) return { chosen: fallback, passedOver: false };
  const options = groups.find((group) => group.provider === provider)?.options ?? [];
  const offered = model === undefined ? options[0] : options.find((each) => each.model === model);
  return offered === undefined
    ? { chosen: fallback, passedOver: true }
    : { chosen: { provider, model: offered.model }, passedOver: false };
}
