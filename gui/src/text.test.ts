import { describe, expect, test } from "bun:test";
import { SETTING_NAMES } from "../../src/core/settings.ts";
import { NO_COSTS } from "../../src/core/totals.ts";
import type { CallRow } from "./call-feed.ts";
import type { Exchange } from "./exchanges.ts";
import type { RuleRow, RulesView } from "./rules.ts";
import {
  activityText,
  addressOf,
  agentCostTitle,
  agentFactsText,
  agentFactsTitle,
  agentNameText,
  agentStatusText,
  agoText,
  alertTitle,
  alwaysFileText,
  answererText,
  answerText,
  arrivingTailText,
  blockLabel,
  blockText,
  bossLabelText,
  cacheChangeText,
  cacheText,
  calledByText,
  callWhatText,
  capResetText,
  chainHeading,
  changeCountText,
  clock,
  clockText,
  closeAgentConfirmText,
  closedSessionsText,
  costText,
  countOf,
  decidedText,
  deciderText,
  decisionText,
  deleteSessionConfirmText,
  deskLine,
  durationText,
  editSizeText,
  elapsedOf,
  endedText,
  entryLabelText,
  entryMarkText,
  estimateText,
  eventsHeadText,
  exactMoneyText,
  fateText,
  fieldKindText,
  firstLine,
  freeText,
  gapText,
  groupHeadingText,
  headerOf,
  inputTokensText,
  itemLabel,
  itemsText,
  kindChipText,
  labelOf,
  lastCallText,
  lifetimeText,
  limitNoteText,
  limitText,
  limitTitle,
  listGapText,
  lowLimitAlertText,
  markersText,
  marksLine,
  markText,
  messageLine,
  meterPieceTitle,
  moneyText,
  monitorOffText,
  monthNoteText,
  monthSpentText,
  monthTitle,
  moreText,
  newSessionNote,
  nodeText,
  offeredText,
  offText,
  olderRowsText,
  otherAccountsText,
  ownLifetimeText,
  partLabelText,
  partTitleText,
  pausedAlertText,
  pausedNoteText,
  pausedText,
  piecesDetailText,
  piecesText,
  pileText,
  planChangeText,
  planCountText,
  planHeadText,
  promptChoiceText,
  questionsWhatText,
  rateLineText,
  readableBody,
  readerFiguresText,
  reasoningLabel,
  refusedPartNote,
  refusedPromptNote,
  refusedText,
  reliefFactsText,
  reliefInForceText,
  reliefNoteText,
  requestText,
  responseText,
  retryText,
  roomText,
  ruleFromText,
  ruleMatchText,
  rulesSummaryText,
  SETTING_GROUPS,
  SETTING_LABELS,
  settingValueText,
  shortCountText,
  showAllText,
  showShortfallText,
  sizeText,
  speedText,
  spendRowTitle,
  spendText,
  spendTitle,
  startedText,
  subagentFactsText,
  subagentOfText,
  summaryWritingText,
  tabNote,
  tabTitle,
  tailOf,
  tallyText,
  tileText,
  toolAccessText,
  toolStateText,
  toolsFromText,
  toolsSummaryText,
  toolUseText,
  totalsText,
  usageNameText,
  whoText,
  windowLineText,
  workLineText,
} from "./text.ts";

const REQUEST = {
  method: "POST",
  url: "https://api.example/v1/messages",
  headers: { "x-api-key": "[redacted]", "Content-Type": "application/json" },
  body: '{"model":"m","stream":true}',
};

function exchange(end: Exchange["end"]): Exchange {
  return {
    id: 1,
    call: undefined,
    sentAt: 1000,
    request: REQUEST,
    response: undefined,
    text: "",
    chunks: 0,
    characters: 0,
    end,
  };
}

describe("the question tool's words (ADR-0038)", () => {
  test("puts an answer on one line, the picks then the user's own words, quoted", () => {
    expect(answerText({ chosen: ["React"] })).toBe("React");
    expect(answerText({ chosen: ["Types", "Tests"], text: "and a build" })).toBe(
      "Types, Tests · “and a build”",
    );
    expect(answerText({ chosen: [], text: "Svelte" })).toBe("“Svelte”");
  });

  test("names a call by its first question, and how many follow", () => {
    const question = { question: "Which?", options: [], multiple: false };
    expect(questionsWhatText([question])).toBe("Which?");
    expect(questionsWhatText([question, question, question])).toBe("Which? +2");
  });
});

describe("the words for a project's file the fence refused", () => {
  test("say what was not sent or not used, and why, in plain words", () => {
    const agents = { part: "agents_md", name: "AGENTS.md", file: "/w/AGENTS.md" } as const;
    expect(refusedPartNote({ ...agents, why: "outside" })).toBe(
      "AGENTS.md was not sent: it is a link that leads outside the project folder.",
    );
    expect(
      refusedPartNote({
        part: "prompt",
        name: "code",
        file: "/w/code.md",
        why: "unreadable",
        code: "EACCES",
      }),
    ).toBe("The project's prompt code was not used: it cannot be read (EACCES).");
    expect(refusedPromptNote("code", { why: "denied" })).toBe(
      "This prompt is not used: it leads to a file on the deny list, which no tool reads. Yours called code, if you have one, is used in its place.",
    );
    expect(refusedPartNote({ ...agents, why: "not_a_file" })).toBe(
      "AGENTS.md was not sent: it is not a regular file.",
    );
  });
});

describe("a boss's subagents' words (ADR-0039)", () => {
  test("puts a subagent's work on one line each, and names what it runs as and its boss", () => {
    expect(workLineText({ kind: "text", text: "I'll list\n  the folders." })).toBe(
      "I'll list the folders.",
    );
    expect(workLineText({ kind: "text", text: "**Fixed** the pile check in `game.js`." })).toBe(
      "Fixed the pile check in game.js.",
    );
    expect(workLineText({ kind: "call", name: "list_files", what: "src", state: "done" })).toBe(
      "list_files src · done",
    );
    expect(workLineText({ kind: "call", name: "clock" })).toBe("clock · not run yet");
    const status = { kind: "delegating", subagents: 2 } as const;
    expect(
      subagentFactsText({
        id: 27,
        profile: "reader",
        model: "qwen3",
        status,
        prompts: new Map(),
        lines: [],
      }),
    ).toBe("reader · qwen3 · waits for 2 subagents");
    expect(subagentOfText(12, "Set up the page")).toBe("Subagent of Agent 12 · Set up the page");
    expect(bossLabelText(12)).toBe("Agent 12, its boss");
  });
});

describe("requestText", () => {
  test("shows the request line, the headers as sent, and the body re-indented", () => {
    expect(requestText(REQUEST)).toBe(
      [
        "POST https://api.example/v1/messages",
        "x-api-key: [redacted]",
        "Content-Type: application/json",
        "",
        "{",
        '  "model": "m",',
        '  "stream": true',
        "}",
      ].join("\n"),
    );
  });

  test("ends after the headers when there is no body", () => {
    expect(requestText({ method: "GET", url: "http://h/", headers: { a: "1" }, body: "" })).toBe(
      "GET http://h/\na: 1\n",
    );
  });
});

describe("responseText", () => {
  test("leaves an event stream exactly as it arrived", () => {
    const start = { status: 200, headers: { "content-type": "text/event-stream" }, time: 0 };

    expect(responseText(start, 'event: a\ndata: {"x":   1}\n\n')).toBe(
      '200\ncontent-type: text/event-stream\n\nevent: a\ndata: {"x":   1}\n\n',
    );
  });

  test("shows the status and headers alone before any body arrives", () => {
    expect(responseText({ status: 529, headers: { a: "1" }, time: 0 }, "")).toBe("529\na: 1\n");
  });
});

describe("tailOf", () => {
  test("gives a text within the limit whole", () => {
    expect(tailOf("ab\ncd", 10)).toEqual({ text: "ab\ncd", omitted: 0 });
  });

  test("starts the end at the first line that begins inside it", () => {
    expect(tailOf("one\ntwo\nthree\n", 9)).toEqual({ text: "three\n", omitted: 8 });
  });

  test("cuts mid-line when no line begins inside the end", () => {
    expect(tailOf("abcdefgh", 3)).toEqual({ text: "fgh", omitted: 5 });
    expect(tailOf("abcdefg\n", 3)).toEqual({ text: "fg\n", omitted: 5 });
  });
});

describe("arrivingTailText", () => {
  test("names what is drawn against what has arrived", () => {
    expect(arrivingTailText(65_536, 4_329_412)).toBe(
      "While it arrives, only its last 65,536 of 4,329,412 characters are drawn; the whole once it has ended.",
    );
  });
});

