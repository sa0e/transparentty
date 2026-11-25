import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { OmissionReason } from "../../src/core/selection.ts";
import {
  arrivingOf,
  filterOf,
  firstPartOf,
  foldedOf,
  groupsOf,
  groupsTextOf,
  kindCounts,
  lineCount,
  offOf,
  partFigures,
  timeOf,
  toolsTextOf,
} from "./contents.ts";
import type { SentContext } from "./context.ts";
import type { Desk, DeskItem, DeskSummary } from "./desk.ts";
import { fillOf } from "./fill.ts";

const prompt = (id: EventId, text: string, fromFile?: string): DeskItem => ({
  id,
  kind: "you",
  role: "user",
  block: { id, type: "text", text },
  characters: text.length,
  ...(fromFile === undefined ? {} : { fromFile }),
});
const thought = (id: EventId, text: string, signed = true): DeskItem => ({
  id,
  kind: "reasoning",
  role: "assistant",
  block: {
    id,
    type: "thinking",
    text,
    ...(signed ? { providerMetadata: { signature: "s" } } : {}),
  },
  characters: text.length,
});
const said = (id: EventId, text: string): DeskItem => ({
  id,
  kind: "reply",
  role: "assistant",
  block: { id, type: "text", text },
  characters: text.length,
});
const call = (id: EventId, input: string): DeskItem => ({
  id,
  kind: "tool_use",
  role: "assistant",
  block: { id, type: "tool_call", callId: "c1", name: "read_file", input },
  characters: input.length,
});
const result = (id: EventId, answers: EventId, text: string, failed = false): DeskItem => ({
  id,
  kind: "tool_use",
  role: "tool",
  block: {
    id,
    type: "tool_result",
    answers,
    callId: "c1",
    name: "read_file",
    text,
    failed,
    ended: failed ? "failed" : "done",
  },
  characters: text.length,
});
const summary = (id: EventId, text: string, of: DeskSummary["of"] = "turns"): DeskSummary => ({
  kind: "summary",
  id,
  of,
  text,
  characters: text.length,
});
const off = (item: DeskItem, reason: OmissionReason) => ({ ...item, reason });

/** A desk with a summary of two turns, then a turn with a tool round, and a reply arriving. */
function desk(): Desk {
  const sent = [
    summary(30, "They asked twice."),
    prompt(31, "Fix the test"),
    thought(32, "Read it first."),
    call(33, '{"path":"a.ts"}'),
    result(34, 33, "line 1\nline 2", true),
    prompt(35, "Go on.", "continue"),
    said(36, "Done."),
  ];
  const items = sent.filter((entry): entry is DeskItem => entry.kind !== "summary");
  return {
    piles: [],
    off: [
      off(prompt(10, "one"), "summarized"),
      off(prompt(20, "two"), "summarized"),
      off(said(25, "cancelled reply"), "cancelled"),
      off(said(40, "Arriv"), "arriving"),
    ],
    sent,
    summaries: [summary(30, "They asked twice.")],
    items: items.length,
    characters: 0,
    offered: [
      {
        name: "read_file",
        description: "Reads a file.",
        inputSchema: { type: "object" },
        readOnly: true,
        characters: 60,
      },
    ],
    told: [],
    refused: [],
  };
}

describe("groupsOf", () => {
  test("lays the messages out in the order sent, a summary of turns under a heading of its own", () => {
    const groups = groupsOf(desk(), "all");
    expect(groups.map(({ heading }) => heading)).toEqual([
      { kind: "summary" },
      // The third prompt the desk knows: two were summarized away, and keep their numbers.
      { kind: "turn", number: 3, prompt: 31 },
    ]);
    expect(groups[1]?.entries.map(({ id }) => id)).toEqual([31, 32, 33, 34, 35, 36]);
  });

  test("leaves a message the harness added in the turn it was sent in", () => {
    const entry = groupsOf(desk(), "you")[0]?.entries[1];
    expect(entry).toEqual({
      id: 35,
      kind: "you",
      shape: "prompt",
      text: "Go on.",
      marks: [{ kind: "from_file", file: "continue" }],
    });
  });

  test("narrows to one kind, dropping a heading with nothing left under it", () => {
    const groups = groupsOf(desk(), "reasoning");
    expect(groups).toEqual([
      {
        heading: { kind: "turn", number: 3, prompt: 31 },
        entries: [
          {
            id: 32,
            kind: "reasoning",
            shape: "reasoning",
            text: "Read it first.",
            marks: [{ kind: "signed" }],
          },
        ],
      },
    ]);
  });

  test("names a call's and a result's tool, and marks a result that failed", () => {
    const [called, answered] = groupsOf(desk(), "tool_use")[0]?.entries ?? [];
    expect(called).toMatchObject({ shape: "call", tool: "read_file", text: '{"path":"a.ts"}' });
    expect(answered).toMatchObject({
      shape: "result",
      tool: "read_file",
      marks: [{ kind: "failed" }],
    });
  });

  test("sends an edited item's version, marked as edited or as rationed by its model", () => {
    const version = { id: 50, text: "cut down" };
    const edited = { ...result(34, 33, "long"), version };
    const rationed = { ...edited, rationedBy: "haiku" };
    const base = { ...desk(), off: [] };
    const entriesOf = (item: DeskItem) => groupsOf({ ...base, sent: [item] }, "all")[0]?.entries[0];
    expect(entriesOf(edited)).toMatchObject({ text: "cut down", marks: [{ kind: "edited" }] });
    expect(entriesOf(rationed)?.marks).toEqual([{ kind: "rationed", by: "haiku" }]);
  });

  test("keeps a relief's summary in the turn it was made in, marked so", () => {
    const made = { ...desk(), sent: [prompt(31, "Fix"), summary(60, "So far.", "relief")] };
    const groups = groupsOf(made, "all");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.entries[1]).toMatchObject({ shape: "summary", marks: [{ kind: "relief" }] });
  });
});

