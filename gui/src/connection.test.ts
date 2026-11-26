import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import {
  type ConnectionStatus,
  fetchAgents,
  fetchPrompts,
  fetchSessions,
  followEvents,
  sendCommand,
  tryRules,
} from "./connection.ts";

const chunk = (id: number): AgentEvent => ({ id, time: 0, kind: "wire_response_chunk", text: "x" });
const record = (event: AgentEvent, session?: string): string =>
  `id: ${session === undefined ? "" : `${session}/`}${event.id}\ndata: ${JSON.stringify(event)}\n\n`;

/** A response whose body delivers `pieces` and then ends, as a dropped connection would. */
function stream(...pieces: string[]): Response {
  return streamFrom(undefined, ...pieces);
}

/** The same, from an agent whose log went as far as `head` when the stream opened. */
function streamFrom(head: number | undefined, ...pieces: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
        controller.close();
      },
    }),
    {
      headers: {
        "content-type": "text/event-stream",
        ...(head === undefined ? {} : { "x-log-head": `${head}` }),
      },
    },
  );
}

/**
 * Follows the stream against a list of answers, one per attempt, and stops
 * after the last one. An answer may be a response or an error to throw.
 */
async function follow(answers: Array<Response | Error>, after = 0) {
  const leaving = new AbortController();
  const requests: Array<Record<string, string>> = [];
  const events: number[] = [];
  /** The ids of each call's events: what arrived together. */
  const together: number[][] = [];
  const statuses: ConnectionStatus[] = [];
  const waits: number[] = [];
  let newSessions = 0;

  await followEvents({
    token: "the-token",
    after,
    onEvents: (arrived) => {
      together.push(arrived.map((event) => event.id));
      for (const event of arrived) events.push(event.id);
    },
    onStatus: (status) => statuses.push(status),
    onNewSession: () => {
      newSessions += 1;
    },
    signal: leaving.signal,
    fetch: (async (_url: string, init: RequestInit) => {
      requests.push(init.headers as Record<string, string>);
      const answer = answers[requests.length - 1];
      if (answer === undefined || answer instanceof Error) throw answer ?? new Error("no answer");
      return answer;
    }) as unknown as typeof fetch,
    wait: async (milliseconds) => {
      waits.push(milliseconds);
      if (requests.length >= answers.length) leaving.abort();
    },
  });
  return { requests, events, together, statuses, waits, newSessions };
}