describe("readableBody", () => {
  test("re-indents JSON", () => {
    expect(readableBody('{"a":[1]}', "application/json")).toBe('{\n  "a": [\n    1\n  ]\n}');
  });

  test("re-indents JSON that arrives without a content type", () => {
    expect(readableBody('{"a":1}', undefined)).toBe('{\n  "a": 1\n}');
  });

  test("leaves an event stream alone even where a piece of it is JSON", () => {
    expect(readableBody('{"a":1}', "Text/Event-Stream; charset=utf-8")).toBe('{"a":1}');
  });

  test("leaves text that is not JSON alone", () => {
    expect(readableBody("<html>", "text/html")).toBe("<html>");
  });
});

describe("headerOf", () => {
  test("finds a header whatever the capitals in its name", () => {
    expect(headerOf(REQUEST.headers, "content-type")).toBe("application/json");
    expect(headerOf(REQUEST.headers, "accept")).toBeUndefined();
  });
});

describe("addressOf", () => {
  test("drops the scheme and keeps host, path and query", () => {
    expect(addressOf("https://api.example:8443/v1/messages?beta=1")).toBe(
      "api.example:8443/v1/messages?beta=1",
    );
  });

  test("returns what it was given when that is not an address", () => {
    expect(addressOf("not an address")).toBe("not an address");
  });
});

describe("elapsedOf", () => {
  test.each([
    [1320, "320 ms"],
    [2940, "1.9 s"],
    [900, "0 ms"],
  ])("measures from the request to the end at %i", (time, text) => {
    expect(elapsedOf(exchange({ status: "ended", time }))).toBe(text);
  });

  test("measures a failed exchange to its failure", () => {
    const error = { name: "NetworkError", message: "cut" };

    expect(elapsedOf(exchange({ status: "failed", time: 1500, error }))).toBe("500 ms");
  });

  test("measures an open exchange up to now, and says nothing without a now", () => {
    expect(elapsedOf(exchange({ status: "open" }), 4000)).toBe("3.0 s");
    expect(elapsedOf(exchange({ status: "open" }))).toBe("");
  });
});

describe("sizeText", () => {
  test.each([
    [0, "0 ch"],
    [999, "999 ch"],
    [4112, "4.1k ch"],
  ])("writes %i characters as %s", (characters, text) => {
    expect(sizeText(characters)).toBe(text);
  });
});

describe("clock", () => {
  test("gives the time of day to the millisecond, zero-padded", () => {
    const time = new Date(2026, 10, 11, 9, 2, 3, 45).getTime();

    expect(clock(time)).toBe("09:02:03.045");
  });
});

describe("a session's tab", () => {
  const now = new Date(2026, 10, 15, 23, 0).getTime();
  const tab = {
    kind: "saved",
    session: "2026-11-15T22-57-07Z-l6c5",
    title: "",
    conversations: 2,
    started: new Date(2026, 10, 15, 9, 2).getTime(),
    open: false,
    unreadable: false,
  } as const;

  test("gives the time alone for today, the day before it otherwise, and the year if it is another", () => {
    expect(startedText(tab.started, now)).toBe("today 09:02");
    expect(startedText(new Date(2026, 10, 14, 22, 57).getTime(), now)).toBe("14 Nov 22:57");
    expect(startedText(new Date(2025, 0, 3, 8, 0).getTime(), now)).toBe("3 Jan 2025 08:00");
  });

  test("names a session by the name you gave it, its first prompt, or says it has none, or gives a file that cannot be read its name", () => {
    expect(tabTitle({ ...tab, title: "Fix the parser", name: "Parser" })).toBe("Parser");
    expect(tabTitle({ ...tab, title: "Fix the parser" })).toBe("Fix the parser");
    expect(tabTitle(tab)).toBe("No prompt yet");
    expect(tabTitle({ ...tab, unreadable: true })).toBe("2026-11-15T22-57-07Z-l6c5");
    expect(tabNote(tab, now)).toBe("today 09:02 · 2 agents");
    expect(tabNote({ ...tab, unreadable: true }, now)).toBe("its file can't be read");
    expect(tabNote({ ...tab, folder: "/home/someone/website" }, now)).toBe(
      "website · today 09:02 · 2 agents",
    );
    expect(newSessionNote("/home/someone/website")).toBe("website · not saved until it starts");
    expect(newSessionNote(undefined)).toBe("not saved until it starts");
  });
});

describe("labelOf", () => {
  test("names the kind of step for a step of a reply", () => {
    const event = { id: 1, time: 0, kind: "reply", event: { type: "message_end" } } as const;

    expect(labelOf(event)).toBe("reply · message_end");
  });

  test("gives the kind alone for anything else", () => {
    expect(labelOf({ id: 1, time: 0, kind: "wire_response_ended" })).toBe("wire_response_ended");
  });
});

describe("itemLabel", () => {
  test.each([
    [{ role: "user", kind: "text", text: "" }, "user text"],
    [
      { role: "assistant", kind: "thinking", text: "", signed: true },
      "assistant thinking · signed",
    ],
    [{ role: "assistant", kind: "thinking", text: "" }, "assistant thinking"],
    [{ role: "user", kind: "other", providerKind: "image", text: "" }, "user other (image)"],
    [{ role: "", kind: "other", text: "" }, "other"],
    [{ role: "", kind: "tool", name: "clock", text: "" }, "tool (clock)"],
    [
      { role: "assistant", kind: "tool_call", name: "clock", text: "" },
      "assistant tool call (clock)",
    ],
    [{ role: "tool", kind: "tool_result", text: "" }, "tool tool result"],
    [{ role: "user", kind: "tool_result", text: "", failed: true }, "user tool result · failed"],
  ] as const)("names %j as %s", (item, label) => {
    expect(itemLabel(item)).toBe(label);
  });
});

describe("fieldKindText", () => {
  test.each([
    [
      { name: "s", type: "integer", required: true, minimum: 1, maximum: 60 },
      "whole number · 1 to 60 · required",
    ],
    [{ name: "z", type: "string", required: false }, "text · optional"],
    [{ name: "n", type: "number", required: false, minimum: 0 }, "number · at least 0 · optional"],
    [
      { name: "w", type: "string", required: true, words: ["a", "b"] },
      'one of "a", "b" · required',
    ],
    [{ name: "g", type: "array", required: false, items: "string" }, "list of text · optional"],
    [{ name: "b", type: "boolean", required: false }, "true or false · optional"],
    [{ name: "x", type: "null", required: false }, "null · optional"],
  ] as const)("says %j as %s", (field, words) => {
    expect(fieldKindText(field)).toBe(words);
  });
});

describe("toolUseText", () => {
  test("counts the calls and how they ended, and says when there were none", () => {
    const use = {
      calls: 4,
      running: 1,
      ended: { done: 2, failed: 0, cancelled: 1, not_run: 0, denied: 0 },
      last: undefined,
    };

    expect(toolUseText(use)).toBe("4 calls · 1 running · 2 done · 1 stopped");
    expect(toolUseText(undefined)).toBe("Not called in this session yet.");
  });
});

describe("toolsSummaryText", () => {
  test("says how many tools every request offers and how much they add", () => {
    expect(toolsSummaryText(2, 683)).toBe("2 tools, offered with every request · 683 characters");
    expect(toolsSummaryText(0, 0)).toBe("No tools are offered in this run.");
  });
});

describe("toolAccessText", () => {
  test("marks a tool by whether its calls are asked about first", () => {
    expect(toolAccessText({ readOnly: true })).toMatchObject({ label: "read-only", asks: false });
    expect(toolAccessText({ readOnly: false })).toMatchObject({ label: "asks first", asks: true });
  });

  test("says delegate runs without asking, and that its subagent works under its boss's rules", () => {
    const access = toolAccessText({ readOnly: true, delegates: true });
    expect(access).toMatchObject({ label: "starts an agent", asks: false });
    expect(access.why).toContain("works under its boss's profile rules");
    expect(access.why).toContain("it asks you about any other write or command");
  });

  test("says the memory tool runs without asking, though it writes", () => {
    expect(toolAccessText({ readOnly: false, memory: true })).toMatchObject({
      label: "its memory only",
      asks: false,
    });
  });
});

describe("tileText", () => {
  test("names the tool of a call, and shows anything else as its text", () => {
    const call = {
      type: "tool_call",
      callId: "c",
      name: "clock",
      input: '{"zone": "UTC"}',
    } as const;

    expect(tileText(call)).toBe('clock {"zone": "UTC"}');
    expect(tileText({ type: "text", text: "Hi" })).toBe("Hi");
  });
});

