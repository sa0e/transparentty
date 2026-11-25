/**
 * The prompts the page offers (ADR-0030): the project's, then the user's, as
 * `GET /prompts` lists them, read again whenever the log says one was
 * written. Like the other view models these hold no display text.
 */

import { useEffect, useState } from "react";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import {
  CHAT_PROMPT,
  CHAT_TEMPLATE,
  DEFAULT_PROMPT,
  HARNESS_PROMPTS,
  type ListedPrompt,
  STOCK_TEMPLATE,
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

/** The stock template a side's default is reset to, `code`'s or `chat`'s (ADR-0054, decision 20); none for another prompt. */
export function stockTemplateOf(name: string): string | undefined {
  if (name === DEFAULT_PROMPT) return STOCK_TEMPLATE;
  if (name === CHAT_PROMPT) return CHAT_TEMPLATE;
  return undefined;
}

/**
 * What the panel sends to take a prompt of yours away: the prompt deleted, or,
 * for `code` and `chat`, the stock template saved over it, so it is reset at
 * once and never leaves the list.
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
