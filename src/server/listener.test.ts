/**
 * The listener over a real socket on loopback, at a port the system picks.
 * These are the only tests that open a socket (the owner's choice of
 * 2026-11-14): what is checked here is how `node:http` behaves under Bun,
 * which no stand-in shows.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { connect, type Socket } from "node:net";
import type { EventBody } from "../core/agent-event.ts";
import { createEventLog, type EventLog } from "../core/event-log.ts";
import { type ProtocolServer, startProtocolServer } from "./listener.ts";

const TOKEN = "a-token-for-the-listener-tests-only";
const chunk = (text: string): EventBody => ({ kind: "wire_response_chunk", text });

let open: { server: ProtocolServer; sockets: Socket[] } | undefined;

afterEach(async () => {
  for (const socket of open?.sockets ?? []) socket.destroy();
  await open?.server.close();
  open = undefined;
});

/** Starts the server over a log that records the newest event any reader was given. */
async function start() {
  const log = createEventLog(() => 0);
  let given = 0;
  const watched: EventLog = {
    ...log,
    since(after, limit) {
      const events = log.since(after, limit);
      given = Math.max(given, events.at(-1)?.id ?? 0);
      return events;
    },
  };
  const server = await startProtocolServer({
    log: watched,
    token: TOKEN,
    submit: () => ({ accepted: 1 }),
  });
  open = { server, sockets: [] };
  return { log, server, given: () => given };
}

/** A raw connection that asks for the event stream and then reads nothing until told to. */
function slowClient(port: number) {
  const socket = connect(port, "127.0.0.1");
  open?.sockets.push(socket);
  socket.write(
    `GET /events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${TOKEN}\r\n\r\n`,
  );
  socket.pause();
  let received = "";
  socket.setEncoding("utf8");
  socket.on("data", (text: string) => {
    received += text;
  });
  return {
    /** Reads again, until the record of event `id` has arrived. */
    readUntil(id: number): Promise<string> {
      socket.resume();
      return new Promise((resolve) => {
        const check = (): void => {
          if (received.includes(`id: ${id}\n`)) resolve(received);
          else setTimeout(check, 5);
        };
        check();
      });
    },
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("the listener", () => {
  test("binds loopback, records that it did, and serves a request that passes the checks", async () => {
    const { server } = await start();
    const address = `http://127.0.0.1:${server.port}/events`;

    const refused = await fetch(address);
    const response = await fetch(address, { headers: { authorization: `Bearer ${TOKEN}` } });
    const reader = response.body?.getReader();
    const first = new TextDecoder().decode((await reader?.read())?.value);
    await reader?.cancel();

    expect(refused.status).toBe(401);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(first).toStartWith("id: 1\ndata: ");
    // The refused request is an event too, so the read may hold its record as well.
    const data = first.split("\n")[1] ?? "";
    expect(JSON.parse(data.replace(/^data: /, ""))).toMatchObject({
      kind: "server_started",
      host: "127.0.0.1",
      port: server.port,
    });
  });

  test("sends a client that stops reading no more than the socket holds, and the rest once it reads", async () => {
    const { log, server, given } = await start();
    const client = slowClient(server.port);
    await wait(50);
    const text = "x".repeat(1 << 20);
    let last = 0;
    for (let n = 0; n < 48; n += 1) last = log.append(chunk(text)).id;

    await wait(300);

    // Without the wait for the socket to drain, every event would have been read and queued.
    expect(given()).toBeLessThan(24);
    const received = await client.readUntil(last);
    const ids = [...received.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
    // Something on this machine may knock on a new port, and its refusal is an event too.
    expect(ids.slice(0, last)).toEqual(Array.from({ length: last }, (_, n) => n + 1));
  });

  test("goes on serving after a client leaves in the middle of a command's body", async () => {
    const { server } = await start();
    const socket = connect(server.port, "127.0.0.1");
    open?.sockets.push(socket);
    await new Promise((connected) => socket.once("connect", connected));
    socket.write(
      `POST /commands HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nAuthorization: Bearer ${TOKEN}\r\n` +
        "Content-Type: application/json\r\nContent-Length: 100\r\n\r\n" +
        '{"kind": "prom',
    );
    await wait(50);
    socket.destroy();
    await wait(50);

    const response = await fetch(`http://127.0.0.1:${server.port}/events`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    await response.body?.cancel();
    expect(response.status).toBe(200);
  });
});
