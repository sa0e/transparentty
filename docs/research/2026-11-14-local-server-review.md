# A review of the local server before tools run

Milestone 6's first increment, on 2026-11-14 ([ADR-0025](../adr/0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), decision 5). [ADR-0009](../adr/0009-local-protocol-and-its-security-boundary.md) asked for the boundary to be reviewed again before the server can cause shell commands to run, and [ADR-0023](../adr/0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md) placed that review before Milestone 6.

- **Read:**
  - the server: `src/server/handler.ts`, `listener.ts` and `pages.ts`;
  - the commands in `src/core/command.ts`, and the wiring in `src/main.ts`;
  - the page's token handling: `gui/src/token.ts`, `connection.ts` and `main.tsx`;
  - where the terminal prints text from the model and the tools: `src/ui/`.
- **Tried:** two scratch scripts against the real server under Bun 1.4.4, and the program in serve mode against the offline stand-in, read with curl.
- **The question:** what can someone holding the token do once Milestone 6's tools run, and who can come by the token?

## What a holder of the token can do

Everything the user can. Today a client with the token can prompt, stop, remove, restore, edit, split and start conversations, and read the whole log. From Milestone 6 on, it can also answer an ask with Allow. An allowed command runs as the user, so the token becomes as strong as the user's shell.

Three checks keep everyone else out, in this order, before a byte of a body is read:

| Caller                                   | Stopped by                                                      |
| ---------------------------------------- | --------------------------------------------------------------- |
| A site that points its name at 127.0.0.1 | Host: only `127.0.0.1:<port>` and `localhost:<port>` are served |
| A web page in the user's browser         | Origin: only the page this server served itself                 |
| Another program or user on the machine   | The token, compared as SHA-256 digests in constant time         |

The pages themselves are served without the token, since a browser cannot send one when an address is opened. They are this program's own built files and hold no secret.

## Findings

| #   | Finding                                                                                  | Verdict                               |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------- |
| 1   | A client that stops reading makes the agent's memory grow without limit                  | Fixed in this increment               |
| 2   | The socket half had no test                                                              | Fixed: tests over loopback            |
| 3   | The program's keys and token are in its environment, where a child process inherits them | ADR-0025, decision 8, in increment 5  |
| 4   | An allowed command can read the keys and the token anyway                                | Accepted limit; the values are masked |
| 5   | Text from the model and the tools reached the terminal with its control characters       | Fixed in this increment               |
| 6   | A decision could answer another call than the one its client showed                      | A rule for increment 3                |
| 7   | The page shows every text as text                                                        | Holds; a rule for increment 6         |
| 8   | The token may stay in the browser's history, and `.env` is readable by all               | Accepted on this machine              |
| 9   | Nothing limits how long a request may take to arrive                                     | Accepted; a debt                      |

### 1. A slow client

`streamEvents` queued every event for every client as it was appended, whether the client read or not, and `relay` wrote each piece to the socket without looking at what `write()` returned. Under Bun, `node:http` does report a full buffer: in a scratch test, `write()` returned false on every 1 MiB piece, `drain` fired, and 568 MB were held after 1.5 seconds of ignoring it.

Measured with the real server: a client that connected and read nothing, while 300 events of 1 MiB were appended, made the agent's memory grow by 336 MiB. With no client connected, it grew by 4 MiB. File contents and command output will make events that large.

**Fixed, by the owner's choice of a cursor.** Each client's stream is now a position in the log:

- an event is read and encoded only when the stream has room, under a mark of 1 MiB;
- the relay waits for `drain` before it reads the next piece.

What a slow client has not read yet stays in the log, which keeps every event anyway. The same run now grows by 7 MiB. The bytes on the wire are unchanged. The other options were closing a client that falls a set amount behind, which the page would answer by reconnecting with `Last-Event-ID`, and leaving it as a debt.

### 2. The socket half

`listener.ts` had no test, because tests may not open sockets. Finding 1 is in that half, and it shows how Bun's `node:http` behaves, which no stand-in shows.

