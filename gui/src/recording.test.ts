import { describe, expect, test } from "bun:test";
import {
  begunIn,
  eventsIn,
  partsOf,
  recordedNow,
  recordingFrom,
  startRecording,
  stopRecording,
} from "./recording.ts";

/** An entry as a panel lists one: the event that began it, and how it stands. */
type Entry = { readonly began: number; readonly state: string };
const beganAt = (entry: Entry): number => entry.began;

describe("a panel's recording", () => {
  test("records everything from the first event while it has never been off", () => {
    const recording = recordingFrom<Entry>(true);
    const all = [{ began: 3, state: "done" }];

    expect(recordedNow(recording, all, beganAt)).toBe(all);
    expect(partsOf(recording, all)).toEqual([{ kind: "entries", entries: all, stopped: false }]);
  });

  test("keeps what it held when stopped, as it stood then, and records nothing more", () => {
    const arriving = { began: 3, state: "arriving" };
    const off = stopRecording(recordingFrom<Entry>(true), 10, [arriving]);

    expect(off).toEqual({
      on: false,
      since: 10,
      kept: [{ after: 0, until: 10, entries: [arriving] }],
    });
    expect(recordedNow(off, [{ began: 3, state: "done" }], beganAt)).toEqual([]);
    expect(partsOf(off, [])).toEqual([
      { kind: "entries", entries: [arriving], stopped: true },
      { kind: "gap", from: 11, to: undefined },
    ]);
  });

  test("records what begins after it is switched on again, with the gap between", () => {
    const kept = { began: 3, state: "arriving" };
    const on = startRecording(stopRecording(recordingFrom<Entry>(true), 10, [kept]), 25);
    // Read from the whole log once it caught up: the kept entry has ended there, and two began since.
    const all = [
      { began: 3, state: "done" },
      { began: 14, state: "done" },
      { began: 30, state: "arriving" },
    ];
    const current = recordedNow(on, all, beganAt);

    expect(current).toEqual([{ began: 30, state: "arriving" }]);
    expect(partsOf(on, current)).toEqual([
      { kind: "entries", entries: [kept], stopped: true },
      { kind: "gap", from: 11, to: 25 },
      { kind: "entries", entries: current, stopped: false },
    ]);
    expect(begunIn({ from: 11, to: 25 }, all, beganAt)).toBe(1);
    expect(eventsIn({ from: 11, to: 25 }, 40)).toBe(15);
  });

  test("keeps each stretch of two rounds of off and on, in order", () => {
    let recording = recordingFrom<Entry>(true);
    recording = stopRecording(recording, 5, [{ began: 2, state: "a" }]);
    recording = startRecording(recording, 8);
    recording = stopRecording(recording, 12, [{ began: 9, state: "b" }]);
    recording = startRecording(recording, 12);

    expect(partsOf(recording, []).map((part) => part.kind)).toEqual([
      "entries",
      "gap",
      "entries",
      "entries",
    ]);
  });

  test("records nothing from the first event when it opens off, and says so", () => {
    const off = recordingFrom<Entry>(false);

    expect(partsOf(off, [])).toEqual([{ kind: "gap", from: 1, to: undefined }]);
    expect(eventsIn({ from: 1, to: undefined }, 40)).toBe(40);
    expect(partsOf(startRecording(off, 40), [])).toEqual([
      { kind: "gap", from: 1, to: 40 },
      { kind: "entries", entries: [], stopped: false },
    ]);
  });

  test("ignores a stop while off and a start while on", () => {
    const on = recordingFrom<Entry>(true);
    const off = stopRecording(on, 5, []);

    expect(startRecording(on, 9)).toBe(on);
    expect(stopRecording(off, 9, [])).toBe(off);
  });
});
