import { describe, expect, test } from "bun:test";
import { MAX_NAME, nameOf, parseCommand } from "./command.ts";

describe("parseCommand", () => {
  test("accepts a prompt with its text", () => {
    expect(parseCommand({ kind: "prompt", text: "Say hello" })).toStrictEqual({
      ok: true,
      command: { kind: "prompt", text: "Say hello" },
    });
  });

  test("keeps only the fields a command has", () => {
    const parsed = parseCommand({ kind: "prompt", text: "hi", extra: 1 });

    expect(parsed).toStrictEqual({ ok: true, command: { kind: "prompt", text: "hi" } });
  });

  test.each([null, "prompt", 7, [["prompt"]], undefined])(
    "refuses %p, which is not an object",
    (value) => {
      expect(parseCommand(value)).toStrictEqual({
        ok: false,
        problem: "A command must be a JSON object",
      });
    },
  );

  test("accepts a cancel command, and keeps nothing else that came with it", () => {
    expect(parseCommand({ kind: "cancel", text: "ignored", extra: 1 })).toStrictEqual({
      ok: true,
      command: { kind: "cancel" },
    });
  });

  test("keeps the conversation a prompt or a cancel names", () => {
    expect(parseCommand({ kind: "prompt", text: "hi", conversation: 32 })).toStrictEqual({
      ok: true,
      command: { kind: "prompt", text: "hi", conversation: 32 },
    });
    expect(parseCommand({ kind: "cancel", conversation: 32 })).toStrictEqual({
      ok: true,
      command: { kind: "cancel", conversation: 32 },
    });
  });

  test.each(["32", 0, 1.5, null])("refuses a conversation that is %p", (conversation) => {
    expect(parseCommand({ kind: "prompt", text: "hi", conversation })).toStrictEqual({
      ok: false,
      problem: 'A command\'s "conversation", when given, must be the id of a conversation',
    });
  });

  test("keeps the conversation a remove, a restore or a fork names", () => {
    for (const kind of ["remove", "restore"] as const) {
      expect(parseCommand({ kind, item: 7, conversation: 32 })).toStrictEqual({
        ok: true,
        command: { kind, item: 7, conversation: 32 },
      });
    }
    expect(parseCommand({ kind: "fork", after: 7, conversation: 32 })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 7, conversation: 32 },
    });
  });

  test("accepts a fork command that names the item to start after", () => {
    expect(parseCommand({ kind: "fork", after: 21, text: "ignored" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 21 },
    });
    expect(parseCommand({ kind: "fork" })).toStrictEqual({
      ok: false,
      problem: 'A fork command needs an "after": the id of an item of the history',
    });
  });

  test("accepts a start command, with the provider it names or none", () => {
    expect(parseCommand({ kind: "start" })).toStrictEqual({ ok: true, command: { kind: "start" } });
    expect(parseCommand({ kind: "start", provider: "anthropic" })).toStrictEqual({
      ok: true,
      command: { kind: "start", provider: "anthropic" },
    });
    expect(parseCommand({ kind: "start", provider: "" })).toStrictEqual({
      ok: false,
      problem: 'A start command\'s "provider", when given, must be its name',
    });
  });

  test("keeps the provider a fork names, and refuses one that is not a name", () => {
    expect(parseCommand({ kind: "fork", after: 21, provider: "openai-compatible" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 21, provider: "openai-compatible" },
    });
    for (const provider of ["", 7]) {
      expect(parseCommand({ kind: "fork", after: 21, provider })).toStrictEqual({
        ok: false,
        problem: 'A fork command\'s "provider", when given, must be its name',
      });
    }
  });

  test.each(["remove", "restore"] as const)("accepts a %s command that names an item", (kind) => {
    expect(parseCommand({ kind, item: 26, extra: 1 })).toStrictEqual({
      ok: true,
      command: { kind, item: 26 },
    });
  });

  test.each([undefined, "26", 0, -1, 1.5, Number.NaN, null])(
    "refuses a remove command whose item is %p",
    (item) => {
      expect(parseCommand({ kind: "remove", item })).toStrictEqual({
        ok: false,
        problem: 'A remove command needs an "item": the id of an item of the history',
      });
    },
  );

  test("accepts an edit with the item and its new text, and a revert with the item", () => {
    expect(parseCommand({ kind: "edit", item: 7, text: "No.", conversation: 1 })).toStrictEqual({
      ok: true,
      command: { kind: "edit", item: 7, text: "No.", conversation: 1 },
    });
    expect(parseCommand({ kind: "revert", item: 7, text: "ignored" })).toStrictEqual({
      ok: true,
      command: { kind: "revert", item: 7 },
    });
  });

  test.each([undefined, "", "  \n", 5])("refuses an edit whose text is %p", (text) => {
    expect(parseCommand({ kind: "edit", item: 7, text })).toStrictEqual({
      ok: false,
      problem: 'An edit command needs a non-empty "text" string',
    });
  });

  test("refuses an edit or a revert that names no item", () => {
    expect(parseCommand({ kind: "edit", text: "No." })).toStrictEqual({
      ok: false,
      problem: 'An edit command needs an "item": the id of an item of the history',
    });
    expect(parseCommand({ kind: "revert", item: "7" })).toStrictEqual({
      ok: false,
      problem: 'A revert command needs an "item": the id of an item of the history',
    });
  });

  test("accepts an allow or a deny that names its ask, a deny with the user's words trimmed", () => {
    expect(parseCommand({ kind: "allow", ask: 31, text: "ignored" })).toStrictEqual({
      ok: true,
      command: { kind: "allow", ask: 31 },
    });
    expect(parseCommand({ kind: "deny", ask: 31, text: "  Use git mv instead " })).toStrictEqual({
      ok: true,
      command: { kind: "deny", ask: 31, text: "Use git mv instead" },
    });
    expect(parseCommand({ kind: "deny", ask: 31, text: "   " })).toStrictEqual({
      ok: true,
      command: { kind: "deny", ask: 31 },
    });
  });

  test("refuses an allow or a deny without an ask, and a deny whose words are not text", () => {
    expect(parseCommand({ kind: "allow" })).toStrictEqual({
      ok: false,
      problem: 'An allow command needs an "ask": the id of a permission_asked event',
    });
    expect(parseCommand({ kind: "deny", ask: "31" })).toMatchObject({ ok: false });
    expect(parseCommand({ kind: "deny", ask: 31, text: 5 })).toStrictEqual({
      ok: false,
      problem: 'A deny command\'s "text", when given, must be a string',
    });
  });

  test("accepts an answer that names its question, one answer each, picks as given and words trimmed", () => {
    const answers = [
      { chosen: ["React"] },
      { text: "  Port 8080 " },
      { chosen: ["A"], text: "  " },
    ];
    expect(parseCommand({ kind: "answer", question: 42, answers })).toStrictEqual({
      ok: true,
      command: {
        kind: "answer",
        question: 42,
        answers: [{ chosen: ["React"] }, { chosen: [], text: "Port 8080" }, { chosen: ["A"] }],
      },
    });
  });

  test("refuses an answer without its question, or with answers that are not answers", () => {
    expect(parseCommand({ kind: "answer", answers: [{ chosen: ["A"] }] })).toStrictEqual({
      ok: false,
      problem: 'An answer command needs a "question": the id of a question_asked event',
    });
    const refused = {
      ok: false as const,
      problem:
        'An answer command needs "answers", one per question: each with "chosen", the labels picked, and "text", the user\'s own words, as it has them',
    };
    for (const answers of [
      undefined,
      [],
      "A",
      [{ chosen: "A" }],
      [{ chosen: [1] }],
      [{}, { text: 5 }],
      [null],
    ]) {
      expect(parseCommand({ kind: "answer", question: 42, answers })).toStrictEqual(refused);
    }
  });

  test("accepts an always_allow that names its ask, with the words for a command trimmed", () => {
    expect(parseCommand({ kind: "always_allow", ask: 31 })).toStrictEqual({
      ok: true,
      command: { kind: "always_allow", ask: 31 },
    });
    expect(parseCommand({ kind: "always_allow", ask: 31, command: " bun test " })).toStrictEqual({
      ok: true,
      command: { kind: "always_allow", ask: 31, command: "bun test" },
    });
  });

  test("refuses an always_allow without an ask, or with words that are not words", () => {
    expect(parseCommand({ kind: "always_allow" })).toStrictEqual({
      ok: false,
      problem: 'An always_allow command needs an "ask": the id of a permission_asked event',
    });
    const words =
      'An always_allow command\'s "command", when given, must be the words a rule allows';
    expect(parseCommand({ kind: "always_allow", ask: 31, command: "  " })).toStrictEqual({
      ok: false,
      problem: words,
    });
    expect(parseCommand({ kind: "always_allow", ask: 31, command: 5 })).toStrictEqual({
      ok: false,
      problem: words,
    });
  });

  test("accepts an open_session that names a saved session, and refuses a name that could lead elsewhere", () => {
    expect(
      parseCommand({ kind: "open_session", session: "2026-11-15T15-57-18Z-isip" }),
    ).toStrictEqual({
      ok: true,
      command: { kind: "open_session", session: "2026-11-15T15-57-18Z-isip" },
    });
    for (const session of ["../other", ".hidden", "a/b", "", 5, undefined]) {
      expect(parseCommand({ kind: "open_session", session })).toMatchObject({ ok: false });
    }
  });

  test("accepts a model on a start and a split, and a list_models, and refuses a model that is no name", () => {
    expect(parseCommand({ kind: "start", provider: "p", model: "m" })).toStrictEqual({
      ok: true,
      command: { kind: "start", provider: "p", model: "m" },
    });
    expect(parseCommand({ kind: "fork", after: 3, model: "m" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 3, model: "m" },
    });
    expect(parseCommand({ kind: "list_models" })).toStrictEqual({
      ok: true,
      command: { kind: "list_models" },
    });
    // The Usage panel's Refresh (ADR-0056): it carries nothing, as list_models carries nothing.
    expect(parseCommand({ kind: "read_account", provider: "anthropic" })).toStrictEqual({
      ok: true,
      command: { kind: "read_account" },
    });
    expect(parseCommand({ kind: "start", model: "" })).toMatchObject({ ok: false });
    expect(parseCommand({ kind: "fork", after: 3, model: 7 })).toMatchObject({
      ok: false,
      problem: 'A fork command\'s "model", when given, must be its name',
    });
  });

  test("accepts a prompt's name on a start and a split, and refuses one that could lead elsewhere", () => {
    expect(parseCommand({ kind: "start", prompt: "code-review" })).toStrictEqual({
      ok: true,
      command: { kind: "start", prompt: "code-review" },
    });
    expect(parseCommand({ kind: "fork", after: 3, prompt: "notes" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 3, prompt: "notes" },
    });
    for (const prompt of ["../secret", ".hidden", "a/b", "", 4]) {
      expect(parseCommand({ kind: "start", prompt })).toMatchObject({ ok: false });
    }
  });

  test("accepts a profile's name on a start and a split, with a provider and model beside it, and refuses it beside a prompt", () => {
    expect(parseCommand({ kind: "start", agent: "reviewer" })).toStrictEqual({
      ok: true,
      command: { kind: "start", agent: "reviewer" },
    });
    expect(parseCommand({ kind: "fork", after: 3, agent: "reviewer" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 3, agent: "reviewer" },
    });
    for (const agent of ["../secret", "", 4]) {
      expect(parseCommand({ kind: "start", agent })).toMatchObject({ ok: false });
    }
    const beside = { agent: "reviewer", provider: "anthropic", model: "m" };
    expect(parseCommand({ kind: "start", ...beside })).toStrictEqual({
      ok: true,
      command: { kind: "start", ...beside },
    });
    expect(parseCommand({ kind: "fork", after: 3, model: "m", agent: "reviewer" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 3, model: "m", agent: "reviewer" },
    });
    for (const kind of ["start", "fork"]) {
      expect(parseCommand({ kind, after: 3, agent: "reviewer", prompt: "review" })).toMatchObject({
        ok: false,
        problem: expect.stringContaining("names its own prompt; give none beside it"),
      });
    }
  });

  test("accepts closing, reopening, deleting and showing a session by its name, and nothing that could lead elsewhere", () => {
    for (const kind of [
      "close_session",
      "reopen_session",
      "delete_session",
      "show_in_file_manager",
    ] as const) {
      expect(parseCommand({ kind, session: "2026-11-16T10-00-00Z-ab12" })).toStrictEqual({
        ok: true,
        command: { kind, session: "2026-11-16T10-00-00Z-ab12" },
      });
      expect(parseCommand({ kind, session: "../x" })).toMatchObject({ ok: false });
      expect(parseCommand({ kind, path: "/etc/passwd" })).toMatchObject({ ok: false });
    }
  });

  test("accepts opening a web address, as it will be opened, and no other kind (ADR-0045)", () => {
    expect(parseCommand({ kind: "open_link", address: "https://example.com/k" })).toStrictEqual({
      ok: true,
      command: { kind: "open_link", address: "https://example.com/k" },
    });
    for (const address of ["javascript:alert(1)", "file:///etc/passwd", "game.js", 7, undefined]) {
      expect(parseCommand({ kind: "open_link", address })).toMatchObject({
        ok: false,
        problem: expect.stringContaining("an http or https address"),
      });
    }
  });

  test("accepts choosing a folder by its whole path, and nothing without one (ADR-0034)", () => {
    expect(parseCommand({ kind: "choose_folder", folder: "/home/someone/web" })).toStrictEqual({
      ok: true,
      command: { kind: "choose_folder", folder: "/home/someone/web" },
    });
    expect(parseCommand({ kind: "choose_folder" })).toMatchObject({ ok: false });
    expect(parseCommand({ kind: "choose_folder", folder: "" })).toMatchObject({ ok: false });
  });

  test("accepts asking for a summary, accepting one as written or edited, undoing one, and pinning (ADR-0032)", () => {
    expect(parseCommand({ kind: "summarize", from: 3, to: 9 })).toStrictEqual({
      ok: true,
      command: { kind: "summarize", from: 3, to: 9 },
    });
    expect(parseCommand({ kind: "accept_summary", proposal: 12, text: "Mine." })).toStrictEqual({
      ok: true,
      command: { kind: "accept_summary", proposal: 12, text: "Mine." },
    });
    expect(parseCommand({ kind: "undo_summary", summary: 14, conversation: 1 })).toStrictEqual({
      ok: true,
      command: { kind: "undo_summary", summary: 14, conversation: 1 },
    });
    expect(parseCommand({ kind: "pin", item: 5 })).toStrictEqual({
      ok: true,
      command: { kind: "pin", item: 5 },
    });
    for (const bad of [
      { kind: "summarize", from: 3 },
      { kind: "accept_summary" },
      { kind: "accept_summary", proposal: 2, text: 4 },
      { kind: "undo_summary" },
      { kind: "unpin" },
    ]) {
      expect(parseCommand(bad)).toMatchObject({ ok: false });
    }
  });

  test("accepts editing relief's summary with a text, and undoing it (ADR-0044)", () => {
    expect(parseCommand({ kind: "edit_relief", relief: 21, text: "Mine." })).toStrictEqual({
      ok: true,
      command: { kind: "edit_relief", relief: 21, text: "Mine." },
    });
    expect(parseCommand({ kind: "undo_relief", relief: 21, conversation: 1 })).toStrictEqual({
      ok: true,
      command: { kind: "undo_relief", relief: 21, conversation: 1 },
    });
    for (const bad of [
      { kind: "edit_relief", relief: 21 },
      { kind: "edit_relief", relief: 21, text: "  " },
      { kind: "undo_relief" },
    ]) {
      expect(parseCommand(bad)).toMatchObject({ ok: false });
    }
  });

  test("accepts switching rationing on or off, by a provider and model named or not (ADR-0032)", () => {
    expect(parseCommand({ kind: "set_rationing", on: true })).toStrictEqual({
      ok: true,
      command: { kind: "set_rationing", on: true },
    });
    expect(
      parseCommand({
        kind: "set_rationing",
        on: true,
        conversation: 3,
        provider: "anthropic",
        model: "m",
      }),
    ).toStrictEqual({
      ok: true,
      command: {
        kind: "set_rationing",
        on: true,
        conversation: 3,
        provider: "anthropic",
        model: "m",
      },
    });
    for (const bad of [{}, { on: "yes" }, { on: true, provider: "" }, { on: false, model: 3 }]) {
      expect(parseCommand({ kind: "set_rationing", ...bad })).toMatchObject({ ok: false });
    }
  });

  test("accepts a cache lifetime on a start and a split, and a command that sets one (ADR-0031)", () => {
    expect(parseCommand({ kind: "start", cache: "1h" })).toStrictEqual({
      ok: true,
      command: { kind: "start", cache: "1h" },
    });
    expect(parseCommand({ kind: "fork", after: 3, cache: "5m" })).toMatchObject({
      ok: true,
      command: { cache: "5m" },
    });
    expect(parseCommand({ kind: "set_cache", lifetime: "1h", conversation: 4 })).toStrictEqual({
      ok: true,
      command: { kind: "set_cache", lifetime: "1h", conversation: 4 },
    });
    expect(parseCommand({ kind: "start", cache: "2h" })).toMatchObject({ ok: false });
    expect(parseCommand({ kind: "set_cache" })).toMatchObject({ ok: false });
  });

  test("accepts an effort level on a start, a split and set_effort, and refuses any other word (ADR-0037)", () => {
    expect(parseCommand({ kind: "start", effort: "low" })).toStrictEqual({
      ok: true,
      command: { kind: "start", effort: "low" },
    });
    expect(parseCommand({ kind: "fork", after: 3, effort: "max" })).toMatchObject({
      ok: true,
      command: { effort: "max" },
    });
    expect(parseCommand({ kind: "set_effort", effort: "xhigh", conversation: 4 })).toStrictEqual({
      ok: true,
      command: { kind: "set_effort", effort: "xhigh", conversation: 4 },
    });
    expect(parseCommand({ kind: "start", effort: "extreme" })).toMatchObject({ ok: false });
    expect(parseCommand({ kind: "set_effort" })).toMatchObject({ ok: false });
  });

  test("accepts a name for a conversation with its white space made single, the empty one to take it away, and nothing else", () => {
    expect(
      parseCommand({ kind: "rename_agent", conversation: 4, name: "  Code\t review\n" }),
    ).toStrictEqual({
      ok: true,
      command: { kind: "rename_agent", conversation: 4, name: "Code review" },
    });
    expect(parseCommand({ kind: "rename_agent", conversation: 4, name: " " })).toStrictEqual({
      ok: true,
      command: { kind: "rename_agent", conversation: 4, name: "" },
    });
    expect(nameOf("🦉".repeat(MAX_NAME))).toBe("🦉".repeat(MAX_NAME));
    for (const bad of [
      { name: "Reviewer" },
      { conversation: 4 },
      { conversation: 4, name: 7 },
      { conversation: 4, name: "x".repeat(MAX_NAME + 1) },
      { conversation: 4, name: "red\u001b[31m" },
    ]) {
      expect(parseCommand({ kind: "rename_agent", ...bad })).toMatchObject({ ok: false });
    }
  });

  test("accepts a name for a saved session, cleaned as an agent's is, and refuses a session that is no file's name", () => {
    expect(
      parseCommand({ kind: "rename_session", session: "s1", name: " Release  notes " }),
    ).toStrictEqual({
      ok: true,
      command: { kind: "rename_session", session: "s1", name: "Release notes" },
    });
    expect(parseCommand({ kind: "rename_session", session: "s1", name: "" })).toMatchObject({
      ok: true,
      command: { name: "" },
    });
    expect(parseCommand({ kind: "rename_session", session: "../s1", name: "x" })).toMatchObject({
      ok: false,
    });
    expect(parseCommand({ kind: "rename_session", session: "s1" })).toMatchObject({ ok: false });
  });

  test("accepts closing the conversation named, and refuses one that names none", () => {
    expect(parseCommand({ kind: "close_agent", conversation: 4 })).toStrictEqual({
      ok: true,
      command: { kind: "close_agent", conversation: 4 },
    });
    expect(parseCommand({ kind: "close_agent" })).toMatchObject({ ok: false });
  });

  test("accepts saving an agent from its fields, deleting one, and saving a memory whole, each by an agent's name", () => {
    expect(
      parseCommand({ kind: "save_agent", name: "reviewer", description: "R", prompt: "review" }),
    ).toStrictEqual({
      ok: true,
      command: { kind: "save_agent", name: "reviewer", description: "R", prompt: "review" },
    });
    expect(
      parseCommand({
        kind: "save_agent",
        name: "local",
        description: "L",
        prompt: "p",
        provider: "openai-compatible",
        model: "q",
      }),
    ).toMatchObject({ ok: true, command: { provider: "openai-compatible", model: "q" } });
    const rules = { write_file: "allow", run_command: "deny" };
    expect(
      parseCommand({ kind: "save_agent", name: "coder", description: "C", prompt: "p", rules }),
    ).toMatchObject({ ok: true, command: { rules } });
    expect(parseCommand({ kind: "delete_agent", name: "reviewer" })).toStrictEqual({
      ok: true,
      command: { kind: "delete_agent", name: "reviewer" },
    });
    expect(
      parseCommand({ kind: "save_memory", name: "reviewer", from: "project", text: "" }),
    ).toStrictEqual({
      ok: true,
      command: { kind: "save_memory", name: "reviewer", from: "project", text: "" },
    });
    for (const bad of [
      { kind: "delete_agent", name: "../x" },
      { kind: "save_agent", name: "a", prompt: "p" },
      { kind: "save_agent", name: "a", description: "d", prompt: "p", model: 3 },
      { kind: "save_agent", name: "a", description: "d", prompt: "p", rules: ["write_file"] },
      { kind: "save_agent", name: "a", description: "d", prompt: "p", rules: { edit_file: "ask" } },
      { kind: "save_memory", name: "a", from: "elsewhere", text: "" },
      { kind: "save_memory", name: "a", from: "yours" },
    ]) {
      expect(parseCommand(bad)).toMatchObject({ ok: false });
    }
  });

  test("accepts a save of the settings that names known settings once each, and refuses the rest", () => {
    const save = {
      kind: "save_settings",
      set: { OPENAI_BASE_URL: "m" },
      clear: ["OPENAI_API_KEY"],
    };
    expect(parseCommand(save)).toStrictEqual({
      ok: true,
      command: {
        kind: "save_settings",
        set: { OPENAI_BASE_URL: "m" },
        clear: ["OPENAI_API_KEY"],
        keep: [],
      },
    });
    for (const bad of [
      { kind: "save_settings" },
      { kind: "save_settings", set: { NOT_A_SETTING: "x" } },
      { kind: "save_settings", set: { OPENAI_BASE_URL: 5 } },
      { kind: "save_settings", set: [] },
      { kind: "save_settings", keep: ["HOME"] },
      { kind: "save_settings", set: { OPENAI_BASE_URL: "m" }, clear: ["OPENAI_BASE_URL"] },
    ]) {
      expect(parseCommand(bad)).toMatchObject({ ok: false });
    }
  });

  test("accepts saving a prompt whole, empty included, and deleting one, each by a prompt's name", () => {
    expect(parseCommand({ kind: "save_prompt", name: "notes", text: "" })).toStrictEqual({
      ok: true,
      command: { kind: "save_prompt", name: "notes", text: "" },
    });
    expect(parseCommand({ kind: "delete_prompt", name: "notes" })).toStrictEqual({
      ok: true,
      command: { kind: "delete_prompt", name: "notes" },
    });
    expect(parseCommand({ kind: "save_prompt", name: "notes" })).toMatchObject({ ok: false });
    for (const name of ["../x", "a/b", "", 3]) {
      expect(parseCommand({ kind: "delete_prompt", name })).toMatchObject({ ok: false });
    }
  });

  test("accepts a new_session, which names nothing", () => {
    expect(parseCommand({ kind: "new_session", session: "ignored" })).toStrictEqual({
      ok: true,
      command: { kind: "new_session" },
    });
  });

  test("accepts opening the session's folder, which names nothing, a path least of all (ADR-0033)", () => {
    expect(parseCommand({ kind: "open_folder", folder: "/etc" })).toStrictEqual({
      ok: true,
      command: { kind: "open_folder" },
    });
  });

  test("accepts a new_chat, which names nothing (ADR-0054)", () => {
    expect(parseCommand({ kind: "new_chat", folder: "/ignored" })).toStrictEqual({
      ok: true,
      command: { kind: "new_chat" },
    });
  });

  test("names the kind it does not know", () => {
    expect(parseCommand({ kind: "shell", text: "rm -rf /" })).toStrictEqual({
      ok: false,
      problem: 'Unknown command kind: "shell"',
    });
    expect(parseCommand({ text: "hi" })).toStrictEqual({
      ok: false,
      problem: "Unknown command kind: none",
    });
  });

  test.each([undefined, "", "   \n", 5, { text: "hi" }])(
    "refuses a prompt whose text is %p",
    (text) => {
      expect(parseCommand({ kind: "prompt", text })).toMatchObject({ ok: false });
    },
  );
});
