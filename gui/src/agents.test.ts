import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { ListedAgent } from "../../src/core/system-prompt.ts";
import {
  agentGroupsOf,
  applyAgentWriteEvent,
  canStartAs,
  draftOf,
  saveAgentCommand,
} from "./agents.ts";
import { agentNamesText, agentStateText } from "./text.ts";

const reviewer: ListedAgent = {
  name: "reviewer",
  from: "project",
  file: "/w/reviewer.json",
  agent: {
    name: "reviewer",
    from: "project",
    file: "/w/reviewer.json",
    description: "Reviews",
    prompt: "review",
    provider: "anthropic",
    model: "claude-opus-5-5",
  },
};
const broken: ListedAgent = {
  name: "broken",
  from: "yours",
  file: "/a/broken.json",
  problems: ["x"],
};
const hidden: ListedAgent = { ...reviewer, from: "yours", file: "/a/reviewer.json", hidden: true };

describe("agentGroupsOf", () => {
  test("groups the agents by where they live, the project's first, leaving out a folder with none", () => {
    expect(
      agentGroupsOf([broken, reviewer]).map(({ from, agents }) => [from, agents.length]),
    ).toEqual([
      ["project", 1],
      ["yours", 1],
    ]);
    expect(agentGroupsOf([broken]).map(({ from }) => from)).toEqual(["yours"]);
  });
});

describe("applyAgentWriteEvent", () => {
  test("counts each write of an agent or a memory, and each tool run that ends, which may have added a note", () => {
    const event = (kind: string) => ({ kind, id: 1, time: 0 }) as unknown as AgentEvent;
    const kinds = [
      "agent_saved",
      "agent_deleted",
      "memory_saved",
      "tool_run_finished",
      "prompt_saved",
    ];
    expect(kinds.map(event).reduce(applyAgentWriteEvent, 0)).toBe(4);
  });
});

describe("the form", () => {
  test("starts from the definition, or from the default prompt and nothing else, and saves its fields as a command", () => {
    expect(draftOf(reviewer)).toEqual({
      description: "Reviews",
      prompt: "review",
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    expect(draftOf(broken)).toEqual({ description: "", prompt: "system-prompt" });
    expect(draftOf(undefined)).toEqual({ description: "", prompt: "system-prompt" });
    expect(saveAgentCommand("notes", { description: "Notes", prompt: "p" })).toEqual({
      kind: "save_agent",
      name: "notes",
      description: "Notes",
      prompt: "p",
    });
  });

  test("starts a conversation only as an agent that fits and is not hidden, and says why in the list", () => {
    expect([reviewer, broken, hidden].map(canStartAs)).toEqual([true, false, false]);
    expect([reviewer, broken, hidden].map(agentStateText)).toEqual(["", "does not fit", "hidden"]);
    expect(agentNamesText("review", undefined)).toBe(
      "Prompt review · answered by the first provider",
    );
    expect(agentNamesText("review", { provider: "anthropic", model: "m" })).toBe(
      "Prompt review · answered by anthropic · m",
    );
  });
});
