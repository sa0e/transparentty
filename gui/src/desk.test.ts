import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, ProviderOffer } from "../../src/core/agent-event.ts";
import { conversation } from "../../test/fixtures/conversation.ts";
import { toolRound } from "../../test/fixtures/tool-round.ts";
import {
  answererOf,
  applyDeskEvent,
  canEdit,
  canSplitAfter,
  chainOf,
  costOf,
  type Desk,
  type DeskView,
  deskOf,
  EMPTY_DESK_VIEW,
  fatesOf,
  nearestOf,
  ownPromptOf,
  tileShape,
  turnOf,
} from "./desk.ts";
import { editedText } from "./text.ts";

function view(events: readonly AgentEvent[]): DeskView {
  return events.reduce(applyDeskEvent, EMPTY_DESK_VIEW);
}
function desk(events: readonly AgentEvent[]): Desk {
  const made = deskOf(view(events));
  if (made === undefined) throw new Error("There is no desk yet");
  return made;
}
/** The ids on the desk, by the pile they lie in. */
const pilesOf = ({ piles }: Desk): Record<string, number[]> =>
  Object.fromEntries(piles.map(({ kind, items }) => [kind, items.map(({ id }) => id)]));
const offReasons = ({ off }: Desk): Record<number, string> =>
  Object.fromEntries(off.map(({ id, reason }) => [id, reason]));

describe("deskOf", () => {
  test("has no desk before a model was asked, since there is no policy to apply", () => {
    expect(deskOf(EMPTY_DESK_VIEW)).toBeUndefined();
  });

  test("sorts what the next request will hold into piles by kind, each oldest first", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");

    const made = desk(c.events);

    expect(pilesOf(made)).toEqual({
      you: [one.prompt, two.prompt],
      reasoning: [one.thinking, two.thinking],
      reply: [one.text, two.text],
    });
    expect(made.piles.map(({ kind }) => kind)).toEqual(["you", "reasoning", "reply"]);
    expect(made.off).toEqual([]);
    expect(made.items).toBe(6);
  });

  test("puts reasoning written when other tools were offered off the desk, saying so", () => {
    const tool = (description: string) => ({
      name: "run_command",
      description,
      inputSchema: { type: "object" },
      readOnly: false,
    });
    const c = conversation();
    c.offer(tool("Ended after 120 s."));
    const one = c.turn("why?");
    c.offer(tool("Ended after 300 s."));

    expect(offReasons(desk(c.events))).toEqual({ [one.thinking]: "tools_changed" });
  });

  test("holds exactly what the agent's own selection would send", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.turn("again");
    c.remove(one.text);

    const onDesk = Object.values(pilesOf(desk(c.events))).flat();

    expect(onDesk.toSorted((a, b) => a - b)).toEqual([...c.next().sent]);
  });

  test("adds up the text of each pile, and of the desk, and sizes each item by its own", () => {
    const c = conversation();
    c.turn("why?", { thought: "x".repeat(300), answer: "Because." });
    c.turn("again", { thought: "y".repeat(50), answer: "So." });

    const made = desk(c.events);

    expect(made.piles.map(({ kind, characters }) => [kind, characters])).toEqual([
      ["you", 4 + 5],
      ["reasoning", 350],
      ["reply", 8 + 3],
    ]);
    expect(made.characters).toBe(9 + 350 + 11);
    expect(made.piles[1]?.items.map(({ characters }) => characters)).toEqual([300, 50]);
  });

  test("puts what was thrown away off the desk, with the reasoning that went with it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);

    const made = desk(c.events);

    expect(offReasons(made)).toEqual({ [one.text]: "removed", [two.thinking]: "unbound" });
    expect(pilesOf(made)).toEqual({
      you: [one.prompt, two.prompt],
      reasoning: [one.thinking],
      reply: [two.text],
    });
    expect(made.items).toBe(4);
  });

  test("has no pile for a kind with nothing on the desk", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.thinking);

    const made = desk(c.events);

    expect(made.piles.map(({ kind }) => kind)).toEqual(["you", "reply"]);
    expect(made.off).toMatchObject([{ id: one.thinking, kind: "reasoning", reason: "removed" }]);
  });

  test("puts the blocks of a reply that failed off the desk, with the reply's reason", () => {
    const c = conversation();
    const failed = c.failedTurn("why?");

    const made = desk(c.events);

    expect(pilesOf(made)).toEqual({ you: [failed.prompt] });
    expect(made.off).toMatchObject([{ id: failed.text, kind: "reply", reason: "failed" }]);
  });

  test("puts an item back on the desk when it is restored, and the reasoning that went with it", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.prompt);
    expect(offReasons(desk(c.events))).toEqual({
      [one.prompt]: "removed",
      [one.thinking]: "unbound",
    });

    c.restore(one.prompt);

    expect(desk(c.events).off).toEqual([]);
  });
});

