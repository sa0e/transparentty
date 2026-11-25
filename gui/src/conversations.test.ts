import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import {
  answererNotSetUp,
  applyNoProviderEvent,
  applyProvidersEvent,
  inConversation,
  NO_PROVIDERS,
  openRowsOf,
  rowsOf,
  shownConversation,
} from "./conversations.ts";
import { notSetUpText, splitText } from "./text.ts";

/** Numbers bodies as the log would, each with the parent given beside it. */
function log(...entries: Array<[EventBody, number?]>): AgentEvent[] {
  return entries.map(([body, parent], index) => ({
    ...body,
    id: index + 1,
    time: 0,
    ...(parent === undefined ? {} : { parent }),
  }));
}

const started: EventBody = { kind: "conversation_started" };
const split = (conversation: number, after: number): EventBody => ({
  kind: "conversation_started",
  from: { conversation, after },
  removed: [],
});
const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const CALL: EventBody = {
  kind: "model_call_started",
  model: "m",
  maxTokens: 1,
  provider: "test",
  settings: {},
  reasoning: "while_unchanged",
};

/** The first conversation with one prompt, a split of it, a split of that, and a second split of the first. */
const TREE = log(
  [started], // 1
  [prompt("one"), 1], // 2
  [split(1, 2)], // 3
  [prompt("in 3"), 3], // 4
  [split(3, 4)], // 5
  [split(1, 2)], // 6
  [prompt("again in 3"), 3], // 7
  [CALL, 7], // 8: a call made for the prompt said in 3
);

describe("rowsOf", () => {
  test("says who answers each conversation that names it", () => {
    const named: EventBody = { ...started, provider: "anthropic", model: "claude-opus-5-5" };

    const rows = rowsOf(historyOf(log([named], [started])));

    expect(rows.map(({ answerer }) => answerer)).toEqual([
      { provider: "anthropic", model: "claude-opus-5-5" },
      undefined,
    ]);
  });

  test("names the agent a conversation is answered as, when it was started as one", () => {
    const agent: EventBody = {
      kind: "agent_set",
      agent: { name: "notes", from: "yours", file: "/a/notes.json", description: "N", prompt: "p" },
    };

    const rows = rowsOf(historyOf(log([started], [started], [agent, 2])));

    expect(rows.map((row) => row.agent)).toEqual([undefined, "notes"]);
  });

  test("lays the conversations out as a tree, a split under its origin, oldest first", () => {
    const rows = rowsOf(historyOf(TREE));

    expect(rows.map(({ id, depth }) => [id, depth])).toEqual([
      [1, 0],
      [3, 1],
      [5, 2],
      [6, 1],
    ]);
  });

  test("counts the prompts said in each, not those it took over, and keeps the first said in it", () => {
    const rows = rowsOf(historyOf(TREE));

    expect(rows.map(({ id, prompts, prompt }) => [id, prompts, prompt])).toEqual([
      [1, 1, "one"],
      [3, 2, "in 3"],
      [5, 0, undefined],
      [6, 0, undefined],
    ]);
  });

  test("puts a split whose origin the log does not hold at the top", () => {
    const rows = rowsOf(historyOf(log([split(9, 2)])));

    expect(rows.map(({ id, depth }) => [id, depth])).toEqual([[1, 0]]);
    expect(rows.map(splitText)).toEqual(["split after item 2 of Agent 9"]);
  });

  test("leaves the closed out of the open rows, a split of one at the top, and marks them in the rest", () => {
    const history = historyOf([
      ...TREE,
      { id: 9, time: 0, kind: "agent_closed", parent: 3 },
      { id: 10, time: 0, kind: "agent_renamed", name: "Notes", parent: 6 },
    ]);

    const open = openRowsOf(history);
    expect(open.map(({ id, depth, title }) => [id, depth, title])).toEqual([
      [1, 0, undefined],
      [6, 1, "Notes"],
      [5, 0, undefined],
    ]);
    expect(open.map(splitText).at(-1)).toBe("split after item 4 of Agent 3");
    expect(rowsOf(history).map(({ id, closed }) => [id, closed])).toEqual([
      [1, undefined],
      [3, true],
      [5, undefined],
      [6, undefined],
    ]);
  });

  test("says where each split began, and nothing for one that began from nothing", () => {
    expect(rowsOf(historyOf(TREE)).map(splitText)).toEqual([
      undefined,
      "split after item 2",
      "split after item 4",
      "split after item 2",
    ]);
  });
});

