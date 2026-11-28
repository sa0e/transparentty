import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import {
  CHAT_TEMPLATE,
  HARNESS_PROMPTS,
  type ListedPrompt,
  STOCK_TEMPLATE,
} from "../../src/core/system-prompt.ts";
import {
  applyPromptWriteEvent,
  newPromptProblemOf,
  offeredPromptsOf,
  offeredStockOf,
  promptGroupsOf,
  promptSectionsOf,
  replacedBy,
  sameAsStock,
} from "./prompts.ts";
import {
  deleteConfirmText,
  folderOf,
  harnessPromptNote,
  newPromptProblemText,
  ownPromptText,
  promptFromText,
  promptOptionText,
  stockPromptNote,
} from "./text.ts";

const listed = (name: string, from: ListedPrompt["from"], more: Partial<ListedPrompt> = {}) => ({
  name,
  from,
  file: `/${from}/${name}.md`,
  text: "x".repeat(10),
  ...more,
});

describe("a stock prompt and the files of its name (ADR-0060)", () => {
  test("is replaced by the project's that passes the fence, else by yours, and by neither of another name", () => {
    expect(replacedBy([], "code")).toBeUndefined();
    expect(replacedBy([listed("notes", "yours")], "code")).toBeUndefined();
    expect(replacedBy([listed("code", "yours")], "code")).toBe("yours");
    expect(replacedBy([listed("code", "project"), listed("code", "yours")], "code")).toBe(
      "project",
    );
    // A project's prompt the fence refuses is not read, so yours, or the stock one, is.
    const refused = listed("code", "project", { refused: { why: "outside" } });
    expect(replacedBy([refused], "code")).toBeUndefined();
    expect(replacedBy([refused, listed("code", "yours")], "code")).toBe("yours");
  });

  test("is offered to a conversation while no file replaces it, an agent's only", () => {
    expect(offeredStockOf([]).map(({ name }) => name)).toEqual(["code", "chat"]);
    expect(offeredStockOf([]).some(({ name }) => HARNESS_PROMPTS.includes(name))).toBe(false);
    expect(offeredStockOf([listed("code", "yours")]).map(({ name }) => name)).toEqual(["chat"]);
    expect(offeredStockOf([])[0]?.text).toBe(STOCK_TEMPLATE);
  });

  test("says when yours of its name says the same, so that deleting it changes nothing", () => {
    expect(sameAsStock(listed("code", "yours", { text: STOCK_TEMPLATE }))).toBe(true);
    expect(sameAsStock(listed("chat", "yours", { text: CHAT_TEMPLATE }))).toBe(true);
    expect(sameAsStock(listed("code", "yours", { text: "My own words." }))).toBe(false);
    expect(sameAsStock(listed("code", "project", { text: STOCK_TEMPLATE }))).toBe(false);
    expect(sameAsStock(listed("notes", "yours", { text: STOCK_TEMPLATE }))).toBe(false);
  });
});

