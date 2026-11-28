import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../core/agent-event.ts";
import { createEventLog } from "../core/event-log.ts";
import type { StreamEvent } from "../core/stream-event.ts";
import type { WireRequest } from "../core/wire-observer.ts";
import { createWireRecorder } from "../core/wire-recorder.ts";
import { createTerminalView } from "./terminal-view.ts";

const REQUEST: WireRequest = {
  method: "POST",
  url: "https://example.test/v1",
  headers: {},
  body: "",
};
const STREAM = { status: 200, headers: { "content-type": "text/event-stream" } };
const COMPLETED: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: { inputTokens: 3, outputTokens: 5 },
};

const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const TEXT_START = reply({ type: "block_start", index: 0, block: { type: "text", text: "" } });
const text = (piece: string): EventBody => reply({ type: "text_delta", index: 0, text: piece });

/** A log with a terminal view subscribed, whose two outputs the test can read. */
function setup(showWire: boolean) {
  const written: Array<["answer" | "notes", string]> = [];
  const log = createEventLog(() => 0);
  log.subscribe(
    createTerminalView({
      answer: (piece) => written.push(["answer", piece]),
      notes: (piece) => written.push(["notes", piece]),
      showWire,
    }),
  );
  const read = (stream: "answer" | "notes"): string =>
    written
      .filter(([to]) => to === stream)
      .map(([, piece]) => piece)
      .join("");
  return { log, wire: createWireRecorder(log), read, written };
}

describe("createTerminalView without the wire", () => {
  test("shows the reply as its events arrive and prints nothing for wire events", () => {
    const { log, wire, read } = setup(false);

    wire.requestSent(REQUEST);
    wire.responseStarted(REQUEST, STREAM);
    wire.responseChunk(REQUEST, "data: {}\n\n");
    log.append(TEXT_START);
    log.append(text("Hel"));

    expect(read("answer")).toBe("Hel");
    expect(read("notes")).toBe("");
  });

  test("closes the reply and states the token counts when it completes", () => {
    const { log, read } = setup(false);

    log.append(TEXT_START);
    log.append(text("Hello"));
    log.append(COMPLETED);

    expect(read("answer")).toBe("Hello\n");
    expect(read("notes")).toBe("[tokens] 3 in · 5 out\n");
  });

  test("ends a conversation's totals with what its calls cost at list prices", () => {
    const { log, read } = setup(false);
    const prices = {
      asOf: "2026-11-24",
      source: "a page",
      unlisted: "unknown",
      models: [{ model: "m", rates: { input: 4, output: 20, cacheRead: 0.2 } }],
    } as const;
    log.append({
      kind: "providers_available",
      providers: [{ name: "p", model: "m", reasoning: "while_unchanged", prices }],
    });
    const conversation = log.append({ kind: "conversation_started" }).id;
    const prompt = log.append(
      { kind: "prompt_submitted", text: "p", source: "client" },
      conversation,
    ).id;
    for (const _round of [1, 2]) {
      const call = log.append(
        {
          kind: "model_call_started",
          provider: "p",
          model: "m",
          maxTokens: 1,
          settings: {},
          reasoning: "while_unchanged",
        },
        prompt,
      ).id;
      log.append(COMPLETED, call);
    }

    // Two calls of 3 in and 5 out at $4 and $20 a million: $0.000224.
    expect(read("notes")).toContain("10 generated · about $0.0002 at list prices]\n");
  });

  test("writes out control characters in the reply, keeping line breaks and tabs", () => {
    const { log, read } = setup(false);

    log.append(TEXT_START);
    log.append(text("\u001b]0;renamed\u0007Hi\tthere\r\n\u009b2Jnext\u007f"));

    expect(read("answer")).toBe("\\u001b]0;renamed\\u0007Hi\tthere\n\\u009b2Jnext\\u007f");
  });

  test("states the stop reason when the model did not simply finish its turn", () => {
    const { log, read } = setup(false);

    log.append({ ...COMPLETED, stop: "length", stopReason: "max_tokens" });

    expect(read("notes")).toBe(
      "[the model stopped with reason: max_tokens]\n[tokens] 3 in · 5 out\n",
    );
  });

  test("shows what arrived of a reply that failed, then why it failed", () => {
    const { log, read } = setup(false);

    log.append(TEXT_START);
    log.append(text("Hel"));
    log.append({
      kind: "reply_failed",
      error: {
        name: "NetworkError",
        message: "The stream broke off",
        cause: { name: "TypeError", message: "terminated" },
      },
    });

    expect(read("answer")).toBe("Hel\n");
    expect(read("notes")).toBe("The stream broke off (TypeError: terminated)\n");
  });

  test("shows what arrived of a reply that was cancelled, then that it was stopped", () => {
    const { log, read } = setup(false);

    log.append(TEXT_START);
    log.append(text("Hel"));
    log.append({ kind: "cancel_requested", source: "interrupt" });
    log.append({ kind: "reply_cancelled", by: 3 });

    expect(read("answer")).toBe("Hel\n");
    expect(read("notes")).toBe("[cancelled: the reply was stopped before it ended]\n");
  });

  test("says that a client asked for the stop, once the reply has ended and not in the middle of it", () => {
    const { log, read } = setup(false);

    log.append(TEXT_START);
    log.append(text("Hel"));
    log.append({ kind: "cancel_requested", source: "client" });
    expect(read("notes")).toBe("");
    log.append({ kind: "reply_cancelled", by: 3 });

    expect(read("answer")).toBe("Hel\n");
    expect(read("notes")).toBe(
      "[a client asked to stop the reply]\n[cancelled: the reply was stopped before it ended]\n",
    );
  });

  test("says that a client asked for the stop when the reply arrived whole all the same, and says it once", () => {
    const { log, read } = setup(false);

    log.append({ kind: "cancel_requested", source: "client" });
    log.append(COMPLETED);
    log.append(COMPLETED);

    expect(read("notes")).toBe(
      "[a client asked to stop the reply]\n[tokens] 3 in · 5 out\n[tokens] 3 in · 5 out\n",
    );
  });

  test("says that an attempt failed and when the next one starts", () => {
    const { log, read } = setup(false);

    log.append({
      kind: "retry_scheduled",
      attempt: 2,
      maxAttempts: 3,
      waitMs: 1000,
      waitFrom: "backoff",
      error: { name: "ApiError", message: "Anthropic API error 529: Overloaded" },
    });

    expect(read("answer")).toBe("");
    expect(read("notes")).toBe(
      "[attempt 1 failed: Anthropic API error 529: Overloaded]\n" +
        "[trying again in 1.0 s: attempt 2 of 3]\n",
    );
  });

  test("starts the next reply clean", () => {
    const { log, read } = setup(false);
    const unknown = reply({ type: "unrecognized", providerType: "new_thing", raw: {} });

    log.append(unknown);
    log.append(COMPLETED);
    log.append(COMPLETED);

    expect(read("notes").match(/unrecognized stream event/g)).toHaveLength(1);
  });
});

