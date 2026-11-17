import { describe, expect, test } from "bun:test";
import { isAtEnd, scrollTopToShow } from "./follow.ts";

describe("isAtEnd", () => {
  test("is true when the last line is in view", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })).toBe(true);
  });

  test("is true within a line of the end, where browsers round", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 580 })).toBe(true);
  });

  test("is false once the reader has scrolled up", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 500 })).toBe(false);
  });

  test("is true when everything fits and nothing scrolls", () => {
    expect(isAtEnd({ scrollHeight: 300, clientHeight: 400, scrollTop: 0 })).toBe(true);
  });
});

describe("scrollTopToShow", () => {
  const view = { top: 100, height: 400 };

  test("puts a card below the view at its middle", () => {
    // The card's middle is at 750 on screen, the view's at 300: 450 further down.
    expect(scrollTopToShow(view, 200, { top: 700, height: 100 })).toBe(650);
  });

  test("puts a card above the view at its middle", () => {
    expect(scrollTopToShow(view, 800, { top: -200, height: 100 })).toBe(350);
  });

  test("leaves a card already at the middle where it is", () => {
    expect(scrollTopToShow(view, 300, { top: 250, height: 100 })).toBe(300);
  });

  test("shows a card taller than the view from its top", () => {
    expect(scrollTopToShow(view, 0, { top: 900, height: 600 })).toBe(800);
  });
});
