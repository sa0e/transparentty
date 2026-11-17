import { describe, expect, test } from "bun:test";
import { choosingCall, choosingConversation } from "./session.ts";

describe("choosingConversation", () => {
  test("shows its newest request and marks no call", () => {
    expect(choosingConversation(3)).toEqual({
      request: undefined,
      conversation: 3,
      call: undefined,
    });
  });
});

describe("choosingCall", () => {
  test("chooses the conversation whose reply asked for it, at its newest request", () => {
    expect(choosingCall(12, 3)).toEqual({
      request: undefined,
      conversation: 3,
      call: { item: 12 },
    });
  });

  test("is a new choice each time, so the same call can be shown again", () => {
    expect(choosingCall(12, 3).call).not.toBe(choosingCall(12, 3).call);
  });
});
