# ADR-0012: The context panel reads an outline of each request, which the agent records

**Status:** Accepted
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

Full control of the context is the project's headline goal (`architecture.md`, "Direction after the landscape check"). Its first layer is a panel that shows every item of a request as it was sent, with its size, read-only. This increment builds that panel. The plan for milestone G1 also named a history panel.

The event log already keeps each request as the bytes that were sent ([ADR-0008](0008-agent-event-envelope-and-event-log.md)). Those bytes are in one provider's format. Something has to turn them into rows, and the page may import only from `src/core/` ([ADR-0010](0010-gui-in-react-served-by-the-agent.md)).

The rule in `architecture.md` that a size is an estimate "unless the provider counts them" left open what the provider offers. It was looked up for this increment, in Anthropic's documentation on 2026-11-11, and not tried:

- The token counting endpoint takes the input of a whole request and returns one number, `input_tokens`. There is no count per message or per block.
- It is free, with a limit of its own (5,000 requests a minute at the lowest tier) that is separate from the limit on messages.
- The documentation calls the count an estimate and says it can include tokens the provider adds itself.
- The real count of a request's input arrives with the reply, in its usage. The log already holds it.

## Decision

Chosen by the owner:

1. **The agent records an outline of every request**, as a new event `context_sent` under the request's `wire_request_sent` event. The outline is made by the provider's adapter, which reads it back out of the bytes that were sent. It holds settings and items in words that fit any provider. The page draws it and knows no provider's format.
2. **Each item shows its size in characters, and the request shows the provider's own count of input tokens**, which arrives with the reply. No request is made to count anything.
3. **The history panel is left for Milestone 3**, when the agent keeps a history. G1 closes without it.
4. **One chosen request is shared by the Inspector and the Context panel.** Choosing in either shows it in both. Until the reader chooses, both show the newest.

Proposed alongside, shown to the owner in the brief and not objected to:

5. **Every top-level field of a request that is not the system prompt or the messages is a setting**, whatever its name, so that a field the adapter has never heard of still appears.
6. **A request the adapter cannot read is recorded as unread, with the reason.** It is not left out.

Not in the brief; they are how the above was carried out:

7. **The outline's types live in core** (`src/core/context.ts`), and the function that reads a request is a port, `RequestReader`. The wire recorder takes one as an optional second argument and `main.ts` passes the Anthropic adapter's. Core still calls no provider code by name.
8. **A reader that throws does not stop the request.** The recorder records the failure as an unread outline.
9. **Only shapes the adapter knows exactly become `text` or `thinking` items.** A message or block with any other field is kept whole as `other`, with the provider's name for it. A text block with a cache marker is therefore shown as `other (text)` today.
10. **A setting's value is kept as JSON text**, so that the number 1 and the text "1" stay apart.
11. **An item carries its text**, so the page can show it whole. The text is then in the log twice, once in the request and once in the outline.
12. **A reply's token count is given to the newest request that has none.** A reply does not name the request it answers (a debt recorded with ADR-0008), so the two are matched by order.
13. **The chosen request is kept in the page and is not an event**, like the arrangement of the panels ([ADR-0011](0011-panel-workspace-with-dockview.md)). It is the first state that two panels share, and it travels in the same React context as the event store.
14. **The Context panel has Previous, Next and Newest.** Newest gives up the choice, so the panels follow new requests again. The Inspector had no way to do that before.
15. **Choosing an item shows it whole under the list.** Items have no id yet; within one request they are told apart by their place.
16. **The terminal prints nothing for an outline.** It shows a request as it was sent, under `--wire`.
17. **A saved arrangement from before this increment does not have the new panel.** It stays closed until the reader opens it from the bar; their arrangement is not reset to show it.

## Options considered

Who turns a request into rows:

| Option                           | For                                                                             | Against                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **The agent records an outline** | Provider knowledge stays in the adapter; the outline is an event like any other | A new event kind and a core type designed before Milestone 3; item text is stored twice |
| The page reads the provider JSON | No change to the agent; about 60 lines less                                     | Presentation code knows one provider's format; a second reader with the second provider |
| A generic breakdown of any JSON  | No provider knowledge anywhere; smallest                                        | Rows are JSON paths, not items with a kind; nothing for evict or pin to build on        |

