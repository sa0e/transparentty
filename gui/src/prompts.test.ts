import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import { type ListedPrompt, STOCK_TEMPLATE } from "../../src/core/system-prompt.ts";
import { applyPromptWriteEvent, promptGroupsOf, removeCommandOf } from "./prompts.ts";
import { folderOf, ownPromptText, promptFromText, promptOptionText } from "./text.ts";

const listed = (name: string, from: ListedPrompt["from"], more: Partial<ListedPrompt> = {}) => ({
  name,
  from,
  file: `/${from}/${name}.md`,
  text: "x".repeat(10),
  ...more,
});

describe("removeCommandOf", () => {
  test("deletes a prompt of yours, but resets system-prompt by saving the stock template over it", () => {
    expect(removeCommandOf("notes")).toEqual({ kind: "delete_prompt", name: "notes" });
    expect(removeCommandOf("system-prompt")).toEqual({
      kind: "save_prompt",
      name: "system-prompt",
      text: STOCK_TEMPLATE,
    });
  });
});

describe("promptGroupsOf", () => {
  test("groups the prompts by where they live, the project's first, leaving out a folder with none", () => {
    const prompts = [
      listed("review", "project"),
      listed("notes", "yours"),
      listed("review", "yours", { hidden: true }),
    ];
    expect(
      promptGroupsOf(prompts).map(({ from, prompts: inIt }) => [
        from,
        inIt.map(({ name }) => name),
      ]),
    ).toEqual([
      ["project", ["review"]],
      ["yours", ["notes", "review"]],
    ]);
    expect(promptGroupsOf([listed("notes", "yours")]).map(({ from }) => from)).toEqual(["yours"]);
  });
});

describe("applyPromptWriteEvent", () => {
  test("counts every write of a prompt, and nothing else", () => {
    const events: AgentEvent[] = [
      { id: 1, time: 0, kind: "prompt_file_written", file: "/p/system-prompt.md" },
      { id: 2, time: 0, kind: "prompt_saved", name: "notes", file: "/p/notes.md", text: "" },
      { id: 3, time: 0, kind: "server_started", host: "h", port: 1 },
      { id: 4, time: 0, kind: "prompt_deleted", name: "notes", file: "/p/notes.md" },
    ];
    expect(events.reduce(applyPromptWriteEvent, 0)).toBe(3);
  });
});

describe("the prompts' words", () => {
  test("name a prompt with its size or that it is hidden, a folder, and a split's own prompt", () => {
    expect(promptOptionText(listed("notes", "yours"))).toBe("notes · 10 ch");
    expect(promptOptionText(listed("review", "yours", { hidden: true }))).toBe(
      "review (hidden by the project's)",
    );
    expect([promptFromText("project"), promptFromText("yours")]).toEqual([
      "the project's",
      "yours",
    ]);
    expect(folderOf("/home/u/.local/share/transparentty/prompts/notes.md")).toBe(
      "/home/u/.local/share/transparentty/prompts",
    );
    expect(ownPromptText("review")).toBe("review (this conversation's)");
    expect(ownPromptText(undefined)).toBe("none (this conversation's)");
  });
});
