import { describe, expect, test } from "bun:test";
import type { Delegated, RunContext } from "../core/tool.ts";
import { createDelegate } from "./delegate.ts";

const signal = new AbortController().signal;
const noneSeen = { seen: () => undefined };
const reader = {
  name: "reader",
  description: "Reads code and reports.",
  provider: "openai",
  model: "qwen3-coder",
};
const writer = { name: "writer", description: "Writes drafts." };

/** Runs the tool with a `delegate` that records what it was asked and answers as given. */
async function delegating(input: unknown, delegated: Delegated) {
  const asked: unknown[] = [];
  const context: RunContext = {
    ...noneSeen,
    delegate: async (task, profile) => {
      asked.push({ task, profile });
      return delegated;
    },
  };
  const result = await createDelegate([reader, writer]).run(input, signal, context);
  return { asked, result };
}

describe("createDelegate", () => {
  test("is delegate, which only reads and starts subagents, so nobody is asked about it first", () => {
    const tool = createDelegate([]);
    expect([tool.name, tool.readOnly, tool.delegates]).toEqual(["delegate", true, true]);
    expect(tool.check({ task: "Count the tests." }).ok).toBe(true);
    expect(tool.check({ profile: "reader" }).ok).toBe(false);
  });

  test("lists each profile with what it runs on, or says there are none", () => {
    expect(createDelegate([reader, writer]).description).toContain(
      "\n- reader: Reads code and reports. (openai · qwen3-coder)\n- writer: Writes drafts.",
    );
    expect(createDelegate([]).description).toEndWith(
      "There are no profiles, so it runs as you do.",
    );
  });

  test("hands over the task and the profile, and gives a line naming the subagent, then its last reply", async () => {
    const answered: Delegated = {
      ended: "answered",
      subagent: 41,
      profile: "reader",
      model: "qwen3-coder",
      text: "31 test files.",
    };
    const { asked, result } = await delegating(
      { task: "Count the tests.", profile: "reader" },
      answered,
    );

    expect(asked).toEqual([{ task: "Count the tests.", profile: "reader" }]);
    expect(result).toEqual({
      text: "Subagent 41 (reader · qwen3-coder):\n31 test files.",
      failed: false,
    });
    const bare: Delegated = { ended: "answered", subagent: 42, model: "claude-opus-5-5", text: "" };
    expect((await delegating({ task: "Say nothing." }, bare)).result.text).toBe(
      "Subagent 42 (claude-opus-5-5):\n(It wrote nothing.)",
    );
  });

  test("fails, saying why, when the subagent did not finish, failed, was stopped or closed, or the profile is not there", async () => {
    const named = { subagent: 41, model: "m" };
    const cases: Array<[Delegated, string]> = [
      [
        { ended: "unfinished", ...named, text: "Halfway." },
        "Subagent 41 (m) reached its limit of rounds before it finished. It said last:\nHalfway.",
      ],
      [
        { ended: "failed", ...named, text: "Connection refused" },
        "Subagent 41 (m) failed: Connection refused",
      ],
      [
        { ended: "stopped", ...named, text: "" },
        "Subagent 41 (m) was stopped by the user before it finished.",
      ],
      [
        { ended: "closed", subagent: 41 },
        "The user closed subagent 41 for good: it takes no more prompts. Start another if you still need one.",
      ],
      [
        { ended: "unknown_profile", profile: "tester" },
        'There is no profile named "tester". The profiles are: reader, writer.',
      ],
    ];
    for (const [delegated, text] of cases) {
      expect((await delegating({ task: "Go." }, delegated)).result).toEqual({ text, failed: true });
    }
  });

  test("starts nothing for an empty task, or where nothing can start subagents", async () => {
    const never: Delegated = { ended: "answered", subagent: 1, model: "m", text: "" };
    const { asked, result } = await delegating({ task: "  " }, never);
    expect(asked).toEqual([]);
    expect(result).toEqual({
      text: "The task is empty, so no subagent was started.",
      failed: true,
    });
    expect(await createDelegate([]).run({ task: "Go." }, signal, noneSeen)).toEqual({
      text: "Only an agent the user started can start subagents.",
      failed: true,
    });
  });
});
