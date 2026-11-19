/**
 * A `fetch` that reports every exchange to a `WireObserver`, as the
 * harness's own clients do (ADR-0005): the request as sent, its credentials
 * redacted; the response's status and headers; each piece of its body as it
 * is read; and its end, or the failure. It is handed to a client the harness
 * did not write, the SDK (ADR-0040, decision 5), so nothing that client
 * sends or receives goes unseen. The headers the runtime's `fetch` would add
 * beneath are set first (`sentHeaders`, ADR-0042), so they are reported too.
 */

import { redactHeaders, type WireObserver, type WireRequest } from "../core/wire-observer.ts";
import { sentHeaders } from "./sent-headers.ts";
import { ABANDONED, type FetchLike } from "./sse-stream.ts";

/** The signature a client such as the SDK calls `fetch` with. */
export type FetchInput = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function observedFetch(fetch: FetchLike, observer: WireObserver): FetchInput {
  return async (input, init = {}) => {
    const request = input instanceof Request ? input : undefined;
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init.method ?? request?.method ?? "GET";
    const { body } = init;
    const isText = typeof body === "string";
    const headers = sentHeaders(url, init.headers ?? request?.headers, isText ? body : undefined);
    const text = isText ? body : body == null ? "" : "[a body that is not text]";
    const sent: WireRequest = { method, url, headers: redactHeaders(headers), body: text };
    observer.requestSent(sent);
    let response: Response;
    try {
      response = await fetch(url, { ...init, method, headers });
    } catch (error) {
      observer.requestFailed(sent, error);
      throw error;
    }
    observer.responseStarted(sent, {
      status: response.status,
      headers: redactHeaders(response.headers),
    });
    if (response.body === null) {
      observer.responseEnded(sent);
      return response;
    }
    return new Response(reported(response.body, sent, observer), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

/** The body as it is read, each piece reported as text; its end, a failure, or the reader stopping too. */
function reported(
  body: ReadableStream<Uint8Array>,
  sent: WireRequest,
  observer: WireObserver,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let settled = false;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            const rest = decoder.decode();
            if (rest !== "") observer.responseChunk(sent, rest);
            settled = true;
            observer.responseEnded(sent);
            controller.close();
            return;
          }
          const piece = decoder.decode(value, { stream: true });
          if (piece !== "") observer.responseChunk(sent, piece);
          controller.enqueue(value);
        } catch (error) {
          settled = true;
          observer.requestFailed(sent, error);
          controller.error(error);
        }
      },
      cancel(reason) {
        if (!settled) {
          settled = true;
          observer.requestFailed(sent, new Error(ABANDONED, { cause: reason }));
        }
        return reader.cancel(reason);
      },
      // Nothing is read before it is asked for, so the record holds only reads that were made.
    },
    { highWaterMark: 0 },
  );
}
