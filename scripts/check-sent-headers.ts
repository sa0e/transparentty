/**
 * Checks that the log shows every header a request goes out with (ADR-0042):
 * both adapters send their two kinds of request, a streamed reply and the
 * model list, to a socket on loopback, which keeps each request's head byte
 * for byte; each head is then set against the headers the log was told.
 * Tests cannot do this, since they open no socket.
 *
 * Run it after the runtime or the SDK is updated, which may add a header
 * beneath the log: `bun scripts/check-sent-headers.ts`. It needs no key and
 * no network; it exits with 1 when the two differ. Header names are compared
 * without their capitals, which mean nothing in HTTP/1.1.
 */

import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import program from "../package.json" with { type: "json" };
import type { Provider } from "../src/core/provider.ts";
import { REDACTED, type WireObserver, type WireRequest } from "../src/core/wire-observer.ts";
import { AnthropicSdkProvider } from "../src/providers/anthropic/provider.ts";
import { OpenAiCompatibleClient } from "../src/providers/openai-compatible/client.ts";
import { OpenAiCompatibleProvider } from "../src/providers/openai-compatible/provider.ts";

const fixture = (path: string) =>
  readFileSync(new URL(`../test/fixtures/${path}`, import.meta.url), "utf8");
const ANSWERS = {
  anthropic: {
    list: fixture("anthropic/models.json"),
    stream: fixture("anthropic/stream-thinking-summarized.sse"),
  },
  "openai-compatible": {
    list: fixture("openai-compatible/models.json"),
    stream: fixture("openai-compatible/stream-reasoning.sse"),
  },
};

/** Each request's head as the socket received it, in order. */
const heads: string[] = [];
let answering: keyof typeof ANSWERS = "anthropic";
const server = createServer((socket) => {
  let seen = "";
  let answered = false;
  socket.on("data", (data) => {
    seen += data.toString("latin1");
    const end = seen.indexOf("\r\n\r\n");
    if (answered || end === -1) return;
    answered = true;
    heads.push(seen.slice(0, end));
    const isList = seen.startsWith("GET");
    const body = Buffer.from(isList ? ANSWERS[answering].list : ANSWERS[answering].stream);
    const type = isList ? "application/json" : "text/event-stream";
    socket.end(
      Buffer.concat([
        Buffer.from(
          `HTTP/1.1 200 OK\r\ncontent-type: ${type}\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n`,
        ),
        body,
      ]),
    );
  });
});
await new Promise<void>((started) => server.listen(0, "127.0.0.1", started));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

/** Each request as the log was told it, in order. */
const logged: WireRequest[] = [];
const observer: WireObserver = {
  requestSent: (request) => logged.push(request),
  responseStarted() {},
  responseChunk() {},
  responseEnded() {},
  requestFailed() {},
};

const KEY = "check-sent-headers-not-a-key";
const adapters: Array<[keyof typeof ANSWERS, Provider]> = [
  [
    "anthropic",
    new AnthropicSdkProvider({ apiKey: KEY, baseUrl: base }, { thinking: "summarized" }),
  ],
  [
    "openai-compatible",
    new OpenAiCompatibleProvider(
      new OpenAiCompatibleClient({
        baseUrl: `${base}/v1`,
        apiKey: KEY,
        userAgent: `${program.name}/${program.version}`,
      }),
    ),
  ],
];

let differences = 0;
for (const [name, provider] of adapters) {
  answering = name;
  await provider.listModels?.({ observer });
  const prompt = { role: "user" as const, blocks: [{ type: "text" as const, text: "Say hi." }] };
  for await (const _ of provider.stream(
    { model: "a-model", maxTokens: 16, messages: [prompt] },
    { observer },
  ));
}
server.close();

for (const [index, request] of logged.entries()) {
  const [line = "", ...lines] = (heads[index] ?? "").split("\r\n");
  const wire = new Map(
    lines
      .map((header) => header.split(/:\s?(.*)/s, 2) as [string, string])
      .map(([n, v]) => [n.toLowerCase(), v]),
  );
  const log = new Map(Object.entries(request.headers));
  const found: string[] = [];
  const { pathname } = new URL(request.url);
  if (line !== `${request.method} ${pathname} HTTP/1.1`) found.push(`request line ${line}`);
  for (const [header, value] of wire) {
    const shown = log.get(header);
    if (shown === undefined) found.push(`not in the log: ${header}`);
    else if (shown !== REDACTED && shown !== value)
      found.push(`${header}: "${shown}" in the log, "${value}" sent`);
  }
  for (const header of log.keys()) if (!wire.has(header)) found.push(`not sent: ${header}`);
  differences += found.length;
  const verdict = found.length === 0 ? `the same, ${wire.size} headers` : found.join("; ");
  console.log(`${request.method.padEnd(4)} ${pathname.padEnd(22)} ${verdict}`);
}
if (logged.length !== 4 || heads.length !== 4) differences += 1;
console.log(differences === 0 ? "The log shows every header sent." : `${differences} differences.`);
process.exit(differences === 0 ? 0 : 1);
