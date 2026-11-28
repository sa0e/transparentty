import { describe, expect, test } from "bun:test";
import type { EventBody } from "../core/agent-event.ts";
import type { Command, CommandOutcome } from "../core/command.ts";
import { createEventLog, type EventLog } from "../core/event-log.ts";
import {
  createProtocolHandler,
  MAX_RECORDED_REFUSALS,
  STREAM_HIGH_WATER_BYTES,
} from "./handler.ts";
import type { Pages } from "./pages.ts";

const TOKEN = "the-test-token";
const PORT = 4100;

const chunk = (text: string): EventBody => ({ kind: "wire_response_chunk", text });

const PAGES: Pages = new Map([
  ["/index.html", { type: "text/html; charset=utf-8", body: new TextEncoder().encode("<p>page") }],
  ["/app.js", { type: "text/javascript; charset=utf-8", body: new TextEncoder().encode("go()") }],
  ["/events", { type: "text/html; charset=utf-8", body: new TextEncoder().encode("a trap") }],
]);

function setup(outcome: CommandOutcome = { accepted: 7 }, pages: Pages | "not built" = PAGES) {
  const log = createEventLog(() => 0);
  const commands: Command[] = [];
  let listeners = 0;
  const counted: EventLog = {
    ...log,
    subscribe(listener) {
      listeners += 1;
      const unsubscribe = log.subscribe(listener);
      return () => {
        listeners -= 1;
        unsubscribe();
      };
    },
  };
  const handle = createProtocolHandler({
    log: counted,
    token: TOKEN,
    port: PORT,
    submit(command) {
      commands.push(command);
      return outcome;
    },
    ...(pages === "not built" ? {} : { pages }),
  });
  return { log, handle, commands, listeners: () => listeners };
}

type RequestParts = {
  method?: string;
  /** Added to, or replacing, the headers of a request that passes every check. */
  headers?: Record<string, string>;
  /** Headers of a passing request to leave out. */
  without?: string[];
  body?: string;
};

/** A request that passes every check unless `parts` says otherwise. */
function request(path: string, parts: RequestParts = {}): Request {
  const headers = new Headers({
    host: `127.0.0.1:${PORT}`,
    authorization: `Bearer ${TOKEN}`,
    ...parts.headers,
  });
  for (const name of parts.without ?? []) headers.delete(name);
  return new Request(`http://127.0.0.1${path}`, {
    method: parts.method ?? "GET",
    headers,
    ...(parts.body === undefined ? {} : { body: parts.body }),
  });
}

