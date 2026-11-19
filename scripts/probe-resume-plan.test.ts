import { describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelBlock } from "../src/core/provider.ts";
import { offersOf } from "../src/core/tool.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import { PROMPTS, requestOf } from "./probe-edits-plan.ts";
import { BINDING_BETA } from "./probe-plan.ts";
import {
  differing,
  OTHER_COMMAND_SECONDS,
  otherSeconds,
  probesOf,
  resumeVerdictOf,
  toolsOf,
} from "./probe-resume-plan.ts";

const FIRST: readonly ModelBlock[] = [
  { type: "thinking", text: "17 times 23.", providerMetadata: { signature: "sig" } },
  { type: "text", text: "No: 391 is 17 times 23." },
];

/** The program's own tools, as it offers them with a command time limit of `seconds`. */
async function offers(seconds: number) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-probe-")));
  try {
    const folder = await openFolder(base);
    const tools = createTools({
      now: () => new Date(0),
      wait: () => Promise.resolve(),
      folder,
      resultChars: 30_000,
      searchSeconds: 10,
      commands: { env: {}, seconds, maxSeconds: 600 },
    });
    return offersOf(tools.filter(({ memory }) => memory !== true));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

describe("probesOf", () => {
  const probes = probesOf(FIRST);

  test("asks four things of one reply that reasons, each with the reasoning kept and one more prompt", () => {
    expect(probes.map(({ id, tools, check }) => [id, tools, check])).toEqual([
      ["R1", "same", "drop_block"],
      ["R2", "reordered", "drop_block"],
      ["R3", "changed", "drop_block"],
      ["R4", "changed", "unset"],
    ]);
    for (const { messages } of probes) {
      expect(messages.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
      expect(messages[1]?.blocks).toEqual(FIRST);
      expect(messages[2]?.blocks).toEqual([{ type: "text", text: PROMPTS.last }]);
    }
  });

  test("predicts nothing dropped for the same tools in any order, the reasoning dropped for changed ones, and a refusal without the list", () => {
    expect(probes.map(({ expects }) => expects)).toEqual([
      { dropped: [] },
      { dropped: [] },
      { dropped: ["messages.1.content.0"] },
      { dropped: [], refused: true },
    ]);
  });
});

describe("the tools a probe offers", () => {
  test("differ in run_command alone when only the time limit changes, which its description holds", async () => {
    const usual = await offers(120);
    const changed = await offers(OTHER_COMMAND_SECONDS);

    expect(usual).toHaveLength(12);
    expect(differing(usual, changed)).toEqual(["run_command"]);
    expect(changed.find(({ name }) => name === "run_command")?.description).toContain("300");
    expect(toolsOf("same", usual, changed)).toBe(usual);
    expect(toolsOf("reordered", usual, changed).map(({ name }) => name)).toEqual(
      usual.map(({ name }) => name).reverse(),
    );
    expect(toolsOf("changed", usual, changed)).toBe(changed);
    expect([otherSeconds(120), otherSeconds(300)]).toEqual([300, 240]);
  });

  test("go into each request as the program would send them, the list asked for only where the probe asks", async () => {
    const usual = await offers(120);
    const changed = await offers(OTHER_COMMAND_SECONDS);
    const [, reordered, , refusedOne] = probesOf(FIRST);
    if (reordered === undefined || refusedOne === undefined) throw new Error("four probes");

    const asked = requestOf(reordered, "claude-opus-5-5", toolsOf("reordered", usual, changed));
    expect(asked.headers).toEqual({ "anthropic-beta": BINDING_BETA });
    expect(asked.body.thinking.block_binding).toEqual({ prefix_mismatch_behavior: "drop_block" });
    expect(asked.body.tools?.map(({ name }) => name)).toEqual(
      usual.map(({ name }) => name).reverse(),
    );
    expect(asked.body.messages[1]?.content).toContainEqual({
      type: "thinking",
      thinking: "17 times 23.",
      signature: "sig",
    });

    const plain = requestOf(refusedOne, "claude-opus-5-5", toolsOf("changed", usual, changed));
    expect(plain.headers).toEqual({});
    expect(plain.body.thinking).toEqual({ type: "adaptive", display: "summarized" });
  });
});

describe("resumeVerdictOf", () => {
  const [, , changed, refusedOne] = probesOf(FIRST);
  if (changed === undefined || refusedOne === undefined) throw new Error("four probes");

  test("takes a 400 as predicted where a refusal is, and an acceptance there as a difference", () => {
    expect(
      resumeVerdictOf(refusedOne, {
        status: 400,
        error: { type: "invalid_request_error", message: "Invalid signature" },
      }),
    ).toEqual({
      asPredicted: true,
      said: "refused, 400 invalid_request_error: Invalid signature",
    });
    expect(resumeVerdictOf(refusedOne, { status: 200, stopReason: "end_turn" })).toEqual({
      asPredicted: false,
      said: "accepted; the rule predicted a refusal",
    });
  });

  test("reads a list of what was dropped as C3's probes do", () => {
    const listed = {
      status: 200,
      transformations: {
        in: "message_start.message",
        entries: [
          {
            type: "thinking_dropped",
            path: "messages.1.content.0",
            reason: "prefix_binding_mismatch",
          },
        ],
      },
    };
    expect(resumeVerdictOf(changed, listed).asPredicted).toBe(true);
    expect(
      resumeVerdictOf(changed, { status: 200, transformations: { in: "x", entries: [] } }),
    ).toMatchObject({ asPredicted: false });
  });
});
