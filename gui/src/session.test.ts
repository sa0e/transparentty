import { describe, expect, test } from "bun:test";
import { choosingCall, choosingConversation, choosingPart, NO_CHOICES } from "./session.ts";

describe("choosingConversation", () => {
  test("shows its newest request and marks no call", () => {
    expect(choosingConversation(3)).toEqual({
      request: undefined,
      conversation: 3,
      call: undefined,
      part: undefined,
    });
  });

  test("keeps the part of the context chosen: every agent's context has the same parts", () => {
    expect(choosingConversation(3, "tools").part).toBe("tools");
  });
});

describe("choosingCall", () => {
  test("chooses the conversation whose reply asked for it, at its newest request", () => {
    expect(choosingCall(12, 3)).toEqual({
      request: undefined,
      conversation: 3,
      call: { item: 12 },
      part: undefined,
    });
  });

  test("is a new choice each time, so the same call can be shown again", () => {
    expect(choosingCall(12, 3).call).not.toBe(choosingCall(12, 3).call);
  });
});

describe("choosingPart", () => {
  const now = { request: 40, conversation: 3, call: { item: 12 }, part: undefined };

  test("in the conversation chosen already, keeps the request and the call", () => {
    expect(choosingPart(now, "tools", 3)).toEqual({ ...now, part: "tools" });
    expect(choosingPart(now, "reasoning", undefined)).toEqual({ ...now, part: "reasoning" });
  });

  test("of another conversation, chooses that one too, at its newest request", () => {
    expect(choosingPart(now, "memory", 5)).toEqual({
      request: undefined,
      conversation: 5,
      call: undefined,
      part: "memory",
    });
    expect(choosingPart(NO_CHOICES, "tools", 1).conversation).toBe(1);
  });
});