describe("applyDeskEvent", () => {
  test("takes the provider's policy from the newest model call", () => {
    const c = conversation("always");
    c.turn("why?");

    expect(view(c.events).reasoning).toBe("always");
  });

  test("returns the view it was given for an event that says nothing new", () => {
    const c = conversation();
    c.turn("why?");
    const before = view(c.events);
    const chunk: AgentEvent = { kind: "wire_response_chunk", text: "x", id: 99, time: 0 };

    expect(applyDeskEvent(before, chunk)).toBe(before);
  });
});

describe("tileShape", () => {
  test("makes a tile wider and taller the more text its item holds", () => {
    const [small, middle, large] = [14, 216, 1200].map(tileShape) as [
      ReturnType<typeof tileShape>,
      ReturnType<typeof tileShape>,
      ReturnType<typeof tileShape>,
    ];

    expect(small).toEqual({ basis: 146, lines: 2, fills: false });
    expect(middle.basis).toBeGreaterThan(small.basis);
    expect(large.basis).toBeGreaterThan(middle.basis);
    expect(large.lines).toBeGreaterThan(middle.lines);
  });

  test("stops growing at a limit, so one very long item does not cover the desk", () => {
    expect(tileShape(2500)).toEqual({ basis: 640, lines: 10, fills: true });
    expect(tileShape(9985)).toEqual(tileShape(2500));
  });

  test("gives an item with no text the smallest tile", () => {
    expect(tileShape(0)).toEqual({ basis: 140, lines: 2, fills: false });
  });
});

describe("chainOf", () => {
  function chain(events: readonly AgentEvent[], id: number) {
    const held = view(events);
    const made = chainOf(held, desk(events), id);
    if (made === undefined) throw new Error(`There is no item ${id}`);
    return {
      before: made.before.map(({ id: held }) => held),
      after: made.after.map(({ id: held }) => held),
      made,
    };
  }

  test("shows what a reply's text was written with: what its call sent, and its own reasoning", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");

    expect(chain(c.events, two.text).before).toEqual([
      one.prompt,
      one.thinking,
      one.text,
      two.prompt,
      two.thinking,
    ]);
  });

  test("shows what was written with an item in view, the rest of its own reply first", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    const three = c.turn("more");

    expect(chain(c.events, one.thinking).after).toEqual([
      one.text,
      two.prompt,
      two.thinking,
      two.text,
      three.prompt,
      three.thinking,
      three.text,
    ]);
    expect(chain(c.events, three.text).after).toEqual([]);
  });

  test("treats a prompt like any other item: sent with what was on the desk, and followed by what saw it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");

    expect(chain(c.events, two.prompt)).toMatchObject({
      before: [one.prompt, one.thinking, one.text],
      after: [two.thinking, two.text],
    });
    expect(chain(c.events, one.prompt).before).toEqual([]);
  });

  test("leaves out of an item's chain what was written while the item was off the desk", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);
    const three = c.turn("more");

    const { after } = chain(c.events, one.text);

    expect(after).toEqual([two.prompt, two.thinking, two.text]);
    expect(chain(c.events, three.thinking).before).not.toContain(one.text);
  });

  test("keeps items that are off the desk in a chain, each with its reason", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);

    const { made } = chain(c.events, two.thinking);

    expect(made.item).toMatchObject({ id: two.thinking, off: "unbound" });
    expect(made.before.map(({ id, off }) => [id, off])).toEqual([
      [one.prompt, undefined],
      [one.thinking, undefined],
      [one.text, "removed"],
      [two.prompt, undefined],
    ]);
  });

  test("gives the block of a failed reply what its call sent, and nothing after it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const failed = c.failedTurn("again");
    c.turn("more");

    expect(chain(c.events, failed.text)).toMatchObject({
      before: [one.prompt, one.thinking, one.text, failed.prompt],
      after: [],
    });
  });

  test("has no chain for an id the history does not hold", () => {
    const c = conversation();
    c.turn("why?");

    expect(chainOf(view(c.events), desk(c.events), 999)).toBeUndefined();
  });
});

