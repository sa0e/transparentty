/**
 * Every header a request goes out with, set by the harness itself so that the
 * log shows all of them (ADR-0042).
 *
 * The runtime's `fetch` adds headers beneath whatever it is given, and no
 * observer above it sees them. Bun 1.4.4 adds six: `host`, `connection`,
 * `user-agent`, `accept`, `accept-encoding` and, with a body,
 * `content-length`. It keeps a value it is given for any of them and then
 * adds nothing.
 *
 * So this sets each of the six that the caller did not set, to the value the
 * runtime would have sent. A value the caller did set is kept, such as the
 * SDK's own `user-agent`. `scripts/check-sent-headers.ts` checks on loopback
 * that the runtime still adds nothing; run it after the runtime or the SDK is
 * updated.
 */
export function sentHeaders(
  url: string,
  given: RequestInit["headers"],
  /** The body as text, or `undefined` when there is none or it is not text: then the runtime sizes it. */
  body: string | undefined,
): Headers {
  const headers = new Headers(given);
  const fill = (name: string, value: string) => {
    if (!headers.has(name)) headers.set(name, value);
  };
  fill("host", new URL(url).host);
  fill("connection", "keep-alive");
  fill("user-agent", navigator.userAgent);
  fill("accept", "*/*");
  // What the runtime asks for by itself. Its `fetch` still decodes each of these when the harness sets the header.
  fill("accept-encoding", "gzip, deflate, br, zstd");
  // Counted in bytes, not characters, since the body goes out as UTF-8.
  if (body !== undefined) fill("content-length", String(new TextEncoder().encode(body).byteLength));
  return headers;
}
