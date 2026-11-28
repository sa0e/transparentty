# ADR-0009: The local protocol and its security boundary

**Status:** Accepted, amended by [ADR-0010](0010-gui-in-react-served-by-the-agent.md) (the Origin rule, pages served without the token, a token from configuration) and by [ADR-0011](0011-panel-workspace-with-dockview.md) (the port can be fixed in configuration)
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

[ADR-0007](0007-graphical-interface-in-web-technology.md) made the graphical interface a separate process that talks to the agent over a local protocol: events out, commands in. It left the transport open, and its item 8 asked only that the server bind to loopback and require a token.

The [landscape check](../research/2026-11-11-agent-harness-landscape.md) showed that this is not enough. A server on loopback can be reached by any web page in the user's browser and by every other user of the machine, and the report lists five agent products with a vulnerability of this kind. `architecture.md` therefore asks for more: no listener unless the user asks, the token checked before the first message, and the Origin and Host of every connection validated.

The project's own rules narrow the choice of transport. `src/` uses web-standard and `node:` APIs only, and Node has no WebSocket server built in.

## Decision

Chosen by the owner:

1. **The transport is server-sent events for events and HTTP POST for commands.** `GET /events` is one long-lived response; `POST /commands` takes one command per request.
2. **A client presents the token in a header on every request**: `Authorization: Bearer <token>`. It is never accepted from the URL or from a cookie.
3. **The token is printed once on stderr when the server starts.** It is never appended to the event log.
4. **Events out and the prompt command arrive in one increment**, not two.

Proposed alongside, shown to the owner in the brief and not objected to:

5. **Nothing listens unless the user passes `--serve`.** The listener binds to `127.0.0.1` on a port the operating system chooses.
6. **Every request passes three checks on its headers, in this order, before its body is read or a route is chosen:**
   - **Host.** The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`. This stops DNS rebinding, where a site points its own name at 127.0.0.1.
   - **Origin.** A request that carries an `Origin` header is refused. Browsers add it to every request a page makes to another site, so this refuses all web pages. There is no allow-list yet and no CORS header is ever sent; a preflight is refused like any other request.
   - **Token.** The header must match exactly. Both sides are hashed and the digests compared in constant time.
7. **A refused request gets `403` (host, origin) or `401` (token) with an empty body.** The reason goes to the log as a `server_request_refused` event with the method, the path and the origin. The log records the first 100 refusals and marks the last, so a hostile page cannot fill memory.
8. **The event stream is the log, unchanged**: one SSE record per event, `id:` the event id and `data:` the event as JSON. A client that sends `Last-Event-ID: n` gets the events after `n`. Both map onto `since` followed by `subscribe`, which run without a gap.
9. **A command is validated in core before it is acted on** (`parseCommand`). The only command is `{ "kind": "prompt", "text": "…" }`. It is answered with `202` and the id of the `prompt_submitted` event; its result arrives as events.
10. **One prompt at a time.** A prompt that arrives while another is being answered gets `409`. There is no queue.
11. **A prompt is an event whatever its source**: `prompt_submitted` carries `source: "command_line" | "client"`.
12. **The checks and routes are a function from a web `Request` to a `Response`** (`src/server/handler.ts`), tested without a socket. `src/server/listener.ts` binds the port with `node:http` and converts.

This replaces item 8 of ADR-0007.

## Options considered

Transport:

| Option                  | For                                                                                   | Against                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **SSE and POST**        | `node:http` alone; the format the project already parses; reconnect maps onto `since` | Two channels; a command's result is found by watching the stream               |
| WebSocket, hand-written | One two-way connection                                                                | Handshake and framing by hand, about 150 lines; CORS does not cover WebSockets |
| WebSocket, `ws` package | Least code                                                                            | The first runtime dependency in `src/`, for something hand-written elsewhere   |

How the token travels:

| Option                   | For                                                      | Against                                                                                 |
| ------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Authorization header** | A page on another site cannot set it without a preflight | The browser's `EventSource` cannot set headers; the GUI reads the stream itself         |
| Cookie after an exchange | `EventSource` works unchanged                            | A login endpoint; the Origin check becomes the main defence against cross-site requests |
| Query string             | Simplest                                                 | URLs end up in history, logs and pasted links                                           |

How the token reaches the user:

| Option              | For                                       | Against                                                   |
| ------------------- | ----------------------------------------- | --------------------------------------------------------- |
| **Print on stderr** | Simple; enough for curl and a browser tab | The token stays in terminal scrollback                    |
| Owner-only file     | Nothing secret on screen                  | A filesystem adapter now; a browser tab cannot read files |
| Both                | Most convenient                           | The secret is in two places                               |

## Trade-off analysis

The three checks overlap on purpose. A token in a header already defeats both browser attacks: a page on another site cannot set the header without a preflight, and a rebound name does not know the token. The Host and Origin checks cost a few lines and mean that one later change, such as moving the token into a cookie, does not open the server on its own.

Refusing every `Origin` is stricter than the GUI will be able to live with, since its pages will be served from somewhere. That is deliberate: the allow-list and the CORS answers that go with it are designed together with the choice of where those pages come from, in the next increment, and until then no web page can connect at all.

The header choice gives up `EventSource`, the browser's ready-made SSE client with automatic reconnection. The GUI reads the stream with `fetch` and reconnects itself, sending `Last-Event-ID`. The project already has an SSE parser.

Printing the token contradicts a literal reading of "always redact credentials". The rule is about credentials the harness is given; this one the harness issues, and the user needs it to connect. It is kept out of the log, so it is never sent to a client or, later, written to a session file.

## Consequences

- The agent can run as a long-lived process. Without `--serve` its output is unchanged: ten offline captures match the previous increment byte for byte.
- **Only non-browser clients can connect for now.** A GUI page is refused until an origin allow-list exists.
- **The token does not defend against the user's own account.** A process running as the same user can read the terminal or the process's memory.
- **A client that connects and does not read makes memory grow.** There is no limit on what is queued for a slow client.
- **The stopgap timeout still ends the program.** A call that hits it is recorded as `reply_failed` and then stops the process, and the server with it. Milestone 3 replaces the timeout.
- **An event id means something only within one log.** A client that reconnects to a restarted agent with an old `Last-Event-ID` gets the wrong events or none. This needs a log identity, which arrives with sessions.
- Commands refused after the checks (`400`, `409`, `413`, `415`) are answered to the client and not recorded as events. Clients connecting and going away are not recorded either.
- The path and origin of a refused request are chosen by the sender. They are stored cut to 200 characters, and the terminal spells out any control character in them.
- There are no keep-alive records, no protocol version, and no TLS.
- `listener.ts` has no unit test, because tests may not open sockets. It was checked by hand with curl against an offline stand-in for the API.
- _2026-11-26: the stream's response carries `x-log-head`, the id of the log's last event as the stream opens (0 for an empty log). A client knows from it when it has caught up. The page holds the events up to there and takes them in one piece, so a session's history is drawn once, at its end, where before it was drawn as it replayed, piece by piece. The records are unchanged, and a client that ignores the header behaves as before._
- Not re-verified: the five advisories in the landscape report were read through a summarizing tool. This design rests on how browsers treat `Host`, `Origin`, preflights and request headers, not on those reports.

## Revisit when

- The GUI's pages have an origin (the next increment): add the allow-list, answer preflights for it, and decide whether the agent serves the pages itself.
- Cancellation and conversation arrive (Milestone 3): add the commands, replace the `409` with whatever the conversation needs, and link a reply to the prompt that asked for it. _The link is ADR-0014. The cancel command is [ADR-0015](0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md), which keeps the `409` for a second prompt and adds one for a cancel with nothing to stop._
- Tools arrive (Milestone 5): the server can then cause shell commands to run. Review the boundary again before that, including whether approval settings may ever be changed through it. _The review is Milestone 6's first increment ([ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), 2026-11-14), before any tool that reads a file or runs a command. Milestone 6 sends one decision per call through the server, never a setting. Done on 2026-11-14: [the review](../research/2026-11-14-local-server-review.md) found nine things, fixed three and handed three to later increments as rules._
- Sessions are persisted (Milestone 8): give the log an identity so a stale `Last-Event-ID` is detected. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15: every run is a session with an id, and the server's event ids carry it._
- The GUI is packaged: decide how the desktop window receives the token without the user copying it. _Decided in [ADR-0033](0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md) on 2026-11-16: the shell makes the token, hands it to the agent in its environment, and opens the window on the address with the token in its fragment. The checks are unchanged._
- A client is slow in practice: bound what is queued for it. _Bounded on 2026-11-14, before it was seen in use: a client's stream is a cursor into the log, filled under a mark of 1 MiB, and the listener waits for the socket to drain (the review, finding 1). The bytes sent are unchanged._
