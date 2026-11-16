/**
 * The socket side of the local protocol: binds a port on loopback and passes
 * each HTTP request to the protocol handler as a web-standard `Request`.
 *
 * Nothing here decides anything. The checks and the routes are in
 * `handler.ts`, where they can be tested without a socket.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import {
  createProtocolHandler,
  LOOPBACK,
  type ProtocolHandler,
  type ProtocolHandlerOptions,
} from "./handler.ts";

export type ProtocolServer = {
  /** The port it listens on: the one asked for, or the one the operating system chose. */
  readonly port: number;
  /** Stops listening and drops every open connection. */
  close(): Promise<void>;
};

/**
 * Starts listening on loopback and records that it did. Without `fixedPort`
 * the operating system chooses a free port. With it, the promise rejects with
 * the system's error (code `EADDRINUSE`) when another program holds that port.
 */
export function startProtocolServer(
  options: Omit<ProtocolHandlerOptions, "port">,
  fixedPort?: number,
): Promise<ProtocolServer> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(fixedPort ?? 0, LOOPBACK, () => {
      const { port } = server.address() as AddressInfo;
      const handle = createProtocolHandler({ ...options, port });
      server.on("request", (incoming, outgoing) => {
        void relay(handle, incoming, outgoing);
      });
      const log = typeof options.log === "function" ? options.log() : options.log;
      log.append({ kind: "server_started", host: LOOPBACK, port });
      resolve({
        port,
        close: () =>
          new Promise((closed) => {
            server.close(() => closed());
            server.closeAllConnections();
          }),
      });
    });
  });
}

async function relay(
  handle: ProtocolHandler,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
): Promise<void> {
  let request: Request;
  try {
    request = toRequest(incoming);
  } catch {
    outgoing.writeHead(400).end();
    return;
  }
  try {
    await answer(await handle(request), outgoing);
  } catch (error) {
    // A client that left in the middle of sending a body breaks the read of it; that ends its request only.
    if (incoming.destroyed || outgoing.destroyed) {
      outgoing.destroy();
      return;
    }
    // Anything else is a bug, and ends the program as any other does.
    throw error;
  }
}

/** Sends a response, its body as the client takes it. */
async function answer(response: Response, outgoing: ServerResponse): Promise<void> {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body === null) {
    outgoing.end();
    return;
  }
  const reader = response.body.getReader();
  let gone = false;
  // A client that goes away ends its stream, which unsubscribes it from the log.
  outgoing.on("close", () => {
    gone = true;
    void reader.cancel();
  });
  for (;;) {
    const { done, value } = await reader.read();
    if (done || gone) break;
    // A client that reads slowly is not sent more until the socket has taken what it has.
    if (!outgoing.write(value)) await drained(outgoing, () => gone);
  }
  outgoing.end();
}

/** Settles once the socket has taken what was written to it, or the client has gone. */
function drained(outgoing: ServerResponse, gone: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (gone()) {
      resolve();
      return;
    }
    const done = (): void => {
      outgoing.off("drain", done);
      outgoing.off("close", done);
      resolve();
    };
    outgoing.on("drain", done);
    outgoing.on("close", done);
  });
}

/** @throws TypeError if the request line or a header cannot be represented. */
function toRequest(incoming: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const method = incoming.method ?? "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  // The URL's host is fixed here and means nothing; the handler checks the Host header itself.
  return new Request(new URL(incoming.url ?? "/", `http://${LOOPBACK}`).href, {
    method,
    headers,
    // The body is handed over unread, so the handler's checks run before any of it is.
    ...(hasBody ? { body: Readable.toWeb(incoming) as ReadableStream, duplex: "half" } : {}),
  });
}
