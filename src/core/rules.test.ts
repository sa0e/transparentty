import { describe, expect, test } from "bun:test";
import {
  agentRules,
  argumentFromAsk,
  hiderOf,
  isSimple,
  partsOf,
  problemsOf,
  profileRules,
  type Rule,
  type RuledTool,
  ruleBook,
} from "./rules.ts";

describe("profileRules (ADR-0046)", () => {
  const coder = { name: "coder", rules: { write_file: "allow", run_command: "deny" } } as const;

  test("names each rule by the profile and its tool, the whole tool its match", () => {
    expect(profileRules(coder, false)).toEqual([
      { id: "coder:write_file", effect: "allow", tool: "write_file" },
      { id: "coder:run_command", effect: "deny", tool: "run_command" },
    ]);
    expect(profileRules({ name: "plain" }, false)).toEqual([]);
  });

  test("a subagent keeps only the deny rules, and a deny still wins over the file's allow", () => {
    expect(profileRules(coder, true)).toEqual([
      { id: "coder:run_command", effect: "deny", tool: "run_command" },
    ]);
    const fileAllows: Rule = { id: "tests", effect: "allow", command: "bun test" };
    const book = ruleBook([fileAllows, ...profileRules(coder, false)]);
    expect(book.decide("run_command", { command: "bun test" })?.id).toBe("coder:run_command");
    expect(book.decide("write_file", { path: "a.txt" })?.id).toBe("coder:write_file");
  });
});

describe("agentRules (ADR-0046, decision 2 as changed)", () => {
  const coder = { name: "coder", rules: { write_file: "allow", run_command: "deny" } } as const;
  const careful = { name: "careful", rules: { write_file: "deny", edit_file: "allow" } } as const;

  test("gives an agent you start its own profile in full", () => {
    expect(agentRules(coder)).toEqual(profileRules(coder, false));
    expect(agentRules(undefined)).toEqual([]);
  });

  test("gives a subagent its boss's rules in full, then only the deny rules of the profile its boss named", () => {
    expect(agentRules(careful, { profile: coder })).toEqual([
      { id: "coder:write_file", effect: "allow", tool: "write_file" },
      { id: "coder:run_command", effect: "deny", tool: "run_command" },
      { id: "careful:write_file", effect: "deny", tool: "write_file" },
    ]);
    // The named profile's denial wins over the boss's allow, as every deny rule is checked first.
    expect(
      ruleBook(agentRules(careful, { profile: coder })).decide("write_file", { path: "a.txt" })?.id,
    ).toBe("careful:write_file");
  });

  test("gives a subagent of a boss with no profile only its own deny rules, and keeps a rule both give once", () => {
    expect(agentRules(coder, { profile: undefined })).toEqual([
      { id: "coder:run_command", effect: "deny", tool: "run_command" },
    ]);
    expect(agentRules(undefined, { profile: coder })).toEqual(profileRules(coder, false));
    expect(agentRules(coder, { profile: coder })).toEqual(profileRules(coder, false));
  });
});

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

