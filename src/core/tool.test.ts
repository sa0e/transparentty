import { describe, expect, test } from "bun:test";
import { listingOf, runToolCall, type Tool, type ToolResult } from "./tool.ts";

/** A tool whose check passes anything but `"bad"`, and whose run does what it is given. */
function fakeTool(
  name: string,
  run: (input: unknown, signal: AbortSignal) => Promise<ToolResult>,
  readOnly = true,
): Tool {
  return {
    name,
    description: `The ${name} tool`,
    inputSchema: { type: "object" },
    check: (input) =>
      input === "bad"
        ? { ok: false, problems: ['"x" is missing', '"y" is not a field of this input'] }
        : { ok: true, value: input },
    readOnly,
    run,
  };
}

const echo = fakeTool("echo", async (input) => ({ text: JSON.stringify(input), failed: false }));
const going = new AbortController().signal;

function stopped(): AbortSignal {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
}

describe("listingOf", () => {
  test("lists each tool as a request offers it, and whether it only reads", () => {
    const writer = fakeTool("write", echo.run, false);

    expect(listingOf([echo, writer])).toEqual([
      {
        name: "echo",
        description: "The echo tool",
        inputSchema: { type: "object" },
        readOnly: true,
      },
      {
        name: "write",
        description: "The write tool",
        inputSchema: { type: "object" },
        readOnly: false,
      },
    ]);
  });
});

describe("runToolCall", () => {
  test("runs the tool on the input and gives its text", async () => {
    const outcome = await runToolCall(
      [echo],
      { name: "echo", parsed: { ok: true, value: { a: 1 } } },
      going,
    );
    expect(outcome).toEqual({ kind: "done", text: '{"a":1}' });
  });

  test("runs the tool on the value its check gave, with the turn's signal", async () => {
    const seen: unknown[] = [];
    const tool: Tool = {
      ...fakeTool("trim", async (input, signal) => {
        seen.push(input, signal);
        return { text: "", failed: false };
      }),
      check: () => ({ ok: true, value: "as checked" }),
    };
    await runToolCall([tool], { name: "trim", parsed: { ok: true, value: "as sent" } }, going);
    expect(seen).toEqual(["as checked", going]);
  });

  test("names the tools there are when the model asks for one that is not", async () => {
    const outcome = await runToolCall(
      [echo, fakeTool("clock", echo.run)],
      { name: "clocks", parsed: { ok: true, value: {} } },
      going,
    );
    expect(outcome).toEqual({
      kind: "failed",
      reason: "no_such_tool",
      text: 'There is no tool named "clocks". The tools are: echo, clock.',
    });
    expect(
      await runToolCall([], { name: "echo", parsed: { ok: true, value: {} } }, going),
    ).toMatchObject({
      text: 'There is no tool named "echo". No tools are offered.',
    });
  });

  test("does not run a call whose input is not JSON", async () => {
    let ran = false;
    const tool = fakeTool("echo", async () => {
      ran = true;
      return { text: "", failed: false };
    });
    const outcome = await runToolCall(
      [tool],
      { name: "echo", parsed: { ok: false, problem: "The input is not JSON." } },
      going,
    );
    expect(outcome).toEqual({
      kind: "failed",
      reason: "not_json",
      text: 'The input of "echo" is not JSON.',
    });
    expect(ran).toBe(false);
  });

  test("runs no tool that is not read-only, since nothing can ask the user yet", async () => {
    let ran = false;
    const writer = fakeTool(
      "write",
      async () => {
        ran = true;
        return { text: "", failed: false };
      },
      false,
    );
    const outcome = await runToolCall(
      [writer],
      { name: "write", parsed: { ok: true, value: {} } },
      going,
    );
    expect(outcome).toMatchObject({ kind: "failed", reason: "not_read_only" });
    expect(ran).toBe(false);
  });

  test("lists every problem the check found, one to a line", async () => {
    const outcome = await runToolCall(
      [echo],
      { name: "echo", parsed: { ok: true, value: "bad" } },
      going,
    );
    expect(outcome).toEqual({
      kind: "failed",
      reason: "input_refused",
      text: 'The input of "echo" does not fit its schema:\n- "x" is missing\n- "y" is not a field of this input',
    });
  });

  test("passes on a failure the tool reports itself", async () => {
    const tool = fakeTool("clock", async () => ({ text: "No such zone.", failed: true }));
    const outcome = await runToolCall(
      [tool],
      { name: "clock", parsed: { ok: true, value: {} } },
      going,
    );
    expect(outcome).toEqual({ kind: "failed", reason: "tool_failed", text: "No such zone." });
  });

  test("turns a throw into a failure the model reads, never a throw of its own", async () => {
    const thrower = fakeTool("boom", async () => {
      throw new RangeError("out of range");
    });
    const outcome = await runToolCall(
      [thrower],
      { name: "boom", parsed: { ok: true, value: {} } },
      going,
    );
    expect(outcome).toEqual({
      kind: "failed",
      reason: "tool_threw",
      text: '"boom" failed: RangeError: out of range',
    });

    const odd = fakeTool("odd", () => Promise.reject("not an error"));
    expect(
      await runToolCall([odd], { name: "odd", parsed: { ok: true, value: {} } }, going),
    ).toMatchObject({
      text: '"odd" failed: not an error',
    });
  });

  test("is cancelled when the run throws because the turn was stopped", async () => {
    const controller = new AbortController();
    const waiting = fakeTool("timer", (_input, signal) => {
      controller.abort();
      return Promise.reject(signal.reason);
    });
    const outcome = await runToolCall(
      [waiting],
      { name: "timer", parsed: { ok: true, value: {} } },
      controller.signal,
    );
    expect(outcome).toEqual({ kind: "cancelled" });
  });

  test("does not start a run once the turn is stopped", async () => {
    let ran = false;
    const tool = fakeTool("echo", async () => {
      ran = true;
      return { text: "", failed: false };
    });
    expect(
      await runToolCall([tool], { name: "echo", parsed: { ok: true, value: {} } }, stopped()),
    ).toEqual({
      kind: "cancelled",
    });
    expect(ran).toBe(false);
  });

  test("keeps the result of a run that finished although the stop came meanwhile", async () => {
    const controller = new AbortController();
    const tool = fakeTool("echo", async () => {
      controller.abort();
      return { text: "finished", failed: false };
    });
    const outcome = await runToolCall(
      [tool],
      { name: "echo", parsed: { ok: true, value: {} } },
      controller.signal,
    );
    expect(outcome).toEqual({ kind: "done", text: "finished" });
  });
});
