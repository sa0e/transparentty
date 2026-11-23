import { describe, expect, test } from "bun:test";
import { NEXT_PROMPT_MAX, nextPromptOf } from "./next-prompt.ts";

describe("nextPromptOf", () => {
  test("reads the tag a reply ends with, and the text before it", () => {
    expect(
      nextPromptOf("A record compares by value.\n\n<next-prompt>Show it in Python</next-prompt>"),
    ).toStrictEqual({ said: "A record compares by value.", suggested: "Show it in Python" });
  });

  test("takes trailing space after the tag, and space inside it", () => {
    expect(nextPromptOf("Done.\n<next-prompt>  Run the tests  </next-prompt>\n\n")).toStrictEqual({
      said: "Done.",
      suggested: "Run the tests",
    });
  });

  test("a reply that is only the tag says nothing before it", () => {
    expect(nextPromptOf("<next-prompt>Go on</next-prompt>")).toStrictEqual({
      said: "",
      suggested: "Go on",
    });
  });

  test("of two tags, the last is the suggestion and the first stays in the text", () => {
    expect(
      nextPromptOf(
        "Write <next-prompt>x</next-prompt> like so.\n<next-prompt>Try it</next-prompt>",
      ),
    ).toStrictEqual({ said: "Write <next-prompt>x</next-prompt> like so.", suggested: "Try it" });
  });

  test("a reply without a tag at its end suggests nothing", () => {
    expect(nextPromptOf("No tag here.")).toBeUndefined();
    expect(nextPromptOf("<next-prompt>Run it</next-prompt> and then more.")).toBeUndefined();
    expect(nextPromptOf("`<next-prompt>Run it</next-prompt>`")).toBeUndefined();
    expect(nextPromptOf("Only a close.</next-prompt>")).toBeUndefined();
    expect(nextPromptOf("")).toBeUndefined();
  });

  test("an empty, many-lined or too long suggestion is none", () => {
    expect(nextPromptOf("Text.\n<next-prompt>   </next-prompt>")).toBeUndefined();
    expect(nextPromptOf("Text.\n<next-prompt>One\nTwo</next-prompt>")).toBeUndefined();
    expect(nextPromptOf("Text.\n<next-prompt>One\r\nTwo</next-prompt>")).toBeUndefined();
    const long = "a".repeat(NEXT_PROMPT_MAX + 1);
    expect(nextPromptOf(`Text.\n<next-prompt>${long}</next-prompt>`)).toBeUndefined();
    const longest = "a".repeat(NEXT_PROMPT_MAX);
    expect(nextPromptOf(`Text.\n<next-prompt>${longest}</next-prompt>`)?.suggested).toBe(longest);
  });
});
