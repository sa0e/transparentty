import { describe, expect, test } from "bun:test";
import type { Delegated, RunContext } from "../core/tool.ts";
import { createMessageSubagent } from "./message-subagent.ts";

const signal = new AbortController().signal;
const noneSeen = { seen: () => undefined };

/** Runs the tool with a `message` that records what it was asked and answers as given. */
async function messaging(input: unknown, delegated: Delegated) {
  const asked: unknown[] = [];
  const context: RunContext = {
    ...noneSeen,
    message: async (subagent, text) => {
      asked.push({ subagent, text });
      return delegated;
    },
  };
  return { asked, result: await createMessageSubagent().run(input, signal, context) };
}

describe("createMessageSubagent", () => {
  test("is message_subagent, which only reads and is not offered to a subagent, taking a number and a text", () => {
    const tool = createMessageSubagent();
    expect([tool.name, tool.readOnly, tool.delegates]).toEqual(["message_subagent", true, true]);
    expect(tool.check({ subagent: 27, text: "More." }).ok).toBe(true);
    expect(tool.check({ subagent: 0, text: "More." }).ok).toBe(false);
  });

  test("sends the text to the subagent named, and gives its line and its reply, as delegate does", async () => {
    const answered: Delegated = {
      ended: "answered",
      subagent: 27,
      profile: "reader",
      model: "qwen3",
      text: "Ten files.",
    };
    const { asked, result } = await messaging({ subagent: 27, text: "Now the biggest." }, answered);

    expect(asked).toEqual([{ subagent: 27, text: "Now the biggest." }]);
    expect(result).toEqual({ text: "Subagent 27 (reader · qwen3):\nTen files.", failed: false });
  });

  test("fails, saying why, for a subagent that is not there, not the boss's own, or busy", async () => {
    const cases: Array<[Delegated, string]> = [
      [
        { ended: "unknown_subagent", subagent: 99, yours: [27, 35] },
        "There is no subagent 99. Yours are: 27, 35.",
      ],
      [
        { ended: "not_yours", subagent: 41, yours: [] },
        "Subagent 41 is not one you started. You have started none.",
      ],
      [
        { ended: "busy", subagent: 27 },
        "Subagent 27 is busy: it is answering a prompt already, perhaps the user's. Try again later.",
      ],
    ];
    for (const [delegated, text] of cases) {
      expect((await messaging({ subagent: 1, text: "More." }, delegated)).result).toEqual({
        text,
        failed: true,
      });
    }
  });

  test("sends nothing that is empty, or where nothing can speak to subagents", async () => {
    const never: Delegated = { ended: "busy", subagent: 1 };
    const { asked, result } = await messaging({ subagent: 1, text: " " }, never);
    expect(asked).toEqual([]);
    expect(result).toEqual({ text: "The message is empty, so nothing was sent.", failed: true });
    expect(
      await createMessageSubagent().run({ subagent: 1, text: "More." }, signal, noneSeen),
    ).toEqual({
      text: "Only an agent the user started can speak to subagents.",
      failed: true,
    });
  });
});
