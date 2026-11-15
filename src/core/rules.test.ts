import { describe, expect, test } from "bun:test";
import { hiderOf, isSimple, partsOf, type Rule, ruleBook } from "./rules.ts";

const allowSrc: Rule = { id: "edit-src", effect: "allow", tool: "edit_file", path: "src/**" };
const noLock: Rule = {
  id: "no-lockfile",
  effect: "deny",
  path: "bun.lock",
  reason: "The lockfile changes only through bun install.",
};

describe("ruleBook().decide", () => {
  test("a deny rule wins over an allow rule, whichever stands first", () => {
    const anyEdit: Rule = { id: "any-edit", effect: "allow", tool: "edit_file" };
    expect(ruleBook([anyEdit, noLock]).decide("edit_file", { path: "bun.lock" })?.id).toBe(
      "no-lockfile",
    );
  });

  test("the first rule that matches decides, and none leaves the call to the user", () => {
    const also: Rule = { id: "also", effect: "allow", path: "src/**" };
    const book = ruleBook([allowSrc, also]);
    expect(book.decide("edit_file", { path: "src/a.ts" })?.id).toBe("edit-src");
    expect(book.decide("write_file", { path: "src/a.ts" })?.id).toBe("also");
    expect(book.decide("edit_file", { path: "README.md" })).toBeUndefined();
  });

  test.each([
    ["src/**", "src/core/tool.ts", true],
    ["src/**", "src", false],
    ["secrets", "secrets/key", true],
    ["secrets", "secrets", true],
    ["*.md", "README.md", true],
    ["*.md", "docs/a.md", false],
    ["**/*.md", "docs/a.md", true],
    [".github/**", ".github/workflows/ci.yml", true],
  ])("a path rule %p against %p is %p", (path, target, matches) => {
    const book = ruleBook([{ id: "r", effect: "deny", path }]);
    expect(book.decide("read_file", { path: target }) !== undefined).toBe(matches);
  });

  test("a rule without a tool covers any tool, and a rule with one covers that tool alone", () => {
    const book = ruleBook([allowSrc, noLock]);
    expect(book.decide("read_file", { path: "bun.lock" })?.id).toBe("no-lockfile");
    expect(book.decide("write_file", { path: "src/a.ts" })).toBeUndefined();
  });

  test("a tool named alone matches every call of it, with or without an argument", () => {
    const book = ruleBook([{ id: "no-clock", effect: "deny", tool: "clock" }]);
    expect(book.decide("clock", undefined)?.id).toBe("no-clock");
    expect(book.decide("timer", undefined)).toBeUndefined();
  });

  test("a path rule matches no command, and a command rule no path", () => {
    const book = ruleBook([noLock, { id: "rm", effect: "deny", command: "rm" }]);
    expect(book.decide("run_command", { command: "cat bun.lock" })).toBeUndefined();
    expect(book.decide("read_file", { path: "rm" })).toBeUndefined();
    expect(book.decide("clock", undefined)).toBeUndefined();
  });

  test("a rule that names nothing, or both a path and a command, matches nothing", () => {
    const book = ruleBook([
      { id: "all", effect: "allow" },
      { id: "both", effect: "deny", path: "**", command: "ls" },
    ]);
    expect(book.decide("edit_file", { path: "a" })).toBeUndefined();
    expect(book.decide("run_command", { command: "ls" })).toBeUndefined();
  });

  test("an allow rule for a command matches its first words, as whole words", () => {
    const book = ruleBook([{ id: "tests", effect: "allow", command: "bun test" }]);
    expect(book.decide("run_command", { command: "bun test" })?.id).toBe("tests");
    expect(book.decide("run_command", { command: "  bun   test src/core " })?.id).toBe("tests");
    expect(book.decide("run_command", { command: "bun testx" })).toBeUndefined();
    expect(book.decide("run_command", { command: "bun" })).toBeUndefined();
    expect(book.decide("run_command", { command: "bunx test" })).toBeUndefined();
  });

  test.each([
    "bun test; rm -rf .",
    "bun test && rm -rf .",
    "bun test || rm -rf .",
    "bun test | sh",
    "bun test & rm -rf .",
    "bun test\nrm -rf .",
    "bun test $(rm -rf .)",
    "bun test `rm -rf .`",
    "bun test > src/a.ts",
    "bun test < input",
    'bun test "a;b"',
  ])("an allow rule for a command does not match %p", (command) => {
    const book = ruleBook([{ id: "tests", effect: "allow", command: "bun test" }]);
    expect(book.decide("run_command", { command })).toBeUndefined();
  });

  test.each([
    "rm -rf .",
    "cd src && rm -rf .",
    "ls; rm x",
    "ls | rm x",
    "true || rm x",
    "sleep 1 & rm x",
    "ls\nrm x",
    "echo $(rm x)",
    "echo `rm x`",
    "(rm x)",
    "{ rm x; }",
  ])("a deny rule for a command finds it in %p", (command) => {
    const book = ruleBook([{ id: "no-rm", effect: "deny", command: "rm" }]);
    expect(book.decide("run_command", { command })?.id).toBe("no-rm");
  });

  test.each(["env rm x", 'bash -c "rm x"', "\\rm x", "rmdir x"])(
    "a deny rule for a command sees only what is written, so not %p",
    (command) => {
      const book = ruleBook([{ id: "no-rm", effect: "deny", command: "rm" }]);
      expect(book.decide("run_command", { command })).toBeUndefined();
    },
  );

  test("a deny rule still wins over an allow rule for the same command", () => {
    const book = ruleBook([
      { id: "git", effect: "allow", command: "git" },
      { id: "no-push", effect: "deny", command: "git push" },
    ]);
    expect(book.decide("run_command", { command: "git push origin" })?.id).toBe("no-push");
    expect(book.decide("run_command", { command: "git status" })?.id).toBe("git");
  });

  test("a path that opens a { it does not close is refused when the rules are read", () => {
    expect(() => ruleBook([{ id: "bad", effect: "deny", path: "*.{ts" }])).toThrow(SyntaxError);
  });
});

describe("ruleBook().hiding and hiderOf", () => {
  test("a walk is told the deny rules with a path that cover its tool", () => {
    const book = ruleBook([
      allowSrc,
      noLock,
      { id: "no-search", effect: "deny", tool: "search", path: "docs/**" },
      { id: "no-read", effect: "deny", tool: "read_file", path: "notes/**" },
      { id: "no-rm", effect: "deny", command: "rm" },
    ]);
    expect(book.hiding("search")).toEqual([
      { rule: "no-lockfile", path: "bun.lock" },
      { rule: "no-search", path: "docs/**" },
    ]);
    expect(book.hiding("list_files")).toEqual([{ rule: "no-lockfile", path: "bun.lock" }]);
  });

  test("a path is left out by the first rule that covers it, or a folder it lies in", () => {
    const hidden = hiderOf([
      { rule: "a", path: "secrets" },
      { rule: "b", path: "**/*.key" },
    ]);
    expect(hidden("secrets/x.key")).toBe("a");
    expect(hidden("src/x.key")).toBe("b");
    expect(hidden("src/x.ts")).toBeUndefined();
  });
});

describe("isSimple and partsOf", () => {
  test("one command is simple; a chain is cut into its commands", () => {
    expect(isSimple("git status --short")).toBe(true);
    expect(isSimple("git status && rm x")).toBe(false);
    expect(partsOf("a && b; c | d").map((part) => part.trim())).toEqual(["a", "", "b", "c", "d"]);
  });
});
