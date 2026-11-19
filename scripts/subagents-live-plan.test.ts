import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, EventId } from "../src/core/agent-event.ts";
import { checksOf, dollarsOf, FILES, PROFILE, PROMPT, summaryOf } from "./subagents-live-plan.ts";

/** A log built in order: each body gets the next id, and a time 10 ms after the one before. */
function logOf() {
  const events: AgentEvent[] = [];
  const add = (body: EventBody, parent?: EventId): EventId => {
    const id = events.length + 1;
    events.push({
      ...body,
      id,
      time: 1000 + id * 10,
      ...(parent === undefined ? {} : { parent }),
    } as AgentEvent);
    return id;
  };
  /** A model call for a prompt, whose reply holds the blocks given: a call, by its tool and input, or text. */
  const reply = (
    prompt: EventId,
    blocks: ReadonlyArray<
      { readonly tool: string; readonly input: string } | { readonly text: string }
    >,
    usage: Record<string, number> = { inputTokens: 10, outputTokens: 20 },
  ) => {
    const call = add(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "never",
      },
      prompt,
    );
    add(
      { kind: "reply", event: { type: "message_start", id: "msg", model: "m", usage: {} } },
      call,
    );
    const items = blocks.map((block, index) => {
      const item =
        "tool" in block
          ? add(
              {
                kind: "reply",
                event: {
                  type: "block_start",
                  index,
                  block: { type: "tool_call", callId: `c${index}`, name: block.tool, input: "" },
                },
              },
              call,
            )
          : add(
              {
                kind: "reply",
                event: { type: "block_start", index, block: { type: "text", text: "" } },
              },
              call,
            );
      const delta =
        "tool" in block
          ? ({ type: "tool_input_delta", index, text: block.input } as const)
          : ({ type: "text_delta", index, text: block.text } as const);
      add({ kind: "reply", event: delta }, call);
      add({ kind: "reply", event: { type: "block_stop", index } }, call);
      return item;
    });
    add({ kind: "reply", event: { type: "message_end" } }, call);
    const asks = blocks.some((block) => "tool" in block);
    add(
      {
        kind: "reply_completed",
        stop: asks ? "tool" : "end",
        stopReason: asks ? "tool_use" : "end_turn",
        model: "m",
        usage,
      },
      call,
    );
    return { call, items };
  };
  const ran = (call: EventId, item: EventId, name: string) => {
    const run = add({ kind: "tool_run_started", item, name }, call);
    add({ kind: "tool_run_finished", outcome: { kind: "done", text: "ok" } }, run);
    return run;
  };
  return { events, add, reply, ran };
}

/** A run that went as hoped; `subagents` how many the boss started, `again` whether it spoke to the first again. */
function run({ subagents = 2, again = true } = {}) {
  const { events, add, reply, ran } = logOf();
  const boss = add({
    kind: "conversation_started",
    provider: "anthropic",
    model: "claude-opus-5-5",
  });
  const prompt = add({ kind: "prompt_submitted", text: PROMPT, source: "command_line" }, boss);
  const tasks = ["notes-a.txt and notes-b.txt", "notes-c.txt"].slice(0, subagents);
  const first = reply(
    prompt,
    tasks.map((files) => ({
      tool: "delegate",
      input: JSON.stringify({ task: `Read ${files}`, profile: "local" }),
    })),
    { inputTokens: 4, outputTokens: 300, cacheWriteTokens: 3300 },
  );
  // Each subagent starts under its run, and both have asked for read_file before either reports.
  const started = first.items.map((item) => {
    const run = add({ kind: "tool_run_started", item, name: "delegate" }, first.call);
    const id = add(
      { kind: "conversation_started", provider: "openai-compatible", model: "qwen", boss },
      run,
    );
    const task = add({ kind: "prompt_submitted", text: "Read", source: "agent", run }, id);
    return {
      run,
      id,
      task,
      read: reply(task, [{ tool: "read_file", input: '{"path":"notes-a.txt"}' }]),
    };
  });
  for (const [at, { run, task, read }] of started.entries()) {
    ran(read.call, read.items[0] ?? 0, "read_file");
    reply(task, [{ text: at === 0 ? "417 and 92." : "1388." }]);
    add({ kind: "tool_run_finished", outcome: { kind: "done", text: "ok" } }, run);
  }
  if (again && started[0] !== undefined) {
    const next = reply(
      prompt,
      [{ tool: "message_subagent", input: '{"subagent":2,"text":"Which is larger?"}' }],
      {
        inputTokens: 2,
        outputTokens: 100,
        cacheReadTokens: 3300,
      },
    );
    const message = ran(next.call, next.items[0] ?? 0, "message_subagent");
    const asked = add(
      { kind: "prompt_submitted", text: "Which is larger?", source: "agent", run: message },
      started[0].id,
    );
    reply(asked, [{ text: "417 is larger." }]);
  }
  reply(
    prompt,
    [{ text: "The numbers are 417, 92 and 1388; 417 is the larger of the first two." }],
    {
      inputTokens: 2,
      outputTokens: 50,
      cacheReadTokens: 3300,
    },
  );
  return events;
}