describe("nearestOf", () => {
  test("keeps the items nearest the chosen one on each side, and counts the rest", () => {
    const c = conversation();
    c.turn("one");
    c.turn("two");
    const three = c.turn("three");
    c.turn("four");
    c.turn("five");
    const made = chainOf(view(c.events), desk(c.events), three.prompt);
    if (made === undefined) throw new Error("There is no chain");

    const near = nearestOf(made, 2);

    expect(made.before).toHaveLength(6);
    expect(near.before.map(({ id }) => id)).toEqual(made.before.slice(4).map(({ id }) => id));
    expect(near.earlier).toBe(4);
    expect(near.after.map(({ id }) => id)).toEqual(made.after.slice(0, 2).map(({ id }) => id));
    expect(near.later).toBe(made.after.length - 2);
  });

  test("leaves a short chain whole", () => {
    const c = conversation();
    const one = c.turn("why?");
    const made = chainOf(view(c.events), desk(c.events), one.thinking);
    if (made === undefined) throw new Error("There is no chain");

    expect(nearestOf(made, 6)).toMatchObject({ earlier: 0, later: 0 });
    expect(nearestOf(made, 6).before).toHaveLength(1);
  });
});

describe("costOf", () => {
  test("says which reasoning a throw-away would take off the desk with it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    const three = c.turn("more");

    expect(costOf(view(c.events), { kind: "remove", items: [one.text] })).toEqual({
      lost: [two.thinking, three.thinking],
      regained: [],
    });
  });

  test("costs nothing when nothing was written with the item in view", () => {
    const c = conversation();
    c.turn("why?");
    const two = c.turn("again");

    expect(costOf(view(c.events), { kind: "remove", items: [two.text] })).toEqual({
      lost: [],
      regained: [],
    });
  });

  test("costs nothing to throw away the oldest reasoning", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.turn("again");

    expect(costOf(view(c.events), { kind: "remove", items: [one.thinking] }).lost).toEqual([]);
  });

  test("does not count the items that are themselves thrown away", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    const turn = [one.prompt, one.thinking, one.text];

    expect(costOf(view(c.events), { kind: "remove", items: turn }).lost).toEqual([two.thinking]);
  });

  test("says what putting an item back would bring back", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);

    expect(costOf(view(c.events), { kind: "restore", items: [one.text] })).toEqual({
      lost: [],
      regained: [two.thinking],
    });
  });

  test("says what putting an item back would cost: the reasoning of a reply written while it was gone", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);
    const three = c.turn("more");

    expect(costOf(view(c.events), { kind: "restore", items: [one.text] })).toEqual({
      lost: [three.thinking],
      regained: [two.thinking],
    });
  });

  test("agrees with the chain: what a throw-away costs is reasoning that was written with the item", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.turn("again");
    c.turn("more");
    const held = view(c.events);
    const made = desk(c.events);

    for (const item of [one.prompt, one.thinking, one.text]) {
      const writtenWithIt = (chainOf(held, made, item)?.after ?? [])
        .filter(({ kind, off }) => kind === "reasoning" && off === undefined)
        .map(({ id }) => id);
      const { lost } = costOf(held, { kind: "remove", items: [item] });

      for (const id of lost) expect(writtenWithIt).toContain(id);
      // Reasoning is the exception: the oldest of it can go without costing the rest.
      if (item !== one.thinking) expect(lost).toEqual(writtenWithIt);
    }
  });

  test("costs nothing before any model was asked", () => {
    expect(costOf(EMPTY_DESK_VIEW, { kind: "remove", items: [1] })).toEqual({
      lost: [],
      regained: [],
    });
  });
});

