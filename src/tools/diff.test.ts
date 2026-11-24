import { describe, expect, test } from "bun:test";
import { linesChanged, linesOf, NO_FINAL_BREAK, unifiedDiff } from "./diff.ts";

const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, n) => `line ${from + n}`);

describe("unifiedDiff", () => {
  test("shows one changed line with three lines of context on each side", () => {
    const before = `${numbered(1, 10).join("\n")}\n`;
    const after = before.replace("line 5\n", "line five\nline five and a half\n");

    expect(unifiedDiff("a.txt", before, after)).toBe(
      [
        "--- a/a.txt",
        "+++ b/a.txt",
        "@@ -2,7 +2,8 @@",
        " line 2",
        " line 3",
        " line 4",
        "-line 5",
        "+line five",
        "+line five and a half",
        " line 6",
        " line 7",
        " line 8",
      ].join("\n"),
    );
  });

  test("gives far apart changes a hunk each, and near ones one", () => {
    const lines = numbered(1, 30);
    const far = lines.map((line) => (line === "line 2" || line === "line 25" ? `${line}!` : line));
    const near = lines.map((line) =>
      line === "line 10" || line === "line 14" ? `${line}!` : line,
    );

    const farDiff = unifiedDiff("a", lines.join("\n"), far.join("\n"));
    expect(farDiff.split("\n").filter((line) => line.startsWith("@@"))).toEqual([
      "@@ -1,5 +1,5 @@",
      "@@ -22,7 +22,7 @@",
    ]);
    expect(
      unifiedDiff("a", lines.join("\n"), near.join("\n"))
        .split("\n")
        .filter((line) => line.startsWith("@@")),
    ).toEqual(["@@ -7,11 +7,11 @@"]);
  });

  test("diffs a new file from nothing, and is empty when nothing changed", () => {
    expect(unifiedDiff("new.ts", undefined, "one\ntwo\n")).toBe(
      "--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1,2 @@\n+one\n+two",
    );
    expect(unifiedDiff("a", "same\n", "same\n")).toBe("");
  });

  test("marks a last line with no line break after it, as git does", () => {
    const added = unifiedDiff("f.txt", "a\nb", "a\nb\n");
    expect(added.split("\n")).toEqual([
      "--- a/f.txt",
      "+++ b/f.txt",
      "@@ -1,2 +1,2 @@",
      " a",
      "-b",
      "\\ No newline at end of file",
      "+b",
    ]);
    expect(linesChanged(added)).toEqual({ added: 1, removed: 1 });
    expect(unifiedDiff("f.txt", "a\nb\n", "a\nb").split("\n").slice(3)).toEqual([
      " a",
      "-b",
      "+b",
      NO_FINAL_BREAK,
    ]);
  });

  test("marks an unchanged last line with no break, and a new file that ends in none", () => {
    expect(unifiedDiff("f.txt", "a\nb\nc", "x\nb\nc").split("\n").slice(2)).toEqual([
      "@@ -1,3 +1,3 @@",
      "-a",
      "+x",
      " b",
      " c",
      NO_FINAL_BREAK,
    ]);
    expect(unifiedDiff("new.txt", undefined, "one")).toBe(
      `--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,1 @@\n+one\n${NO_FINAL_BREAK}`,
    );
  });

  test("keeps the shared end of a large file when its final line break changes too", () => {
    const before = `${numbered(1, 3000).join("\n")}\n`;
    const after = before.replace("line 1\n", "line one\n").slice(0, -1);
    const diff = unifiedDiff("big", before, after);

    expect(linesChanged(diff)).toEqual({ added: 2, removed: 2 });
    expect(diff.split("\n").slice(-4)).toEqual([
      " line 2999",
      "-line 3000",
      "+line 3000",
      NO_FINAL_BREAK,
    ]);
  });

  test("keeps a diff as short as git's when the last line's text is found above it", () => {
    expect(unifiedDiff("f", "@@\n@@", "\n@@\n").split("\n").slice(2)).toEqual([
      "@@ -1,2 +1,2 @@",
      "+",
      " @@",
      "-@@",
      NO_FINAL_BREAK,
    ]);
  });

  test("diffs a new file of a million lines, more than a call takes arguments", () => {
    const diff = unifiedDiff("many", undefined, "\n".repeat(1_000_000));

    expect(diff.startsWith("--- /dev/null\n+++ b/many\n@@ -0,0 +1,1000000 @@\n+\n")).toBe(true);
    expect(diff.endsWith("(the diff is cut at 1,000,000 characters)")).toBe(true);
  });

  test("keeps the lines both share in the middle of a change", () => {
    const diff = unifiedDiff("a", "a\nb\nc\nd\n", "a\nx\nc\ny\n");

    expect(diff.split("\n").slice(2)).toEqual([
      "@@ -1,4 +1,4 @@",
      " a",
      "-b",
      "+x",
      " c",
      "-d",
      "+y",
    ]);
  });

  test("shows two large unrelated texts as removed and added whole", () => {
    const before = numbered(1, 2500).join("\n");
    const after = numbered(3001, 5500).join("\n");

    expect(linesChanged(unifiedDiff("big", before, after))).toEqual({ added: 2500, removed: 2500 });
  });
});

describe("linesChanged", () => {
  test("counts a changed line whose own text starts with -- or ++", () => {
    const diff = unifiedDiff("q.sql", "-- old note\nselect 1;\n", "++i;\nselect 1;\n");

    expect(linesChanged(diff)).toEqual({ added: 1, removed: 1 });
  });
});

describe("linesOf", () => {
  test("ends the last line at a final line break, and gives none for no text", () => {
    expect(linesOf("a\nb\n")).toEqual(["a", "b"]);
    expect(linesOf("a\nb")).toEqual(["a", "b"]);
    expect(linesOf("")).toEqual([]);
  });
});
