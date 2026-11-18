import { describe, expect, test } from "bun:test";
import type { CacheOutcome } from "./probe-cache-plan.ts";
import { bodyOf, changeCostOf, checksOf, PROBES, type ProbeName } from "./probe-effort-plan.ts";

const user = (text: string) => ({
  role: "user" as const,
  blocks: [{ type: "text" as const, text }],
});

describe("bodyOf", () => {
  test("is the program's request: its level, its two markers, summarized thinking, streamed", () => {
    const body = bodyOf("m", [], ["Be brief."], [user("Hi")], "low");
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.system?.at(-1)?.cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(body.messages.at(-1))).toContain('"cache_control":{"type":"ephemeral"}');
    expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(body.stream).toBe(true);
  });
});

/** Counts as the stream ended, as the provider answers them. */
const answered = (read: number, written: number): CacheOutcome => ({
  status: 200,
  end: { input: 4, read, written, output: 20 },
});

describe("checksOf", () => {
  test("holds every expectation when a change loses the cached messages and keeps the start", () => {
    const outcomes: Record<ProbeName, CacheOutcome> = {
      first: answered(0, 2400),
      grown: answered(2400, 60),
      changed: answered(2300, 200),
      other: answered(2300, 30),
    };
    const checks = checksOf(outcomes);
    expect(checks).toHaveLength(5);
    expect(checks.every(({ held }) => held)).toBe(true);
    expect(changeCostOf(outcomes)).toEqual({ written: 200, deskSaid: 2460 });
  });

  test("says so when a change loses nothing", () => {
    const outcomes: Record<ProbeName, CacheOutcome> = {
      first: answered(0, 2400),
      grown: answered(2400, 60),
      changed: answered(2460, 40),
      other: answered(2300, 30),
    };
    const failed = checksOf(outcomes).filter(({ held }) => !held);
    expect(failed.map(({ probe }) => probe)).toEqual(["changed", "changed"]);
  });

  test("has no checks for a request that was refused", () => {
    const refused: CacheOutcome = { status: 400, error: "output_config: unknown field" };
    expect(checksOf({ first: refused })).toEqual([]);
    expect(changeCostOf({ grown: refused })).toBeUndefined();
  });

  test("sends at high, then changes to low", () => {
    expect(PROBES.map(({ effort }) => effort)).toEqual(["high", "high", "low", "low"]);
  });
});