describe("toolStateText", () => {
  test.each([
    ["running", "running…"],
    ["done", "done"],
    ["failed", "failed"],
    ["cancelled", "stopped"],
    ["not_run", "not run"],
  ] as const)("says %s as %s", (state, words) => {
    expect(toolStateText(state)).toBe(words);
  });
});

describe("offeredText", () => {
  test("heads the tools offered with their count and size", () => {
    const tools = [
      { name: "clock", description: "", characters: 297 },
      { name: "timer", description: "", characters: 263 },
    ];

    expect(offeredText(tools)).toEqual({
      title: "Tools offered",
      total: "2 tools · 560 characters",
    });
  });
});

describe("firstLine", () => {
  test("is the first line with anything on it, without the space around it", () => {
    expect(firstLine("\n   \n  Say hi  \nin five words")).toBe("Say hi");
  });

  test("is empty for a text with nothing on any line", () => {
    expect(firstLine(" \n ")).toBe("");
    expect(firstLine("")).toBe("");
  });
});

describe("countOf", () => {
  test.each([
    [0, "0 items"],
    [1, "1 item"],
    [2, "2 items"],
  ])("writes %i as %s", (count, text) => {
    expect(countOf(count, "item")).toBe(text);
  });
});

describe("inputTokensText", () => {
  test("gives the input tokens alone when the provider said nothing of its cache", () => {
    expect(inputTokensText({ inputTokens: 15, outputTokens: 26 })).toBe("15 input tokens");
    expect(inputTokensText({ inputTokens: 1, outputTokens: 0 })).toBe("1 input token");
  });

  test("adds what was read from and written to the cache", () => {
    const usage = { inputTokens: 4, outputTokens: 1, cacheReadTokens: 900, cacheWriteTokens: 0 };

    expect(inputTokensText({ inputTokens: 4, outputTokens: 1, cacheReadTokens: 900 })).toBe(
      "4 input tokens (900 read from its cache)",
    );

    expect(inputTokensText(usage)).toBe(
      "4 input tokens (900 read from its cache, 0 written to its cache)",
    );
  });
});

describe("blockLabel", () => {
  test.each([
    [{ type: "text", text: "" }, "assistant text"],
    [
      { type: "thinking", text: "", providerMetadata: { signature: "s" } },
      "assistant thinking · signed",
    ],
    [{ type: "thinking", text: "" }, "assistant thinking"],
    [{ type: "unrecognized", providerType: "tool_use", raw: {} }, "assistant other (tool_use)"],
    [
      { type: "tool_call", callId: "toolu_1", name: "clock", input: "" },
      "assistant tool call (clock)",
    ],
  ] as const)("names %j as %s", (block, label) => {
    expect(blockLabel("assistant", block)).toBe(label);
  });
});

describe("blockText", () => {
  test("is what a text or thinking block says", () => {
    expect(blockText({ type: "thinking", text: "Hm." })).toBe("Hm.");
  });

  test("shows a block the harness does not model as the JSON that arrived", () => {
    const block = { type: "unrecognized", providerType: "tool_use", raw: { name: "ls" } } as const;

    expect(blockText(block)).toBe('{\n  "name": "ls"\n}');
  });

  test("shows a tool call as its input, as it arrived", () => {
    const call = {
      type: "tool_call",
      callId: "c",
      name: "clock",
      input: '{"zone": "UTC"}',
    } as const;

    expect(blockText(call)).toBe('{"zone": "UTC"}');
  });
});

describe("messageLine", () => {
  const usage = { inputTokens: 1, outputTokens: 1 };

  test("says where a prompt came from", () => {
    expect(messageLine({ role: "user", id: 1, blocks: [], source: "client" })).toBe(
      "Prompt · from a client",
    );
    expect(messageLine({ role: "user", id: 1, blocks: [], source: "command_line" })).toBe(
      "Prompt · from the command line",
    );
    expect(
      messageLine({ role: "user", id: 1, blocks: [], source: "harness", prompt: "output-limit" }),
    ).toBe("Message · from the harness, output-limit.md");
  });

  test.each([
    [{ status: "arriving" }, "Reply · arriving"],
    [
      { status: "completed", stop: "end", stopReason: "end_turn", usage },
      "Reply · completed, end_turn",
    ],
    [
      { status: "failed", error: { name: "NetworkError", message: "cut" } },
      "Reply · failed: NetworkError, cut",
    ],
    [{ status: "cancelled", by: 9 }, "Reply · cancelled"],
  ] as const)("says what became of a reply: %j", (outcome, line) => {
    expect(messageLine({ role: "assistant", id: 2, blocks: [], outcome })).toBe(line);
  });
});

describe("markText", () => {
  test.each([
    [{ status: "sent" }, "sent"],
    [{ status: "omitted", reason: "failed" }, "left out: the reply failed"],
    [{ status: "omitted", reason: "cancelled" }, "left out: the reply was cancelled"],
    [{ status: "omitted", reason: "removed" }, "left out: removed by you"],
    [
      { status: "omitted", reason: "unbound" },
      "left out: its reasoning no longer fits what is sent",
    ],
    [{ status: "omitted", reason: "unsigned" }, "left out: no provider data to send back with it"],
    [{ status: "newer" }, "newer than the request"],
    [{ status: "unrecorded" }, "not in the record"],
  ] as const)("words %j as %s", (mark, text) => {
    expect(markText(mark)).toBe(text);
  });
});

describe("marksLine", () => {
  const choice = { id: 8, call: 7, sent: new Set<number>(), edited: new Map(), omitted: new Map() };
  const place = { position: 2, total: 3, previous: undefined, next: undefined };

  test("names the request and where it stands", () => {
    expect(marksLine({ ...place, choice, request: 9 })).toBe("marks for request 9, 2 of 3");
  });

  test("says so when the newest choice has not been sent", () => {
    expect(marksLine({ ...place, position: 0, choice, request: undefined })).toBe(
      "marks for the choice in event 8, which no request has carried",
    );
  });

  test("says so when the log holds no choice for the request", () => {
    expect(marksLine({ ...place, choice: undefined, request: 9 })).toBe(
      "the log holds no choice for request 9",
    );
  });

  test("says so before any request was built", () => {
    expect(marksLine({ ...place, position: 0, choice: undefined, request: undefined })).toBe(
      "no request has been built yet",
    );
  });
});

describe("tallyText", () => {
  test("counts the marks in a sentence", () => {
    expect(tallyText({ items: 7, sent: 5, omitted: 1, newer: 1 })).toBe(
      "5 of 7 items sent, 1 left out, 1 newer than the request.",
    );
  });
});

describe("activityText", () => {
  test.each([
    ["idle", "Idle"],
    ["working", "Working"],
    ["retrying", "Retrying"],
    ["stopping", "Stopping"],
  ] as const)("words %s as %s", (status, text) => {
    expect(activityText(status)).toBe(text);
  });
});

describe("retryText", () => {
  const retry = {
    attempt: 2,
    maxAttempts: 3,
    waitMs: 880,
    waitFrom: "backoff",
    error: { name: "ApiError", message: "Anthropic API error 529: Overloaded." },
  } as const;

  test("says which attempt failed and why, and when the next one starts", () => {
    expect(retryText(retry)).toBe(
      "Attempt 1 failed: Anthropic API error 529: Overloaded. Trying again after 0.9 s (attempt 2 of 3).",
    );
  });

  test("adds the cause, and says so when the provider chose the wait", () => {
    const asked = {
      ...retry,
      attempt: 3,
      waitMs: 3000,
      waitFrom: "provider",
      error: {
        name: "NetworkError",
        message: "No response.",
        cause: { name: "Error", message: "refused" },
      },
    } as const;

    expect(retryText(asked)).toBe(
      "Attempt 2 failed: No response. (Error: refused). Trying again after 3.0 s, as the provider asked (attempt 3 of 3).",
    );
  });
});