function command(body: string, headers: Record<string, string> = {}): Request {
  return request("/commands", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

/** Reads a streamed response one record at a time. Each record was enqueued as one piece. */
function reading(response: Response) {
  if (response.body === null) throw new Error("The response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  return {
    async next(): Promise<string> {
      const { value } = await reader.read();
      return decoder.decode(value);
    },
    cancel: () => reader.cancel(),
  };
}

describe("the three checks", () => {
  test("serves a request that names this server, has no Origin and presents the token", async () => {
    const { handle, log } = setup();

    const response = await handle(request("/events"));

    expect(response.status).toBe(200);
    expect(log.since()).toEqual([]);
    await reading(response).cancel();
  });

  test.each([`localhost:${PORT}`, `LOCALHOST:${PORT}`])(
    "accepts %p as this server's name",
    async (host) => {
      const { handle } = setup();

      const response = await handle(request("/events", { headers: { host } }));

      expect(response.status).toBe(200);
      await reading(response).cancel();
    },
  );

  test.each([
    `evil.example:${PORT}`,
    "127.0.0.1:9999",
    "127.0.0.1",
    `127.0.0.1:${PORT}.evil.example`,
  ])("refuses Host %p, which names another server", async (host) => {
    const { handle, log } = setup();

    const response = await handle(request("/events", { headers: { host } }));

    expect(response.status).toBe(403);
    expect(log.since()).toMatchObject([{ kind: "server_request_refused", reason: "host" }]);
  });

  test("refuses a request without a Host header", async () => {
    const { handle } = setup();

    const response = await handle(request("/events", { without: ["host"] }));

    expect(response.status).toBe(403);
  });

  test("refuses a request that carries an Origin, even with the right token", async () => {
    const { handle, log } = setup();
    const origin = "http://evil.example";

    const response = await handle(request("/events", { headers: { origin } }));

    expect(response.status).toBe(403);
    expect(log.since()).toStrictEqual([
      {
        id: 1,
        time: 0,
        kind: "server_request_refused",
        reason: "origin",
        method: "GET",
        path: "/events",
        origin,
      },
    ]);
  });

  test("refuses a preflight, so a browser never sends the request it asks about", async () => {
    const { handle } = setup();

    const response = await handle(
      request("/commands", {
        method: "OPTIONS",
        headers: { origin: "http://evil.example", "access-control-request-method": "POST" },
        without: ["authorization"],
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
  });

  test.each([
    undefined,
    "",
    TOKEN,
    "Bearer wrong",
    `Bearer ${TOKEN}x`,
    `Bearer ${TOKEN.slice(0, -1)}`,
    `Basic ${TOKEN}`,
  ])("refuses Authorization %p", async (authorization) => {
    const { handle, log } = setup();

    const response = await handle(
      authorization === undefined
        ? request("/events", { without: ["authorization"] })
        : request("/events", { headers: { authorization } }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(log.since()).toMatchObject([{ kind: "server_request_refused", reason: "token" }]);
  });

  test("checks the host first, then the origin, then the token", async () => {
    const { handle, log } = setup();
    const origin = "http://evil.example";

    await handle(
      request("/events", { headers: { host: "evil.example", origin }, without: ["authorization"] }),
    );
    await handle(request("/events", { headers: { origin }, without: ["authorization"] }));

    expect(log.since().map((event) => "reason" in event && event.reason)).toEqual([
      "host",
      "origin",
    ]);
  });

  test("tells the sender nothing about why, and leaves the body of the request unread", async () => {
    const { handle, commands } = setup();
    const refused = command('{"kind":"prompt","text":"hi"}', { authorization: "Bearer wrong" });

    const response = await handle(refused);

    expect(await response.text()).toBe("");
    expect(refused.bodyUsed).toBe(false);
    expect(commands).toEqual([]);
  });

  test("never records the token, whatever was presented", async () => {
    const { handle, log } = setup();

    await handle(request("/events", { headers: { origin: "http://evil.example" } }));
    await handle(request(`/events?token=${TOKEN}`, { headers: { host: "evil.example" } }));

    expect(JSON.stringify(log.since())).not.toContain(TOKEN);
  });

  test("records a path and an origin of any length as their first 200 characters", async () => {
    const { handle, log } = setup();
    const origin = `http://${"a".repeat(500)}.example`;

    await handle(request(`/${"p".repeat(500)}`, { headers: { origin } }));

    expect(log.since()).toMatchObject([
      { path: `/${"p".repeat(199)}`, origin: origin.slice(0, 200) },
    ]);
  });

  test("records a limited number of refusals, marks the last, and goes on refusing", async () => {
    const { handle, log } = setup();
    const statuses = new Set<number>();

    for (let sent = 0; sent < MAX_RECORDED_REFUSALS + 5; sent += 1) {
      const response = await handle(request("/events", { without: ["authorization"] }));
      statuses.add(response.status);
    }

    expect([...statuses]).toEqual([401]);
    expect(log.since()).toHaveLength(MAX_RECORDED_REFUSALS);
    expect(log.since().filter((event) => "last" in event)).toMatchObject([
      { id: MAX_RECORDED_REFUSALS, last: true },
    ]);
  });
});

describe("the server's own pages", () => {
  const own = `http://127.0.0.1:${PORT}`;

  test("lets a page this server served send a command, since its Origin is the server's own", async () => {
    const { handle, commands } = setup();

    const response = await handle(command('{"kind":"prompt","text":"hi"}', { origin: own }));

    expect(response.status).toBe(202);
    expect(commands).toHaveLength(1);
  });

  test("accepts the localhost form of its own Origin when the Host says localhost too", async () => {
    const { handle } = setup();
    const host = `localhost:${PORT}`;

    const response = await handle(
      command('{"kind":"prompt","text":"hi"}', { host, origin: `http://${host}` }),
    );

    expect(response.status).toBe(202);
  });

  test.each([
    `https://127.0.0.1:${PORT}`,
    `http://127.0.0.1:${PORT}/`,
    `http://localhost:${PORT}`,
    "http://127.0.0.1:9999",
    `http://127.0.0.1:${PORT}.evil.example`,
    "null",
  ])(
    "refuses Origin %p, which is not exactly the address the request was sent to",
    async (origin) => {
      const { handle, log } = setup();

      const response = await handle(command('{"kind":"prompt","text":"hi"}', { origin }));

      expect(response.status).toBe(403);
      expect(log.since()).toMatchObject([{ reason: "origin", origin }]);
    },
  );

  test("serves a page without the token, with a policy that lets it load from this server only", async () => {
    const { handle, log } = setup();

    const response = await handle(request("/", { without: ["authorization"] }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(response.headers.get("content-security-policy")).not.toContain("unsafe");
    expect(await response.text()).toBe("<p>page");
    expect(log.since()).toEqual([]);
  });

  test("serves a built file by its exact path", async () => {
    const { handle } = setup();

    const response = await handle(request("/app.js", { without: ["authorization"] }));

    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await response.text()).toBe("go()");
  });

  test.each(["/missing.js", "/../handler.ts", "/app.js/", "/APP.JS"])(
    "answers 404 to %p, which is not a built file",
    async (path) => {
      const { handle } = setup();

      const response = await handle(request(path, { without: ["authorization"] }));

      expect(response.status).toBe(404);
    },
  );

  test("says how to build the interface when it has not been built", async () => {
    const { handle } = setup({ accepted: 7 }, "not built");

    const response = await handle(request("/", { without: ["authorization"] }));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      problem: "The graphical interface is not built. Run: bun run gui:build",
    });
  });

  test("still checks the Host and the Origin of a request for a page", async () => {
    const { handle } = setup();

    const rebound = await handle(request("/", { headers: { host: "evil.example" } }));
    const embedded = await handle(
      request("/app.js", { headers: { origin: "http://evil.example" } }),
    );

    expect([rebound.status, embedded.status]).toEqual([403, 403]);
  });

  test("never lets a built file stand in for the protocol, which keeps asking for the token", async () => {
    const { handle } = setup();

    const response = await handle(request("/events", { without: ["authorization"] }));

    expect(response.status).toBe(401);
  });

  test("asks for the token on anything but a GET, whatever the path", async () => {
    const { handle } = setup();

    const response = await handle(request("/", { method: "POST", without: ["authorization"] }));

    expect(response.status).toBe(401);
  });
});

describe("GET /events", () => {
  test("sends what is already in the log, one record per event, as server-sent events", async () => {
    const { handle, log } = setup();
    const first = log.append(chunk("a"));
    const second = log.append(chunk("b"), first.id);

    const response = await handle(request("/events"));
    const stream = reading(response);

    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await stream.next()).toBe(`id: 1\ndata: ${JSON.stringify(first)}\n\n`);
    expect(await stream.next()).toBe(`id: 2\ndata: ${JSON.stringify(second)}\n\n`);
    await stream.cancel();
  });

  test("then sends each event as it is appended", async () => {
    const { handle, log } = setup();
    log.append(chunk("before"));
    const stream = reading(await handle(request("/events")));
    await stream.next();

    const later = log.append(chunk("after"));

    expect(await stream.next()).toBe(`id: 2\ndata: ${JSON.stringify(later)}\n\n`);
    await stream.cancel();
  });

  test("says in x-log-head how far the log went when the stream opened", async () => {
    const { handle, log } = setup();
    const empty = await handle(request("/events"));
    for (const text of ["a", "b", "c"]) log.append(chunk(text));
    const resumed = await handle(request("/events", { headers: { "last-event-id": "2" } }));
    log.append(chunk("d"));

    expect(empty.headers.get("x-log-head")).toBe("0");
    expect(resumed.headers.get("x-log-head")).toBe("3");
    await reading(empty).cancel();
    await reading(resumed).cancel();
  });

  test("sends only what follows Last-Event-ID, so a client that reconnects misses nothing", async () => {
    const { handle, log } = setup();
    for (const text of ["a", "b", "c"]) log.append(chunk(text));

    const stream = reading(await handle(request("/events", { headers: { "last-event-id": "2" } })));

    expect(await stream.next()).toStartWith("id: 3\n");
    await stream.cancel();
  });

  test("names its session in every id, resumes a client of it, and starts one of another session over", async () => {
    const log = createEventLog(() => 0);
    for (const text of ["a", "b", "c"]) log.append(chunk(text));
    const handle = createProtocolHandler({
      log,
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      session: () => "2026-11-15T14-05-09Z-k3f9",
    });
    const from = async (lastSeen?: string) => {
      const headers = lastSeen === undefined ? {} : { "last-event-id": lastSeen };
      const stream = reading(await handle(request("/events", { headers })));
      const first = (await stream.next()).split("\n")[0];
      await stream.cancel();
      return first;
    };

    expect(await from()).toBe("id: 2026-11-15T14-05-09Z-k3f9/1");
    expect(await from("2026-11-15T14-05-09Z-k3f9/2")).toBe("id: 2026-11-15T14-05-09Z-k3f9/3");
    expect(await from("2026-11-14T09-00-00Z-a1b2/2")).toBe("id: 2026-11-15T14-05-09Z-k3f9/1");
    expect(await from("2")).toBe("id: 2026-11-15T14-05-09Z-k3f9/3");
  });

  test("ends a client's stream after its session's last event, and gives the next one to a new request", async () => {
    const first = createEventLog(() => 0);
    first.append(chunk("a"));
    let open = { log: first, session: "s1" };
    const handle = createProtocolHandler({
      log: () => open.log,
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      session: () => open.session,
      sessions: () => [],
    });
    const response = await handle(request("/events"));
    const second = createEventLog(() => 0);
    second.append(chunk("b"));
    first.append({ kind: "session_closed", session: "s1", next: "s2" });
    open = { log: second, session: "s2" };

    const text = await response.text();
    expect(text.split("\n").filter((line) => line.startsWith("id:"))).toEqual([
      "id: s1/1",
      "id: s1/2",
    ]);
    const again = reading(
      await handle(request("/events", { headers: { "last-event-id": "s1/2" } })),
    );
    expect((await again.next()).split("\n")[0]).toBe("id: s2/1");
    await again.cancel();
  });

  test("serves this folder's sessions at /sessions, when it has them", async () => {
    const listed = [
      {
        session: "s1",
        title: "Hi",
        conversations: 1,
        prompts: 1,
        started: 1,
        lastUsed: 2,
        bytes: 3,
        open: true,
      },
    ];
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      sessions: () => listed,
    });
    const response = await handle(request("/sessions"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(listed);
    const { handle: without } = setup();
    expect((await without(request("/sessions"))).status).toBe(404);
    expect((await handle(request("/sessions", { without: ["authorization"] }))).status).toBe(401);
  });

  test("serves the prompts at /prompts behind the token, when it has them", async () => {
    const listed = [{ name: "notes", from: "yours" as const, file: "/p/notes.md", text: "Hi" }];
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      prompts: () => listed,
    });
    expect(await (await handle(request("/prompts"))).json()).toEqual(listed);
    expect((await handle(request("/prompts", { without: ["authorization"] }))).status).toBe(401);
    const { handle: without } = setup();
    expect((await without(request("/prompts"))).status).toBe(404);
  });

  test("says a refusal's detail after its own words", async () => {
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({
        refused: "unusable_settings",
        detail: "TRANSPARENTTY_MAX_ROUNDS must be 1 or more.",
      }),
    });
    const save = { kind: "save_settings", set: { TRANSPARENTTY_MAX_ROUNDS: "0" } };
    const response = await handle(command(JSON.stringify(save)));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      problem: "The settings were not saved: TRANSPARENTTY_MAX_ROUNDS must be 1 or more.",
    });
  });

  test("serves the settings at /settings behind the token, when it has them", async () => {
    const listing = {
      file: "/c/transparentty/settings.json",
      settings: [{ name: "OPENAI_BASE_URL" as const, source: "file" as const, value: "m" }],
    };
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      settings: () => listing,
    });
    expect(await (await handle(request("/settings"))).json()).toEqual(listing);
    expect((await handle(request("/settings", { without: ["authorization"] }))).status).toBe(401);
    const { handle: without } = setup();
    expect((await without(request("/settings"))).status).toBe(404);
  });

  test("serves the closed sessions at /sessions/closed behind the token, when it has them", async () => {
    const closed = [
      {
        session: "s1",
        title: "first",
        conversations: 1,
        prompts: 1,
        started: 0,
        lastUsed: 0,
        bytes: 9,
        open: false,
      },
    ];
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      closedSessions: () => closed,
    });
    expect(await (await handle(request("/sessions/closed"))).json()).toEqual(closed);
    expect((await handle(request("/sessions/closed", { without: ["authorization"] }))).status).toBe(
      401,
    );
  });

  test("serves the agents at /agents behind the token, when it has them", async () => {
    const listed = [
      {
        name: "notes",
        from: "yours" as const,
        file: "/a/notes.json",
        problems: ["It is not JSON"],
      },
    ];
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      agents: () => listed,
    });
    expect(await (await handle(request("/agents"))).json()).toEqual(listed);
    expect((await handle(request("/agents", { without: ["authorization"] }))).status).toBe(401);
    const { handle: without } = setup();
    expect((await without(request("/agents"))).status).toBe(404);
  });

  test("tries proposed rules at /rules/try behind the token, and lists every problem with them", async () => {
    const given: unknown[] = [];
    const handle = createProtocolHandler({
      log: createEventLog(() => 0),
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
      tryRules: (value) => {
        given.push(value);
        return JSON.stringify(value).includes("bad")
          ? { ok: false, problems: ["rule 1 (bad): no tool, path or command"] }
          : { ok: true, tried: { calls: 2, differ: 1 } };
      },
    });
    const trying = (body: string, headers: Record<string, string> = {}, without: string[] = []) =>
      handle(
        request("/rules/try", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body,
          without,
        }),
      );

    const tried = await trying('{"rules": []}');
    expect(tried.status).toBe(200);
    expect(await tried.json()).toEqual({ calls: 2, differ: 1 });
    expect(given).toEqual([{ rules: [] }]);

    const refused = await trying('{"rules": [{"id": "bad"}]}');
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      problem: "The rules do not fit",
      problems: ["rule 1 (bad): no tool, path or command"],
    });
    expect((await trying("not json")).status).toBe(400);
    expect((await trying("{}", { "content-type": "text/plain" })).status).toBe(415);
    expect((await trying("{}", {}, ["authorization"])).status).toBe(401);
    const { handle: without } = setup();
    expect(
      (
        await without(
          request("/rules/try", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          }),
        )
      ).status,
    ).toBe(404);
  });

  test("keeps an event on one data line even when its text has line breaks", async () => {
    const { handle, log } = setup();
    log.append(chunk("event: ping\r\ndata: {}\n\n"));

    const stream = reading(await handle(request("/events")));

    expect((await stream.next()).split("\n")).toHaveLength(4);
    await stream.cancel();
  });

  test("stops listening to the log when the client goes away", async () => {
    const { handle, log, listeners } = setup();
    const stream = reading(await handle(request("/events")));
    expect(listeners()).toBe(1);

    await stream.cancel();

    expect(listeners()).toBe(0);
    expect(() => log.append(chunk("nobody is reading"))).not.toThrow();
  });

  test("reads the log only as fast as the client takes records, so a slow client holds no copy of it", async () => {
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
    const handle = createProtocolHandler({
      log: watched,
      token: TOKEN,
      port: PORT,
      submit: () => ({ accepted: 1 }),
    });
    const text = "x".repeat(64 * 1024);
    for (let n = 0; n < 64; n += 1) log.append(chunk(text));
    const record = `id: 1\ndata: ${JSON.stringify(log.since(0, 1)[0])}\n\n`.length;

    const stream = reading(await handle(request("/events")));
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Nothing read yet: the stream holds what fits under its mark, and the rest stays in the log.
    expect(given).toBeGreaterThanOrEqual(Math.floor(STREAM_HIGH_WATER_BYTES / record));
    expect(given).toBeLessThanOrEqual(Math.ceil(STREAM_HIGH_WATER_BYTES / record) + 1);
    const ids: number[] = [];
    for (let n = 0; n < 64; n += 1) ids.push(Number(/^id: (\d+)/.exec(await stream.next())?.[1]));
    expect(ids).toEqual(Array.from({ length: 64 }, (_, n) => n + 1));
    await stream.cancel();
  });

  test("waits for the next event when it has given every one, and ends the wait when the client goes away", async () => {
    const { handle, log, listeners } = setup();
    log.append(chunk("only"));
    const stream = reading(await handle(request("/events")));
    await stream.next();
    const waiting = stream.next();

    const later = log.append(chunk("later"));

    expect(await waiting).toBe(`id: 2\ndata: ${JSON.stringify(later)}\n\n`);
    await stream.cancel();
    expect(listeners()).toBe(0);
  });

  test.each(["abc", "-1", "1.5", "", "1e3"])("answers 400 to Last-Event-ID %p", async (id) => {
    const { handle, listeners } = setup();

    const response = await handle(request("/events", { headers: { "last-event-id": id } }));

    expect(response.status).toBe(400);
    expect(listeners()).toBe(0);
  });
});

