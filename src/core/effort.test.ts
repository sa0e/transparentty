import { describe, expect, test } from "bun:test";
import { effortFor, isEffort } from "./effort.ts";

describe("effortFor", () => {
  test("is the level chosen when the model takes it, else high", () => {
    expect(effortFor("low", ["low", "medium", "high"])).toBe("low");
    expect(effortFor("max", ["low", "medium", "high"])).toBe("high");
    expect(effortFor(undefined, ["low", "medium", "high", "xhigh", "max"])).toBe("high");
  });

  test("falls to the highest level below high, or the lowest the model takes, when it takes no high", () => {
    expect(effortFor(undefined, ["medium", "low"])).toBe("medium");
    expect(effortFor(undefined, ["max", "xhigh"])).toBe("xhigh");
  });

  test("is none when the model's list gives no levels, or none has arrived", () => {
    expect(effortFor("high", [])).toBeUndefined();
    expect(effortFor("high", undefined)).toBeUndefined();
  });
});

describe("isEffort", () => {
  test("takes the five levels and nothing else", () => {
    expect(["low", "medium", "high", "xhigh", "max"].every(isEffort)).toBe(true);
    expect([undefined, "", "High", 3].some(isEffort)).toBe(false);
  });
});