describe("createTerminalView with the wire", () => {
  test("prints the wire as it happens and holds the reply back until it has ended", () => {
    const { log, wire, read } = setup(true);

    wire.requestSent(REQUEST);
    wire.responseStarted(REQUEST, STREAM);
    wire.responseChunk(REQUEST, "data: one\n\n");
    log.append(TEXT_START);
    log.append(text("Hello"));

    expect(read("notes")).toContain("    data: one\n");
    expect(read("answer")).toBe("");

    wire.responseEnded(REQUEST);
    log.append(COMPLETED);

    expect(read("answer")).toBe("Hello\n");
    expect(read("notes").endsWith("    data: one\n\n[tokens] 3 in · 5 out\n")).toBe(true);
  });

  test("shows the held reply after a failure on the wire, then why the reply failed", () => {
    const { log, wire, written } = setup(true);

    wire.requestSent(REQUEST);
    wire.responseStarted(REQUEST, STREAM);
    log.append(TEXT_START);
    log.append(text("Hel"));
    wire.requestFailed(REQUEST, new TypeError("terminated"));
    log.append({ kind: "reply_failed", error: { name: "NetworkError", message: "Broke off" } });

    // Pieces written one after another to the same output, joined, so the order across the two shows.
    const runs: Array<[string, string]> = [];
    for (const [to, piece] of written) {
      const last = runs.at(-1);
      if (last !== undefined && last[0] === to) last[1] += piece;
      else if (piece !== "") runs.push([to, piece]);
    }
    expect(runs).toHaveLength(3);
    expect(runs[0]?.[1].endsWith("✖── response cut off: TypeError: terminated\n\n")).toBe(true);
    expect(runs.slice(1)).toEqual([
      ["answer", "Hel\n"],
      ["notes", "Broke off\n"],
    ]);
  });
});