describe("POST /commands", () => {
  test("hands a valid command over and answers with the event that recorded it", async () => {
    const { handle, commands } = setup({ accepted: 7 });

    const response = await handle(command('{"kind":"prompt","text":"Say hello"}'));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ event: 7 });
    expect(commands).toEqual([{ kind: "prompt", text: "Say hello" }]);
  });

  test("accepts a content type that also names a character set", async () => {
    const { handle } = setup();

    const response = await handle(
      command('{"kind":"prompt","text":"hi"}', {
        "content-type": "application/json; charset=utf-8",
      }),
    );

    expect(response.status).toBe(202);
  });

  test("answers 409 when a prompt is already being answered", async () => {
    const { handle } = setup({ refused: "busy" });

    const response = await handle(command('{"kind":"prompt","text":"hi"}'));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      problem: "A prompt is already being answered by that agent",
    });
  });

  test("hands a cancel command over like any other, and answers with every stop it recorded", async () => {
    const { handle, commands } = setup({ accepted: [12, 13] });

    const response = await handle(command('{"kind":"cancel"}'));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ events: [12, 13] });
    expect(commands).toEqual([{ kind: "cancel" }]);
  });

  test("hands a fork command over with the item it names, and a prompt with its conversation", async () => {
    const { handle, commands } = setup({ accepted: 32 });

    const fork = await handle(command('{"kind":"fork","after":21}'));
    await handle(command('{"kind":"prompt","text":"hi","conversation":32}'));

    expect(await fork.json()).toEqual({ event: 32 });
    expect(commands).toEqual([
      { kind: "fork", after: 21 },
      { kind: "prompt", text: "hi", conversation: 32 },
    ]);
  });

  test.each([
    ["idle", "No reply is being awaited"],
    ["stopping", "The reply is already being stopped"],
    ["unknown_item", "That agent holds no item with that id"],
    ["no_change", "The item is already in that state"],
    ["unknown_conversation", "The log holds no agent with that id"],
    ["arriving", "The reply that holds that item is still arriving"],
  ] as const)("answers 409 and says why when a cancel is refused as %s", async (refused, why) => {
    const { handle } = setup({ refused });

    const response = await handle(command('{"kind":"cancel"}'));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ problem: why });
  });

  test("hands a remove command over with the item it names", async () => {
    const { handle, commands } = setup({ accepted: 61 });

    const response = await handle(command('{"kind":"remove","item":26}'));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ event: 61 });
    expect(commands).toEqual([{ kind: "remove", item: 26 }]);
  });

  test("answers 400 to a remove command that names no item", async () => {
    const { handle, commands } = setup();

    const response = await handle(command('{"kind":"remove"}'));

    expect(response.status).toBe(400);
    expect(commands).toEqual([]);
  });

  test.each([
    ["text/plain", '{"kind":"prompt","text":"hi"}', 415],
    ["application/json", '{"kind":"prompt",', 400],
    ["application/json", '{"kind":"shell","text":"ls"}', 400],
    ["application/json", '{"kind":"prompt","text":""}', 400],
    ["application/json", "x".repeat(1_000_001), 413],
  ])("answers a %s body that is not a command with its own status", async (type, body, status) => {
    const { handle, commands } = setup();

    const response = await handle(command(body, { "content-type": type }));

    expect(response.status).toBe(status);
    expect(await response.json()).toHaveProperty("problem");
    expect(commands).toEqual([]);
  });
});

describe("anything else", () => {
  test.each([
    ["GET", "/nothing-here"],
    ["GET", "/commands"],
    ["POST", "/events"],
    ["DELETE", "/events"],
  ])("answers 404 to %s %s", async (method, path) => {
    const { handle } = setup();

    const response = await handle(request(path, { method }));

    expect(response.status).toBe(404);
  });
});
