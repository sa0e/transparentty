import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import {
  applySessionNameEvent,
  createPlaces,
  type KeptScroll,
  keepAgent,
  keepScroll,
  resumeOf,
} from "./places.ts";

describe("the places kept across a switch of session", () => {
  test("name the open session once the log says it began", () => {
    const started: AgentEvent = {
      id: 1,
      time: 0,
      kind: "session_started",
      session: "2026-11-25T08-00-00Z-ab12",
      file: "/s/a.jsonl",
    };
    const chunk: AgentEvent = { id: 2, time: 0, kind: "wire_response_chunk", text: "x" };

    expect(applySessionNameEvent(undefined, chunk)).toBeUndefined();
    expect(applySessionNameEvent(applySessionNameEvent(undefined, started), chunk)).toBe(
      "2026-11-25T08-00-00Z-ab12",
    );
  });

  test("keep each session's agent and scroll apart, the newest of each", () => {
    const places = createPlaces();

    keepAgent(places, "a", 14);
    keepScroll(places, "a", 14, { scrollTop: 300, scrollHeight: 2000, clientHeight: 500 }, 90);
    keepAgent(places, "b", 7);
    keepAgent(places, "a", 22);

    expect(places.get("a")).toEqual({
      conversation: 22,
      scroll: { conversation: 14, top: 300, atEnd: false, upTo: 90 },
    });
    expect(places.get("b")).toEqual({ conversation: 7 });
  });

  test("count a scroll near the end as at the end", () => {
    const places = createPlaces();

    keepScroll(places, "a", 14, { scrollTop: 1490, scrollHeight: 2000, clientHeight: 500 }, 90);

    expect(places.get("a")?.scroll?.atEnd).toBe(true);
  });

  test("resume a place up the panel once the log is held as far again, and only for its agent", () => {
    const kept: KeptScroll = { conversation: 14, top: 300, atEnd: false, upTo: 90 };

    expect(resumeOf(kept, 14, 40)).toEqual({ top: 300, ready: false });
    expect(resumeOf(kept, 14, 90)).toEqual({ top: 300, ready: true });
    expect(resumeOf(kept, 22, 90)).toBeUndefined();
    expect(resumeOf({ ...kept, atEnd: true }, 14, 90)).toBeUndefined();
    expect(resumeOf(undefined, 14, 90)).toBeUndefined();
  });
});