describe("createTerminalView and the protocol server", () => {
  test("says when a client removes an item from what is sent, and when it restores one", () => {
    const { log, read } = setup(false);

    log.append({ kind: "context_item_removed", item: 26 });
    log.append({ kind: "context_item_restored", item: 26 });

    expect(read("notes")).toBe(
      "[a client removed item 26 from what is sent to the model]\n" +
        "[a client restored item 26 to what is sent to the model]\n",
    );
    expect(read("answer")).toBe("");
  });

  test("says when a client edits an item, with the new text and both sizes, and when it puts the original back", () => {
    const { log, read } = setup(false);
    const prompt = log.append({ kind: "prompt_submitted", text: "Say hi", source: "client" }).id;
    read("notes");

    log.append({ kind: "context_item_edited", item: prompt, text: "Say hello\nplease" });
    log.append({ kind: "context_item_edited", item: prompt, text: "Hello" });
    log.append({ kind: "context_item_reverted", item: prompt });

    expect(read("notes")).toEndWith(
      [
        `[a client edited item ${prompt} in what is sent to the model: "Say hello\\nplease" (6 characters, now 16)]`,
        `[a client edited item ${prompt} in what is sent to the model: "Hello" (16 characters, now 5)]`,
        `[a client put back the original of item ${prompt} in what is sent to the model]`,
        "",
      ].join("\n"),
    );
  });

  test("takes a session's past in without printing it, then says it was opened, and closed", () => {
    const written: string[] = [];
    const past: AgentEvent[] = [
      { id: 1, time: 0, kind: "conversation_started", provider: "p", model: "m" },
      {
        id: 2,
        time: 0,
        kind: "prompt_submitted",
        text: "Said before",
        source: "client",
        parent: 1,
      },
    ];
    const log = createEventLog(() => 0, past);
    log.subscribe(
      createTerminalView({
        answer: (text) => written.push(text),
        notes: (text) => written.push(text),
        showWire: false,
        past,
      }),
    );
    log.append({
      kind: "session_started",
      session: "s1",
      file: "/d/s1.jsonl",
      resumedAfter: 2,
      lostLine: true,
    });
    log.append({ kind: "session_closed", session: "s1", next: "s2" });

    expect(written.join("")).toBe(
      "[session s1 opened, going on after event 2; a half-written last line was left out; saved in /d/s1.jsonl]\n" +
        "[session s1 closed; opening s2]\n",
    );
  });

  test("names the session and its file, and says when it is no longer saved", () => {
    const { log, read } = setup(false);

    log.append({ kind: "session_started", session: "s1", file: "/d/s1.jsonl" });
    log.append({ kind: "session_write_failed", session: "s1", code: "ENOSPC", after: 1 });

    expect(read("notes")).toBe(
      "[session s1, saved in /d/s1.jsonl]\n" +
        "[the session is no longer saved (ENOSPC): nothing after event 1 is on disk; this run goes on in memory]\n",
    );
  });

  test("says nothing of a list read again before a request, unless it gave none (ADR-0044)", () => {
    const { log, read } = setup(false);

    const reread = { kind: "models_asked", provider: "openai-compatible", why: "request" } as const;
    const first = log.append(reread).id;
    log.append(
      { kind: "models_listed", provider: "openai-compatible", models: [{ id: "a" }] },
      first,
    );
    const second = log.append(reread).id;
    log.append(
      {
        kind: "models_unlisted",
        provider: "openai-compatible",
        error: { name: "TimeoutError", message: "The operation timed out." },
      },
      second,
    );

    expect(read("notes")).toBe(
      "[openai-compatible gave no list of models: The operation timed out.]\n",
    );
  });

  test("says how many models each provider listed, or why it gave none, and nothing for the asking", () => {
    const { log, read } = setup(false);

    const asked = log.append({ kind: "models_asked", provider: "anthropic", why: "start" }).id;
    log.append({ kind: "models_listed", provider: "anthropic", models: [{ id: "a" }] }, asked);
    log.append(
      {
        kind: "models_unlisted",
        provider: "openai-compatible",
        error: { name: "ApiError", message: "endpoint error 404: Not Found", status: 404 },
      },
      asked,
    );

    expect(read("notes")).toBe(
      "[anthropic lists 1 model]\n" +
        "[openai-compatible gave no list of models: endpoint error 404: Not Found]\n",
    );
  });

  test("says what the account has spent, as it said it, or why it was not read, and nothing for the asking", () => {
    const { log, read } = setup(false);

    const asked = log.append({ kind: "account_read_asked", provider: "anthropic", why: "open" }).id;
    log.append(
      {
        kind: "account_read",
        provider: "anthropic",
        month: "2026-11",
        spent: 12.345,
        byModel: [{ model: "claude-opus-5-5", spent: 12.345 }],
        refreshedAt: "2026-11-24T23:57:24Z",
      },
      asked,
    );
    log.append(
      {
        kind: "account_not_read",
        provider: "anthropic",
        error: { name: "ApiError", message: "Anthropic API error 404: Not found", status: 404 },
      },
      asked,
    );

    expect(read("notes")).toBe(
      "[anthropic's account has spent $12.35 in 2026-11, complete to 2026-11-24T23:57:24Z]\n" +
        "[anthropic's account was not read: Anthropic API error 404: Not found]\n",
    );
  });

  test("names a conversation's agent and system prompt part by part, and says when it wrote code.md", () => {
    const { log, read } = setup(false);

    log.append({ kind: "prompt_file_written", file: "/p/code.md" });
    log.append({ kind: "prompt_file_written", file: "/p/ration.md" });
    log.append({ kind: "prompt_file_written", file: "/p/output-limit.md" });
    log.append({ kind: "prompt_file_written", file: "/p/relief.md" });
    log.append({ kind: "prompt_file_written", file: "/p/relief-start.md" });
    log.append({ kind: "prompt_file_written", file: "/p/session-title.md" });
    log.append({ kind: "agent_deleted", name: "old", file: "/a/old.json" });
    log.append({ kind: "cache_lifetime_set", lifetime: "1h" }, 2);
    log.append({ kind: "effort_set", effort: "xhigh" }, 2);
    log.append({ kind: "memory_saved", name: "reviewer", file: "/m/reviewer.md", text: "" });
    log.append({
      kind: "agent_set",
      agent: {
        name: "reviewer",
        from: "yours",
        file: "/a/reviewer.json",
        description: "Reviews",
        prompt: "p",
        rules: { edit_file: "allow", run_command: "deny" },
      },
    });
    log.append({
      kind: "system_prompt_set",
      prompt: "code",
      parts: [
        { kind: "prompt", name: "code", file: "/p/code.md", text: "Be brief." },
        { kind: "agents_md", name: "AGENTS.md", file: "/w/AGENTS.md", text: "Run the tests." },
      ],
    });

    expect(read("notes")).toBe(
      "[wrote /p/code.md from the stock template; edit it to change what every new conversation is told]\n" +
        "[wrote /p/ration.md from the stock template; edit it to change what each rationing of a tool result is told]\n" +
        "[wrote /p/output-limit.md from the stock template; edit it to change what a model is told when its reply reaches its output limit]\n" +
        "[wrote /p/relief.md from the stock template; edit it to change what a model is asked when its context nears its window]\n" +
        "[wrote /p/relief-start.md from the stock template; edit it to change what a model is asked when a turn starts past its context's ceiling]\n" +
        "[wrote /p/session-title.md from the stock template; edit it to change how a new session's first agent is asked for the session's title]\n" +
        "[deleted your agent old, /a/old.json; its memory is kept]\n" +
        "[conversation 2: the provider is asked to keep its start for an hour, from its next request]\n" +
        "[conversation 2: the model is asked to work at xhigh effort, from its next request]\n" +
        "[saved the memory of reviewer in /m/reviewer.md; its next conversations read it]\n" +
        "[agent reviewer from /a/reviewer.json: Reviews · rules: edit_file allow, run_command deny]\n" +
        "[system prompt: code from /p/code.md; AGENTS.md from /w/AGENTS.md]\n",
    );
  });

  test("says when one of your prompts is saved, deleted or moved to its new name", () => {
    const { log, read } = setup(false);

    log.append({ kind: "prompt_saved", name: "notes", file: "/p/notes.md", text: "Hi" });
    log.append({ kind: "prompt_deleted", name: "notes", file: "/p/notes.md" });
    log.append({ kind: "prompt_moved", from: "/p/system-prompt.md", to: "/p/code.md" });

    expect(read("notes")).toBe(
      "[saved your prompt notes in /p/notes.md; new conversations use it]\n" +
        "[deleted your prompt notes, /p/notes.md]\n" +
        "[moved your prompt /p/system-prompt.md to /p/code.md]\n",
    );
  });

  test("says when a project's prompt file was not read, and why", () => {
    const { log, read } = setup(false);
    const prompts = "/w/.transparentty/prompts";

    log.append({
      kind: "prompt_file_refused",
      part: "agents_md",
      name: "AGENTS.md",
      file: "/w/AGENTS.md",
      why: "outside",
    });
    log.append({
      kind: "prompt_file_refused",
      part: "prompt",
      name: "code",
      file: `${prompts}/code.md`,
      why: "denied",
    });
    log.append({
      kind: "prompt_file_refused",
      part: "prompt",
      name: "relief",
      file: `${prompts}/relief.md`,
      why: "not_a_file",
    });
    log.append({
      kind: "prompt_file_refused",
      part: "prompt",
      name: "review",
      file: `${prompts}/review.md`,
      why: "unreadable",
      code: "EACCES",
    });

    expect(read("notes")).toBe(
      "[AGENTS.md not sent: /w/AGENTS.md is a link that leads outside the folder]\n" +
        `[the project's prompt code not used: ${prompts}/code.md leads to a file on the deny list]\n` +
        `[the project's prompt relief not used: ${prompts}/relief.md is not a regular file]\n` +
        `[the project's prompt review not used: ${prompts}/review.md cannot be read (EACCES)]\n`,
    );
  });

  test("says where the server listens", () => {
    const { log, read } = setup(false);

    log.append({ kind: "server_started", host: "127.0.0.1", port: 4100 });

    expect(read("notes")).toBe("[listening on http://127.0.0.1:4100]\n");
    expect(read("answer")).toBe("");
  });

  test("names the rules in force at start, and says nothing when there are none", () => {
    const { log, read } = setup(false);
    const file = ".transparentty/rules.json";

    log.append({ kind: "rules_available", file, found: false, rules: [] });
    log.append({ kind: "rules_available", file, found: true, rules: [] });
    expect(read("notes")).toBe("");
    log.append({
      kind: "rules_available",
      file,
      found: true,
      rules: [
        { id: "no-secrets", effect: "deny", path: "secrets" },
        { id: "tests", effect: "allow", command: "bun test" },
      ],
    });
    log.append({
      kind: "rules_available",
      file,
      found: true,
      rules: [{ id: "only", effect: "deny", tool: "clock" }],
    });

    expect(read("notes")).toBe(
      "[2 rules from .transparentty/rules.json: no-secrets, tests]\n" +
        "[1 rule from .transparentty/rules.json: only]\n",
    );
  });

  test("names a rule Always allow made, and what it allows", () => {
    const { log, read } = setup(false);

    log.append({
      kind: "rule_added",
      rule: { id: "run-1", effect: "allow", tool: "edit_file", path: "src/core/**" },
    });
    log.append({
      kind: "rule_added",
      rule: { id: "run-2", effect: "allow", tool: "run_command", command: "bun test" },
    });

    expect(read("notes")).toBe(
      "[rule run-1 made for this run: allow edit_file src/core/**]\n" +
        '[rule run-2 made for this run: allow run_command "bun test"]\n',
    );
  });

  test("shows a refused request with its reason", () => {
    const { log, read } = setup(false);

    log.append({
      kind: "server_request_refused",
      reason: "token",
      method: "POST",
      path: "/commands",
    });

    expect(read("notes")).toBe("[refused POST /commands: wrong or missing token]\n");
  });

  test("shows a prompt a client sent, and not one typed on the command line", () => {
    const { log, read } = setup(false);

    log.append({ kind: "prompt_submitted", text: "typed here", source: "command_line" });
    log.append({ kind: "prompt_submitted", text: "sent by a client", source: "client" });

    expect(read("notes")).toBe("[prompt from a client] sent by a client\n");
  });
});