describe("whoText", () => {
  const item = (kind: "you" | "reasoning" | "reply") =>
    ({
      id: 1,
      kind,
      role: "assistant",
      block: { id: 1, type: "text", text: "x" },
      characters: 1,
    }) as const;

  test.each(["you", "reasoning", "reply"] as const)(
    "says what an item of kind %s is, in a word",
    (kind) => {
      expect(whoText(item(kind))).toBe(kind);
    },
  );

  test("names the provider's kind for an item the harness does not model", () => {
    const block = { id: 1, type: "unrecognized", providerType: "tool_use", raw: {} } as const;

    expect(whoText({ id: 1, kind: "other", role: "assistant", block, characters: 0 })).toBe(
      "other (tool_use)",
    );
  });

  test("names the prompt file of a message the harness added (ADR-0043)", () => {
    expect(whoText({ ...item("you"), fromFile: "output-limit" })).toBe(
      "the harness (output-limit.md)",
    );
  });

  test("names the tool a call asks for", () => {
    const block = { id: 1, type: "tool_call", callId: "c", name: "clock", input: "{}" } as const;

    expect(whoText({ id: 1, kind: "other", role: "assistant", block, characters: 2 })).toBe(
      "tool call (clock)",
    );
  });
});

describe("pileText", () => {
  test.each([
    ["you", "You"],
    ["reasoning", "Reasoning"],
    ["reply", "Replies"],
    ["other", "Other"],
  ] as const)("heads the pile of kind %s as %s", (kind, title) => {
    expect(pileText({ kind, items: [], characters: 0 }).title).toBe(title);
  });

  test("says how many items a pile holds and how much text", () => {
    const block = { id: 1, type: "text", text: "x" } as const;
    const items = [1, 2, 3].map(
      (id) => ({ id, kind: "reply", role: "assistant", block, characters: 1 }) as const,
    );

    expect(pileText({ kind: "reply", items, characters: 2640 }).total).toBe(
      "3 items · 2640 characters",
    );
  });
});

describe("offText", () => {
  test.each([
    ["removed", "thrown away by you"],
    ["unbound", "its reasoning no longer fits"],
    ["failed", "its reply failed"],
    ["cancelled", "its reply was cancelled"],
    ["arriving", "still arriving"],
    ["unanswered", "a tool call whose result is not sent"],
    ["unasked", "a tool result whose call is not sent"],
  ] as const)("says why an item is off the desk: %s", (reason, words) => {
    expect(offText(reason)).toBe(words);
  });
});

describe("deskLine", () => {
  const desk = { on: [], off: [], items: 6, characters: 3959 };

  test("says how much is on the desk, and the provider's last count", () => {
    expect(deskLine(desk, { inputTokens: 912, outputTokens: 64 })).toBe(
      "6 items, 3959 characters on the desk. The provider counted 912 input tokens for the last request it answered.",
    );
  });

  test("says so when the provider counted nothing for the last request", () => {
    expect(deskLine(desk, {})).toBe(
      "6 items, 3959 characters on the desk. The provider did not count the tokens of the last request it answered.",
    );
  });

  test("says so when no request has been answered yet", () => {
    expect(deskLine({ ...desk, items: 1, characters: 14 }, undefined)).toBe(
      "1 item, 14 characters on the desk. No request has been answered yet, so there is no count in tokens.",
    );
  });
});

describe("nodeText", () => {
  const block = { id: 48, type: "thinking", text: "Hm." } as const;
  const node = { id: 48, kind: "reasoning", role: "assistant", block, characters: 240 } as const;

  test("names a node by its id and what it is", () => {
    expect(nodeText({ ...node, off: undefined })).toBe("48 reasoning");
  });

  test("adds why a node is off the desk", () => {
    expect(nodeText({ ...node, off: "removed" })).toBe("48 reasoning · thrown away by you");
  });
});

describe("chainHeading", () => {
  const block = { id: 48, type: "thinking", text: "Hm." } as const;
  const node = { id: 48, kind: "reasoning", role: "assistant", block, characters: 240 } as const;

  test("says which item is chosen, that it is on the desk, and how much text it holds", () => {
    expect(chainHeading({ ...node, off: undefined })).toBe(
      "Item 48 · reasoning · on the desk · 240 characters",
    );
  });

  test("says why the item is off the desk when it is", () => {
    expect(chainHeading({ ...node, off: "unbound" })).toBe(
      "Item 48 · reasoning · off the desk: its reasoning no longer fits · 240 characters",
    );
  });
});

describe("moreText", () => {
  test("says how many items of a side are not shown, and nothing when all are", () => {
    expect(moreText(9, "earlier")).toBe("… 9 earlier");
    expect(moreText(4, "later")).toBe("… 4 later");
    expect(moreText(0, "later")).toBe("");
  });
});

describe("itemsText", () => {
  test.each([
    [[16], "item 16"],
    [[21, 29], "items 21 and 29"],
    [[21, 29, 33], "items 21, 29 and 33"],
  ])("names %j as %s", (ids, words) => {
    expect(itemsText(ids)).toBe(words);
  });
});

describe("costText", () => {
  test("says what throwing an item away takes with it, and that the replies' text stays", () => {
    const words = costText({ kind: "remove", items: [14] }, { lost: [29, 48], regained: [] });

    expect(words).toBe(
      "Throwing away item 14 also takes items 29 and 48 off the desk: reasoning that was written with it in view. The text of those replies is still sent.",
    );
  });

  test("speaks of several items when a whole turn is thrown away", () => {
    const words = costText({ kind: "remove", items: [2, 10, 14] }, { lost: [29], regained: [] });

    expect(words).toStartWith(
      "Throwing away items 2, 10 and 14 also takes item 29 off the desk: reasoning that was written with them in view.",
    );
  });

  test("says what putting an item back costs, and what it brings back", () => {
    const words = costText({ kind: "restore", items: [14] }, { lost: [65], regained: [29] });

    expect(words).toBe(
      "Putting back item 14 also takes item 65 off the desk: reasoning that was written while it was gone. It brings item 29 back.",
    );
  });

  test("leaves out what a put-back brings back when it brings nothing", () => {
    const words = costText({ kind: "restore", items: [14, 16] }, { lost: [65], regained: [] });

    expect(words).toBe(
      "Putting back items 14 and 16 also takes item 65 off the desk: reasoning that was written while they were gone.",
    );
  });
});

describe("fateText", () => {
  test.each([
    ["going", "about to be thrown away"],
    ["falling", "would fall off with it"],
    ["returning", "would come back"],
  ] as const)("words %s as %s", (fate, words) => {
    expect(fateText(fate)).toBe(words);
  });
});

describe("reasoningLabel", () => {
  test("says reasoning is being written, and once folded how long it is", () => {
    expect(reasoningLabel("Hm.", true)).toBe("Reasoning…");
    expect(reasoningLabel("x".repeat(7932), false)).toBe("Reasoning · 7932 characters");
    expect(reasoningLabel("", false)).toBe("Reasoning · none shown");
  });
});

describe("answererText", () => {
  test("names the provider and then the model", () => {
    expect(answererText({ provider: "openai-compatible", model: "local" })).toBe(
      "openai-compatible · local",
    );
  });
});

describe("the words for an edit", () => {
  const block = { id: 23, type: "text", text: "Hello there, how are you?" } as const;
  const node = { id: 23, kind: "reply", role: "assistant", block, characters: 3 } as const;
  const edited = { ...node, version: { id: 41, text: "No." }, off: undefined };

  test("marks an edited node and its heading", () => {
    expect(nodeText(edited)).toBe("23 reply · edited");
    expect(chainHeading(edited)).toBe("Item 23 · reply · edited · on the desk · 3 characters");
  });

  test("says what an edit and a revert cost", () => {
    expect(costText({ kind: "edit", items: [23], text: "No." }, { lost: [40], regained: [] })).toBe(
      "Editing item 23 also takes item 40 off the desk: reasoning that was written with its old text in view. The text of those replies is still sent.",
    );
    expect(costText({ kind: "revert", items: [23] }, { lost: [60], regained: [40] })).toBe(
      "Putting back the original of item 23 also takes item 60 off the desk: reasoning that was written while it was edited. It brings item 40 back.",
    );
  });

  test("names the fates, the size being typed, and a mark sent as an edit", () => {
    expect(fateText("editing")).toBe("about to be edited");
    expect(fateText("reverting")).toBe("would go back to its original");
    expect(editSizeText(23, 25)).toBe("23 characters, was 25");
    expect(editSizeText(25, 25)).toBe("25 characters");
    expect(markText({ status: "sent", version: 41 })).toBe("sent, edited");
  });
});

