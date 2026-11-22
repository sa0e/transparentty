/**
 * The contract every provider adapter keeps, checked the same way for each
 * through the `Provider` port, with the adapter's own recording (ADR-0022,
 * item 10). It gathers what earlier decisions asked of an adapter: report
 * every exchange and let no credential reach the observer (ADR-0005), say
 * what may be tried again (ADR-0016), and have a request reader that shows
 * everything that was sent (ADR-0012).
 *
 * An adapter is checked when it has a row in `ADAPTERS`; a new one adds a row.
 */

import { describe, expect, test } from "bun:test";
import {
  bodyOf,
  collect,
  fakeFetch,
  inPieces,
  jsonResponse,
  names,
  type Report,
  recording,
  recordingObserver,
  rejection,
  streamResponse,
} from "../../test/fixtures/wire.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../core/accumulator.ts";
import type { ContextItem, RequestReader } from "../core/context.ts";
import { ApiError, NetworkError } from "../core/errors.ts";
import type { ModelBlock, ModelMessage, ModelRequest, Provider } from "../core/provider.ts";
import { redactHeaders, type WireRequest } from "../core/wire-observer.ts";
import { outlineMessagesRequest } from "./anthropic/outline.ts";
import { AnthropicSdkProvider } from "./anthropic/provider.ts";
import { GeminiClient } from "./gemini/client.ts";
import { outlineInteractionsRequest } from "./gemini/outline.ts";
import { GeminiProvider } from "./gemini/provider.ts";
import { OpenAiCompatibleClient } from "./openai-compatible/client.ts";
import { outlineChatRequest } from "./openai-compatible/outline.ts";
import { OpenAiCompatibleProvider } from "./openai-compatible/provider.ts";
import type { FetchLike } from "./sse-stream.ts";

type Adapter = {
  readonly name: string;
  /** The adapter as `main.ts` builds it, talking through `fetch` and holding `key` as its credential. */
  readonly build: (fetch: FetchLike, key: string) => Provider;
  /** A recorded reply, under `test/fixtures/`. */
  readonly recording: string;
  /** A recorded reply that asks for the clock twice, for Oslo and for Tokyo (Milestone 5's probe). */
  readonly toolRecording: string;
  /** The reader `main.ts` gives the wire recorder for this adapter. */
  readonly reader: RequestReader;
  /** The fields of its request body that hold items; every other field is a setting. */
  readonly itemFields: readonly string[];
  /** What its provider needs back with a thinking block, carried as the harness carries it. */
  readonly reasoningMetadata?: unknown;
  /** Who its provider is told a tool's result comes from. */
  readonly resultRole: string;
  /** Whether it sends the system prompt's parts as one text, a blank line apart, or as one item each (ADR-0030). */
  readonly joinsSystem: boolean;
};

const ADAPTERS: readonly Adapter[] = [
  {
    // Anthropic through the official SDK, its only client since ADR-0041.
    name: "anthropic",
    build: (fetch, key) =>
      new AnthropicSdkProvider({ apiKey: key, fetch }, { thinking: "summarized" }),
    recording: "anthropic/stream-thinking-summarized.sse",
    toolRecording: "anthropic/stream-tool-calls-two-cities.sse",
    reader: outlineMessagesRequest,
    itemFields: ["tools", "system", "messages"],
    reasoningMetadata: { signature: "c2lnbmVkIGJ5IHRoZSBwcm92aWRlcg==" },
    resultRole: "user",
    joinsSystem: false,
  },
  {
    name: "openai-compatible",
    build: (fetch, key) =>
      new OpenAiCompatibleProvider(
        new OpenAiCompatibleClient({
          baseUrl: "http://192.0.2.1:8080/v1",
          apiKey: key,
          userAgent: "transparentty/test",
          fetch,
        }),
      ),
    recording: "openai-compatible/stream-reasoning.sse",
    toolRecording: "openai-compatible/stream-tool-calls-two-cities.sse",
    reader: outlineChatRequest,
    itemFields: ["tools", "messages"],
    resultRole: "tool",
    joinsSystem: true,
  },
  {
    name: "gemini",
    build: (fetch, key) =>
      new GeminiProvider(new GeminiClient({ apiKey: key, userAgent: "transparentty/test", fetch })),
    recording: "gemini/interactions-tool-call.sse",
    // Written by hand in the recording's shape: the probe asked for one call.
    toolRecording: "gemini/interactions-tool-calls-two-cities.sse",
    reader: outlineInteractionsRequest,
    itemFields: ["tools", "system_instruction", "input"],
    reasoningMetadata: { signature: "c2lnbmVkIGJ5IGdvb2dsZQ==" },
    resultRole: "tool",
    joinsSystem: true,
  },
];