describe("the scratch folder", () => {
  test("holds three files with their numbers first, and a profile on the local endpoint", () => {
    expect(Object.values(FILES).map((text) => text.split("\n")[0])).toEqual(["417", "92", "1388"]);
    expect(PROFILE.provider).toBe("openai-compatible");
    expect(PROMPT).toContain("message_subagent");
  });
});

describe("summaryOf", () => {
  test("sums up each agent: who answers it, its boss, prompts, requests, tokens, calls and last reply", () => {
    const [boss, first, second] = summaryOf(run());

    expect(boss).toMatchObject({
      provider: "anthropic",
      prompts: 1,
      requests: 3,
      failed: 0,
      tokens: { input: 8, output: 450, read: 6600, written: 3300 },
      reply: "The numbers are 417, 92 and 1388; 417 is the larger of the first two.",
    });
    expect(boss?.calls.map(({ name, ended }) => [name, ended])).toEqual([
      ["delegate", "done"],
      ["delegate", "done"],
      ["message_subagent", "done"],
    ]);
    expect(first).toMatchObject({
      provider: "openai-compatible",
      boss: boss?.id,
      prompts: 2,
      requests: 3,
      reply: "417 is larger.",
    });
    expect(second?.calls).toEqual([
      { name: "read_file", input: '{"path":"notes-a.txt"}', ended: "done" },
    ]);
  });
});

describe("checksOf", () => {
  test("holds every hope for a run that went as hoped", () => {
    expect(checksOf(summaryOf(run())).filter(({ held }) => !held)).toEqual([]);
  });

  test("reads the profile from a call's whole input, however long its task", () => {
    const events = run();
    const long = events.map((event) =>
      event.kind === "reply" &&
      event.event.type === "tool_input_delta" &&
      event.event.text.includes('"profile"')
        ? {
            ...event,
            event: {
              ...event.event,
              text: JSON.stringify({ task: "x".repeat(300), profile: "local" }),
            },
          }
        : event,
    );
    expect(checksOf(summaryOf(long))[0]).toEqual({
      expects: "the boss called delegate twice, naming the profile local",
      held: true,
    });
  });

  test("marks what a run with one subagent and no second word did not do", () => {
    const missed = checksOf(summaryOf(run({ subagents: 1, again: false }))).filter(
      ({ held }) => !held,
    );
    expect(missed.map(({ expects }) => expects)).toEqual([
      "the boss called delegate twice, naming the profile local",
      "it spoke to a subagent again with message_subagent, and had its reply",
      "both subagents ran on the local endpoint",
      "the two subagents worked at the same time",
      "the subagent spoken to again answered 417",
    ]);
  });
});

describe("dollarsOf", () => {
  test("counts the agents on Anthropic at Opus 5.5's prices, and the local endpoint as free", () => {
    // 8 in at $4, 6,600 read at $0.20, 3,300 written at $5, 450 out at $20, per million.
    expect(dollarsOf(summaryOf(run()))).toBeCloseTo(
      (8 * 4 + 6600 * 0.2 + 3300 * 5 + 450 * 20) / 1_000_000,
      10,
    );
  });
});
