import { describe, expect, test } from "bun:test";
import { linesChanged, linesOf, unifiedDiff } from "./diff.ts";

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

  test("counts a line whose text begins with -- or ++, as a comment or a front matter's line does", () => {
    const changed = (before: string, after: string) =>
      linesChanged(unifiedDiff("q.sql", before, after));

    expect(changed("select 1;\n-- old\n", "select 1;\n-- new\n")).toEqual({ added: 1, removed: 1 });
    expect(changed("i;\n", "++i;\n")).toEqual({ added: 1, removed: 1 });
    expect(changed("---\ntitle: x\n---\nbody\n", "title: x\nbody\n")).toEqual({
      added: 0,
      removed: 2,
    });
  });
});

describe("linesOf", () => {
  test("ends the last line at a final line break, and gives none for no text", () => {
    expect(linesOf("a\nb\n")).toEqual(["a", "b"]);
    expect(linesOf("a\nb")).toEqual(["a", "b"]);
    expect(linesOf("")).toEqual([]);
  });
});
