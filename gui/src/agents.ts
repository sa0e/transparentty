/**
 * The agents the page offers (ADR-0030): the project's, then the user's, as
 * `GET /agents` lists them with their memories, read again whenever the log
 * says one was written or a memory may have grown. Like the other view
 * models these hold no display text.
 */

import { useEffect, useState } from "react";
import type { AgentEvent, Answerer, ProfileRules } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import { DEFAULT_PROMPT, type ListedAgent } from "../../src/core/system-prompt.ts";
import { fetchAgents } from "./connection.ts";
import { useSession } from "./session.ts";
import { useFold } from "./use-fold.ts";

/** One folder's agents, as the panel groups them. */
export type AgentGroup = {
  readonly from: ListedAgent["from"];
  readonly agents: readonly ListedAgent[];
};

/** The agents by where they live, the project's first; a folder with none is left out. */
export function agentGroupsOf(listed: readonly ListedAgent[]): readonly AgentGroup[] {
  return (["project", "yours"] as const).flatMap((from) => {
    const agents = listed.filter((agent) => agent.from === from);
    return agents.length === 0 ? [] : [{ from, agents }];
  });
}

/**
 * Counts every write the list could show: an agent saved or deleted, a
 * memory saved, and every tool run that ends, since an agent's `remember`
 * may have added to its memory.
 */
export function applyAgentWriteEvent(count: number, event: AgentEvent): number {
  return event.kind === "agent_saved" ||
    event.kind === "agent_deleted" ||
    event.kind === "memory_saved" ||
    event.kind === "tool_run_finished"
    ? count + 1
    : count;
}

/**
 * The fields of a profile as the page edits them; its provider and model are
 * a preference, or none, and its rules say what its agents do about each tool
 * that asks, a tool left out asking (ADR-0046).
 */
export type AgentDraft = {
  readonly description: string;
  readonly prompt: string;
  readonly provider?: string;
  readonly model?: string;
  readonly rules?: ProfileRules;
};

/** What the form starts from: the agent's definition, or nothing for one that does not fit or is new. */
export function draftOf(listed: ListedAgent | undefined): AgentDraft {
  const agent = listed?.agent;
  if (agent === undefined) return { description: "", prompt: DEFAULT_PROMPT };
  const { description, prompt, provider, model, rules } = agent;
  return {
    description,
    prompt,
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(rules === undefined ? {} : { rules }),
  };
}

/** The draft with its preferred model, or with none, so its agents' model is chosen at start (ADR-0030, decision 6). */
export function withPreference(draft: AgentDraft, chosen: Answerer | undefined): AgentDraft {
  const { provider: _, model: __, ...kept } = draft;
  return chosen === undefined ? kept : { ...kept, ...chosen };
}

/** The draft with a tool always allowed, always denied, or, with neither, asking each time. */
export function withRule(
  draft: AgentDraft,
  tool: string,
  effect: "allow" | "deny" | undefined,
): AgentDraft {
  const { [tool]: _, ...others } = draft.rules ?? {};
  return { ...draft, rules: effect === undefined ? others : { ...others, [tool]: effect } };
}

/**
 * The command that writes one of the user's agents from the form. It always
 * names the rules, so a profile set back to asking about every tool loses them.
 */
export function saveAgentCommand(name: string, draft: AgentDraft): Command {
  return { kind: "save_agent", name, ...draft, rules: draft.rules ?? {} };
}

/** Whether a conversation can be started as this agent from the page: it fits, and the project's does not hide it. */
export function canStartAs(listed: ListedAgent): boolean {
  return listed.agent !== undefined && listed.hidden !== true;
}

/** The agents as the agent lists them now, and why there are none, if the list could not be read. */
export function useAgents(): {
  readonly agents: readonly ListedAgent[];
  readonly problem?: string;
} {
  const { store, token } = useSession();
  const writes = useFold(store, applyAgentWriteEvent, 0);
  const [listed, setListed] = useState<{ agents: readonly ListedAgent[]; problem?: string }>({
    agents: [],
  });
  // Read when the page starts over, and again after every write the log records.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the count of writes is what asks for a new read.
  useEffect(() => {
    let gone = false;
    void fetchAgents(token).then((result) => {
      if (gone) return;
      setListed(result.ok ? { agents: result.agents } : { agents: [], problem: result.problem });
    });
    return () => {
      gone = true;
    };
  }, [token, writes]);
  return listed;
}
