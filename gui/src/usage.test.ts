import { describe, expect, test } from "bun:test";
import type { EventBody, EventId } from "../../src/core/agent-event.ts";
import { createEventLog } from "../../src/core/event-log.ts";
import { historyOf } from "../../src/core/history.ts";
import { applyModelsEvent, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE } from "../../src/core/totals.ts";
import { rowsOf } from "./conversations.ts";
import { applySideWorkEvent, NO_SIDE_WORK, sessionUsageOf, usageRowsOf } from "./usage.ts";

const CALL: EventBody = {
  kind: "model_call_started",
  provider: "anthropic",
  model: "claude-opus-5-5",
  maxTokens: 1,
  settings: {},
  reasoning: "while_unchanged",
};

/**
 * Two agents: one answered by a model its list gives a limit, which made one
 * counted request, had a result rationed and a summary accepted; one answered
 * by a model the list does not hold, which made a request never counted.
 */
function session() {
  const log = createEventLog(() => 0);
  const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
  add({
    kind: "models_listed",
    provider: "anthropic",
    models: [{ id: "claude-opus-5-5", inputLimit: 1_000_000 }],
  });
  const one = add({
    kind: "conversation_started",
    provider: "anthropic",
    model: "claude-opus-5-5",
  });
  const two = add({ kind: "conversation_started", provider: "local", model: "qwen" });
  const prompt = add({ kind: "prompt_submitted", text: "Rename it", source: "client" }, one);
  const call = add(CALL, prompt);
  add(
    {
      kind: "reply",
      event: {
        type: "message_start",
        id: "x",
        model: "m",
        usage: { inputTokens: 12, cacheReadTokens: 30_000, cacheWriteTokens: 400 },
      },
    },
    call,
  );
  const ration = add({ kind: "ration_started", item: 9, provider: "p", model: "m" }, prompt);
  add(
    {
      kind: "ration_finished",
      item: 9,
      text: "gist",
      applied: true,
      usage: { inputTokens: 1600, outputTokens: 40 },
    },
    ration,
  );
  add({ kind: "context_item_edited", item: 9, text: "gist", ration }, one);
  add({ kind: "summary_accepted", proposal: 5, text: "So far" }, one);
  add(CALL, add({ kind: "prompt_submitted", text: "Hi", source: "client" }, two));

  const events = log.since();
  return {
    one,
    two,
    totals: events.reduce(applyTotalsEvent, EMPTY_TOTALS_STATE),
    lists: events.reduce(applyModelsEvent, NO_MODEL_LISTS),
    work: events.reduce(applySideWorkEvent, NO_SIDE_WORK),
    agents: rowsOf(historyOf(events)),
  };
}

describe("usageRowsOf", () => {
  test("gives each agent its newest request's input against its model's listed limit, and its counts", () => {
    const { one, two, totals, lists, work, agents } = session();
    const [first, second] = usageRowsOf(agents, totals, lists, work);

    expect(first).toMatchObject({
      agent: { id: one },
      held: 30_412,
      limit: 1_000_000,
      rationed: 1,
      summarized: 1,
      totals: { requests: 2, sent: 1612, read: 30_000, written: 400, generated: 40 },
      side: { requests: 1, sent: 1600, generated: 40 },
    });
    // A model its list does not hold has no limit; a request never counted holds nothing yet.
    expect(second).toMatchObject({ agent: { id: two }, held: undefined, limit: undefined });
    expect(second?.totals).toMatchObject({ requests: 1, uncounted: 1 });
  });

  test("sums the session in its last row", () => {
    const { totals, work } = session();
    expect(sessionUsageOf(totals, work)).toMatchObject({
      totals: { requests: 3, uncounted: 1 },
      side: { requests: 1 },
      rationed: 1,
      summarized: 1,
    });
  });
});

describe("usageRowsOf, with relief (ADR-0044)", () => {
  test("counts a relief's summary with the summaries, and its call's cost in their column", () => {
    const log = createEventLog(() => 0);
    const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
    const one = add({
      kind: "conversation_started",
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    const prompt = add({ kind: "prompt_submitted", text: "Rename it", source: "client" }, one);
    const relief = add(
      {
        kind: "relief_started",
        conversation: one,
        reason: "ceiling",
        shape: "round",
        held: 5000,
        window: 8448,
        ceiling: 4224,
        through: prompt,
        provider: "anthropic",
        model: "claude-opus-5-5",
        prompt: "relief",
        text: "Summarize.",
      },
      prompt,
    );
    add(
      { kind: "relief_applied", text: "s", usage: { cacheReadTokens: 900, outputTokens: 30 } },
      relief,
    );
    const events = log.since();
    const [row] = usageRowsOf(
      rowsOf(historyOf(events)),
      events.reduce(applyTotalsEvent, EMPTY_TOTALS_STATE),
      events.reduce(applyModelsEvent, NO_MODEL_LISTS),
      events.reduce(applySideWorkEvent, NO_SIDE_WORK),
    );

    expect(row).toMatchObject({
      relieved: 1,
      summarized: 0,
      side: { requests: 1, read: 900, generated: 30 },
    });
  });
});