**Fixed, by the owner's choice:** `src/server/listener.test.ts` starts the real server on loopback at a port the system picks. That is the one exception in `CLAUDE.md`. One test sends a request that passes the checks and one that does not. The other connects a client that reads nothing, appends 48 events of 1 MiB, and checks two things:

- the server took fewer than 24 of them from the log (it took 5 in three runs);
- once the client reads, every event arrives, in order.

With the wait for `drain` taken out, the same test fails, with all 49 taken.

### 3. The keys in the environment

Bun loads `.env` into the program's environment, as `--env-file` does, so `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `TRANSPARENTTY_SERVER_TOKEN` are there. A child process inherits the environment by default. With the token, a command could send the server commands of its own, its own decisions among them.

Nothing starts a child process today. ADR-0025, decision 8, already gives a command the user's environment without the program's own variables. That is built in increment 5.

### 4. An allowed command can read them anyway

Clearing the variables from the program after it starts would not hide them: `/proc/<pid>/environ` shows the environment as it was when the process started, and a command runs as the user. So `cat /proc/$PPID/environ` or `cat .env`, once allowed, prints both keys and the token. The read tools cannot reach either path: they keep to the program's folder, and `.env` is on their deny list (ADR-0025, decision 7).

This is a limit, accepted. The ask is the guard, and a command that runs as the user can do anything the user can. A sandbox is the fix ADR-0004 names. Two more points:

- **Allowing its own later asks gives a command nothing new.** An allowed command that used the token to answer them could already have done directly whatever it would be allowed to do.
- **The values can still be kept out of the model's view and the log.** By the owner's choice, every exact value of the program's own keys and token is masked in a tool's result before it is recorded, as `[the value of ANTHROPIC_API_KEY]`, and the result's event says how many were masked. It is built with the tools that give results, in increments 2, 4 and 5.

### 5. The terminal

The terminal printed tool results, reply text and reasoning as they came, with their control characters. A file holding escape codes could change the window's title, write the clipboard (OSC 52) or hide text, and a reply copied from such a file could do the same. Text from clients was already written out (`visible()` in `src/ui/server-notes.ts`).

**Fixed in this increment, by the owner's choice; my recommendation was to do it with the read tools.** Everything the terminal view prints passes through `printable()` (`src/ui/text.ts`):

- every C0 and C1 control character and DEL is written out as `\u001b` and the like;
- a line break and a tab are kept;
- a carriage return just before a line break is dropped.

The thirty offline captures are byte-identical before and after, `--wire` included.

### 6. Which call a decision answers

If Allow meant "whatever is waiting now", a click on a card the page had not yet replaced could allow a different call. **A rule for increment 3, mine:** a decision names the wait it answers by that wait's event id, and it is refused if that wait is no longer open.

### 7. The page

The page shows text from the model, the tools and the log as text: nothing in `gui/src` uses `innerHTML`. Its content security policy lets it run only scripts this server sends. The server reads the built pages once, when it starts, so a file the model writes into `gui/dist` changes nothing until the program is started again.

**A rule for increment 6:** the diff of a file change, and a command's live output, are text too.

### 8. The token outside the program

The page moves the token from the address into the tab's session storage and takes `#token=` out of the address bar. The address as first opened may still be in the browser's history and the address bar's suggestions. A fixed token in `.env` lives on disk, by the owner's choice in G1.

`.env` is readable by every user (mode 644). On this machine that is accepted: the home folder is 700, and there is one user account.

### 9. Slow requests

The server sets no limit on how long headers or a body may take to arrive, and none on how many connections stay open. Only a program on the same machine can do this, and such a program can slow the machine in other ways.

Accepted; it is in the known debts. A client needs the token before it can open the event stream.

## What a decision through the server may do

ADR-0009 asked "whether approval settings may ever be changed through it". Milestone 6 sends one decision per call through the server, and never a setting. Whether a rule may be added through the server is for Milestone 7. Such a rule would be as strong as the token.

## Not covered

- Browser extensions, which can read any page they are allowed on.
- Another program run by the same user, which can read the program's memory and the browser's storage.
- Characters that reorder text on screen (Unicode bidirectional controls). They cannot steer the terminal, but they can make a line read differently from what it holds.
