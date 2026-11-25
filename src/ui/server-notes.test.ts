import { describe, expect, test } from "bun:test";
import {
  formatAgentClosed,
  formatAgentRenamed,
  formatClientPrompt,
  formatContextEdit,
  formatFileShowAsked,
  formatFileShown,
  formatFolderOpenAsked,
  formatFolderOpened,
  formatLinkOpenAsked,
  formatLinkOpened,
  formatOpenAddress,
  formatRefusal,
  formatServerStarted,
  formatSessionFolderGone,
  formatSessionFolderSet,
  formatSessionRenamed,
  formatSettingsSaved,
  formatSplit,
  formatStarted,
  formatSubagentTask,
  formatSubagentWaiting,
} from "./server-notes.ts";

const REFUSAL = {
  id: 1,
  time: 0,
  kind: "server_request_refused",
  method: "GET",
  path: "/events",
} as const;

describe("formatSettingsSaved", () => {
  test("says which settings are in effect now and which wait for the next start", () => {
    const changed = [
      { name: "OPENAI_BASE_URL" as const },
      { name: "TRANSPARENTTY_SESSIONS_DIR" as const },
      { name: "TRANSPARENTTY_MAX_ROUNDS" as const },
    ];
    expect(formatSettingsSaved("/c/settings.json", changed)).toBe(
      "[saved in /c/settings.json: OPENAI_BASE_URL, TRANSPARENTTY_MAX_ROUNDS in effect now; TRANSPARENTTY_SESSIONS_DIR from the next start]\n",
    );
  });
});

describe("formatSessionRenamed", () => {
  test("says the name a session was given and where it is kept, or that it was taken away", () => {
    expect(formatSessionRenamed("s1", "Release notes", "/s/s1.name")).toBe(
      '[session s1: named "Release notes", in /s/s1.name]\n',
    );
    expect(formatSessionRenamed("s1", undefined, "/s/s1.name")).toBe(
      "[session s1: its name taken away, from /s/s1.name]\n",
    );
  });
});

describe("formatAgentClosed", () => {
  test("says a conversation takes no more prompts, closed by the user or with its boss", () => {
    expect(formatAgentClosed(14, false)).toBe(
      "[conversation 14: closed for good; it takes no more prompts]\n",
    );
    expect(formatAgentClosed(15, true)).toBe(
      "[conversation 15: closed with its boss; it takes no more prompts]\n",
    );
  });
});

describe("formatAgentRenamed", () => {
  test("says the name a conversation was given, quoted, or that it was taken away", () => {
    expect(formatAgentRenamed(14, 'The "careful" one')).toBe(
      '[conversation 14: named "The \\"careful\\" one"]\n',
    );
    expect(formatAgentRenamed(14, undefined)).toBe("[conversation 14: its name taken away]\n");
  });
});

describe("formatServerStarted", () => {
  test("gives the address a client connects to", () => {
    expect(formatServerStarted("127.0.0.1", 4100)).toBe("[listening on http://127.0.0.1:4100]\n");
  });
});

describe("formatOpenAddress", () => {
  test("puts a token made for this run after the #, where a browser keeps it to itself", () => {
    expect(formatOpenAddress("127.0.0.1", 4100, "abc123")).toBe(
      "[open http://127.0.0.1:4100/#token=abc123]\n",
    );
  });

  test("shows no token when it comes from configuration", () => {
    expect(formatOpenAddress("127.0.0.1", 4100, undefined)).toBe(
      "[open http://127.0.0.1:4100/ and enter the token set in TRANSPARENTTY_SERVER_TOKEN]\n",
    );
  });
});

describe("formatRefusal", () => {
  test.each([
    ["host", "[refused GET /events: its Host header names another server]\n"],
    ["token", "[refused GET /events: wrong or missing token]\n"],
  ] as const)("says why a request was refused for its %s", (reason, line) => {
    expect(formatRefusal({ ...REFUSAL, reason })).toBe(line);
  });

  test("names the site whose page sent the request", () => {
    const line = formatRefusal({ ...REFUSAL, reason: "origin", origin: "http://evil.example" });

    expect(line).toBe(
      "[refused GET /events from http://evil.example: requests from other sites' pages are not allowed]\n",
    );
  });

  test("says when later refusals will not be shown", () => {
    const line = formatRefusal({ ...REFUSAL, reason: "token", last: true });

    expect(line).toEndWith("wrong or missing token (further refusals are not shown)]\n");
  });

  test("spells out control characters, so a sender cannot steer the terminal", () => {
    const line = formatRefusal({
      ...REFUSAL,
      reason: "origin",
      path: "/a\nb",
      origin: "x\u001b[31mred\u009b\u007f",
    });

    expect(line).toBe(
      "[refused GET /a\\u000ab from x\\u001b[31mred\\u009b\\u007f: requests from other sites' pages are not allowed]\n",
    );
  });
});

describe("formatClientPrompt", () => {
  test("shows a prompt that did not come from this terminal", () => {
    expect(formatClientPrompt("Say hello")).toBe("[prompt from a client] Say hello\n");
  });
});

describe("formatSplit", () => {
  test("says where a split begins, what it left behind, and who answers it", () => {
    const from = { conversation: 1, after: 9 };

    expect(formatSplit({ id: 75, from })).toBe(
      "[a client started conversation 75 after item 9 of conversation 1]\n",
    );
    expect(
      formatSplit({ id: 75, from, removed: [4], provider: "openai-compatible", model: "local" }),
    ).toBe(
      "[a client started conversation 75 after item 9 of conversation 1, without item 4, answered by openai-compatible · local]\n",
    );
  });
});

