import { describe, expect, test } from "bun:test";
import {
  bodyOf,
  collect,
  fakeFetch,
  jsonResponse,
  recording,
  rejection,
  streamResponse,
} from "../../../test/fixtures/wire.ts";
import { ApiError } from "../../core/errors.ts";
import type { ModelRequest } from "../../core/provider.ts";
import { UnsendableRequestError } from "../unsendable.ts";
import { GEMINI_BASE_URL, GeminiClient } from "./client.ts";
import { GeminiProvider } from "./provider.ts";

const KEY = "gemini-test-key-5c1e";

const PROMPT: ModelRequest = {
  model: "gemini-3.8-flash",
  maxTokens: 4000,
  messages: [{ role: "user", blocks: [{ type: "text", text: "Time in Oslo?" }] }],
};

/** The provider, answering every call with what `respond` gives, at `baseUrl` when one is given; and what it was asked. */
function setup(
  respond: () => Response = () =>
    streamResponse(bodyOf([recording("gemini/interactions-tool-call.sse")])),
  baseUrl?: string,
) {
  const { fetch, calls } = fakeFetch(respond);
  const client = new GeminiClient({ apiKey: KEY, baseUrl, userAgent: "transparentty/test", fetch });
  return { provider: new GeminiProvider(client), calls };
}

describe("GeminiProvider", () => {
  test("names itself, has no settings, and always takes its thoughts back", () => {
    const { provider } = setup();

    expect([provider.name, provider.settings, provider.reasoning]).toEqual([
      "gemini",
      {},
      "always",
    ]);
  });

  test("sends to Google's Interactions API, the key in its header and never in the address", async () => {
    const { provider, calls } = setup();

    await collect(provider.stream(PROMPT));

    const [call] = calls;
    expect(call?.url).toBe(`${GEMINI_BASE_URL}/interactions`);
    expect(call?.url).not.toContain(KEY);
    expect(call?.init.method).toBe("POST");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("x-goog-api-key")).toBe(KEY);
    expect(headers.get("accept")).toBe("text/event-stream");
    expect(headers.get("user-agent")).toBe("transparentty/test");
  });

  test("asks for a stream, stores nothing, and goes to another address when given one", async () => {
    const { provider, calls } = setup(undefined, "http://127.0.0.1:9999/v1beta/");

    await collect(provider.stream(PROMPT));

    expect(calls[0]?.url).toBe("http://127.0.0.1:9999/v1beta/interactions");
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({ store: false, stream: true });
  });

  test("reads the error's words from either of Google's envelopes, or says the status", async () => {
    const bodies = [
      jsonResponse({ error: { message: "Bad level.", code: "invalid_request" } }, { status: 400 }),
      jsonResponse(
        { error: { code: 400, message: "Bad key.", status: "INVALID_ARGUMENT" } },
        { status: 400 },
      ),
      new Response("<html>Bad Gateway</html>", { status: 502, statusText: "Bad Gateway" }),
    ];
    const errors = [];
    for (const body of bodies)
      errors.push(await rejection(collect(setup(() => body).provider.stream(PROMPT))));

    expect(errors.every((error) => error instanceof ApiError)).toBe(true);
    expect(errors.map((error) => (error as ApiError).message)).toEqual([
      "Gemini API error 400: Bad level.",
      "Gemini API error 400: Bad key.",
      "Gemini API error 502: Bad Gateway",
    ]);
    expect(errors.map((error) => (error as ApiError).errorType)).toEqual([
      "invalid_request",
      "INVALID_ARGUMENT",
      undefined,
    ]);
  });

  test("refuses a request it cannot send from the iteration, before anything goes out", async () => {
    const { provider, calls } = setup();
    const unsigned: ModelRequest = {
      ...PROMPT,
      messages: [
        ...PROMPT.messages,
        { role: "assistant", blocks: [{ type: "thinking", text: "" }] },
      ],
    };

    const events = provider.stream(unsigned);
    expect(calls).toHaveLength(0);
    expect(await rejection(collect(events))).toBeInstanceOf(UnsendableRequestError);
    expect(calls).toHaveLength(0);
  });

  test("lists the table's models with one GET of a page of a thousand, the key in its header", async () => {
    const listed = { models: [{ name: "models/lyria-3.5" }, { name: "models/gemini-3.8-flash" }] };
    const { provider, calls } = setup(() => jsonResponse(listed));

    const models = await provider.listModels();

    expect(models.map(({ id }) => id)).toEqual(["gemini-3.8-flash"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${GEMINI_BASE_URL}/models?pageSize=1000`);
    expect(calls[0]?.init.method ?? "GET").toBe("GET");
    expect(new Headers(calls[0]?.init.headers).get("x-goog-api-key")).toBe(KEY);
  });

  test("turns a refused list into an API error in the older envelope's words", async () => {
    const refused = { error: { code: 403, message: "No key.", status: "PERMISSION_DENIED" } };
    const { provider } = setup(() => jsonResponse(refused, { status: 403 }));

    const error = await rejection(provider.listModels());

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      message: "Gemini API error 403: No key.",
      errorType: "PERMISSION_DENIED",
      retryable: false,
    });
  });
});
