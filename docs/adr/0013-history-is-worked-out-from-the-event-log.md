# ADR-0013: Conversation history is worked out from the event log, and removing items waits for a milestone of its own

**Status:** Accepted
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

Milestone 3 gives the agent a conversation: history, cancellation, retry and backoff. Until now every prompt started from nothing, and `main.ts` stood in for the agent loop.

`architecture.md` put two parts of the headline goal, full control of the context, into this milestone: stored history and sent context are two things from its first turn, and the user can remove an item from what is sent and bring it back.

This is the milestone's design discussion. Three things were open: where the history lives, whether core gets its `Provider` port now, and where removing items goes. The third was reopened by a rule of the provider, read on 2026-11-11 in the reference bundled with the `claude-api` skill (dated 2026-11-03) and not tried by us:

- On `claude-opus-5-5`, the default model, a thinking block's signature is tied to the conversation before it: the system prompt, the tools, and every earlier message.
- Editing, reordering or removing an earlier item while keeping later ones makes every later thinking block invalid.
- For API accounts created on or after 31 August 2026 a request that replays an invalid block is refused with a 400. Older accounts are not refused unless the request opts in.
- There are two ways through: take the thinking blocks out of what is sent, or ask the provider to drop the invalid ones and report them (`thinking.block_binding.prefix_mismatch_behavior: "drop_block"`, with the beta header `thinking-binding-controls-2026-08-01`). Dropping takes the first invalid block and every thinking block after it.
- A history that is only ever added to keeps every block valid. So does changing a setting outside the system prompt, the tools and the messages.

So removing one old message costs the model's reasoning from that message onward, on top of the cache, and what happens on the owner's account is not known.

## Decision

Chosen by the owner:

1. **The history is worked out from the event log.** One pure function in core turns the log's events into the list of messages. The agent uses it to build each request, and the page uses the same function for the history panel. The log is the only record; there is no second list to keep in step with it.
2. **Core gets its `Provider` port in this milestone.** It takes messages in the harness's own terms. What a turn does (send, cancel, retry) moves out of `main.ts` into core, where a stand-in provider can test it.
3. **Removing and restoring items is a milestone of its own, after Milestone 3.** It is named C1 here. Milestone 3 delivers history, cancellation and retry.

Proposed alongside, shown to the owner in the discussion and not objected to:

4. **The increments of Milestone 3, in this order:** history in core; requests that carry the conversation; the history panel; links from a reply and a request to the prompt they serve; cancellation; retry and backoff. Each gets its own brief.
5. **A replayed thinking block goes back unchanged, signature included.** The log already holds each one, as the `block_metadata` event of its reply.
6. **Live calls are announced and approved one at a time.** The first confirms that a replayed thinking block is accepted. Rate-limit and overload answers cannot be provoked, so retry is tried offline.

Not in the discussion; they follow from the above and are mine:

7. **The step from history to what is sent exists from Milestone 3**, as a function of its own, although it removes nothing until C1. The rule in `architecture.md` that history and sent context are two things still holds, and C1 then changes one function.
8. **The new milestone is lettered, C1**, like the interface milestones, so the numbered ones keep their numbers. C stands for the context.
9. **C1 begins with a live test**, approved first, of what the owner's account does with an edited history.
10. **The outline read back from the sent bytes ([ADR-0012](0012-context-panel-reads-an-outline-the-agent-records.md)) stays.** It becomes the check on the other side: what went out, beside what was meant.

## Options considered

Where the history lives:

| Option                            | For                                                                                            | Against                                                                        |
| --------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Worked out from the event log** | One record; the agent and the page share one function; replay and resume need nothing more     | The log must hold everything a request needs; the list is computed, not stored |
| A history object the agent fills  | The classic design, and what `architecture.md` sketched; reading the history is reading a list | Two records to keep in step; new events only so the page can rebuild its copy  |

The `Provider` port:

| Option                   | For                                                                  | Against                                                            |
| ------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Now**                  | Turn logic moves into core and gets unit tests; `main.ts` only wires | A port shaped by its one implementation; Milestone 4 may change it |
| With the second provider | The port is shaped by two providers                                  | Cancellation and retry would live in `main.ts`, which has no tests |

Where removing and restoring goes:

| Option                     | For                                                       | Against                                                            |
| -------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------ |
| Last in Milestone 3        | Keeps what the roadmap promised for this milestone        | The milestone ends on its least understood part                    |
| Right after history        | The headline feature as early as it can come              | A stuck request still ends the program until cancellation is built |
| **A milestone of its own** | Its own design discussion, after the experiments it needs | The second layer of the headline goal moves later                  |

## Trade-off analysis

Working the history out from the log is event sourcing: the log is the event store and the history is a projection of it. It fits what the project already decided. Every interface is a view over the log ([ADR-0008](0008-agent-event-envelope-and-event-log.md)), the page already folds the log into a conversation, and the goals of replay, fork and resume all need a history that can be rebuilt from any point in the log. A separate list would have to be rebuilt from events for each of those anyway.

The cost is that the log becomes load-bearing. Until now a missing or oddly ordered event was a display problem. From Milestone 3 it changes what the model is sent. The function that works out the history therefore has to say what it does with a reply that failed, was cut off, or was cancelled, and that is the first increment's question.

Moving removal out was the owner's call against my recommendation to keep it as the last increment. The provider's rule makes it larger than planned, and nothing in history, cancellation or retry depends on it.

## Consequences

- Milestone 3 has six increments and no longer delivers "remove and restore". `architecture.md` says so, and names C1.
- **The second layer of the headline goal moves later**, behind Milestone 3. The first layer, seeing, is built.
- The history panel that G1 left out ([ADR-0012](0012-context-panel-reads-an-outline-the-agent-records.md)) is built in Milestone 3 on the same function the agent uses.
- `main.ts` shrinks to wiring. The debt that it has no unit tests and stands in for the agent loop is paid in part: the turn moves to core. The loop over tool calls is still Milestone 5.
- The description of one turn in `architecture.md` changes: a prompt is recorded in the log, and the history follows from the log. It no longer says a message is appended to a history.
- Working the history out again for every request costs time that grows with the log. It can be done one event at a time, as the page's folds already are. Not measured.
- Every request from the second turn on repeats the conversation, so stored request bodies grow with the square of the number of turns (a debt recorded with ADR-0008), and so do the outlines.
- **Not tried:** anything in this ADR about thinking blocks. The first live call of the milestone, a second turn that replays one, is the first test of it.
- The `Provider` port is designed against one provider. ADR-0002 expected that and Milestone 4 tests it.

## Revisit when

- The first increment is briefed: what a failed, cut-off or cancelled reply leaves in the history.
- The live call of the second increment returns: whether a replayed thinking block is accepted as the documentation says. Done on 2026-11-11: a second turn that replayed the first reply's thinking block, signature included, was answered with a 200, and the model used the first turn. Nothing was removed or edited in that run, so the rule about invalid blocks is still untried.
- The second provider is built (Milestone 4): whether the port and the message types fit it.
- C1 is designed: which of the two ways through the thinking rule the harness takes, how the panel shows the three costs of a removal (what is no longer sent, the cache, the reasoning), and whether a change stays pending until applied.
- Sessions are persisted (Milestone 8): resuming is loading a log and working out its history, which this design should make small. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15, as said: resuming loads a session's file and appends to it._