describe("shownConversation", () => {
  test("is the one chosen while the log holds it, and the first otherwise", () => {
    const history = historyOf(TREE);

    expect(shownConversation(history, 3)).toBe(3);
    expect(shownConversation(history, undefined)).toBe(1);
    expect(shownConversation(history, 42)).toBe(1);
    expect(shownConversation(historyOf([]), 3)).toBeUndefined();
  });

  test("passes over a closed one, chosen or first, for the first open", () => {
    const history = historyOf([
      ...TREE,
      { id: 9, time: 0, kind: "agent_closed", parent: 1 },
      { id: 10, time: 0, kind: "agent_closed", parent: 3 },
    ]);

    expect(shownConversation(history, 3)).toBe(5);
    expect(shownConversation(history, undefined)).toBe(5);
    expect(shownConversation(history, 6)).toBe(6);
  });
});

describe("inConversation", () => {
  test("says which calls belong to a conversation, and lets every call through when none is shown", () => {
    const history = historyOf(TREE);

    expect(inConversation(history, 3)(8)).toBe(true);
    expect(inConversation(history, 1)(8)).toBe(false);
    expect(inConversation(history, 1)(undefined)).toBe(false);
    expect(inConversation(history, undefined)(undefined)).toBe(true);
  });
});

describe("applyProvidersEvent", () => {
  test("takes the providers the log offers, and keeps them through other events", () => {
    const offered = [{ name: "anthropic", model: "opus", reasoning: "while_unchanged" }] as const;
    const events = log(
      [{ kind: "providers_available", providers: offered }],
      [started],
      [prompt("why?"), 2],
    );

    expect(events.reduce(applyProvidersEvent, NO_PROVIDERS)).toEqual(offered);
  });
});

describe("applyNoProviderEvent", () => {
  test("says none is set up only once the log offers none", () => {
    const offered = [{ name: "anthropic", model: "opus", reasoning: "while_unchanged" }] as const;
    const none = log([{ kind: "providers_available", providers: [] }], [started]);
    const some = log([{ kind: "providers_available", providers: offered }]);
    expect(none.reduce(applyNoProviderEvent, false)).toBe(true);
    expect(some.reduce(applyNoProviderEvent, false)).toBe(false);
    expect(log([started]).reduce(applyNoProviderEvent, false)).toBe(false);
  });
});

describe("answererNotSetUp", () => {
  const offers = [{ name: "anthropic", model: "opus", reasoning: "while_unchanged" as const }];
  const history = historyOf(
    log(
      [{ kind: "conversation_started", provider: "anthropic", model: "haiku" }],
      [{ kind: "conversation_started", provider: "local", model: "coder" }],
      [{ kind: "conversation_started" }],
    ),
  );

  test("names who answers a conversation whose provider this run has not set up, and nobody otherwise", () => {
    expect(answererNotSetUp(history, offers, 2)).toEqual({ provider: "local", model: "coder" });
    expect(answererNotSetUp(history, offers, 1)).toBeUndefined();
    expect(answererNotSetUp(history, offers, 3)).toBeUndefined();
    expect(answererNotSetUp(history, offers, undefined)).toBeUndefined();
    // A log that does not say what this run can ask names nobody.
    expect(answererNotSetUp(history, [], 2)).toBeUndefined();
    expect(notSetUpText({ provider: "local", model: "coder" })).toBe(
      "Answered by local · coder, which this run has not set up. Split it to go on with another model.",
    );
  });
});