/** The headers Bun's `fetch` adds beneath a request with a body when they are not set (ADR-0042). */
const RUNTIME_ADDS = [
  "host",
  "connection",
  "user-agent",
  "accept",
  "accept-encoding",
  "content-length",
];

/** A credential no adapter would make up, so finding its text anywhere means it leaked. */
const KEY = "contract-key-3b9d6f2a71c4e058";

const RULES = ["while_unchanged", "always", "never"];
const STOPS = ["end", "length", "refused", "tool", "other"];

const user = (text: string): ModelMessage => ({ role: "user", blocks: [{ type: "text", text }] });

const PROMPT: ModelRequest = { model: "a-model", maxTokens: 1000, messages: [user("Say hi.")] };

/** Requests as the harness builds them, each with what its reader must give back. */
function requestsFor(adapter: Adapter): Array<[string, ModelRequest]> {
  const thinking: ModelBlock = {
    type: "thinking",
    text: "They want it short.",
    ...(adapter.reasoningMetadata === undefined
      ? {}
      : { providerMetadata: adapter.reasoningMetadata }),
  };
  const answer = (...blocks: ModelBlock[]): ModelMessage => ({ role: "assistant", blocks });
  return [
    ["one prompt", PROMPT],
    [
      "a system prompt and three turns",
      {
        ...PROMPT,
        system: ["Be brief.", "Answer in English."],
        messages: [
          user("What is a monad?"),
          answer({ type: "text", text: "A wrapper." }),
          user("Shorter."),
        ],
      },
    ],
    [
      "reasoning sent back",
      {
        ...PROMPT,
        messages: [
          user("What is a monad?"),
          answer(thinking, { type: "text", text: "A wrapper." }),
          user("Shorter."),
        ],
      },
    ],
    [
      "tools offered, a call and its results",
      {
        ...PROMPT,
        tools: [{ name: "clock", description: "The time.", inputSchema: { type: "object" } }],
        messages: [
          user("Time?"),
          answer(
            { type: "text", text: "Let me look." },
            { type: "tool_call", callId: "call_1", name: "clock", input: '{"zone": "UTC"}' },
          ),
          {
            role: "tool",
            blocks: [
              { type: "tool_result", callId: "call_1", text: "14:05", failed: false },
              { type: "tool_result", callId: "call_1", text: "No.", failed: true },
            ],
          },
        ],
      },
    ],
  ];
}

/**
 * The items a request means, in the order a provider reads them: the tools
 * offered, the system prompt, then each block. A tool is compared by its name
 * and a call by its input's JSON, since each provider writes both its own way.
 */
function meant(
  request: ModelRequest,
  adapter: Adapter,
): Array<Pick<ContextItem, "role" | "kind" | "text">> {
  return [
    ...(request.tools ?? []).map(({ name }) => ({ role: "", kind: "tool" as const, text: name })),
    ...(request.system === undefined
      ? []
      : (adapter.joinsSystem ? [request.system.join("\n\n")] : request.system).map((text) => ({
          role: "system",
          kind: "text" as const,
          text,
        }))),
    ...request.messages.flatMap((message) =>
      message.blocks.map((block) => {
        switch (block.type) {
          case "tool_call":
            return { role: message.role, kind: block.type, text: comparable(block.input) };
          case "tool_result":
            return { role: adapter.resultRole, kind: block.type, text: block.text };
          default:
            return { role: message.role, kind: block.type, text: block.text };
        }
      }),
    ),
  ];
}

/** An item as `meant` gives it: a tool by its name, a call by its input's JSON. */
function asMeant({
  role,
  kind,
  text,
  name,
}: ContextItem): Pick<ContextItem, "role" | "kind" | "text"> {
  if (kind === "tool") return { role, kind, text: name ?? "" };
  return { role, kind, text: kind === "tool_call" ? comparable(text) : text };
}

const comparable = (json: string) => JSON.stringify(JSON.parse(json));

/** Everything an observer was told and a call threw, as text, errors included field by field. */
function everythingSaid(reports: readonly Report[], thrown: unknown): string {
  const open = (_name: string, value: unknown) =>
    value instanceof Error
      ? { ...value, name: value.name, message: value.message, cause: value.cause }
      : value;
  return `${JSON.stringify([reports, thrown], open)} ${String(thrown)}`;
}

