import { describe, expect, test } from "bun:test";
import { MIN_SECRET_CHARS, mask, maskable } from "./mask.ts";

const KEY = { name: "ANTHROPIC_API_KEY", value: "sk-ant-0123456789" };
const TOKEN = { name: "TRANSPARENTTY_SERVER_TOKEN", value: "t".repeat(40) };

describe("mask", () => {
  test("replaces every exact value with the name of its setting, and counts them", () => {
    const text = `ANTHROPIC_API_KEY=${KEY.value}\nagain: ${KEY.value}\nTOKEN=${TOKEN.value}`;

    expect(mask(text, maskable([KEY, TOKEN]))).toEqual({
      text: "ANTHROPIC_API_KEY=[the value of ANTHROPIC_API_KEY]\nagain: [the value of ANTHROPIC_API_KEY]\nTOKEN=[the value of TRANSPARENTTY_SERVER_TOKEN]",
      count: 3,
    });
  });

  test("leaves a text that holds no value as it is", () => {
    expect(mask("2026-11-14T12:00:00+00:00", maskable([KEY]))).toEqual({
      text: "2026-11-14T12:00:00+00:00",
      count: 0,
    });
  });

  test("masks a value that holds another whole, under its own name", () => {
    const inner = { name: "OPENAI_API_KEY", value: "abcdefgh" };
    const outer = { name: "ANTHROPIC_API_KEY", value: "xx-abcdefgh-yy" };

    expect(mask("xx-abcdefgh-yy and abcdefgh", maskable([inner, outer])).text).toBe(
      "[the value of ANTHROPIC_API_KEY] and [the value of OPENAI_API_KEY]",
    );
  });
});

describe("maskable", () => {
  test(`leaves out a value shorter than ${MIN_SECRET_CHARS} characters, which is no secret`, () => {
    const none = { name: "OPENAI_API_KEY", value: "none" };

    expect(maskable([none, KEY]).map(({ name }) => name)).toEqual(["ANTHROPIC_API_KEY"]);
  });
});