describe("followEvents", () => {
  test("hands on what the log already held in one piece, then each piece as it arrives", async () => {
    const { together } = await follow([
      streamFrom(3, record(chunk(1)), record(chunk(2)), record(chunk(3)), record(chunk(4))),
    ]);

    expect(together).toEqual([[1, 2, 3], [4]]);
  });

  test("keeps what a stream gave before it ended short of the log's head", async () => {
    const { requests, together } = await follow([
      streamFrom(5, record(chunk(1)), record(chunk(2))),
      streamFrom(5, record(chunk(3)), record(chunk(4)), record(chunk(5))),
    ]);

    expect(together).toEqual([
      [1, 2],
      [3, 4, 5],
    ]);
    expect(requests[1]?.["last-event-id"]).toBe("2");
  });

  test("hands on each piece as it arrives when the agent names no head", async () => {
    const { together } = await follow([stream(record(chunk(1)), record(chunk(2)))]);

    expect(together).toEqual([[1], [2]]);
  });

  test("names the session it follows when it asks again, and stops when the agent runs another", async () => {
    const { requests, events, newSessions } = await follow([
      stream(record(chunk(1), "s1"), record(chunk(2), "s1")),
      stream(record(chunk(3), "s1")),
      stream(record(chunk(1), "s2"), record(chunk(2), "s2")),
    ]);

    expect(requests.map((headers) => headers["last-event-id"])).toEqual([
      undefined,
      "s1/2",
      "s1/3",
    ]);
    expect(events).toEqual([1, 2, 3]);
    expect(newSessions).toBe(1);
  });

  test("presents the token and hands on each event of the stream", async () => {
    const { requests, events, statuses } = await follow([
      stream(record(chunk(1)), record(chunk(2))),
    ]);

    expect(requests[0]).toEqual({ authorization: "Bearer the-token" });
    expect(events).toEqual([1, 2]);
    expect(statuses.slice(0, 2)).toEqual(["connecting", "connected"]);
  });

  test("puts an event together from pieces cut anywhere", async () => {
    const whole = record(chunk(1)) + record(chunk(2));

    const { events } = await follow([
      stream(whole.slice(0, 30), whole.slice(30, 31), whole.slice(31)),
    ]);

    expect(events).toEqual([1, 2]);
  });

  test("connects again when the stream ends, asking only for what it has not seen", async () => {
    const { requests, events, statuses } = await follow([
      stream(record(chunk(1)), record(chunk(2))),
      stream(record(chunk(3))),
    ]);

    expect(requests[1]).toEqual({ authorization: "Bearer the-token", "last-event-id": "2" });
    expect(events).toEqual([1, 2, 3]);
    expect(statuses).toEqual(["connecting", "connected", "reconnecting", "connected"]);
  });

  test("asks again at once, still connected, when the stream ends after its session's last event", async () => {
    const closed: AgentEvent = {
      id: 3,
      time: 0,
      kind: "session_closed",
      session: "s1",
      next: "s2",
    };

    const { requests, statuses, waits, newSessions } = await follow([
      stream(record(chunk(1), "s1"), record(chunk(2), "s1"), record(closed, "s1")),
      stream(record(chunk(1), "s2")),
    ]);

    expect(requests[1]?.["last-event-id"]).toBe("s1/3");
    expect(waits).toEqual([]);
    expect(statuses).toEqual(["connecting", "connected", "connected"]);
    expect(newSessions).toBe(1);
  });

  test("starts after the events the page already holds", async () => {
    const { requests } = await follow([stream()], 41);

    expect(requests[0]?.["last-event-id"]).toBe("41");
  });

  test("drops an event it was sent a second time", async () => {
    const { events } = await follow([stream(record(chunk(1)), record(chunk(1)), record(chunk(2)))]);

    expect(events).toEqual([1, 2]);
  });

  test("waits longer after each failure in a row, up to a limit", async () => {
    const down = new TypeError("connection refused");

    const { waits, statuses } = await follow([down, down, down, down, down, down]);

    expect(waits).toEqual([500, 1000, 2000, 5000, 5000, 5000]);
    expect(statuses).toEqual(["connecting", ...Array(5).fill("reconnecting")]);
  });

  test("starts the waits over once a connection has worked", async () => {
    const down = new TypeError("connection refused");

    const { waits } = await follow([down, down, stream(record(chunk(1))), down]);

    expect(waits).toEqual([500, 1000, 500, 1000]);
  });

  test("stops for good when the agent refuses the token", async () => {
    const { requests, statuses, waits } = await follow([
      new Response(null, { status: 401 }),
      stream(record(chunk(1))),
    ]);

    expect(requests).toHaveLength(1);
    expect(statuses).toEqual(["connecting", "refused"]);
    expect(waits).toEqual([]);
  });

  test("treats any other error status as a failed attempt and tries again", async () => {
    const { events, statuses } = await follow([
      new Response("{}", { status: 404 }),
      stream(record(chunk(1))),
    ]);

    expect(events).toEqual([1]);
    expect(statuses).toEqual(["connecting", "reconnecting", "connected"]);
  });
});

describe("sendCommand", () => {
  function answering(response: Response | Error) {
    const sent: RequestInit[] = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      sent.push(init);
      if (response instanceof Error) throw response;
      return response;
    }) as unknown as typeof fetch;
    return { sent, fetcher };
  }

  test("posts the command as JSON with the token, and returns the event that recorded it, as a list", async () => {
    const { sent, fetcher } = answering(Response.json({ event: 8 }, { status: 202 }));

    const result = await sendCommand("the-token", { kind: "prompt", text: "hi" }, fetcher);

    expect(result).toEqual({ ok: true, events: [8] });
    expect(sent[0]).toEqual({
      method: "POST",
      headers: { authorization: "Bearer the-token", "content-type": "application/json" },
      body: '{"kind":"prompt","text":"hi"}',
    });
  });

  test("returns every event a stop recorded", async () => {
    const { fetcher } = answering(Response.json({ events: [40, 41] }, { status: 202 }));

    expect(await sendCommand("the-token", { kind: "cancel" }, fetcher)).toEqual({
      ok: true,
      events: [40, 41],
    });
  });

  test.each([
    [
      Response.json({ problem: "A prompt is already being answered" }, { status: 409 }),
      "A prompt is already being answered",
    ],
    [new Response(null, { status: 401 }), "The harness refused the token"],
    [new Response("not json", { status: 500 }), "HTTP 500"],
    [new TypeError("connection refused"), "The harness could not be reached"],
  ])("says why a command was not taken", async (response, problem) => {
    const { fetcher } = answering(response);

    const result = await sendCommand("the-token", { kind: "prompt", text: "hi" }, fetcher);

    expect(result).toEqual({ ok: false, problem });
  });
});