describe.each(ADAPTERS)("the $name adapter keeps the contract", (adapter) => {
  const served = recording(adapter.recording);

  /** The adapter, answering every call with what `respond` gives; and what it was asked. */
  const setup = (
    respond: Parameters<typeof fakeFetch>[0] = () => streamResponse(bodyOf([served])),
  ) => {
    const { fetch, calls } = fakeFetch(respond);
    return { provider: adapter.build(fetch, KEY), calls };
  };

  test("names itself, with its settings as text and one of core's rules for reasoning", () => {
    const { provider } = setup();

    expect(provider.name).toBe(adapter.name);
    expect(Object.values(provider.settings).every((value) => typeof value === "string")).toBe(true);
    expect(RULES).toContain(provider.reasoning);
  });

  test("sends nothing until the first event is asked for, and hands fetch a signal the call's stop sets off", async () => {
    const { provider, calls } = setup();
    const controller = new AbortController();

    const events = provider.stream(PROMPT, { signal: controller.signal })[Symbol.asyncIterator]();
    expect(calls).toHaveLength(0);

    await events.next();
    expect(calls).toHaveLength(1);
    // The call's own signal, or one tied to it, as the SDK's client makes (ADR-0040): stopping the call stops fetch.
    const given = calls[0]?.init.signal;
    expect(given?.aborted).toBe(false);
    controller.abort();
    expect(given?.aborted).toBe(true);
    await events.return?.();
  });

  test("ends a stopped call with the runtime's AbortError, reported as a failure", async () => {
    const { provider } = setup((init) => Promise.reject(init.signal?.reason));
    const { observer, reports } = recordingObserver();
    const controller = new AbortController();
    controller.abort();

    const error = await rejection(
      collect(provider.stream(PROMPT, { signal: controller.signal, observer })),
    );

    expect(error).toMatchObject({ name: "AbortError" });
    // Sent and failed, or never sent at all when the client saw the stop first (ADR-0040): no request is left open.
    expect([["sent", "failed"], []]).toContainEqual(names(reports));
  });

  test("turns its recording into a reply that completes, in core's words", async () => {
    const { provider } = setup();

    const events = await collect(provider.stream(PROMPT));
    const reply = completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT));

    expect(reply.blocks.length).toBeGreaterThan(0);
    expect(STOPS).toContain(reply.stop);
    expect(reply.model).not.toBe("");
  });

  test("turns its recording of two tool calls into two calls, each with its own id and its input read", async () => {
    const { provider } = setup(() => streamResponse(bodyOf([recording(adapter.toolRecording)])));

    const events = await collect(provider.stream(PROMPT));
    const reply = completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT));
    const calls = reply.blocks.flatMap((block) => (block.type === "tool_call" ? [block] : []));

    expect(reply.stop).toBe("tool");
    expect(calls.map(({ name, parsed }) => ({ name, parsed }))).toEqual([
      { name: "clock", parsed: { ok: true, value: { zone: "Europe/Oslo" } } },
      { name: "clock", parsed: { ok: true, value: { zone: "Asia/Tokyo" } } },
    ]);
    expect(new Set(calls.map(({ callId }) => callId)).size).toBe(2);
    expect(calls.every(({ callId }) => callId !== "")).toBe(true);
  });

  test("sends its own calls back with their results, and its reader shows the tools, each call and each result", async () => {
    const asked = await collect(
      setup(() => streamResponse(bodyOf([recording(adapter.toolRecording)]))).provider.stream(
        PROMPT,
      ),
    );
    const calls = completeReply(asked.reduce(applyStreamEvent, EMPTY_DRAFT)).blocks.flatMap(
      (block): ModelBlock[] =>
        block.type === "tool_call"
          ? [
              {
                type: "tool_call",
                callId: block.callId,
                name: block.name,
                input: block.input,
                providerMetadata: block.providerMetadata,
              },
            ]
          : [],
    );
    const results = calls.map(
      (call, at): ModelBlock => ({
        type: "tool_result",
        callId: call.type === "tool_call" ? call.callId : "",
        text: `result ${at + 1}`,
        failed: at === 1,
      }),
    );
    const clock = { name: "clock", description: "The time.", inputSchema: { type: "object" } };
    const request: ModelRequest = {
      ...PROMPT,
      tools: [clock],
      messages: [
        ...PROMPT.messages,
        { role: "assistant", blocks: calls },
        { role: "tool", blocks: results },
      ],
    };
    const { provider } = setup();
    const { observer, reports } = recordingObserver();

    await collect(provider.stream(request, { observer }));
    const outline = adapter.reader(reports[0]?.request as WireRequest);
    const items = JSON.stringify(outline.items);

    expect(outline.unread).toBeUndefined();
    expect(outline.items.filter(({ kind }) => kind === "tool").map(({ name }) => name)).toEqual([
      "clock",
    ]);
    for (const call of calls)
      expect(items).toContain(call.type === "tool_call" ? call.callId : "?");
    expect(items).toContain("result 1");
    expect(items).toContain("result 2");
  });

  test("reports its exchange in order, on one request object, with every byte it was served", async () => {
    const pieces = inPieces(served, 997);
    const { provider, calls } = setup(() => streamResponse(bodyOf(pieces)));
    const { observer, reports } = recordingObserver();

    await collect(provider.stream(PROMPT, { observer }));

    expect(names(reports)).toEqual(["sent", "started", ...pieces.map(() => "chunk"), "ended"]);
    for (const report of reports) expect(report.request).toBe(reports[0]?.request as WireRequest);
    const chunks = reports.flatMap((report) => (report.event === "chunk" ? [report.text] : []));
    expect(chunks.join("")).toBe(served);
    expect(reports[0]?.request).toMatchObject({ url: calls[0]?.url, body: calls[0]?.init.body });
  });

  test("reports every header it hands fetch, among them each the runtime would add (ADR-0042)", async () => {
    const { provider, calls } = setup();
    const { observer, reports } = recordingObserver();

    await collect(provider.stream(PROMPT, { observer }));

    const given = new Headers(calls[0]?.init.headers);
    expect(reports[0]?.request.headers).toEqual(redactHeaders(given));
    for (const name of RUNTIME_ADDS) expect(given.has(name)).toBe(true);
    const bytes = new TextEncoder().encode(String(calls[0]?.init.body)).byteLength;
    expect(given.get("content-length")).toBe(String(bytes));
  });

  test("reports an error response in full before it throws", async () => {
    const { provider } = setup(() => new Response("<html>Bad Gateway</html>", { status: 502 }));
    const { observer, reports } = recordingObserver();

    const error = await rejection(collect(provider.stream(PROMPT, { observer })));

    expect(error).toBeInstanceOf(ApiError);
    expect(names(reports)).toEqual(["sent", "started", "chunk", "ended"]);
  });

  test("lets its key reach no report and no error, for a reply, an error response or a failed connection", async () => {
    for (const respond of [
      () => streamResponse(bodyOf([served])),
      () => jsonResponse({ error: { message: "no" } }, { status: 401 }),
      () => Promise.reject(new TypeError("fetch failed")),
    ]) {
      const { provider, calls } = setup(respond);
      const { observer, reports } = recordingObserver();

      const thrown = await collect(provider.stream(PROMPT, { observer })).then(
        () => undefined,
        (error: unknown) => error,
      );

      // The key was sent, so its absence below means something.
      expect(JSON.stringify(calls[0]?.init.headers)).toContain(KEY);
      expect(everythingSaid(reports, thrown)).not.toContain(KEY);
    }
  });

  test.each([
    [429, { "retry-after": "2" }, true, 2000],
    [500, {}, true, undefined],
    [503, {}, true, undefined],
    [400, {}, false, undefined],
  ])(
    "says whether an error with status %i may be tried again",
    async (status, headers, retryable, retryAfterMs) => {
      const { provider } = setup(() =>
        jsonResponse({ error: { message: "no" } }, { status, headers }),
      );

      const error = await rejection(collect(provider.stream(PROMPT)));

      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, retryable, retryAfterMs });
    },
  );

  test("turns a refused connection into a NetworkError that keeps the cause", async () => {
    const cause = new TypeError("fetch failed");
    const { provider } = setup(() => Promise.reject(cause));

    const error = await rejection(collect(provider.stream(PROMPT)));

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test.each(requestsFor(adapter))(
    "reads back what it sent for %s: every field, and the items meant",
    async (_label, request) => {
      const { provider } = setup();
      const { observer, reports } = recordingObserver();

      await collect(provider.stream(request, { observer }));
      const sent = reports[0]?.request as WireRequest;
      const outline = adapter.reader(sent);
      const fields = Object.keys(JSON.parse(sent.body) as Record<string, unknown>);

      expect(outline.unread).toBeUndefined();
      expect(fields.sort()).toEqual(
        [
          ...outline.settings.map((setting) => setting.name),
          ...adapter.itemFields.filter((field) => fields.includes(field)),
        ].sort(),
      );
      expect(outline.items.map(asMeant)).toEqual(meant(request, adapter));
    },
  );
});
