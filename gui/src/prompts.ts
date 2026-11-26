/**
 * The prompts the page offers (ADR-0030): the project's, then the user's, as
 * `GET /prompts` lists them, read again whenever the log says one was
 * written; and for the Prompts panel, each by its type beside the ones the
 * program ships (ADR-0059). Like the other view models these hold no display
 * text.
 */

import { useEffect, useState } from "react";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import {
  HARNESS_PROMPTS,
  type ListedPrompt,
  type PromptType,
  promptTypeOf,
  STOCK_PROMPTS,
  stockTemplateOf,
} from "../../src/core/system-prompt.ts";
import { fetchPrompts } from "./connection.ts";
import { useSession } from "./session.ts";
import { useFold } from "./use-fold.ts";

/** One folder's prompts, as the picker and the panel group them. */
export type PromptGroup = {
  readonly from: ListedPrompt["from"];
  readonly prompts: readonly ListedPrompt[];
};

/** The prompts by where they live, the project's first; a folder with none is left out. */
export function promptGroupsOf(listed: readonly ListedPrompt[]): readonly PromptGroup[] {
  return (["project", "yours"] as const).flatMap((from) => {
    const prompts = listed.filter((prompt) => prompt.from === from);
    return prompts.length === 0 ? [] : [{ from, prompts }];
  });
}

/**
 * The prompts a conversation can start with: every one but the harness's own
 * (ADR-0054, decision 19), and a project's the fence refuses, since yours of
 * its name would be read in its place.
 */
export function offeredPromptsOf(listed: readonly ListedPrompt[]): readonly ListedPrompt[] {
  return listed.filter(
    ({ name, refused }) => !HARNESS_PROMPTS.includes(name) && refused === undefined,
  );
}

/** A prompt the program ships, as the Prompts panel lists it: read only, its text as shipped (ADR-0059). */
export type StockEntry = {
  readonly from: "stock";
  readonly name: string;
  readonly text: string;
  readonly file?: undefined;
  readonly hidden?: undefined;
  readonly refused?: undefined;
};

/** A prompt the Prompts panel lists: a file of the project's or yours, or one the program ships. */
export type ShownPrompt = ListedPrompt | StockEntry;

/** One type's prompts in the Prompts panel: its folders' files, then the stock ones (ADR-0059). */
export type PromptSection = {
  readonly type: PromptType;
  readonly groups: readonly {
    readonly from: ShownPrompt["from"];
    readonly prompts: readonly ShownPrompt[];
  }[];
};

/**
 * The prompts as the Prompts panel lists them (ADR-0059): an agent's, then
 * the harness's, each type by its name; each type's files by where they
 * live, the project's first, then every one of its stock prompts, listed
 * whether or not your file of its name is written yet.
 */
export function promptSectionsOf(listed: readonly ListedPrompt[]): readonly PromptSection[] {
  return (["agent", "harness"] as const).map((type) => {
    const files = promptGroupsOf(listed.filter(({ name }) => promptTypeOf(name) === type));
    const stock: StockEntry[] = STOCK_PROMPTS.filter((prompt) => prompt.type === type).map(
      ({ name, template }) => ({ from: "stock", name, text: template }),
    );
    return { type, groups: [...files, { from: "stock", prompts: stock }] };
  });
}

/**
 * Why a new prompt of this name is not made, if it is not: you have one,
 * which it would empty, or it is one of the program's own names, whose file
 * is reset to its stock template rather than made.
 */
export function newPromptProblemOf(
  listed: readonly ListedPrompt[],
  name: string,
): "taken" | "stock" | undefined {
  if (stockTemplateOf(name) !== undefined) return "stock";
  return listed.some((prompt) => prompt.from === "yours" && prompt.name === name)
    ? "taken"
    : undefined;
}

/**
 * What the panel sends to take a prompt of yours away: the prompt deleted, or,
 * for one the program ships, its stock template saved over it, so it is reset
 * at once and never leaves the list (ADR-0054, decision 20; ADR-0059).
 */
export function removeCommandOf(name: string): Command {
  const stock = stockTemplateOf(name);
  return stock === undefined
    ? { kind: "delete_prompt", name }
    : { kind: "save_prompt", name, text: stock };
}

/** Counts every write of a prompt the log records, so the list is read again after each. */
export function applyPromptWriteEvent(count: number, event: AgentEvent): number {
  return event.kind === "prompt_saved" ||
    event.kind === "prompt_deleted" ||
    event.kind === "prompt_file_written" ||
    event.kind === "prompt_moved"
    ? count + 1
    : count;
}

/** The prompts as the agent lists them now, and why there are none, if the list could not be read. */
export function usePrompts(): {
  readonly prompts: readonly ListedPrompt[];
  readonly problem?: string;
} {
  const { store, token } = useSession();
  const writes = useFold(store, applyPromptWriteEvent, 0);
  const [listed, setListed] = useState<{ prompts: readonly ListedPrompt[]; problem?: string }>({
    prompts: [],
  });
  // Read when the page starts over, and again after every write the log records.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the count of writes is what asks for a new read.
  useEffect(() => {
    let gone = false;
    void fetchPrompts(token).then((result) => {
      if (gone) return;
      setListed(result.ok ? { prompts: result.prompts } : { prompts: [], problem: result.problem });
    });
    return () => {
      gone = true;
    };
  }, [token, writes]);
  return listed;
}