describe("turnOf", () => {
  test("gives the prompt and every block of its reply, whichever of them is chosen", () => {
    const c = conversation();
    c.turn("why?");
    const two = c.turn("again");
    const turn = [two.prompt, two.thinking, two.text];

    for (const item of turn) expect(turnOf(view(c.events), item)).toEqual(turn);
  });

  test("leaves out what is already thrown away", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.thinking);

    expect(turnOf(view(c.events), one.text)).toEqual([one.prompt, one.text]);
  });

  test("gives only the prompt of a turn whose reply failed, since the reply is never sent", () => {
    const c = conversation();
    const failed = c.failedTurn("why?");

    expect(turnOf(view(c.events), failed.prompt)).toEqual([failed.prompt]);
    expect(turnOf(view(c.events), failed.text)).toEqual([failed.prompt]);
  });

  test("is empty for an id the history does not hold", () => {
    expect(turnOf(view(conversation().events), 9)).toEqual([]);
  });
});

describe("fatesOf", () => {
  test("says what a throw-away that is being considered would do to each item it touches", () => {
    const fates = fatesOf({ kind: "remove", items: [14] }, { lost: [29, 48], regained: [] });

    expect([...fates]).toEqual([
      [14, "going"],
      [29, "falling"],
      [48, "falling"],
    ]);
  });

  test("says what a put-back would do: the item returns, with what it brings back, and what it costs falls", () => {
    const fates = fatesOf({ kind: "restore", items: [14] }, { lost: [65], regained: [29] });

    expect([...fates]).toEqual([
      [14, "returning"],
      [65, "falling"],
      [29, "returning"],
    ]);
  });
});

describe("deskOf, with a conversation split from the first", () => {
  test("shows the first conversation's line, where a prompt from the page goes, and nothing said in the split", () => {
    const events: AgentEvent[] = [];
    const add = (body: EventBody, parent?: number): number => {
      const id = events.length + 1;
      events.push({ ...body, id, time: 0, ...(parent === undefined ? {} : { parent }) });
      return id;
    };
    const first = add({ kind: "conversation_started" });
    const one = add({ kind: "prompt_submitted", text: "one", source: "client" }, first);
    const call = add(
      {
        kind: "model_call_started",
        model: "m",
        maxTokens: 1,
        provider: "test",
        settings: {},
        reasoning: "always",
      },
      one,
    );
    const block = { type: "text", text: "Hi" } as const;
    add({ kind: "reply", event: { type: "message_start", id: "m1", model: "m", usage: {} } }, call);
    const said = add({ kind: "reply", event: { type: "block_start", index: 0, block } }, call);
    add({ kind: "reply", event: { type: "block_stop", index: 0 } }, call);
    add({ kind: "reply", event: { type: "message_end" } }, call);
    const usage = { inputTokens: 1, outputTokens: 1 };
    add({ kind: "reply_completed", stop: "end", stopReason: "end_turn", model: "m", usage }, call);
    const split = add({ kind: "conversation_started", from: { conversation: first, after: said } });
    add({ kind: "prompt_submitted", text: "elsewhere", source: "client" }, split);

    expect(pilesOf(desk(events))).toEqual({ you: [one], reply: [said] });
  });

  test("shows a split's own desk when it is the conversation asked for, with its own removals", () => {
    const events: AgentEvent[] = [];
    const add = (body: EventBody, parent?: number): number => {
      const id = events.length + 1;
      events.push({ ...body, id, time: 0, ...(parent === undefined ? {} : { parent }) });
      return id;
    };
    const first = add({ kind: "conversation_started" });
    const one = add({ kind: "prompt_submitted", text: "one", source: "client" }, first);
    add(
      {
        kind: "model_call_started",
        model: "m",
        maxTokens: 1,
        provider: "test",
        settings: {},
        reasoning: "always",
      },
      one,
    );
    const split = add({
      kind: "conversation_started",
      from: { conversation: first, after: one },
      removed: [],
    });
    const two = add({ kind: "prompt_submitted", text: "elsewhere", source: "client" }, split);
    add({ kind: "context_item_removed", item: one }, split);

    const made = deskOf(view(events), split);
    if (made === undefined) throw new Error("There is no desk yet");

    expect(pilesOf(made)).toEqual({ you: [two] });
    expect(offReasons(made)).toEqual({ [one]: "removed" });
    expect(pilesOf(desk(events))).toEqual({ you: [one] });
  });
});