describe("the words for rules", () => {
  test("name who decided a call, unless it was you once, or nobody", () => {
    expect(decisionText({ by: "rule", rule: "write-src", from: "file" }, undefined)).toBe(
      "rule write-src · from the rules file",
    );
    expect(decisionText({ by: "rule", rule: "run-1", from: "run" }, undefined)).toBe(
      "rule run-1 · made this run",
    );
    expect(decisionText({ by: "rule", rule: "coder:write_file" }, undefined)).toBe(
      "rule coder:write_file",
    );
    expect(decisionText({ by: "client" }, "run-2")).toBe(
      "you allowed it always · rule run-2 made for this run",
    );
    expect(decisionText({ by: "client" }, undefined)).toBeUndefined();
    expect(decisionText({ by: "nobody" }, undefined)).toBeUndefined();
    expect(decisionText(undefined, undefined)).toBeUndefined();
  });

  test("say how many rules there are and where they came from, or that there are none", () => {
    const file = ".transparentty/rules.json";
    const rule = { id: "a", effect: "deny" as const, tool: "clock" };
    const view = (found: boolean, ...from: RuleRow["from"][]): RulesView => ({
      file,
      found,
      rows: from.map((each) => ({ rule, from: each, decided: 0 })),
      subagents: new Set(),
    });
    expect(rulesSummaryText(view(true, "file", "file", "run"))).toBe(
      "3 rules · 2 from .transparentty/rules.json · 1 made this run",
    );
    expect(rulesSummaryText(view(true, "run", "profile", "profile"))).toBe(
      "3 rules · 0 from .transparentty/rules.json · 1 made this run · 2 from profiles",
    );
    expect((["file", "run", "profile"] as const).map(ruleFromText)).toEqual([
      "file",
      "this run",
      "profile",
    ]);
    expect(rulesSummaryText(view(false))).toBe(
      "There is no .transparentty/rules.json, and no rule was made this run: every call that changes something asks.",
    );
    expect(rulesSummaryText(view(true))).toBe(
      ".transparentty/rules.json holds no rules, and none was made this run: every call that changes something asks.",
    );
  });

  test("say what a rule matches, and how many calls it decided", () => {
    expect(ruleMatchText({ id: "a", effect: "deny", path: "secrets" })).toBe(
      "any file tool · secrets",
    );
    expect(ruleMatchText({ id: "b", effect: "allow", tool: "write_file", path: "src/**" })).toBe(
      "write_file · src/**",
    );
    expect(ruleMatchText({ id: "c", effect: "allow", command: "bun test" })).toBe(
      'run_command · "bun test"',
    );
    expect(ruleMatchText({ id: "d", effect: "deny", tool: "clock" })).toBe("clock");
    expect(decidedText(0)).toBe("none in this session yet");
    expect(decidedText(1)).toBe("1 call in this session");
    expect(decidedText(3)).toBe("3 calls in this session");
    expect(alwaysFileText("write_file", "docs/**")).toBe(
      "Always allow: write_file on docs/** without asking, until the program stops.",
    );
  });
});

describe("cacheText and cacheChangeText", () => {
  test("say what the next request would likely read and write, and how a change moves it", () => {
    expect(cacheText({ read: 2348, written: 23, expired: false })).toBe(
      "The next request would likely read about 2348 tokens from the cache and write about 23 to it (an estimate from characters).",
    );
    expect(cacheText({ read: 0, written: 2371, expired: true })).toBe(
      "The cache has likely let this start go: the next request would write about 2371 tokens to it again (an estimate).",
    );
    const before = { read: 2348, written: 23, expired: false };
    expect(cacheChangeText({ before, after: { read: 2269, written: 102, expired: false } })).toBe(
      " The next request would also write about 79 tokens more to the cache.",
    );
    expect(cacheChangeText({ before, after: before })).toBe("");
  });
});

describe("the cache's words on the page", () => {
  test("name a lifetime, a split's own, where the markers stood, and a conversation's totals", () => {
    expect([lifetimeText("5m"), lifetimeText("1h")]).toEqual(["5 minutes", "an hour"]);
    expect(ownLifetimeText("1h")).toBe("an hour (this agent's)");
    expect(markersText(["system", 35], "5m")).toBe(
      "The last request asked the cache to keep its start up to the system prompt and item 35, for 5 minutes.",
    );
    expect(markersText([35], "1h")).toBe(
      "The last request asked the cache to keep its start up to item 35, for an hour.",
    );
    const totals = {
      requests: 2,
      uncounted: 0,
      sent: 8,
      read: 2348,
      written: 2371,
      writtenHour: 0,
      generated: 20,
    };
    expect(totalsText(totals)).toBe(
      "2 requests · 2,348 read from the cache · 2,371 written to it · 8 at full price · 20 out",
    );
  });
});

describe("the summaries' words", () => {
  test("name a prompt by its id and the start of its text, and a summary being written", () => {
    expect(promptChoiceText(15, "Read big.txt")).toBe("15 · Read big.txt");
    expect(promptChoiceText(15, "x".repeat(50))).toBe(`15 · ${"x".repeat(40)}…`);
    expect(promptChoiceText(15, "")).toBe("item 15");
    expect(summaryWritingText(15, 15)).toBe("A summary of the turn of item 15 is being written.");
    expect(summaryWritingText(15, 31)).toBe(
      "A summary of the turns from item 15 through item 31's is being written.",
    );
  });
});

describe("the closed sessions' words", () => {
  test("count the closed sessions, and ask before one is deleted", () => {
    expect(closedSessionsText(2)).toBe("Closed · 2");
    expect(deleteSessionConfirmText("Read big.txt")).toBe(
      'Delete "Read big.txt" for good? Its file is removed.',
    );
  });
});

describe("showShortfallText (ADR-0033)", () => {
  const gdbus = { program: "gdbus", args: ["call"] };
  const xdgOpen = { program: "xdg-open", args: ["/s"] };

  test("says nothing when the file was shown selected, or before anything came of it", () => {
    expect(showShortfallText({ selected: true, tries: [{ ...gdbus, exit: 0 }] })).toBeUndefined();
    expect(showShortfallText(undefined)).toBeUndefined();
  });

  test("says only the folder opened, and what the file manager's call said", () => {
    const tries = [
      { ...gdbus, exit: 1, problem: "no such name" },
      { ...xdgOpen, exit: 0 },
    ];
    expect(showShortfallText({ selected: false, tries })).toBe(
      "Only its folder could be opened, so the file isn't selected (gdbus: no such name).",
    );
  });

  test("says nothing could show it, with every program's words", () => {
    const tries = [
      { ...gdbus, problem: "ENOENT" },
      { ...xdgOpen, exit: 4 },
    ];
    expect(showShortfallText({ tries })).toBe(
      "The file couldn't be shown (gdbus: ENOENT; xdg-open: exited with 4).",
    );
  });
});

describe("refusedText", () => {
  test("counts the requests the agent refused", () => {
    expect(refusedText(1)).toBe("1 request refused");
    expect(refusedText(3)).toBe("3 requests refused");
  });
});

describe("a row of the Calls panel", () => {
  const row = (more: Partial<CallRow> = {}): CallRow => ({
    item: 5,
    conversation: 1,
    name: "edit_file",
    what: "src/a.ts",
    input: '{"path": "src/a.ts"}',
    asked: false,
    end: "done",
    ...more,
  });

  test("names the agent by its profile or its first prompt, then by its id", () => {
    expect(calledByText(row({ agent: "reviewer" }))).toBe("reviewer (Agent 1)");
    expect(calledByText(row({ prompt: "Rename the field\nand run the tests" }))).toBe(
      "Rename the field (Agent 1)",
    );
    expect(calledByText(row())).toBe("New agent (Agent 1)");
    expect(calledByText(row({ conversation: undefined }))).toBe("");
  });

  test("adds how many lines a write changed to what it names", () => {
    expect(callWhatText(row())).toBe("src/a.ts");
    expect(callWhatText(row({ diff: "--- a\n+++ b\n-x\n+y\n+z" }))).toBe("src/a.ts · +2 −1");
  });

  test("counts a changed line that reads like a file header once the first hunk has begun", () => {
    // As src/tools/diff.ts writes them: front matter taken off notes.md, and two lines added to a.txt.
    const unfronted =
      "--- a/notes.md\n+++ b/notes.md\n@@ -1,4 +1,1 @@\n----\n-title: x\n----\n # Notes";
    expect(changeCountText(unfronted)).toBe("+0 −3");
    expect(changeCountText("--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,3 @@\n a\n+++x\n+--y")).toBe(
      "+2 −0",
    );
  });

  test("says who decided: a rule and where it came from, you, nobody, or no one was asked", () => {
    expect(deciderText(row({ decision: { by: "rule", rule: "r3", from: "file" } }))).toBe(
      "rule r3",
    );
    expect(deciderText(row({ decision: { by: "rule", rule: "r4", from: "run" } }))).toBe(
      "rule r4 · this run",
    );
    expect(deciderText(row({ decision: { by: "client" } }))).toBe("you");
    expect(deciderText(row({ decision: { by: "client" }, made: "r5" }))).toBe("you · made rule r5");
    expect(deciderText(row({ decision: { by: "nobody" }, end: "denied" }))).toBe("nobody to ask");
    expect(deciderText(row())).toBe("not asked");
    expect(deciderText(row({ end: "waiting", asked: true }))).toBe("waits for you");
    expect(deciderText(row({ end: "not_run", asked: true }))).toBe("no answer");
    expect(deciderText(row({ end: "pending" }))).toBe("");
  });

  test("says how a call ended, with how long its run took", () => {
    expect(endedText(row({ took: 240 }))).toBe("done · 240 ms");
    expect(endedText(row({ end: "failed", took: 1250 }))).toBe("failed · 1.3 s");
    expect(endedText(row({ end: "denied" }))).toBe("denied");
    expect(endedText(row({ end: "running" }))).toBe("running…");
    expect(endedText(row({ end: "waiting" }))).toBe("waiting");
    expect(endedText(row({ end: "pending" }))).toBe("not run yet");
    expect(durationText(-5)).toBe("0 ms");
  });
});