describe("fetchSessions", () => {
  test("asks for the list with the token, and returns it", async () => {
    const asked: Array<[string, RequestInit]> = [];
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
    const fetcher = (async (url: string, init: RequestInit) => {
      asked.push([url, init]);
      return Response.json(listed);
    }) as unknown as typeof fetch;

    expect(await fetchSessions("the-token", fetcher)).toEqual({ ok: true, sessions: listed });
    expect(asked).toEqual([["/sessions", { headers: { authorization: "Bearer the-token" } }]]);
  });

  test("says why there is no list: a refused token, an answer that is not one, no agent", async () => {
    const answer = (response: Response | Error) =>
      (async () => {
        if (response instanceof Error) throw response;
        return response;
      }) as unknown as typeof fetch;

    expect(await fetchSessions("t", answer(new Response(null, { status: 401 })))).toEqual({
      ok: false,
      problem: "The harness refused the token",
    });
    expect(await fetchSessions("t", answer(Response.json({ problem: "x" })))).toEqual({
      ok: false,
      problem: "HTTP 200",
    });
    expect(await fetchSessions("t", answer(new Error("down")))).toEqual({
      ok: false,
      problem: "The harness could not be reached",
    });
    expect(await fetchSessions("t", answer(Response.json([], { status: 500 })))).toEqual({
      ok: false,
      problem: "HTTP 500",
    });
    expect(await fetchSessions("t", answer(new Response("not json")))).toEqual({
      ok: false,
      problem: "HTTP 200",
    });
  });
});

describe("tryRules", () => {
  const answering = (response: Response | Error) => {
    const sent: Array<[string, RequestInit]> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      sent.push([url, init]);
      if (response instanceof Error) throw response;
      return response;
    }) as unknown as typeof fetch;
    return { sent, fetcher };
  };

  test("posts the proposed rules with the token, and returns what was tried", async () => {
    const tried = { sessions: [], calls: 0, differ: 0, unreadable: 0 };
    const { sent, fetcher } = answering(Response.json(tried));

    expect(await tryRules("the-token", { rules: [] }, fetcher)).toEqual({ ok: true, tried });
    expect(sent).toEqual([
      [
        "/rules/try",
        {
          method: "POST",
          headers: { authorization: "Bearer the-token", "content-type": "application/json" },
          body: '{"rules":[]}',
        },
      ],
    ]);
  });

  test("gives every problem with the rules, or why there is no answer", async () => {
    const refused = answering(
      Response.json({ problem: "The rules do not fit", problems: ["a", "b"] }, { status: 400 }),
    );
    expect(await tryRules("t", {}, refused.fetcher)).toEqual({ ok: false, problems: ["a", "b"] });
    const wrong = answering(Response.json({ problem: "Not JSON" }, { status: 400 }));
    expect(await tryRules("t", {}, wrong.fetcher)).toEqual({ ok: false, problems: ["Not JSON"] });
    const away = answering(new Error("down"));
    expect(await tryRules("t", {}, away.fetcher)).toEqual({
      ok: false,
      problems: ["The harness could not be reached"],
    });
  });
});

describe("fetchPrompts", () => {
  test("asks for the prompts with the token, and says why there are none", async () => {
    const listed = [{ name: "notes", from: "yours" as const, file: "/p/notes.md", text: "Hi" }];
    const asked: string[] = [];
    const answer = (response: Response) =>
      (async (url: string) => {
        asked.push(url);
        return response;
      }) as unknown as typeof fetch;

    expect(await fetchPrompts("t", answer(Response.json(listed)))).toEqual({
      ok: true,
      prompts: listed,
    });
    expect(asked).toEqual(["/prompts"]);
    expect(await fetchPrompts("t", answer(new Response(null, { status: 401 })))).toEqual({
      ok: false,
      problem: "The harness refused the token",
    });
  });
});

describe("fetchAgents", () => {
  test("asks for the agents with the token, each with its memory, and says why there are none", async () => {
    const listed = [
      {
        name: "reviewer",
        from: "project" as const,
        file: "/w/.transparentty/agents/reviewer.json",
        memory: { file: "/m/projects/w-1/reviewer.md", text: "" },
      },
    ];
    const asked: string[] = [];
    const answer = (response: Response) =>
      (async (url: string) => {
        asked.push(url);
        return response;
      }) as unknown as typeof fetch;

    expect(await fetchAgents("t", answer(Response.json(listed)))).toEqual({
      ok: true,
      agents: listed,
    });
    expect(asked).toEqual(["/agents"]);
    expect(await fetchAgents("t", answer(Response.json({ not: "a list" })))).toEqual({
      ok: false,
      problem: "HTTP 200",
    });
  });
});
