import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { ListedAgent } from "../../src/core/system-prompt.ts";
import {
  agentGroupsOf,
  applyAgentWriteEvent,
  canStartAs,
  draftOf,
  saveAgentCommand,
  withPreference,
  withRule,
} from "./agents.ts";
import { agentStateText, preferenceText, profileModelText, profileRuleText } from "./text.ts";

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
    const draft = { description: "D", prompt: "p", provider: "local", model: "m" };
    expect(withPreference(draft, undefined)).toEqual({ description: "D", prompt: "p" });
    expect(withPreference(draft, { provider: "anthropic", model: "o" })).toEqual({
      ...draft,
      provider: "anthropic",
      model: "o",
    });
    expect(saveAgentCommand("notes", { description: "Notes", prompt: "p" })).toEqual({
      kind: "save_agent",
      name: "notes",
      description: "Notes",
      prompt: "p",
      rules: {},
    });
  });

  test("starts from the profile's rules, keeps them with a new preference, and sets each tool's choice (ADR-0046)", () => {
    const coder: ListedAgent = {
      ...reviewer,
      agent: {
        ...(reviewer.agent as NonNullable<ListedAgent["agent"]>),
        rules: { write_file: "allow" },
      },
    };
    const draft = draftOf(coder);
    expect(draft.rules).toEqual({ write_file: "allow" });
    expect(withPreference(draft, undefined).rules).toEqual({ write_file: "allow" });
    const denied = withRule(draft, "run_command", "deny");
    expect(denied.rules).toEqual({ write_file: "allow", run_command: "deny" });
    // Back to asking: the tool is left out, and the save names what is left.
    const asking = withRule(denied, "write_file", undefined);
    expect(saveAgentCommand("coder", asking)).toEqual({
      kind: "save_agent",
      name: "coder",
      ...draft,
      rules: { run_command: "deny" },
    });
    expect(withRule(draftOf(undefined), "edit_file", undefined).rules).toEqual({});
    expect((["allow", "deny", undefined] as const).map(profileRuleText)).toEqual([
      "Always allow",
      "Always deny",
      "Ask each time",
    ]);
  });

  test("starts a conversation only as an agent that fits and is not hidden, and says why in the list", () => {
    expect([reviewer, broken, hidden].map(canStartAs)).toEqual([true, false, false]);
    expect([reviewer, broken, hidden].map(agentStateText)).toEqual(["", "does not fit", "hidden"]);
    expect(profileModelText({})).toBe("None: chosen at start");
    expect(profileModelText({ provider: "local" })).toBe("local · the model set up for it");
    expect(profileModelText({ provider: "anthropic", model: "m" })).toBe("anthropic · m");
    const says = (passedOver: boolean, same: boolean, model?: string) =>
      preferenceText(
        "reviewer",
        { provider: "local", ...(model ? { model } : {}) },
        passedOver,
        same,
      );
    expect(says(false, true, "m")).toBe("reviewer's preferred model");
    expect(says(false, false, "m")).toBe("reviewer prefers local · m");
    expect(says(true, false)).toBe(
      "reviewer prefers local's model set up, which isn't offered here",
    );
  });
});