describe("an agent's line in the Session panel", () => {
  const call = {
    item: 5,
    conversation: 1,
    name: "run_command",
    what: "bun test",
    input: '{"command": "bun test"}',
    asked: true,
    end: "waiting",
  } as const;

  test("says what it is doing, the call it waits on or runs first, and how many more", () => {
    expect(agentStatusText({ kind: "waiting", call, more: 0 })).toBe(
      "waits for you · run_command bun test",
    );
    expect(agentStatusText({ kind: "running", call: { ...call, end: "running" }, more: 1 })).toBe(
      "running run_command · bun test +1",
    );
    expect(agentStatusText({ kind: "writing", block: "none" })).toBe("waiting for the first word");
    expect(agentStatusText({ kind: "writing", block: "reasoning" })).toBe("reasoning…");
    expect(agentStatusText({ kind: "writing", block: "call", tool: "read_file" })).toBe(
      "asking for read_file…",
    );
    expect(agentStatusText({ kind: "retrying" })).toBe("waiting to try again");
    expect(agentStatusText({ kind: "rationing" })).toBe("rationing a result");
  });

  test("when idle, gives the first line of its last reply, or how it ended", () => {
    expect(agentStatusText({ kind: "idle" })).toBe("no prompt yet");
    expect(
      agentStatusText({
        kind: "idle",
        last: { outcome: "completed", text: "\nRenamed it.\nAll pass.", asked: false },
      }),
    ).toBe("Renamed it.");
    expect(
      agentStatusText({
        kind: "idle",
        last: { outcome: "completed", text: "## What I changed\n\n- **one**", asked: false },
      }),
    ).toBe("What I changed");
    expect(
      agentStatusText({ kind: "idle", last: { outcome: "completed", text: "", asked: true } }),
    ).toBe("ended after asking for tools");
    expect(agentStatusText({ kind: "idle", last: { outcome: "cancelled" } })).toBe("stopped");
    expect(
      agentStatusText({
        kind: "idle",
        last: { outcome: "failed", error: { name: "ApiError", message: "Overloaded" } },
      }),
    ).toBe("the reply failed: Overloaded");
  });
});

describe("an agent's row in the Session panel", () => {
  const totals = {
    requests: 1,
    uncounted: 0,
    sent: 4,
    read: 0,
    written: 2529,
    writtenHour: 0,
    generated: 21,
  };
  const agent = {
    id: 18,
    from: undefined,
    depth: 0,
    prompts: 1,
    answerer: { provider: "anthropic", model: "claude-opus-5-5" },
  };

  test("is named by the name you gave it, its profile, or its first prompt's opening line, or as new", () => {
    expect(agentNameText({ title: "Reviews", agent: "test1", prompt: "Howdy" })).toBe("Reviews");
    expect(agentNameText({ agent: "test1", prompt: "Howdy" })).toBe("test1");
    expect(agentNameText({ prompt: "\nRename the field\nthen test" })).toBe("Rename the field");
    expect(agentNameText({})).toBe("New agent");
  });

  test("is said to be closed in its Usage row's hover text, once the user closed it", () => {
    expect(usageNameText("Which way?", true)).toBe("Which way? (closed)");
    expect(usageNameText("Which way?", false)).toBe("Which way?");
  });

  test("asks once before it is closed, saying what goes with it", () => {
    expect(closeAgentConfirmText("test1", 14, 0)).toBe(
      "Close test1 (Agent 14) for good? It takes no more prompts; what it did stays in the log.",
    );
    expect(closeAgentConfirmText("test1", 14, 1)).toEndWith(" Its subagent closes with it.");
    expect(closeAgentConfirmText("test1", 14, 3)).toEndWith(" Its 3 subagents close with it.");
  });

  test("says only its model in one line, and its prompts and tokens when the pointer rests on it", () => {
    expect(agentFactsText(agent)).toBe("claude-opus-5-5");
    expect(agentFactsText({ ...agent, answerer: undefined })).toBe("");
    expect(agentFactsTitle({ ...agent, agent: "test1" }, totals)).toBe(
      "anthropic · claude-opus-5-5\nprofile test1\n1 prompt\n1 request · 0 read from the cache · 2,529 written to it · 4 at full price · 21 out",
    );
  });

  test("begins with where a split began", () => {
    expect(agentFactsText({ ...agent, from: { conversation: 15, after: 31 }, depth: 1 })).toBe(
      "split after item 31 · claude-opus-5-5",
    );
  });
});

describe("the Usage panel's cells (ADR-0056)", () => {
  const priced = { ...NO_COSTS, input: 0.5, output: 0.62, total: 1.12, priced: 3 };

  test("say dollars to the cent, a little above nought as under a cent, and below nought with a minus", () => {
    expect(moneyText(1.124)).toBe("$1.12");
    expect(moneyText(0.004)).toBe("<$0.01");
    expect(moneyText(0)).toBe("$0.00");
    expect(moneyText(-0.12)).toBe("−$0.12");
    expect(exactMoneyText(0.00421)).toBe("$0.0042");
  });

  test("say a cost, or why there is none", () => {
    expect(spendText(priced)).toBe("$1.12");
    expect(spendText({ ...NO_COSTS, free: 2 })).toBe("free");
    expect(spendText({ ...NO_COSTS, unpriced: 1, free: 1 })).toBe("no price");
    expect(spendText({ ...NO_COSTS, uncounted: 1 })).toBe("not counted");
    expect(spendText(NO_COSTS)).toBe("—");
  });

  test("say on hover the figure exactly, its parts, and the calls left out", () => {
    expect(spendTitle({ ...priced, unpriced: 1 })).toBe(
      "About $1.1200 at list prices, for 3 calls: input $0.5000, cache write $0.0000, cache read $0.0000, output and thinking $0.6200. 1 call with no price known for its model.",
    );
    expect(spendTitle(NO_COSTS)).toBe("No call yet.");
  });

  test("say on hover in the Monitor whose cost it is, and that a click opens Usage", () => {
    expect(agentCostTitle(NO_COSTS)).toBe(
      "Everything this agent has cost, its side work included. No call yet. Opens Usage.",
    );
  });

  test("say an agent's last call, and the day the prices were read", () => {
    expect(lastCallText(undefined)).toBe("—");
    expect(lastCallText({ kind: "unpriced" })).toBe("no price");
    expect(
      lastCallText({
        kind: "priced",
        cost: { ...priced, cacheWrite: 0, cacheRead: 0, cacheSaved: 0 },
      }),
    ).toBe("$1.12");
    expect(estimateText(["2026-11-24"])).toBe("estimate at list prices of 2026-11-24");
    expect(estimateText([])).toBe("no prices known");
  });
});

describe("the plan's texts (ADR-0043)", () => {
  const items = [
    { text: "a", state: "done" as const },
    { text: "b", state: "in_progress" as const },
    { text: "c", state: "dropped" as const },
  ];

  test("count the items done, and call an empty plan cleared", () => {
    expect(planCountText(items)).toBe("1 of 3 done");
    expect(planHeadText(items)).toBe("Plan · 1 of 3 done");
    expect(planCountText([])).toBe("cleared");
  });

  test("say what a call did to an item", () => {
    expect(planChangeText({ text: "a", state: "pending", added: true })).toBe("added");
    expect(planChangeText({ text: "a", state: "in_progress", added: false })).toBe("started");
    expect(planChangeText({ text: "a", state: "done", added: false })).toBe("done");
    expect(planChangeText({ text: "a", state: "dropped", added: false })).toBe("dropped");
    expect(planChangeText({ text: "a", state: "pending", added: false })).toBe("back to pending");
    expect(planChangeText({ text: "a", state: "removed", added: false })).toBe("removed");
  });
});

