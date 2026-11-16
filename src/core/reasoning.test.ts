import { describe, expect, test } from "bun:test";
import { judgeReasoning, type ReasoningQuestion } from "./reasoning.ts";

const SIGNED: ReasoningQuestion<number> = {
  hasProviderData: true,
  whenWritten: { plain: [1, 8, 12], thinking: [5] },
  now: { plain: [1, 8, 12], thinking: [5] },
  anythingChanged: false,
  toolsChanged: false,
};

describe("judgeReasoning, for a provider that binds reasoning", () => {
  test("lets reasoning go back when what stands before it is what stood there", () => {
    expect(judgeReasoning("while_unchanged", SIGNED)).toBeUndefined();
  });

  test("keeps back reasoning written when other tools were offered, however well the rest fits", () => {
    expect(judgeReasoning("while_unchanged", { ...SIGNED, toolsChanged: true })).toBe(
      "tools_changed",
    );
    expect(judgeReasoning("never", { ...SIGNED, toolsChanged: true })).toBe("not_sent_back");
  });

  test.each([
    ["something before it is gone", [1, 12]],
    ["something stands before it that did not", [1, 8, 9, 12]],
    ["what stands before it is in another order", [8, 1, 12]],
    ["nothing stands before it", []],
  ])("calls it unbound when %s", (_what, plain) => {
    const question = { ...SIGNED, now: { plain, thinking: [5] } };

    expect(judgeReasoning("while_unchanged", question)).toBe("unbound");
  });

  test("lets earlier reasoning go from the front, oldest first, or all of it", () => {
    const then = { plain: [1], thinking: [3, 5, 7] };
    const fits = (thinking: number[]) =>
      judgeReasoning("while_unchanged", {
        ...SIGNED,
        whenWritten: then,
        now: { plain: [1], thinking },
      });

    expect(fits([3, 5, 7])).toBeUndefined();
    expect(fits([5, 7])).toBeUndefined();
    expect(fits([7])).toBeUndefined();
    expect(fits([])).toBeUndefined();
  });

  test("calls it unbound when earlier reasoning is gone from the middle, or the block just before it is", () => {
    const then = { plain: [1], thinking: [3, 5, 7] };
    const fits = (thinking: number[]) =>
      judgeReasoning("while_unchanged", {
        ...SIGNED,
        whenWritten: then,
        now: { plain: [1], thinking },
      });

    expect(fits([3, 7])).toBe("unbound");
    expect(fits([3, 5])).toBe("unbound");
    expect(fits([3])).toBe("unbound");
  });

  test("calls it unbound when reasoning stands before it that was not there", () => {
    const question = {
      ...SIGNED,
      whenWritten: { plain: [1, 8, 12], thinking: [] },
      now: SIGNED.now,
    };

    expect(judgeReasoning("while_unchanged", question)).toBe("unbound");
  });

  test("calls reasoning without the provider's data unsigned, whatever stands before it", () => {
    expect(judgeReasoning("while_unchanged", { ...SIGNED, hasProviderData: false })).toBe(
      "unsigned",
    );
  });

  test("takes reasoning of unknown origin to fit only a conversation nothing was removed from", () => {
    const unknown = { ...SIGNED, whenWritten: undefined };

    expect(judgeReasoning("while_unchanged", unknown)).toBeUndefined();
    expect(judgeReasoning("while_unchanged", { ...unknown, anythingChanged: true })).toBe(
      "unbound",
    );
  });
});

describe("judgeReasoning, for a provider whose reasoning is free", () => {
  test("always lets reasoning go back", () => {
    const worst = {
      hasProviderData: false,
      whenWritten: SIGNED.whenWritten,
      now: { plain: [], thinking: [9] },
      anythingChanged: true,
      toolsChanged: true,
    };

    expect(judgeReasoning("always", worst)).toBeUndefined();
    expect(judgeReasoning("always", SIGNED)).toBeUndefined();
  });

  test("never sends reasoning back under never, however well it fits", () => {
    expect(judgeReasoning("never", SIGNED)).toBe("not_sent_back");
  });
});