describe("problemsOf", () => {
  const tools: RuledTool[] = [
    { name: "clock" },
    { name: "read_file", argument: "path" },
    { name: "edit_file", argument: "path" },
    { name: "run_command", argument: "command" },
  ];

  test("finds nothing wrong with rules that can match", () => {
    expect(
      problemsOf(
        [
          allowSrc,
          noLock,
          { id: "tests", effect: "allow", command: "bun test" },
          { id: "no-clock", effect: "deny", tool: "clock" },
          { id: "no-rm", effect: "deny", tool: "run_command", command: "rm" },
        ],
        tools,
      ),
    ).toEqual([]);
  });

  test.each<[Rule, string]>([
    [{ id: "", effect: "deny", tool: "clock" }, "rules[0]: its id is empty."],
    [
      { id: "all", effect: "allow" },
      'rules[0] ("all"): it names no tool, path or command; a rule names at least one.',
    ],
    [
      { id: "both", effect: "deny", path: "a", command: "ls" },
      'rules[0] ("both"): it has both a path and a command; a call has one or the other.',
    ],
    [{ id: "p", effect: "deny", path: " " }, 'rules[0] ("p"): its path is empty.'],
    [{ id: "c", effect: "deny", command: "" }, 'rules[0] ("c"): its command is empty.'],
    [
      { id: "why", effect: "allow", path: "src/**", reason: "Ours" },
      'rules[0] ("why"): it has a reason, which only a deny rule gives: the model reads it after a denial.',
    ],
    [
      { id: "g", effect: "deny", path: "*.{ts" },
      'rules[0] ("g"): The glob "*.{ts" opens a { it does not close.',
    ],
    [
      { id: "typo", effect: "allow", tool: "edit_fiel" },
      'rules[0] ("typo"): "edit_fiel" is not a tool of this run; the tools are clock, read_file, edit_file, run_command.',
    ],
    [
      { id: "cmd-path", effect: "deny", tool: "run_command", path: "secrets/**" },
      'rules[0] ("cmd-path"): run_command is matched by its command, not a path.',
    ],
    [
      { id: "file-cmd", effect: "deny", tool: "edit_file", command: "rm" },
      'rules[0] ("file-cmd"): edit_file is matched by its path, not a command.',
    ],
    [
      { id: "clock-path", effect: "deny", tool: "clock", path: "x" },
      'rules[0] ("clock-path"): clock has no path or command; a rule names it alone.',
    ],
  ])("refuses %p", (rule, problem) => {
    expect(problemsOf([rule], tools)).toEqual([problem]);
  });

  test("names a repeated id by the rule that had it first, and gives every problem at once", () => {
    expect(
      problemsOf([noLock, allowSrc, { id: "no-lockfile", effect: "deny", tool: "nope" }], tools),
    ).toEqual([
      'rules[2] ("no-lockfile"): its id is the id of rules[0] too.',
      'rules[2] ("no-lockfile"): "nope" is not a tool of this run; the tools are clock, read_file, edit_file, run_command.',
    ]);
  });
});

describe("argumentFromAsk", () => {
  test("gives a file's folder, or the file alone at the top of the folder", () => {
    expect(argumentFromAsk({ path: "src/core/turn.ts" }, undefined)).toEqual({
      path: "src/core/**",
    });
    expect(argumentFromAsk({ path: "README.md" }, undefined)).toEqual({ path: "README.md" });
  });

  test("refuses words for a file, and a path the rule would read as a glob", () => {
    expect(argumentFromAsk({ path: "src/a.ts" }, "bun")).toEqual({ refused: "not_its_words" });
    expect(argumentFromAsk({ path: "src/*/a.ts" }, undefined)).toEqual({ refused: "no_rule" });
    expect(argumentFromAsk({ path: "a{b}.ts" }, undefined)).toEqual({ refused: "no_rule" });
    expect(argumentFromAsk(undefined, undefined)).toEqual({ refused: "no_rule" });
  });

  test("gives the words named for a command, when they begin it", () => {
    expect(argumentFromAsk({ command: "bun test src/core" }, " bun   test ")).toEqual({
      command: "bun test",
    });
    expect(argumentFromAsk({ command: "bun test" }, "bun test")).toEqual({ command: "bun test" });
  });

  test("refuses a command without words, with words that do not begin it, or that chains", () => {
    expect(argumentFromAsk({ command: "bun test" }, undefined)).toEqual({ refused: "needs_words" });
    expect(argumentFromAsk({ command: "bun test" }, "bun run")).toEqual({
      refused: "not_its_words",
    });
    expect(argumentFromAsk({ command: "bun test" }, "bun test src")).toEqual({
      refused: "not_its_words",
    });
    expect(argumentFromAsk({ command: "bun test && rm x" }, "bun test")).toEqual({
      refused: "not_simple",
    });
  });
});