describe("the relief texts (ADR-0044)", () => {
  const note = {
    id: 4,
    reason: "ceiling",
    shape: "round",
    held: 4434,
    window: 3000,
    ceiling: 1500,
    prompt: "relief",
    state: "applied",
    text: "The summary.",
  } as const;

  test("say what set relief off and what came of it, folded and opened", () => {
    expect(reliefNoteText({ ...note, state: "writing" })).toBe("Summarizing the turn so far…");
    expect(reliefNoteText(note)).toBe(
      "The context neared its window · the harness summarized the turn so far with relief.md",
    );
    expect(
      reliefNoteText({ ...note, reason: "refused", state: "failed", why: "not_shorter" }),
    ).toBe(
      "The request was refused as longer than the window · relief gave no summary: it was no shorter than what it would replace",
    );
    expect(reliefFactsText(note)).toBe(
      "About 4,434 of the window's 3,000 tokens, past its ceiling of 1,500. The summary, 12 characters, now stands in for everything before this round but your prompt:",
    );
    expect(reliefNoteText({ ...note, shape: "start", prompt: "relief-start" })).toBe(
      "The context neared its window · the harness summarized the earlier turns with relief-start.md",
    );
    expect(reliefFactsText({ ...note, shape: "start" })).toContain(
      "now stands in for everything before your new prompt:",
    );
    expect(reliefInForceText("Again?", 4, "start")).toBe(
      'Relief · by the harness at the start of the turn "Again?" · stands for 4 messages',
    );
    expect(reliefInForceText("Read notes.txt twice, then tell me the last shelf.", 2)).toBe(
      'Relief · by the harness in the turn "Read notes.txt twice, then tell me the l…" · stands for 2 messages',
    );
  });
});

describe("the Monitor panel's numbers", () => {
  test("says how long ago in its largest whole unit, and a dash when it has not happened", () => {
    expect([4_900, 125_000, 3 * 3_600_000, 50 * 3_600_000, -5].map(agoText)).toEqual([
      "4s",
      "2m",
      "3h",
      "2d",
      "0s",
    ]);
    expect(agoText(undefined)).toBe("—");
  });

  test("gives a turn's time as a clock does", () => {
    expect([42_400, 725_000, 3_723_000].map(clockText)).toEqual(["0:42", "12:05", "1:02:03"]);
  });

  test("gives a speed in whole tokens a second, written in full", () => {
    expect(speedText(1234.6)).toBe("1,235 tok/s");
    expect(speedText(undefined)).toBe("—");
  });
});

describe("the Settings sheet", () => {
  test("puts every setting in one group, once, with a label", () => {
    const grouped = SETTING_GROUPS.flatMap(({ names }) => names);
    expect([...grouped].sort()).toEqual([...SETTING_NAMES].sort());
    for (const name of SETTING_NAMES) expect(SETTING_LABELS[name]).not.toBe("");
  });

  test("shows a value, a secret only as set, and what an unset one means", () => {
    expect(settingValueText({ name: "OPENAI_BASE_URL", source: "file", value: "m" })).toBe("m");
    expect(
      settingValueText({ name: "ANTHROPIC_API_KEY", source: "file", secret: true, ends: "wxyz" }),
    ).toBe("set · ends …wxyz");
    expect(settingValueText({ name: "OPENAI_API_KEY", source: "environment", secret: true })).toBe(
      "set",
    );
    expect(settingValueText({ name: "ANTHROPIC_API_KEY", source: "default", secret: true })).toBe(
      "not set: Anthropic is off",
    );
    expect(settingValueText({ name: "TRANSPARENTTY_MAX_ROUNDS", source: "default" })).toBe(
      "no limit",
    );
    expect(settingValueText({ name: "ANTHROPIC_ADMIN_KEY", source: "default", secret: true })).toBe(
      "not set: no month's spend in Usage",
    );
  });

  test("says, where the Admin key is asked for, that only an organization can make one", () => {
    const anthropic = SETTING_GROUPS.find(({ names }) => names.includes("ANTHROPIC_ADMIN_KEY"));
    expect(anthropic?.heading).toBe("Anthropic");
    expect(anthropic?.about).toContain("an individual account must be made an organization first");
  });
});

describe("a list panel's limit and recording (ADR-0051)", () => {
  test("counts the Events panel's rows, and the log's events only while it records", () => {
    expect(eventsHeadText(135, 50_931)).toBe("135 rows · 50,931 events in the log");
    expect(eventsHeadText(1, undefined)).toBe("1 row");
  });

  test("names a limit and the rows it leaves out", () => {
    expect(limitText(1000)).toBe("1,000");
    expect(limitText("all")).toBe("All");
    expect(olderRowsText(1206, "row")).toBe(
      "1,206 older rows not drawn. Show more with Show newest; the session's file holds every event.",
    );
    expect(olderRowsText(1, "request")).toStartWith("1 older request not drawn.");
  });

  test("says what was not recorded, and while off, that nothing more is added", () => {
    expect(gapText({ from: 46_711, to: 50_920 }, 4210)).toBe(
      "Recording was off from event 46,711 to 50,920: 4,210 events not recorded.",
    );
    expect(gapText({ from: 46_711, to: undefined }, 0)).toBe(
      "Recording is off since event 46,711: nothing more is added to this panel until you switch it on.",
    );
    expect(gapText({ from: 1, to: undefined }, 0)).toBe(
      "Recording is off: nothing more is added to this panel until you switch it on.",
    );
  });

  test("names a list's gap in its own entries", () => {
    expect(listGapText({ from: 11, to: 25 }, 2, "request", "sent")).toBe(
      "Recording was off from event 11 to 25: 2 requests were sent then and are not shown.",
    );
    expect(listGapText({ from: 11, to: 25 }, 1, "call", "made")).toBe(
      "Recording was off from event 11 to 25: 1 call was made then and is not shown.",
    );
    expect(listGapText({ from: 11, to: 25 }, 0, "call", "made")).toBe(
      "Recording was off from event 11 to 25.",
    );
  });

  test("words a run of pieces, folded and opened", () => {
    const run = {
      kind: "pieces" as const,
      first: 31_094,
      last: 50_860,
      firstTime: 0,
      lastTime: 41_200,
      count: 19_766,
      kinds: { "reply · thinking_delta": 9883, wire_response_chunk: 9883 },
    };

    expect(piecesText(run)).toBe(
      "▸ 19,766 pieces: 9,883 reply · thinking_delta, 9,883 wire_response_chunk",
    );
    expect(piecesDetailText(run)).toStartWith(
      "19,766 events in a row, 31,094 to 50,860, over 41.2 s: 9,883 reply · thinking_delta, 9,883 wire_response_chunk.",
    );
  });

  test("says how the Monitor stands while off", () => {
    expect(monitorOffText(undefined)).toBe(
      "Recording is off. Switch it on to see every agent live.",
    );
    expect(monitorOffText(0)).toStartWith("Recording off since ");
  });
});