describe("canSplitAfter", () => {
  test("allows a split after any item but one of a reply still arriving", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.text);
    const made = desk(c.events);
    const item = made.off.find(({ id }) => id === one.text);
    const prompt = made.piles.flatMap(({ items }) => items).find(({ id }) => id === one.prompt);
    if (item === undefined || prompt === undefined) throw new Error("expected both items");

    expect(canSplitAfter({ ...prompt, off: undefined })).toBe(true);
    expect(canSplitAfter({ ...item, off: "removed" })).toBe(true);
    expect(canSplitAfter({ ...item, off: "failed" })).toBe(true);
    expect(canSplitAfter({ ...item, off: "arriving" })).toBe(false);
  });
});

describe("deskOf, with the providers the run offers", () => {
  const offered = (...providers: ProviderOffer[]): AgentEvent => ({
    id: 1000,
    time: 0,
    kind: "providers_available",
    providers,
  });

  test("applies the rule of the provider that answers, and leaves out reasoning another model wrote", () => {
    const c = conversation();
    const one = c.turn("why?");
    const same = desk([offered({ name: "test", model: "m", reasoning: "always" }), ...c.events]);
    const other = desk([offered({ name: "other", model: "x", reasoning: "always" }), ...c.events]);

    expect(pilesOf(same)).toMatchObject({ reasoning: [one.thinking] });
    expect(offReasons(other)).toEqual({ [one.thinking]: "other_model" });
  });

  test("lays tool calls and their results in one pile, each call followed by its result", () => {
    const made = desk(toolRound());

    expect(pilesOf(made)).toEqual({ you: [2], tool_use: [5, 14, 8, 16] });
  });

  test("is there before any call, with nothing on it", () => {
    const made = deskOf(view([offered({ name: "test", model: "m", reasoning: "never" })]));

    expect(made).toEqual({
      piles: [],
      off: [],
      sent: [],
      summaries: [],
      items: 0,
      characters: 0,
      offered: [],
      told: [],
      refused: [],
    });
  });

  test("shows the conversation's system prompt, part by part, as it was recorded", () => {
    const parts = [
      {
        kind: "prompt" as const,
        name: "code",
        file: "/p/code.md",
        text: "Be brief.",
      },
      {
        kind: "agents_md" as const,
        name: "AGENTS.md",
        file: "/w/AGENTS.md",
        text: "Run the tests.",
      },
    ];
    const made = deskOf(
      view([
        offered({ name: "test", model: "m", reasoning: "never" }),
        { id: 2, time: 0, kind: "conversation_started", provider: "test", model: "m" },
        { id: 3, time: 0, kind: "system_prompt_set", prompt: "code", parts, parent: 2 },
      ]),
    );

    expect(made?.told).toEqual(parts);
  });

  test("keeps the project's files a conversation's start did not read, and why, but not those of no conversation", () => {
    const refused = {
      part: "agents_md" as const,
      name: "AGENTS.md",
      file: "/w/AGENTS.md",
      why: "outside" as const,
    };
    const parts = [
      { kind: "prompt" as const, name: "code", file: "/p/code.md", text: "Be brief." },
    ];
    const made = deskOf(
      view([
        offered({ name: "test", model: "m", reasoning: "never" }),
        { id: 2, time: 0, kind: "conversation_started", provider: "test", model: "m" },
        { id: 3, time: 0, kind: "system_prompt_set", prompt: "code", parts, parent: 2 },
        { id: 4, time: 0, kind: "prompt_file_refused", ...refused, parent: 2 },
        {
          id: 5,
          time: 0,
          kind: "prompt_file_refused",
          part: "prompt",
          name: "relief",
          file: "/w/.transparentty/prompts/relief.md",
          why: "unreadable",
          code: "EACCES",
        },
      ]),
    );

    expect(made?.told).toEqual(parts);
    expect(made?.refused).toEqual([refused]);
  });

  test("names the prompt a conversation started with, which a split keeps unless it names another", () => {
    const parts = [
      { kind: "prompt" as const, name: "review", file: "/p/review.md", text: "Review." },
    ];
    const shown = view([
      offered({ name: "test", model: "m", reasoning: "never" }),
      { id: 2, time: 0, kind: "conversation_started", provider: "test", model: "m" },
      { id: 3, time: 0, kind: "system_prompt_set", prompt: "review", parts, parent: 2 },
      { id: 4, time: 0, kind: "conversation_started", provider: "test", model: "m" },
    ]);
    expect([ownPromptOf(shown, 2), ownPromptOf(shown, 4), ownPromptOf(shown)]).toEqual([
      "review",
      undefined,
      "review",
    ]);
  });

  test("shows the tools the next request offers, each sized by its name, description and schema", () => {
    const clock = { name: "clock", description: "The time.", inputSchema: { type: "object" } };
    const made = deskOf(
      view([
        offered({ name: "test", model: "m", reasoning: "never" }),
        {
          id: 2,
          time: 0,
          kind: "tools_available",
          tools: [{ ...clock, readOnly: true }],
          folder: "/work",
          resultChars: 30_000,
          searchSeconds: 10,
          commandSeconds: 120,
          withheldFromCommands: [],
          secretsMasked: [],
        },
      ]),
    );

    expect(made?.offered).toEqual([
      { ...clock, readOnly: true, characters: JSON.stringify(clock).length },
    ]);
    expect(made?.items).toBe(0);
  });

  test("finds who answers a conversation among the offers, and else takes the first", () => {
    const first: ProviderOffer = { name: "anthropic", model: "opus", reasoning: "while_unchanged" };
    const second: ProviderOffer = { name: "local", model: "qwen", reasoning: "never" };
    const shown = view([
      offered(first, second),
      { id: 1, time: 0, kind: "conversation_started", provider: "anthropic", model: "opus" },
      { id: 2, time: 0, kind: "conversation_started", provider: "local", model: "qwen" },
      { id: 3, time: 0, kind: "conversation_started" },
      { id: 4, time: 0, kind: "conversation_started", provider: "anthropic", model: "haiku" },
    ]);

    expect([1, 2, 3].map((id) => answererOf(shown, id))).toEqual([first, second, first]);
    // A model the provider listed is the conversation's own, with its provider's rule.
    expect(answererOf(shown, 4)).toEqual({ ...first, model: "haiku" });
  });
});

