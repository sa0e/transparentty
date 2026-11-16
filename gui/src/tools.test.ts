import { describe, expect, test } from "bun:test";
import type { AgentEvent, ToolListing } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import { DONE_UTC, numbered, toolRound, toolRoundBodies } from "../../test/fixtures/tool-round.ts";

/** Where the file tools work, as `tools_available` records it. */
const WHERE = {
  folder: "/work",
  resultChars: 30_000,
  searchSeconds: 10,
  commandSeconds: 120,
  withheldFromCommands: [],
  secretsMasked: [],
};

import {
  applyRunStartEvent,
  applyToolsEvent,
  fieldsOf,
  NO_TOOLS,
  sizeOfTool,
  useOf,
} from "./tools.ts";

const CLOCK: ToolListing = {
  name: "clock",
  description: "The time.",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: { zone: { type: "string", description: "An IANA time zone" } },
    additionalProperties: false,
  },
};

describe("applyToolsEvent", () => {
  test("takes the tools the newest tools_available lists, and leaves them for any other event", () => {
    const listed: AgentEvent = {
      id: 1,
      time: 0,
      kind: "tools_available",
      tools: [CLOCK],
      ...WHERE,
    };
    const other: AgentEvent = { id: 2, time: 0, kind: "conversation_started" };

    const tools = applyToolsEvent(NO_TOOLS, listed);

    expect(tools).toEqual([CLOCK]);
    expect(applyToolsEvent(tools, other)).toBe(tools);
  });
});

describe("sizeOfTool", () => {
  test("is the characters of its name, description and schema, without whether it only reads", () => {
    const { name, description, inputSchema } = CLOCK;
    expect(sizeOfTool(CLOCK)).toBe(JSON.stringify({ name, description, inputSchema }).length);
  });
});

describe("fieldsOf", () => {
  test("reads each field: its kind, whether it is required, its limits and its description", () => {
    expect(
      fieldsOf({
        type: "object",
        properties: {
          seconds: { type: "integer", minimum: 1, maximum: 60, description: "How long" },
          zone: { type: "string" },
          show: { type: "string", enum: ["lines", "files"] },
          globs: { type: "array", items: { type: "string" } },
        },
        required: ["seconds"],
      }),
    ).toEqual([
      {
        name: "seconds",
        type: "integer",
        required: true,
        description: "How long",
        minimum: 1,
        maximum: 60,
      },
      { name: "zone", type: "string", required: false },
      { name: "show", type: "string", required: false, words: ["lines", "files"] },
      { name: "globs", type: "array", required: false, items: "string" },
    ]);
  });

  test("gives no fields for an object without properties, and none it can read for anything else", () => {
    expect(fieldsOf({ type: "object", properties: {} })).toEqual([]);
    expect(fieldsOf({ type: "string" })).toBeUndefined();
    expect(fieldsOf({ type: "object", properties: { a: { anyOf: [] } } })).toBeUndefined();
  });
});

describe("useOf", () => {
  test("counts each tool's calls by how they ended, and keeps the newest result", () => {
    const use = useOf(historyOf(toolRound([], [DONE_UTC, { kind: "cancelled" }])));

    expect(use.get("clock")).toEqual({
      calls: 2,
      running: 0,
      ended: { done: 1, failed: 0, cancelled: 1, not_run: 0, denied: 0 },
      last: { ended: "cancelled", text: "The run was stopped before it finished." },
    });
  });

  test("counts a run with no result yet as running, and a call that was skipped as not run", () => {
    const running = useOf(historyOf(toolRound().slice(0, 13)));
    expect(running.get("clock")).toMatchObject({ calls: 1, running: 1 });

    const skipped = useOf(
      historyOf(
        numbered([
          ...toolRoundBodies().slice(0, 12),
          {
            kind: "tool_run_skipped",
            item: 5,
            name: "clock",
            reason: "stopped",
            rounds: 1,
            parent: 3,
          },
        ]),
      ),
    );
    expect(skipped.get("clock")).toMatchObject({ calls: 1, ended: { not_run: 1 } });
  });

  test("has nothing for a tool that was never called", () => {
    expect(useOf(historyOf([])).size).toBe(0);
  });

  test("counts only this run's calls, in a session opened again", () => {
    const earlier = toolRound([], [DONE_UTC, DONE_UTC]);
    const restart: AgentEvent = {
      kind: "tools_available",
      tools: [CLOCK],
      ...WHERE,
      id: earlier.length + 1,
      time: 0,
    };
    const events = [...earlier, restart];
    const since = events.reduce(applyRunStartEvent, 0);

    expect(since).toBe(restart.id);
    expect(useOf(historyOf(events), since).get("clock")).toBeUndefined();
    expect(useOf(historyOf(events)).get("clock")).toMatchObject({ calls: 2 });
  });
});