describe("createTerminalView and the outline of a request", () => {
  test.each([false, true])("prints nothing for it (wire shown: %p)", (showWire) => {
    const { log, written } = setup(showWire);

    log.append({
      kind: "context_sent",
      settings: [{ name: "model", value: '"m"' }],
      items: [{ role: "user", kind: "text", text: "hi" }],
    });

    expect(written).toEqual([]);
  });

  test.each([false, true])(
    "prints nothing for what was chosen to send (wire shown: %p)",
    (showWire) => {
      const { log, written } = setup(showWire);

      log.append({ kind: "context_selected", sent: [1], omitted: [{ id: 2, reason: "failed" }] });

      expect(written).toEqual([]);
    },
  );
});

describe("createTerminalView with more than one conversation", () => {
  const CALL: EventBody = {
    kind: "model_call_started",
    model: "m",
    maxTokens: 1,
    provider: "test",
    settings: {},
    reasoning: "while_unchanged",
  };

  /** A log with the first conversation and a split of it, and a function to start a call in either. */
  function split() {
    const view = setup(false);
    const { log } = view;
    const first = log.append({ kind: "conversation_started" }).id;
    const other = log.append({
      kind: "conversation_started",
      from: { conversation: first, after: 7 },
    }).id;
    const ask = (text: string, conversation: number) => {
      const prompt = log.append({ kind: "prompt_submitted", text, source: "client" }, conversation);
      return log.append(CALL, prompt.id).id;
    };
    return { ...view, first, other, ask };
  }

  test("prints one reply as it arrives and the other whole once it has ended, headed by its conversation", () => {
    const { log, read, written, first, other, ask } = split();
    const a = ask("two", first);
    const b = ask("two, another way", other);

    log.append(TEXT_START, a);
    log.append(text("Alpha "), a);
    log.append(TEXT_START, b);
    log.append(text("Beta"), b);
    log.append(COMPLETED, b);
    expect(read("answer")).toBe("Alpha ");

    log.append(text("done"), a);
    log.append(COMPLETED, a);

    // Both streams reach the same screen, so the order across them is what the reader sees.
    expect(written.map(([, piece]) => piece).join("")).toBe(
      [
        "[a client started conversation 2 after item 7 of conversation 1]",
        "[prompt from a client] two",
        "[prompt from a client, conversation 2] two, another way",
        "Alpha done",
        "[tokens] 3 in · 5 out",
        "[conversation 2]",
        "Beta",
        "[tokens] 3 in · 5 out",
        "",
      ].join("\n"),
    );
  });

  test("heads a conversation once while its output goes on, round after round", () => {
    const { log, read, other, ask } = split();
    const a = ask("time?", other);
    log.append({ ...COMPLETED, stop: "tool", stopReason: "tool_use" }, a);
    const b = log.append(CALL, a - 1).id;
    log.append(TEXT_START, b);
    log.append(text("Noon."), b);
    log.append(COMPLETED, b);

    expect(read("notes").split("[conversation 2]").length - 1).toBe(1);
  });

  test("holds a note that arrives while a reply prints until that reply has ended", () => {
    const { log, read, first, other, ask } = split();
    const a = ask("two", first);
    log.append(TEXT_START, a);
    log.append(text("Alpha"), a);

    log.append({ kind: "prompt_submitted", text: "late", source: "client" }, other);
    log.append({ kind: "context_item_removed", item: 7 });
    expect(read("notes")).not.toContain("late");

    log.append(COMPLETED, a);
    expect(read("notes")).toEndWith(
      "[tokens] 3 in · 5 out\n[prompt from a client, conversation 2] late\n[a client removed item 7 from what is sent to the model]\n",
    );
  });

  test("says what a split leaves thrown away, and where a removal was done", () => {
    const { log, read, first } = split();
    const other = log.append({
      kind: "conversation_started",
      from: { conversation: first, after: 9 },
      removed: [4, 6],
    }).id;
    log.append({ kind: "context_item_restored", item: 4 }, other);
    log.append({ kind: "context_item_removed", item: 5 }, first);

    expect(read("notes")).toEndWith(
      [
        `[a client started conversation ${other} after item 9 of conversation 1, without items 4, 6]`,
        `[a client restored item 4 to what is sent to the model in conversation ${other}]`,
        "[a client removed item 5 from what is sent to the model]",
        "",
      ].join("\n"),
    );
  });

  test("names the conversation of a call that failed before its reply began, once it may print", () => {
    const { log, read, first, other, ask } = split();
    const a = ask("two", first);
    const b = ask("two, another way", other);
    log.append(TEXT_START, a);
    log.append(text("Alpha"), a);

    log.append({ kind: "reply_failed", error: { name: "NetworkError", message: "refused" } }, b);
    expect(read("notes")).not.toContain("refused");
    log.append(COMPLETED, a);

    expect(read("notes")).toContain("[conversation 2]\n");
    expect(read("notes").indexOf("[conversation 2]")).toBeLessThan(
      read("notes").indexOf("refused"),
    );
  });
});