describe("the desk, with items edited", () => {
  test("shows an edited item's version, sized by its text, where the item lies", () => {
    const c = conversation();
    const one = c.turn("why?");
    const version = c.edit(one.text, "No.");

    const reply = desk(c.events).piles.find(({ kind }) => kind === "reply")?.items[0];

    expect(reply?.id).toBe(one.text);
    expect(reply?.version).toEqual({ id: version, text: "No." });
    expect(reply?.characters).toBe(3);
  });

  test("an edit costs the reasoning written after the item, and not the reasoning before it in the same reply", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");

    expect(costOf(view(c.events), { kind: "edit", items: [one.text], text: "No." })).toEqual({
      lost: [two.thinking],
      regained: [],
    });
  });

  test("putting the original back costs the reasoning written while the edit stood, and brings back the older", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.edit(one.text, "No.");
    const three = c.turn("more");

    expect(costOf(view(c.events), { kind: "revert", items: [one.text] })).toEqual({
      lost: [three.thinking],
      regained: [two.thinking],
    });
  });

  test("names what an edit and a revert do to their own item", () => {
    const none = { lost: [], regained: [] };

    expect([...fatesOf({ kind: "edit", items: [7], text: "x" }, none)]).toEqual([[7, "editing"]]);
    expect([...fatesOf({ kind: "revert", items: [7] }, none)]).toEqual([[7, "reverting"]]);
  });

  test("lets a prompt, a reply's text and a thrown-away text be edited, and not reasoning or a failed reply", () => {
    const c = conversation();
    const one = c.turn("why?");
    const failed = c.failedTurn("again");
    c.remove(one.text);
    const shown = view(c.events);
    const made = deskOf(shown);
    if (made === undefined) throw new Error("There is no desk yet");
    const editable = (id: number) => {
      const chain = chainOf(shown, made, id);
      if (chain === undefined) throw new Error(`no chain for ${id}`);
      return canEdit(chain.item);
    };

    expect(editable(one.prompt)).toBe(true);
    expect(editable(one.text)).toBe(true);
    expect(editable(one.thinking)).toBe(false);
    expect(editable(failed.text)).toBe(false);
  });
});