describe("the Context panel's words (ADR-0053)", () => {
  const fill = {
    parts: [],
    messages: [],
    off: { kind: "off" as const, count: 0, characters: 0, tokens: 0 },
    used: 41_800,
    window: 200_000,
    kept: 30_000,
    free: 128_200,
  };

  test("say how much of the window the next request fills, and where the sizes come from", () => {
    expect(windowLineText(fill)).toBe("~41,800 of 200,000 tokens · 20.9%");
    expect(windowLineText({ ...fill, window: undefined })).toBe(
      "~41,800 tokens · no window listed",
    );
    expect(rateLineText({ perCharacter: 1 / 3.4, from: { tokens: 10, characters: 34 } })).toBe(
      "1 token ≈ 3.4 characters, from the newest count",
    );
    expect(rateLineText({ perCharacter: 1 / 3 })).toBe(
      "reckoned at 3 characters a token until a request is counted",
    );
  });

  test("name what the next request leaves out as not sent, with its count", () => {
    expect(partLabelText({ kind: "off", count: 3, characters: 900, tokens: 260 })).toBe(
      "Not sent (3)",
    );
    expect(partTitleText("off")).toBe("Not sent");
  });

  test("give a part's figures, and a piece of the bar's title", () => {
    const tools = { kind: "tools", count: 6, characters: 17_410, tokens: 5_120 };
    expect(readerFiguresText(tools, 200_000)).toBe(
      "6 tools · ~5,120 tokens · 17,410 characters · 2.6% of the window",
    );
    expect(meterPieceTitle("Tools (6)", 5_120, true)).toBe(
      "Tools (6) · ~5,120 tokens · open in Context",
    );
    expect(meterPieceTitle("Free space", 9, false)).toBe("Free space · ~9 tokens");
  });

  test("name the chips, the headings and the entries", () => {
    expect([
      kindChipText("all", 48),
      kindChipText("reasoning", 9),
      kindChipText("summary", 1),
    ]).toEqual(["All 48", "Reasoning 9", "Summaries 1"]);
    expect(groupHeadingText({ kind: "turn", number: 4, prompt: 31 }, undefined)).toBe("Turn 4");
    expect(groupHeadingText({ kind: "summary" }, undefined)).toBe("In place of earlier turns");
    const entry = { id: 1, kind: "tool_use" as const, text: "", marks: [] };
    expect(entryLabelText({ ...entry, shape: "call", tool: "read_file" })).toBe(
      "Tool call · read_file",
    );
    expect(
      entryLabelText({
        ...entry,
        kind: "you",
        shape: "prompt",
        marks: [{ kind: "from_file", file: "continue" }],
      }),
    ).toBe("The harness");
    expect(entryMarkText({ kind: "from_file", file: "continue" })).toBe("from continue.md");
    expect(entryMarkText({ kind: "rationed", by: "haiku" })).toBe("rationed by haiku");
    expect(showAllText(412, 8_920)).toBe("Show all · 412 lines, 8,920 characters");
  });

  test("say where the tools' text was read", () => {
    expect(toolsFromText({ kind: "request", request: 92 })).toMatch(/^As request 92 sent them/);
    expect(toolsFromText({ kind: "harness", why: "none_sent" })).toMatch(
      /^No request has been sent yet/,
    );
    expect(toolsFromText({ kind: "harness", why: "changed" })).toMatch(/^The tools changed/);
  });

  test("say the room holds no text", () => {
    expect(roomText("free", 128_200, 200_000)).toMatch(
      /^128,200 tokens, 64\.1% of the window\. .*No text is in it\.$/,
    );
  });
});

describe("the Usage panel's row title (ADR-0056)", () => {
  test("holds what a narrow row drops, the last call to a hundredth of a cent", () => {
    const costs = { ...NO_COSTS, output: 0.0011, total: 0.0011, priced: 2 };
    const title = spendRowTitle("Say hello", "claude-opus-5-5", costs, {
      kind: "priced",
      cost: { ...costs, input: 0, cacheWrite: 0, cacheRead: 0, cacheSaved: 0, total: 0.0006 },
    });
    expect(title).toStartWith(
      "Say hello · claude-opus-5-5. About $0.0011 at list prices, for 2 calls:",
    );
    expect(title).toEndWith(" Last call: $0.0006.");
  });
});

describe("the Usage panel's account cards (ADR-0056)", () => {
  const reset = "2026-11-25T14:02:31";
  const card = {
    limits: {
      provider: "anthropic",
      model: "claude-opus-5-5",
      at: new Date(2026, 10, 25, 14, 1, 0).getTime(),
      limits: {
        requests: { limit: 4000, remaining: 3998, reset },
        "input-tokens": { limit: 2_000_000, remaining: 1_995_000, reset },
      },
    },
    tightest: {
      kind: "input-tokens" as const,
      limit: { limit: 2_000_000, remaining: 1_995_000, reset },
    },
    free: 0.9975,
  };

  test("say the share left rounded down, and the tightest limit short", () => {
    expect(freeText(0.9975)).toBe("99% free");
    expect(shortCountText(1_995_000)).toBe("1.99M");
    expect(shortCountText(400_000)).toBe("400K");
    expect(shortCountText(3998)).toBe("3,998");
    expect(limitNoteText(card)).toBe("input 1.99M of 2M left · full by 14:02:31");
  });

  test("say every limit on hover, and when the response said them", () => {
    expect(limitTitle(card)).toBe(
      "As the newest response for claude-opus-5-5 said at 14:01:00: requests 3,998 of 4,000 left, full by 14:02:31; input 1,995,000 of 2,000,000 left, full by 14:02:31. A limit refills all the time, not at a fixed moment.",
    );
  });

  test("say in the Monitor, as one line, a pause and a model nearly out of a limit", () => {
    const cap = { kind: "spend_cap" as const, at: 0, until: "2026-12-01 00:00 UTC", message: "m" };
    expect(pausedAlertText(cap)).toBe(
      "Anthropic paused until 1 Dec · 00:00 UTC · monthly spend cap reached",
    );
    expect(lowLimitAlertText("Opus 5.5", { ...card, free: 0.069 })).toBe(
      "Rate limit · Opus 5.5: 6% free",
    );
    expect(alertTitle("input 120K of 2M left · full by 14:02:31")).toBe(
      "input 120K of 2M left · full by 14:02:31. Opens Usage.",
    );
    expect(alertTitle("You have reached your limit.")).toBe(
      "You have reached your limit. Opens Usage.",
    );
  });

  test("say until when a spend limit pauses the account, and which limit", () => {
    const cap = { kind: "spend_cap" as const, at: 0, until: "2026-12-01 00:00 UTC", message: "m" };
    expect(pausedText(cap)).toBe("until 1 Dec");
    expect(pausedNoteText(cap)).toBe("00:00 UTC · monthly spend cap reached");
    expect(pausedText({ kind: "own_limit", at: 0, message: "m" })).toBe("until access returns");
    expect(pausedNoteText({ kind: "own_limit", at: 0, message: "m" })).toBe(
      "your own spend limit reached",
    );
  });
});

describe("the Usage panel's reset and other providers (ADR-0056)", () => {
  test("say the day the cap resets as UTC counts it, and why the others show no account", () => {
    expect(capResetText(Date.parse("2026-12-01T00:00:00Z"))).toBe("1 Dec");
    expect(otherAccountsText(["openai-compatible", "gemini"])).toBe(
      "The endpoint: counted as free · Gemini: its API key gives no account data",
    );
  });
});

describe("the Usage panel's month card (ADR-0056)", () => {
  const now = new Date(2026, 10, 25, 9, 30).getTime();
  const read = {
    month: "2026-11",
    spent: 123.456,
    byModel: [
      { model: "claude-opus-5-5", spent: 100 },
      { model: null, spent: 23.456 },
    ],
    refreshedAt: new Date(2026, 10, 25, 8, 57).toISOString(),
    at: new Date(2026, 10, 25, 9, 29, 5).getTime(),
  };
  const nameOf = (model: string) => (model === "claude-opus-5-5" ? "Claude Opus 5.5" : model);

  test("says Anthropic's figure to the cent, and how fresh it is", () => {
    const state = { keyed: true, read };
    expect(monthSpentText(state)).toBe("$123.46");
    expect(monthNoteText(state, now)).toBe("complete to today 08:57");
    expect(monthTitle(state, nameOf)).toStartWith(
      "Anthropic's own figure for Nov 2026, after discounts and before credits, read at 09:29:05:\nClaude Opus 5.5: $100.00\nno model: $23.46\nIts data is complete to ",
    );
  });

  test("says that no key is set, or that it is being read", () => {
    expect(monthSpentText({ keyed: false })).toBe("—");
    expect(monthNoteText({ keyed: false }, now)).toBe("set an Admin key in Settings");
    expect(monthTitle({ keyed: false }, nameOf)).toContain("Only an organization can make one");
    expect(monthSpentText({ keyed: true, asking: 4 })).toBe("reading…");
    expect(monthNoteText({ keyed: true, asking: 4 }, now)).toBe("");
  });

  test("says why the newest read failed, keeping the figure before it", () => {
    const failed = { message: "Anthropic API error 404: Not found", at: read.at };
    expect(monthSpentText({ keyed: true, asking: 7, failed })).toBe("—");
    expect(monthSpentText({ keyed: true, read, failed })).toBe("$123.46");
    expect(monthNoteText({ keyed: true, read, failed }, now)).toBe(
      "not read: Anthropic API error 404: Not found",
    );
    expect(monthTitle({ keyed: true, read, failed }, nameOf)).toEndWith(
      "The newest read, at 09:29:05, failed: Anthropic API error 404: Not found",
    );
  });
});
