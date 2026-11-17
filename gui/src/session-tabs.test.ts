import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import type { SessionSummary } from "../../src/core/session.ts";
import {
  applyOpenSessionEvent,
  applySessionListEvent,
  applyShowEvent,
  NO_OUTCOMES,
  NO_SESSION,
  type OpenSession,
  tabsOf,
} from "./session-tabs.ts";

/** Folds bodies as the page would receive them, the first at time 100 and each a second later. */
function openOf(...bodies: EventBody[]): OpenSession {
  const events: AgentEvent[] = bodies.map((body, index) => ({
    ...body,
    id: index + 1,
    time: 100 + index * 1000,
  }));
  return events.reduce(applyOpenSessionEvent, NO_SESSION);
}

const START: EventBody = { kind: "providers_available", providers: [] };
const BEGUN: EventBody = { kind: "session_started", session: "s-now", file: "/f" };
const CONVERSATION: EventBody = { kind: "conversation_started", provider: "p", model: "m" };
const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });

const saved = (session: string, started: number, more: Partial<SessionSummary> = {}) => ({
  session,
  title: `About ${session}`,
  conversations: 1,
  prompts: 1,
  started,
  lastUsed: started + 10,
  bytes: 1,
  open: false,
  ...more,
});

describe("applyOpenSessionEvent", () => {
  test("knows no session until one begins, and keeps when the log began", () => {
    expect(openOf(START)).toEqual({ ...NO_SESSION, started: 100 });
  });

  test("names the session once it begins, titled by its first prompt, counting its conversations", () => {
    const open = openOf(START, CONVERSATION, BEGUN, prompt("  Fix the\nparser "), prompt("Again"));
    expect(open).toEqual({
      session: "s-now",
      title: "Fix the parser",
      conversations: 1,
      started: 100,
    });
  });
});

describe("tabsOf", () => {
  test("puts the saved sessions oldest first, then the new session's tab last, open while no session has begun", () => {
    const tabs = tabsOf([saved("newer", 3), saved("older", 1)], openOf(START));
    expect(
      tabs.map((tab) => (tab.kind === "new" ? ["+", tab.open] : [tab.session, tab.open])),
    ).toEqual([
      ["older", false],
      ["newer", false],
      ["+", true],
    ]);
  });

  test("draws the open session from the log, in the place its start gives it, not as the list had it", () => {
    const open = openOf(START, CONVERSATION, BEGUN, prompt("Now"));
    const tabs = tabsOf(
      [
        saved("later", 5000),
        { ...saved("s-now", 100), title: "Old title", open: true },
        saved("before", 50),
      ],
      open,
    );
    expect(tabs.at(-1)).toEqual({ kind: "new", open: false });
    expect(tabs.slice(0, -1)).toMatchObject([
      { session: "before", open: false },
      { session: "s-now", title: "Now", conversations: 1, open: true },
      { session: "later", open: false },
    ]);
  });

  test("adds a session that began after the list was read, and marks one that cannot be read", () => {
    const tabs = tabsOf(
      [saved("broken", 0, { title: "", unreadable: true })],
      openOf(START, CONVERSATION, BEGUN),
    );
    expect(tabs.slice(0, -1)).toMatchObject([
      { session: "broken", unreadable: true },
      { session: "s-now", title: "", open: true, unreadable: false },
    ]);
  });
});

describe("applySessionListEvent", () => {
  test("counts each session closed, reopened or deleted, so the lists are read again", () => {
    const event = (kind: string) =>
      ({ kind, id: 1, time: 0, session: "s", file: "f" }) as unknown as AgentEvent;
    const kinds = ["session_archived", "session_unarchived", "session_deleted", "session_closed"];
    expect(kinds.map(event).reduce(applySessionListEvent, 0)).toBe(3);
  });
});

describe("each tab's folder (ADR-0034)", () => {
  const tools = (folder: string): EventBody => ({
    kind: "tools_available",
    tools: [],
    folder,
    resultChars: 30_000,
    searchSeconds: 20,
    commandSeconds: 120,
    withheldFromCommands: [],
    secretsMasked: [],
  });

  test("a saved tab names the folder its summary gives, the open one the folder its log last recorded", () => {
    const open = openOf(START, tools("/home/a"), tools("/home/b"), CONVERSATION, BEGUN);
    const tabs = tabsOf([{ ...saved("other", 1), folder: "/home/web" }], open);
    expect(
      tabs.map((tab) => (tab.kind === "new" ? ["+", tab.folder] : [tab.session, tab.folder])),
    ).toEqual([
      ["other", "/home/web"],
      ["s-now", "/home/b"],
      ["+", undefined],
    ]);
  });

  test("the new tab names its folder only while it is the session open", () => {
    expect(tabsOf([], openOf(START, tools("/home/a"))).at(-1)).toEqual({
      kind: "new",
      open: true,
      folder: "/home/a",
    });
  });
});

describe("applyShowEvent", () => {
  const tries = [{ program: "gdbus", args: ["call"], exit: 0 }];
  const event = (id: number, body: EventBody, parent?: number): AgentEvent => ({
    ...body,
    id,
    time: 0,
    ...(parent === undefined ? {} : { parent }),
  });

  test("keeps what came of each asking, by the asking's id", () => {
    const outcomes = [
      event(1, { kind: "file_show_asked", session: "s1", file: "/s/s1.jsonl" }),
      event(2, { kind: "file_shown", selected: true, tries }, 1),
      event(3, { kind: "file_show_asked", session: "s2", file: "/s/s2.jsonl" }),
      event(4, { kind: "file_not_shown", tries }, 3),
    ].reduce(applyShowEvent, NO_OUTCOMES);
    expect(outcomes.get(1)).toEqual({ selected: true, tries });
    expect(outcomes.get(3)).toEqual({ tries });
  });

  test("leaves every other event alone", () => {
    const after = applyShowEvent(
      NO_OUTCOMES,
      event(2, { kind: "session_deleted", session: "s1", file: "/s/s1.jsonl" }, 1),
    );
    expect(after).toBe(NO_OUTCOMES);
  });
});
