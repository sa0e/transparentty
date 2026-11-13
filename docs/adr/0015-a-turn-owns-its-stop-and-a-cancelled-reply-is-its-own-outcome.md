# ADR-0015: A turn owns its stop, and a cancelled reply is its own outcome

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

Until this increment nothing could stop a reply except ending the process. A fixed timeout of 120 seconds bounded every call as a stopgap. It bounded the whole stream, so a long reply would have been cut off, and in serve mode it ended the program, server and log included.

`architecture.md` asks for one cancellation path: a single `AbortSignal` per turn that reaches `fetch` and, later, every tool. Since [ADR-0014](0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md) the signal travels with each call beside the observer. What was missing was an owner for the switch, a way to ask, and a record of the asking.

Three interfaces can ask: a protocol client with a command, the page with a button, and the terminal with Ctrl-C.

## Decision

Decided by the owner:

1. **A cancelled reply has an outcome of its own.** Someone asking is recorded as `cancel_requested`, which names the prompt as its parent and says who asked (`client` or `interrupt`). The reply then ends as `reply_cancelled`, under its model call, naming the request in `by`. It is a third outcome beside `reply_completed` and `reply_failed`.
2. **A cancelled reply is treated like a failed one when a request is built:** it stays in the history as far as it arrived, it is left out of later requests with the reason `cancelled`, and its prompt is sent.
3. **A second prompt while a reply is arriving is still refused** with `409`. That rule is the harness's own; the provider would accept two requests at once. Two prompts at once with a split in the history is a fork, and is to get a design discussion of its own after Milestone 3.
4. **Ctrl-C stops the reply first.** While a reply is arriving it cancels the turn. With one prompt on the command line the program then ends with exit code 130. In serve mode the server keeps running, and Ctrl-C with nothing to stop ends the program.
5. **The page gets a Stop button and a status word.** The button takes the place of Send while a reply is awaited. The bar says Idle, Working or Stopping beside the connection's state.

Shown in the brief and not objected to:

6. **The turn owns the switch.** `createTurns` makes one `AbortController` per turn and hands its signal to every call of the turn. `turns.cancel(source)` records the request and then sets the switch off.
7. **The turn tells a cancellation from a failure by its own switch, not by the error.** If the turn was asked to stop, whatever is thrown afterwards ends the reply as cancelled. Core does not need to recognize the runtime's abort error.
8. **A request that comes too late changes nothing.** The log then holds `cancel_requested` followed by `reply_completed`.
9. **The fixed timeout is gone**, and with it the turn's `signal` option. Nothing bounds a stalled connection until someone cancels it.
10. **The command** is `{"kind":"cancel"}` on `POST /commands`, answered `202` with the id of the `cancel_requested` event, or `409` when there is no reply to stop.

How it was carried out, reported after the code and not discussed before it:

11. **A second request to stop the same turn is refused** as `stopping` and not recorded. In practice the first takes effect before a second arrives, and the second is refused as `idle`.
12. **A refused cancel is not an event**, like the other refused commands.
13. **The status is a fold over the log:** a model call is open from `model_call_started` until an outcome names it. The page claims a status only while it is connected.
14. **The terminal says that a client asked for the stop when the reply ends**, not when the request arrives, which is in the middle of a line. An interrupt typed into the terminal gets no line of its own.
15. **Ctrl-C a second time while the first is still stopping ends the program**, so a call that does not react to its signal cannot hold the terminal.

## Options considered

What the log records:

| Option                                  | For                                                      | Against                                                                  |
| --------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| **A request and an outcome of its own** | The log says who asked and that nothing went wrong       | A third outcome for the history, the selection and every panel to handle |
| A request, then `reply_failed`          | No new outcome; the history and the panels are untouched | A stop the user asked for is worded as a failure                         |
| `reply_failed` alone                    | Nothing to build                                         | The log does not say that anyone asked                                   |

A second prompt while a reply is arriving:

| Option                  | For                                         | Against                                                                            |
| ----------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Refused, fork later** | One rule; nothing is cancelled unasked      | Two steps to replace a reply                                                       |
| It replaces the reply   | One step for the common case                | A prompt sent by mistake, or by a second client, costs the reply that was arriving |
| It waits in a queue     | Nothing is lost                             | A queue, an event for it, a way to see and empty it; larger than the increment     |
| Design the fork first   | Cancellation and branches designed together | Cancellation waits for a design that changes what the history is                   |

Ctrl-C:

| Option                    | For                                   | Against                                                        |
| ------------------------- | ------------------------------------- | -------------------------------------------------------------- |
| **Stop the reply first**  | What agent command lines and REPLs do | In serve mode, quitting during a reply takes two presses       |
| Always end, on the record | Simple to explain                     | In serve mode a reply cannot be stopped without losing the log |
| Leave it alone            | Nothing to build                      | The process dies with nothing recorded                         |

## Trade-off analysis

The owner chose the recommended option each time. The second prompt took a round: they asked whether the `409` came from the provider, and whether two prompts could go out at once with a split in the history. It does not, and they could. What stands in the way is that "the conversation so far" would stop being one thing: a prompt would have to name what it continues, and the history would be read from a leaf upward. That changes [ADR-0013](0013-history-is-worked-out-from-the-event-log.md), so it was set aside as a piece of its own and not folded into cancellation.

Telling a cancellation by the turn's own switch has one cost: a real failure that happens after the request to stop is recorded as cancelled. The wire events still hold what happened to the request.

Removing the timeout follows the roadmap and trades one weak spot for another. Before, a long reply could be cut off at 120 seconds. Now a connection that stalls waits until someone cancels it, which nobody does in a script.

## Consequences

- The tree has one more branch: `cancel_requested` hangs under the prompt, beside the model call.
- Every reader of outcomes knows three: core's history, the selection, the terminal view, the Conversation panel's fold, the History panel's words.
- `main.ts` handles a signal for the first time, and has no unit tests. The handler is three lines and was tried by sending the signal.
- Exit code 130 is new.
- **Not known:** whether the provider stops generating when the connection closes, and what it bills for a cancelled reply. No live call was made.
- **Not tried:** Ctrl-C typed into a real terminal; the signal was sent to the process and to its process group.

## Revisit when

- Retry is built (Milestone 3, increment 6): a turn that is waiting between two attempts must stop too, and a stalled connection wants a timeout that counts silence, not the whole stream.
- Tools arrive (Milestone 5): the same signal reaches a running tool, and a cancelled tool call needs its own record.
- The fork is designed: decide whether a cancel names a branch. _It was designed on 2026-11-12 ([ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)): a request to stop names a conversation. Not built yet._
- A provider bills by the reply: find out what a cancelled reply costs.