What size a row shows:

| Option                                   | For                                                         | Against                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Characters, and the provider's total** | Every number is exact and its source named; no new requests | No tokens per item                                                                                   |
| Tokens per item from the provider        | The unit the provider bills in                              | One extra request per item on every request; estimates; the parts do not add up to the total         |
| Tokens per item, estimated               | No requests                                                 | There is no local tokenizer for Claude; the documentation puts other tokenizers 15 to 20 percent off |

The history panel:

| Option                     | For                                                | Against                                                        |
| -------------------------- | -------------------------------------------------- | -------------------------------------------------------------- |
| The record, entry by entry | Shows today that history grows and requests do not | Built in the page from events, before core has a history       |
| **Left for Milestone 3**   | Built once, on the history the agent really keeps  | G1 closes without a panel its plan names                       |
| A list of turns            | Small                                              | A summary, not the record; close to Milestone 8's session view |

Which request the panel shows:

| Option                        | For                                            | Against                                  |
| ----------------------------- | ---------------------------------------------- | ---------------------------------------- |
| **Shared with the Inspector** | The two panels always agree on one request     | The first state shared between panels    |
| Its own previous and next     | Simpler; two requests can be seen side by side | The panels can disagree without a sign   |
| Always the newest             | Least code                                     | Earlier requests have no outline to read |

## Trade-off analysis

The page could have read the request itself with less code. The owner chose the agent, which keeps the rule that only an adapter knows a provider's format, and makes the outline something every client of the protocol gets, the terminal and later tools included.

The outline is read back from the bytes, not kept from what the harness meant to send. That is what "shows what was sent, not a reconstruction" asks for. In Milestone 3 the direction turns round: a list of context items is the input from which a request is built. The outline stays useful then as the check on the other side, that what went out is what was meant.

The types were designed from one kind of request, a single user message. Milestone 3 will know more and may reshape them.

## Consequences

- The page has four panels: Conversation, Inspector, Events, Context. The Context panel lists a request's settings and items, each item with its size in characters, and says what the provider counted for the whole request once the reply has arrived.
- **The log has one more event per request**, and each item's text is stored a second time. From Milestone 3 a request repeats the conversation so far, so this doubles a cost that already grows with the square of the number of turns (the debt recorded with ADR-0008).
- **Tried in Chromium, against the offline stand-in:** the panel filling when a prompt is sent; the count appearing when the reply completes; Previous, Next and Newest; a request chosen in the Context panel shown as chosen in the Inspector, and the other way round; an item shown whole; no violation of the content policy. Looked at in the dark colours only.
- **Not tried in the browser:** a request the adapter cannot read, an item of kind `other`, a signed thinking block, a system prompt. The harness cannot send any of these yet. They are covered by unit tests of the adapter's reader and of the text the panel shows. _A system prompt is sent from Milestone 9 on ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md))._
- Without `--serve` nothing changes: ten offline captures of the terminal program are identical before and after.
- A request whose reply fails never gets a count. The panel says none has arrived.
- When several requests serve one reply (retries, from Milestone 3), only the last gets the count, and a request that is not a model call would be given a count that is not its own. Linking a reply to its request closes this.
- The Context panel and the Inspector are tabs of one group by default, so only one of them is on screen until the reader drags one elsewhere.
- Core has a second port fed by an adapter (`RequestReader`, beside `WireObserver`). The contract suite that ADR-0005 promised for adapters should come to cover it.

## Revisit when

- History and sent context are designed (Milestone 3): decide whether `context_sent` stays a reading of the bytes, becomes the list the request is built from, or both; give items ids; build the history panel.
- Replies name their request: take the count from the link, not from the order.
- Caching is built (Milestone 10): model the cache marker, so a marked block is no longer `other`.
- The second provider arrives (Milestone 4): it supplies its own reader, and the item kinds are tested against a second format.
- Tokens per item are wanted: the counting endpoint is free, but each count is a request the harness makes on its own, and has to be an event the user can see.
