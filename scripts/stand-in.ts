/**
 * An offline stand-in for the provider: a server on loopback that answers
 * `POST …/v1/messages` with the recorded stream, so the whole program can be
 * run without the network and without cost.
 *
 * The first part of the path chooses what it does. Point the program at it
 * with `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>/<situation>`:
 *
 * - `ok`: the recorded reply, in small pieces.
 * - `slow`: the same, a piece every 120 ms, about five seconds in all.
 * - `cut-record`: the stream breaks off in the middle of a record.
 * - `cut-between`: the stream ends between two records, before the reply does.
 * - `bad-request`: status 400 with an error body.
 *
 * In every situation it also answers `GET …/v1/models` with the recorded list
 * of models (ADR-0029). An OpenAI-compatible base address that ends in `/v1`,
 * `http://127.0.0.1:<port>/ok/v1`, asks the same path and gets the same list;
 * any other path answers 404, which is how a server without a list answers.
 *
 * Run it on its own with `bun scripts/stand-in.ts [port]`.
 */

const FIXTURE = new URL(
  "../test/fixtures/anthropic/stream-thinking-summarized.sse",
  import.meta.url,
);
const MODELS = new URL("../test/fixtures/anthropic/models.json", import.meta.url);
const PIECE_BYTES = 64;
const SLOW_MS = 120;
/** Where the two broken streams end. The first lands inside a record; the second is moved back to the end of one. */
const CUT_AT = 1500;
/** A fixed date on every answer, so two captures of the program's output do not differ by the clock. */
const DATE = "Thu, 01 Jan 2026 00:00:00 GMT";

export const SITUATIONS = ["ok", "slow", "cut-record", "cut-between", "bad-request"] as const;
export type Situation = (typeof SITUATIONS)[number];

export type StandIn = { readonly port: number; stop(): Promise<void> };

export async function startStandIn(port: number): Promise<StandIn> {
  const recorded = new Uint8Array(await Bun.file(FIXTURE).arrayBuffer());
  const text = new TextDecoder().decode(recorded);
  const betweenRecords = text.lastIndexOf("\n\n", CUT_AT) + 2;
  const models = await Bun.file(MODELS).text();

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(request) {
      const [, situation, ...rest] = new URL(request.url).pathname.split("/");
      if (request.method === "GET" && rest.join("/") === "v1/models") {
        return new Response(models, {
          headers: { "content-type": "application/json", date: DATE },
        });
      }
      if (request.method !== "POST" || rest.join("/") !== "v1/messages") {
        return new Response(
          "The stand-in answers POST <situation>/v1/messages and GET <situation>/v1/models\n",
          {
            status: 404,
          },
        );
      }
      switch (situation) {
        case "ok":
          return stream(recorded, 0);
        case "slow":
          return stream(recorded, SLOW_MS);
        case "cut-record":
          return stream(recorded.slice(0, CUT_AT), 0);
        case "cut-between":
          return stream(recorded.slice(0, betweenRecords), 0);
        case "bad-request":
          return Response.json(
            {
              type: "error",
              error: {
                type: "invalid_request_error",
                message: "The stand-in refused this request",
              },
            },
            { status: 400, headers: { date: DATE } },
          );
        default:
          return new Response(`Unknown situation. Known: ${SITUATIONS.join(", ")}\n`, {
            status: 404,
          });
      }
    },
  });
  return { port: server.port ?? port, stop: () => server.stop(true) };
}

/** The bytes as an event stream, one piece per read, so a body that ends early still delivers what came before. */
function stream(bytes: Uint8Array, delayMs: number): Response {
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      if (delayMs > 0) await Bun.sleep(delayMs);
      controller.enqueue(bytes.slice(at, at + PIECE_BYTES));
      at += PIECE_BYTES;
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream; charset=utf-8", date: DATE },
  });
}

if (import.meta.main) {
  const standIn = await startStandIn(Number(process.argv[2] ?? 41990));
  console.error(`The stand-in listens on http://127.0.0.1:${standIn.port}/<situation>`);
  console.error(`Situations: ${SITUATIONS.join(", ")}`);
}
