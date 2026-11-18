# ADR-0014: A model call is an event, and the log is a tree under it

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

[ADR-0008](0008-agent-event-envelope-and-event-log.md) gave every event one optional parent, and used it for one thing: a response's events name their request. Everything else was related by order. Which reply answered which prompt, which request carried which choice of context, and which request a token count belonged to were all worked out from what came before what.

Order is enough while one thing happens at a time. Three things on the roadmap end that:

- **Retry** (Milestone 3) sends a second request for the same reply.
- **The tool loop** (Milestone 5) asks the model several times for one prompt.
- **Sub-agents** (Milestones 13 to 16) run calls at the same time.

Three readers paired events by order when this was decided: core's history, the Context panel and the History panel. The flow map direction in `architecture.md` asks for a tree that later structure can hang from.

ADR-0008 named the obstacle. The client reported its traffic to one observer for its whole life, so whoever recorded a request could not know what it was sent for.

## Decision

Decided by the owner:

1. **A model call is an event of its own, `model_call_started`.** It names the prompt it serves as its parent, and it carries the settings the call was made with (model, most tokens, thinking). It is the node that everything about the call hangs under.
2. **A reply's events name the model call as their parent**, not the request that produced them. That holds for `reply`, `reply_completed` and `reply_failed`.
3. **All three readers follow the links in the same increment that records them:** core's history, the Context panel and the History panel.

Shown in the brief and not objected to:

4. **The tree:**

   ```
   prompt_submitted
   └ model_call_started          [the prompt]
      ├ context_selected         [the call]
      ├ wire_request_sent        [the call]     one per attempt
      │   ├ context_sent         [the request]
      │   └ wire_response_*      [the request]
      ├ reply                    [the call]
      └ reply_completed | reply_failed   [the call]
   ```

5. **The observer is given per call.** `Provider.stream` takes it with each call, beside the signal. The turn makes a recorder for each call that knows the call's id, so each request is recorded under its call.

How it was carried out, reported after the code and not discussed before it:

6. **The client keeps an observer of its own**, used by a call that brings none. Nothing in the program gives it one any more. _Removed by the owner's choice at Milestone 4 increment 5 (2026-11-13), from both clients: an observer comes only with a call, and a call that brings none reports to nobody. The contract suite checks that every adapter reports to the call's observer._
7. **Core's history holds the replies that are arriving in a map, by call.** A reply whose events name no call is kept under no call, so a log without links reads as it did before.
8. **A request and a choice belong together when they name the same call.** A request that names no call has no choice the log can point to, and the History panel says so.
9. **A reply's token count goes to the newest request of the reply's call**, which is the one that was answered.

## Options considered

The node for a model call:

| Option                         | For                                                                       | Against                                                                 |
| ------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **A new `model_call_started`** | A node with its own name; a place for the settings the call was made with | One more event per call and one more kind for both interfaces to handle |
| The `context_selected` event   | Already recorded once per call, first; nothing new                        | A reply's parent would be an event named for choosing context           |
| Everything under the prompt    | One level; the least to write                                             | A retry or a second call for the same prompt could not be told apart    |

The parent of a reply's events:

| Option                       | For                                                         | Against                                                                              |
| ---------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **The model call**           | The turn already knows it; a reply sits beside its attempts | Which attempt produced the reply is read from order                                  |
| The request that produced it | Says which bytes each reply event came from                 | The turn must learn the request's id; a reply that fails before any request has none |

How a request learns what it belongs under:

| Option                             | For                                   | Against                                             |
| ---------------------------------- | ------------------------------------- | --------------------------------------------------- |
| **An observer per call**           | No shared state; two calls cannot mix | The port and the client each take one more argument |
| One recorder with a "current call" | Shorter; the port is untouched        | Wrong as soon as two calls run at once              |

## Trade-off analysis

I recommended the `context_selected` event as the node, because it needed no new kind. The owner chose a new event. Their choice gives the tree a node that says what it is, and it does not tie a call to a choice of context: a call that chooses nothing, or a choice that is shown before any call is made (the preview that `architecture.md` plans for Milestone 10), stays possible.

I recommended that core's history keep reading by order for now, since one reply arrives at a time. The owner chose to move all three readers. The change to the function that builds requests was proven the way increment 2a was: the terminal program's output, request bytes included, is identical before and after for ten recorded situations.

Hanging the reply under the call and not under the request keeps the turn simple, and it loses one fact: with a retry, which attempt produced the reply. The rule planned for retry (a request is retried only while no event of its reply has been handed on) makes that the last attempt, always.

## Consequences

- Every event of a turn except the prompt names a parent. `server_started` and `server_request_refused` name none; they belong to no prompt.
- A turn has one more event, so every id after a prompt is one higher than it was.
- `context_selected` is under its call, which closes the debt that it did not name the request it was made for: the two share a parent.
- The Conversation panel's own fold still reads by order. It was not one of the three, and it is a known debt that the page has two readings of a conversation.
- The marks "newer than the request" in the History panel still compare ids. That is order, and it is meant: newer means recorded later.
- **The log refuses a parent that is not an earlier event**, so a call's id must exist before anything is recorded under it. The turn appends the call first.
- The `Provider` port changed its signature after one increment in use. It is still shaped by one provider.
- **Not tried:** two calls at once. Core's history has a unit test with mixed events; nothing in the program can produce them yet.

## Revisit when

- Retry is built (Milestone 3, increment 6): add the relation from an attempt to the one it retries, which ADR-0008 expects, and check that "the newest request of the call" is still the one that was answered.
- The tool loop is built (Milestone 5): a tool call needs a parent. Decide whether it hangs under the call that asked for it or under the prompt. _Decided on 2026-11-13 in [ADR-0023](0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md): a tool run hangs under the model call that asked for it, and every model call of a prompt hangs under the prompt._
- Sub-agents arrive: decide what a sub-agent's first call names as its parent. _Decided on 2026-11-18 in [ADR-0039](0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md), decision 6: a subagent's `conversation_started` hangs under the run of the call that started it, so its first call names its prompt, which names the subagent, which names that run._
- A second relation is needed between two events: ADR-0008 says a kind adds a named field of its own.