describe("offeredPromptsOf (ADR-0054, decision 19)", () => {
  test("leaves out the harness's own prompts, the project's as well as yours", () => {
    const prompts = ["code", "chat", "ration", "summary", "output-limit", "relief", "relief-start"]
      .map((name) => listed(name, "yours"))
      .concat([listed("ration", "project"), listed("review", "project")]);
    expect(offeredPromptsOf(prompts).map(({ name, from }) => `${from} ${name}`)).toEqual([
      "yours code",
      "yours chat",
      "project review",
    ]);
  });

  test("leaves out a project's prompt the fence refused, so yours of its name is the one offered", () => {
    const prompts = [
      listed("code", "project", { text: "", refused: { why: "outside" } }),
      listed("code", "yours"),
    ];
    expect(offeredPromptsOf(prompts).map(({ name, from }) => `${from} ${name}`)).toEqual([
      "yours code",
    ]);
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

describe("promptSectionsOf (ADR-0059)", () => {
  const shape = (prompts: readonly ListedPrompt[]) =>
    promptSectionsOf(prompts).map(({ type, groups }) => [
      type,
      groups.map(({ from, prompts: inIt }) => [from, inIt.map(({ name }) => name)]),
    ]);

  test("lists an agent's prompts, then the harness's, each by folder and then every stock one", () => {
    const prompts = [
      listed("review", "project"),
      listed("ration", "project"),
      listed("code", "yours"),
      listed("notes", "yours"),
      listed("summary", "yours"),
    ];
    expect(shape(prompts)).toEqual([
      [
        "agent",
        [
          ["project", ["review"]],
          ["yours", ["code", "notes"]],
          ["stock", ["code", "chat"]],
        ],
      ],
      [
        "harness",
        [
          ["project", ["ration"]],
          ["yours", ["summary"]],
          [
            "stock",
            ["ration", "summary", "output-limit", "relief", "relief-start", "session-title"],
          ],
        ],
      ],
    ]);
  });

  test("lists every stock prompt with no file of yours, each with its text as shipped, and marks one a file replaces", () => {
    const [replaced] = promptSectionsOf([listed("code", "yours")]);
    expect(replaced?.groups.at(-1)?.prompts).toEqual([
      { from: "stock", name: "code", text: STOCK_TEMPLATE, replaced: "yours" },
      { from: "stock", name: "chat", text: CHAT_TEMPLATE },
    ]);
    expect(shape([])).toEqual([
      ["agent", [["stock", ["code", "chat"]]]],
      [
        "harness",
        [
          [
            "stock",
            ["ration", "summary", "output-limit", "relief", "relief-start", "session-title"],
          ],
        ],
      ],
    ]);
    const [agent] = promptSectionsOf([]);
    expect(agent?.groups[0]?.prompts[0]).toEqual({
      from: "stock",
      name: "code",
      text: STOCK_TEMPLATE,
    });
  });
});

describe("newPromptProblemOf", () => {
  test("refuses a name you have, which it would empty, and one the program ships", () => {
    const prompts = [listed("notes", "yours"), listed("review", "project")];
    expect(newPromptProblemOf(prompts, "notes")).toBe("taken");
    expect(newPromptProblemOf(prompts, "ration")).toBe("stock");
    expect(newPromptProblemOf(prompts, "code")).toBe("stock");
    // A project's prompt of the name is no reason: yours of it is new, and hidden by it.
    expect(newPromptProblemOf(prompts, "review")).toBeUndefined();
    expect(newPromptProblemOf(prompts, "terse")).toBeUndefined();
    expect(newPromptProblemText("notes", "taken")).toBe(
      "You already have a prompt called notes; choose it in the list to edit it.",
    );
  });
});

describe("applyPromptWriteEvent", () => {
  test("counts every write of a prompt, and nothing else", () => {
    const events: AgentEvent[] = [
      { id: 1, time: 0, kind: "prompt_file_written", file: "/p/code.md" },
      { id: 2, time: 0, kind: "prompt_saved", name: "notes", file: "/p/notes.md", text: "" },
      { id: 3, time: 0, kind: "server_started", host: "h", port: 1 },
      { id: 4, time: 0, kind: "prompt_deleted", name: "notes", file: "/p/notes.md" },
      { id: 5, time: 0, kind: "prompt_moved", from: "/p/system-prompt.md", to: "/p/code.md" },
    ];
    expect(events.reduce(applyPromptWriteEvent, 0)).toBe(4);
  });
});

describe("the prompts' words", () => {
  test("name a prompt with its size or that it is hidden, a folder, and a split's own prompt", () => {
    expect(promptOptionText(listed("notes", "yours"))).toBe("notes · 10 ch");
    expect(promptOptionText(listed("review", "yours", { hidden: true }))).toBe(
      "review (hidden by the project's)",
    );
    expect([promptFromText("project"), promptFromText("yours"), promptFromText("stock")]).toEqual([
      "the project's",
      "yours",
      "stock",
    ]);
    expect(harnessPromptNote("session-title")).toBe(
      "Added to the system prompt of a new session's first agent, whose first reply then names the session's tab.",
    );
    expect(deleteConfirmText("notes")).toBe("Delete notes for good?");
    expect(deleteConfirmText("code", true)).toBe(
      "Delete your code for good, and use the stock prompt again?",
    );
    expect(stockPromptNote(undefined)).toContain("there is no file of it");
    expect(stockPromptNote("yours")).toContain("yours of this name is used in its place");
    expect(stockPromptNote("project")).toContain("the project's of this name");
    expect(folderOf("/home/u/.local/share/transparentty/prompts/notes.md")).toBe(
      "/home/u/.local/share/transparentty/prompts",
    );
    expect(ownPromptText("review")).toBe("review (this agent's)");
    expect(ownPromptText(undefined)).toBe("none (this agent's)");
  });
});