describe("formatStarted", () => {
  test("says a conversation was started from nothing, and who answers it", () => {
    expect(formatStarted({ id: 80, provider: "openai-compatible", model: "local" })).toBe(
      "[a client started conversation 80 from nothing, answered by openai-compatible · local]\n",
    );
  });
});

describe("formatContextEdit", () => {
  test("cuts an edited text at 500 characters, and names the conversation it was done in", () => {
    const text = "a".repeat(520);

    expect(
      formatContextEdit({ kind: "context_item_edited", item: 7, text, id: 9, time: 0 }, 3, 40),
    ).toBe(
      `[a client edited item 7 in what is sent to the model in conversation 3: "${"a".repeat(500)}"… (20 more characters) (40 characters, now 520)]\n`,
    );
  });

  test("says only the new size when the old one is not known", () => {
    expect(
      formatContextEdit({ kind: "context_item_edited", item: 7, text: "No.", id: 9, time: 0 }),
    ).toBe('[a client edited item 7 in what is sent to the model: "No." (now 3 characters)]\n');
  });
});

describe("opening a link (ADR-0045)", () => {
  const xdgOpen = { program: "xdg-open", args: ["https://example.com/"] };

  test("names the address the browser was asked to open", () => {
    expect(formatLinkOpenAsked("https://example.com/")).toBe(
      "[asked the browser to open https://example.com/]\n",
    );
  });

  test("says the browser has it, or what the opener said when it could not", () => {
    expect(formatLinkOpened(true, [{ ...xdgOpen, exit: 0 }])).toBe("[the browser has it]\n");
    expect(formatLinkOpened(false, [{ ...xdgOpen, exit: 4, problem: "no method" }])).toBe(
      "[the link could not be opened: xdg-open: no method]\n",
    );
  });
});

describe("opening the session's folder (ADR-0033, decision 5)", () => {
  const gdbus = { program: "gdbus", args: ["call"] };
  const xdgOpen = { program: "xdg-open", args: ["/home/a"] };

  test("names the folder, its control characters written out", () => {
    expect(formatFolderOpenAsked("/home/a")).toBe("[asked the file manager to open /home/a]\n");
    expect(formatFolderOpenAsked("/home/\u001b[31m")).not.toContain("\u001b");
  });

  test("says the file manager has it, with what failed first, or what each program said", () => {
    expect(formatFolderOpened(true, [{ ...gdbus, exit: 0 }])).toBe("[the file manager has it]\n");
    expect(
      formatFolderOpened(true, [
        { ...gdbus, exit: 1, problem: "ServiceUnknown" },
        { ...xdgOpen, exit: 0 },
      ]),
    ).toBe("[the file manager has it (gdbus: ServiceUnknown)]\n");
    expect(
      formatFolderOpened(false, [
        { ...gdbus, problem: "ENOENT" },
        { ...xdgOpen, exit: 4 },
      ]),
    ).toBe("[the folder could not be opened: gdbus: ENOENT; xdg-open: exited with 4]\n");
  });
});

describe("showing a file (ADR-0033)", () => {
  const gdbus = { program: "gdbus", args: ["call"] };
  const xdgOpen = { program: "xdg-open", args: ["/s"] };

  test("names the session and its file when the file manager is asked", () => {
    expect(formatFileShowAsked("s1", "/s/s1.jsonl")).toBe(
      "[asked the file manager to show session s1, /s/s1.jsonl]\n",
    );
  });

  test("says the file is shown and selected", () => {
    expect(formatFileShown(true, [{ ...gdbus, exit: 0 }])).toBe(
      "[the file manager shows it, selected]\n",
    );
  });

  test("says only the folder was opened, and what the file manager's call said", () => {
    const tries = [
      { ...gdbus, exit: 1, problem: "Error: GDBus.Error: no such name" },
      { ...xdgOpen, exit: 0 },
    ];
    expect(formatFileShown(false, tries)).toBe(
      "[only its folder could be opened, the file not selected: gdbus: Error: GDBus.Error: no such name]\n",
    );
  });

  test("says nothing could show it, each program's words with control characters spelled out", () => {
    const tries = [
      { ...gdbus, problem: "ENOENT" },
      { ...xdgOpen, exit: 3, problem: "bad\u001b[2Jthing" },
    ];
    const line = formatFileShown(undefined, tries);
    expect(line).toStartWith("[the file could not be shown: gdbus: ENOENT; xdg-open: bad");
    expect(line).not.toContain("\u001b");
    expect(formatFileShown(undefined, [{ ...xdgOpen, exit: 4 }])).toBe(
      "[the file could not be shown: xdg-open: exited with 4]\n",
    );
  });
});

describe("a session's folder (ADR-0034)", () => {
  test("says where a new session will work, and when a session's folder cannot be opened", () => {
    expect(formatSessionFolderSet("s1", "/home/someone/web")).toBe(
      "[session s1 works in /home/someone/web]\n",
    );
    expect(formatSessionFolderGone("s1", "/gone", "ENOENT")).toBe(
      "[session s1 works in /gone, which cannot be opened (ENOENT): it can be read, and nothing new runs in it]\n",
    );
  });
});

describe("a boss's subagents (ADR-0039)", () => {
  test("names the subagent given its task, and a call that waits for a place", () => {
    expect(formatSubagentTask("Count the tests.", 41)).toBe(
      "[to subagent 41 from its boss] Count the tests.\n",
    );
    expect(formatStarted({ id: 28, provider: "openai", model: "qwen3", boss: 12 })).toBe(
      "[conversation 12 started subagent 28, answered by openai · qwen3]\n",
    );
    expect(formatSubagentWaiting(4)).toBe("[a subagent waits to start: its boss has 4 running]\n");
  });
});