describe("a rationed item", () => {
  test("is marked with the model that rationed it, by the edit a rationing made (ADR-0032)", () => {
    const events: AgentEvent[] = [
      {
        id: 40,
        time: 0,
        parent: 2,
        kind: "ration_started",
        item: 33,
        provider: "anthropic",
        model: "claude-haiku-5-5",
      },
      {
        id: 41,
        time: 0,
        parent: 1,
        kind: "context_item_edited",
        item: 33,
        text: "gist",
        ration: 40,
      },
      { id: 42, time: 0, parent: 1, kind: "context_item_edited", item: 34, text: "by hand" },
    ];
    const view = events.reduce(applyDeskEvent, EMPTY_DESK_VIEW);
    expect([...view.rationed]).toEqual([[41, "claude-haiku-5-5"]]);
    expect(editedText({ version: { id: 41, text: "gist" }, rationedBy: "claude-haiku-5-5" })).toBe(
      " · rationed by claude-haiku-5-5",
    );
    expect(editedText({ version: { id: 42, text: "by hand" } })).toBe(" · edited");
  });
});

describe("deskOf, in the order sent", () => {
  /** A log with a conversation, and turns of a prompt and a one-text reply. */
  function log() {
    const events: AgentEvent[] = [];
    const add = (body: EventBody, parent?: number): number => {
      const id = events.length + 1;
      events.push({ ...body, id, time: 0, ...(parent === undefined ? {} : { parent }) });
      return id;
    };
    const first = add({ kind: "conversation_started", provider: "test", model: "m" });
    const turn = (said: string): { prompt: number; text: number } => {
      const prompt = add({ kind: "prompt_submitted", text: said, source: "client" }, first);
      const call = add(
        {
          kind: "model_call_started",
          model: "m",
          maxTokens: 1,
          provider: "test",
          settings: {},
          reasoning: "always",
        },
        prompt,
      );
      const block = { type: "text", text: `Re ${said}` } as const;
      const start = { type: "message_start", id: "m1", model: "m", usage: {} } as const;
      add({ kind: "reply", event: start }, call);
      const text = add({ kind: "reply", event: { type: "block_start", index: 0, block } }, call);
      add({ kind: "reply", event: { type: "block_stop", index: 0 } }, call);
      add({ kind: "reply", event: { type: "message_end" } }, call);
      const usage = { inputTokens: 1, outputTokens: 1 };
      add(
        { kind: "reply_completed", stop: "end", stopReason: "end_turn", model: "m", usage },
        call,
      );
      return { prompt, text };
    };
    return { events, add, first, turn };
  }

  test("lists every item in the order the request sends it, across the piles", () => {
    const { events, turn } = log();
    const one = turn("one");
    const two = turn("two");

    const made = desk(events);

    expect(made.sent.map(({ id }) => id)).toEqual([one.prompt, one.text, two.prompt, two.text]);
    expect(made.summaries).toEqual([]);
  });

  test("puts a summary where it is sent, ahead of the prompt after its turns, and counts it", () => {
    const { events, add, first, turn } = log();
    const one = turn("one");
    const started = add(
      { kind: "summary_started", from: one.prompt, to: one.prompt, provider: "test", model: "m" },
      first,
    );
    const proposal = add({ kind: "summary_proposed", text: "They said one.", usage: {} }, started);
    const accepted = add({ kind: "summary_accepted", proposal, text: "They said one." }, first);
    const two = turn("two");

    const made = desk(events);

    expect(made.sent.map(({ id }) => id)).toEqual([accepted, two.prompt, two.text]);
    expect(made.summaries).toEqual([
      { kind: "summary", id: accepted, of: "turns", text: "They said one.", characters: 14 },
    ]);
    expect(offReasons(made)).toEqual({ [one.prompt]: "summarized", [one.text]: "summarized" });
  });

  test("leaves a tool that starts subagents off a subagent's tools, as the turn does", () => {
    const { events, add, first, turn } = log();
    turn("one");
    const schema = { type: "object" };
    add({
      kind: "tools_available",
      tools: [
        { name: "clock", description: "The time.", inputSchema: schema, readOnly: true },
        {
          name: "delegate",
          description: "Starts one.",
          inputSchema: schema,
          readOnly: false,
          delegates: true,
        },
      ],
      folder: "/work",
      resultChars: 30_000,
      searchSeconds: 10,
      commandSeconds: 120,
      withheldFromCommands: [],
      secretsMasked: [],
    });
    const sub = add({ kind: "conversation_started", boss: first, provider: "test", model: "m" });
    const named = (conversation: number) =>
      deskOf(view(events), conversation)?.offered.map(({ name }) => name);

    expect(named(first)).toEqual(["clock", "delegate"]);
    expect(named(sub)).toEqual(["clock"]);
  });
});
