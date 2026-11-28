import { describe, expect, test } from "bun:test";
import { MAX_NAME } from "./command.ts";
import { replyEndOf } from "./session-title.ts";

describe("replyEndOf", () => {
  test("reads a title a reply ends with, and the text before it", () => {
    expect(
      replyEndOf("Here is the plan.\n\n<session-title>Implement Widget</session-title>\n"),
    ).toStrictEqual({ said: "Here is the plan.", title: "Implement Widget" });
  });

  test("reads a title and a next prompt in either order", () => {
    const told = { said: "Done.", suggested: "Run the tests", title: "Fix the parser" };
    expect(
      replyEndOf(
        "Done.\n<session-title>Fix the parser</session-title>\n<next-prompt>Run the tests</next-prompt>",
      ),
    ).toStrictEqual(told);
    expect(
      replyEndOf(
        "Done.\n<next-prompt>Run the tests</next-prompt>\n<session-title>Fix the parser</session-title>",
      ),
    ).toStrictEqual(told);
  });

  test("cleans up a title as a name, and takes none that is not one", () => {
    expect(replyEndOf("Ok.\n<session-title>  Two   words </session-title>").title).toBe(
      "Two words",
    );
    for (const held of ["   ", "One\nTwo", "a".repeat(MAX_NAME + 1), "Bell\u0007"]) {
      const text = `Ok.\n<session-title>${held}</session-title>`;
      expect(replyEndOf(text)).toStrictEqual({ said: text });
    }
    const longest = "a".repeat(MAX_NAME);
    expect(replyEndOf(`Ok.\n<session-title>${longest}</session-title>`).title).toBe(longest);
  });

  test("a tag that is not at the end, or a broken one, stops the reading there", () => {
    const inside = "Use <session-title>X</session-title> like so.";
    expect(replyEndOf(inside)).toStrictEqual({ said: inside });
    expect(replyEndOf("Only a close.</session-title>")).toStrictEqual({
      said: "Only a close.</session-title>",
    });
    // A broken next prompt outside a good title leaves both as written.
    const broken = "Ok.\n<session-title>Fine</session-title>\n<next-prompt> </next-prompt>";
    expect(replyEndOf(broken)).toStrictEqual({ said: broken });
    expect(replyEndOf("")).toStrictEqual({ said: "" });
  });

  test("takes each tag once: a second title stays in the text", () => {
    expect(
      replyEndOf("Ok.\n<session-title>One</session-title>\n<session-title>Two</session-title>"),
    ).toStrictEqual({ said: "Ok.\n<session-title>One</session-title>", title: "Two" });
  });

  test("takes only the tags it is told to, stopping at the first it may not take", () => {
    const text = "Done.\n<session-title>Fix it</session-title>\n<next-prompt>Go on</next-prompt>";
    expect(replyEndOf(text, { suggested: true, title: false })).toStrictEqual({
      said: "Done.\n<session-title>Fix it</session-title>",
      suggested: "Go on",
    });
    expect(replyEndOf(text, { suggested: false, title: true })).toStrictEqual({ said: text });
  });
});