describe("createTerminalView with tools", () => {
  const ASKED: EventBody = { ...COMPLETED, stop: "tool", stopReason: "tool_use" };

  /** A model call whose reply asks for the clock, and the id of that call. */
  function asked(log: ReturnType<typeof createEventLog>) {
    const prompt = log.append({ kind: "prompt_submitted", text: "Time?", source: "command_line" });
    const call = log.append(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "while_unchanged",
      },
      prompt.id,
    ).id;
    const block = { type: "tool_call", callId: "c", name: "clock", input: "" } as const;
    const start = log.append(
      { kind: "reply", event: { type: "block_start", index: 0, block } },
      call,
    );
    log.append(
      { kind: "reply", event: { type: "tool_input_delta", index: 0, text: '{"zone": "UTC"}' } },
      call,
    );
    log.append({ kind: "reply", event: { type: "block_stop", index: 0 } }, call);
    log.append(ASKED, call);
    return { prompt: prompt.id, call, item: start.id };
  }

  test("prints the call when it arrives and its result when its run ends, with no line for the stop", () => {
    const { log, read } = setup(false);

    const { call, item } = asked(log);
    const run = log.append({ kind: "tool_run_started", item, name: "clock" }, call);
    const before = read("notes");
    log.append(
      { kind: "tool_run_finished", outcome: { kind: "done", text: "12:00 (Friday, UTC)" } },
      run.id,
    );

    expect(before).toBe('[asks for clock {"zone": "UTC"}]\n[tokens] 3 in · 5 out\n');
    expect(read("notes")).toBe(`${before}[clock: 12:00 (Friday, UTC)]\n`);
  });

  test("writes out control characters in a result, so a file's escape codes cannot steer the terminal", () => {
    const { log, read } = setup(false);
    const { call, item } = asked(log);
    const run = log.append({ kind: "tool_run_started", item, name: "clock" }, call);

    log.append(
      {
        kind: "tool_run_finished",
        outcome: { kind: "done", text: "one\r\ntwo\u001b[2J\u001b]52;c;aGk=\u0007" },
      },
      run.id,
    );

    expect(read("notes")).toEndWith("[clock: one\ntwo\\u001b[2J\\u001b]52;c;aGk=\\u0007]\n");
  });

  test("says that a run failed, or was stopped", () => {
    const { log, read } = setup(false);
    const { call, item } = asked(log);
    const first = log.append({ kind: "tool_run_started", item, name: "clock" }, call);
    log.append(
      {
        kind: "tool_run_finished",
        outcome: { kind: "failed", reason: "tool_failed", text: "No zone." },
      },
      first.id,
    );
    const second = log.append({ kind: "tool_run_started", item, name: "timer" }, call);
    log.append({ kind: "tool_run_finished", outcome: { kind: "cancelled" } }, second.id);

    expect(read("notes")).toEndWith("[clock failed: No zone.]\n[timer stopped]\n");
  });

  test("says which calls were not run and why, and that the prompt reached its limit", () => {
    const { log, read } = setup(false);
    const { prompt, call, item } = asked(log);
    log.append(
      { kind: "tool_run_skipped", item, name: "clock", reason: "round_limit", rounds: 10 },
      call,
    );
    log.append({ kind: "round_limit_reached", rounds: 10 }, prompt);
    log.append(
      { kind: "tool_run_skipped", item, name: "timer", reason: "stopped", rounds: 3 },
      call,
    );

    expect(read("notes")).toEndWith(
      "[clock not run: this prompt reached its limit of 10 rounds]\n" +
        "[this prompt reached its limit of 10 rounds, so the turn ends here]\n" +
        "[timer not run: the turn was stopped first]\n",
    );
  });

  test("says that a reply reached its output limit, and which prompt file was sent (ADR-0043)", () => {
    const { log, read } = setup(false);
    const { call } = asked(log);
    log.append(
      {
        kind: "harness_message_sent",
        prompt: "output-limit",
        text: "Go on.",
        reason: "output_limit",
        count: 2,
      },
      call,
    );

    expect(read("notes")).toEndWith(
      "[the reply reached its output limit; sent output-limit.md, 2 of 3]\n",
    );
  });

  test("says that a call needs a decision, and how it was answered", () => {
    const { log, read } = setup(false);
    const { call, item } = asked(log);
    const before = read("notes");
    const first = log.append({ kind: "permission_asked", item, name: "write_file" }, call);
    log.append({ kind: "permission_answered", answer: "allow", by: "client" }, first.id);
    const second = log.append({ kind: "permission_asked", item, name: "write_file" }, call);
    log.append(
      { kind: "permission_answered", answer: "deny", by: "client", text: "Use git mv" },
      second.id,
    );
    log.append(
      {
        kind: "tool_run_skipped",
        item,
        name: "write_file",
        reason: "denied",
        rounds: 1,
        said: "Use git mv",
      },
      call,
    );
    const third = log.append({ kind: "permission_asked", item, name: "write_file" }, call);
    log.append({ kind: "permission_answered", answer: "deny", by: "nobody" }, third.id);

    expect(read("notes").slice(before.length)).toBe(
      "[write_file needs a decision]\n" +
        "[write_file allowed]\n" +
        "[write_file needs a decision]\n" +
        '[write_file denied: "Use git mv"]\n' +
        "[write_file needs a decision]\n" +
        "[write_file denied: nobody can answer in this run]\n",
    );
  });

  test("names the rule that answered, and a deny rule's reason", () => {
    const { log, read } = setup(false);
    const { call, item } = asked(log);
    const before = read("notes");
    const first = log.append({ kind: "permission_asked", item, name: "edit_file" }, call);
    log.append(
      { kind: "permission_answered", answer: "allow", by: "rule", rule: "edit-src" },
      first.id,
    );
    const second = log.append({ kind: "permission_asked", item, name: "edit_file" }, call);
    const reason = "The lockfile changes only through bun install.";
    log.append(
      {
        kind: "permission_answered",
        answer: "deny",
        by: "rule",
        rule: "no-lockfile",
        text: reason,
      },
      second.id,
    );
    const third = log.append({ kind: "permission_asked", item, name: "read_file" }, call);
    log.append(
      { kind: "permission_answered", answer: "deny", by: "rule", rule: "no-secrets" },
      third.id,
    );

    expect(read("notes").slice(before.length)).toBe(
      "[edit_file needs a decision]\n" +
        "[edit_file allowed by rule edit-src]\n" +
        "[edit_file needs a decision]\n" +
        `[edit_file denied by rule no-lockfile: ${JSON.stringify(reason)}]\n` +
        "[read_file needs a decision]\n" +
        "[read_file denied by rule no-secrets]\n",
    );
  });

  test("shows what a waiting call would do, with its diff under the line, cut after 40 lines", () => {
    const { log, read } = setup(false);
    const { call, item } = asked(log);
    const before = read("notes");
    const short = "--- a/n.txt\n+++ b/n.txt\n@@ -1,1 +1,1 @@\n-first\n+1st";
    log.append(
      {
        kind: "permission_asked",
        item,
        name: "edit_file",
        preview: {
          summary: "Edits n.txt at line 1: 1 line removed, 1 added.",
          change: { path: "n.txt", after: "h", diff: short },
        },
      },
      call,
    );
    const long = Array.from({ length: 45 }, (_, n) => `+line ${n + 1}`).join("\n");
    log.append(
      {
        kind: "permission_asked",
        item,
        name: "write_file",
        preview: {
          summary: "Writes big.txt: a new file of 45 lines.",
          change: { path: "big.txt", after: "h", diff: long },
        },
      },
      call,
    );

    const printed = read("notes").slice(before.length);
    expect(printed).toStartWith(
      "[edit_file needs a decision: Edits n.txt at line 1: 1 line removed, 1 added.]\n" +
        "    --- a/n.txt\n    +++ b/n.txt\n    @@ -1,1 +1,1 @@\n    -first\n    +1st\n" +
        "[write_file needs a decision: Writes big.txt: a new file of 45 lines.]\n",
    );
    expect(printed).toEndWith("    +line 40\n    … 5 more lines of the diff\n");
  });

  test("says at once that a client asked to stop while a call waits for permission", () => {
    const { log, read } = setup(false);
    const { prompt, call, item } = asked(log);
    log.append({ kind: "permission_asked", item, name: "write_file" }, call);
    const before = read("notes");

    log.append({ kind: "cancel_requested", source: "client" }, prompt);
    log.append(
      { kind: "tool_run_skipped", item, name: "write_file", reason: "stopped", rounds: 1 },
      call,
    );

    expect(read("notes").slice(before.length)).toBe(
      "[a client asked to stop the run]\n[write_file not run: the turn was stopped first]\n",
    );
  });

  test("cuts a long result short and says how much more there was", () => {
    const { log, read } = setup(false);
    const { call, item } = asked(log);
    const run = log.append({ kind: "tool_run_started", item, name: "read" }, call);
    log.append(
      { kind: "tool_run_finished", outcome: { kind: "done", text: "x".repeat(520) } },
      run.id,
    );

    expect(read("notes")).toEndWith(`[read: ${"x".repeat(500)}… (20 more characters)]\n`);
  });
});

describe("createTerminalView, asked to stop while a tool runs", () => {
  test("says at once that a client asked to stop the run, and not again with the next reply", () => {
    const { log, read } = setup(false);
    const prompt = log.append({ kind: "prompt_submitted", text: "Wait.", source: "command_line" });
    const call = log.append(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "while_unchanged",
      },
      prompt.id,
    ).id;
    log.append({ ...COMPLETED, stop: "tool", stopReason: "tool_use" }, call);
    const run = log.append({ kind: "tool_run_started", item: 3, name: "timer" }, call);
    log.append({ kind: "cancel_requested", source: "client" }, prompt.id);
    log.append({ kind: "tool_run_finished", outcome: { kind: "cancelled" } }, run.id);
    const afterStop = read("notes");
    log.append(TEXT_START);
    log.append(text("Next."));
    log.append(COMPLETED);

    expect(afterStop).toEndWith("[a client asked to stop the run]\n[timer stopped]\n");
    expect(read("notes").slice(afterStop.length)).toBe("[tokens] 3 in · 5 out\n");
  });
});