describe("kindCounts and filterOf", () => {
  test("count each kind the messages hold", () => {
    expect([...kindCounts(desk())]).toEqual([
      ["summary", 1],
      ["you", 2],
      ["reasoning", 1],
      ["tool_use", 2],
      ["reply", 1],
    ]);
  });

  test("open Messages at all of it, a kind at that kind, and anything else at no filter", () => {
    expect([
      filterOf("messages"),
      filterOf("reasoning"),
      filterOf("summary"),
      filterOf("tools"),
    ]).toEqual(["all", "reasoning", "summary", undefined]);
  });
});

describe("offOf and arrivingOf", () => {
  test("keep what is not sent apart from the reply arriving, each with its reason", () => {
    expect(offOf(desk()).map(({ id, reason }) => [id, reason])).toEqual([
      [10, "summarized"],
      [20, "summarized"],
      [25, "cancelled"],
    ]);
    expect(arrivingOf(desk()).map(({ id, text }) => [id, text])).toEqual([[40, "Arriv"]]);
  });
});

describe("partFigures and firstPartOf", () => {
  test("find a part's size on the bar, and the first part that holds anything", () => {
    const fill = fillOf(desk(), { perCharacter: 0.5 }, 1_000);
    expect(partFigures(fill, "tools")).toEqual({
      kind: "tools",
      count: 1,
      characters: 60,
      tokens: 30,
    });
    expect(partFigures(fill, "off")?.count).toBe(3);
    expect(partFigures(fill, "kept")).toBeUndefined();
    expect(firstPartOf(fill)).toBe("tools");
  });
});

describe("foldedOf", () => {
  test("keeps a short text whole", () => {
    expect(foldedOf("a\nb")).toEqual({ text: "a\nb", lines: 2, cut: false });
  });

  test("cuts a long text after its first lines, saying how many it has", () => {
    const text = Array.from({ length: 20 }, (_, line) => `line ${line + 1}`).join("\n");
    const folded = foldedOf(text, 12);
    expect(folded.text.split("\n")).toHaveLength(12);
    expect(folded).toMatchObject({ lines: 20, cut: true });
  });

  test("cuts a text of few, long lines at its characters", () => {
    expect(foldedOf("x".repeat(10_000), 12, 4_000)).toEqual({
      text: "x".repeat(4_000),
      lines: 1,
      cut: true,
    });
  });

  test("counts lines as one more than the line breaks", () => {
    expect([lineCount(""), lineCount("a"), lineCount("a\n"), lineCount("a\nb\nc")]).toEqual([
      1, 1, 2, 3,
    ]);
  });
});

describe("timeOf", () => {
  test("finds an event's time in a log in order of id, and nothing for an id it lacks", () => {
    const events = [3, 5, 9, 12].map(
      (id): AgentEvent => ({ id, time: id * 1_000, kind: "conversation_started" }),
    );
    expect([timeOf(events, 9), timeOf(events, 3), timeOf(events, 12), timeOf(events, 4)]).toEqual([
      9_000,
      3_000,
      12_000,
      undefined,
    ]);
  });
});

describe("toolsTextOf", () => {
  /** A request's outline as the provider's reader made it: each tool as the JSON sent. */
  const request = (...tools: { name: string; json: object }[]): SentContext => ({
    request: 92,
    call: 90,
    sentAt: 0,
    settings: [],
    items: [
      ...tools.map(({ name, json }) => ({
        role: "",
        kind: "tool" as const,
        name,
        text: JSON.stringify(json),
      })),
      { role: "system", kind: "text" as const, text: "Be brief." },
    ],
    unread: undefined,
    characters: 0,
    usage: undefined,
  });
  const sent = {
    name: "read_file",
    description: "Reads a file.",
    input_schema: { type: "object" },
  };

  test("gives each tool as the newest request sent it, re-indented, with its characters as sent", () => {
    const made = toolsTextOf(desk().offered, request({ name: "read_file", json: sent }));
    expect(made.from).toEqual({ kind: "request", request: 92 });
    expect(made.tools).toEqual([
      {
        name: "read_file",
        text: JSON.stringify(sent, null, 2),
        characters: JSON.stringify(sent).length,
      },
    ]);
  });

  test("gives the harness's own list before any request, and once the list has changed", () => {
    const own = {
      name: "read_file",
      text: JSON.stringify(
        { name: "read_file", description: "Reads a file.", inputSchema: { type: "object" } },
        null,
        2,
      ),
      characters: 60,
    };
    expect(toolsTextOf(desk().offered, undefined)).toEqual({
      from: { kind: "harness", why: "none_sent" },
      tools: [own],
    });
    const other = request({ name: "clock", json: { name: "clock" } });
    expect(toolsTextOf(desk().offered, other).from).toEqual({ kind: "harness", why: "changed" });
  });
});

describe("groupsTextOf", () => {
  test("gives the messages under their headings, each entry's text whole", () => {
    const groups = groupsOf(desk(), "reply");
    expect(groupsTextOf(groups, () => "Turn 3")).toBe("Turn 3\n\nDone.");
  });
});
