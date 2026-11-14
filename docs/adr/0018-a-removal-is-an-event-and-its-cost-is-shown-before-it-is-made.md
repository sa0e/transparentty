# ADR-0018: A removal is an event, and its cost is shown before it is made

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

Milestone C1 is the second layer of the headline goal in `architecture.md`, full control of the context: the user removes an item from what is sent to the model, and brings it back. [ADR-0013](0013-history-is-worked-out-from-the-event-log.md) made it a milestone of its own and prepared for it: the history is worked out from the event log, and the step from the history to what is sent is one function, `selectContext`, which records its choice as `context_selected` before every request.

This is the outcome of the milestone's design discussion. No code was written for it.

What was read before the design, in the reference bundled with the `claude-api` skill on 2026-11-12. None of it has been tried by us:

- On `claude-opus-5-5`, the default model, a thinking block's signature is bound to the system prompt, the tools and every message before the block, and to the thinking block before it. Removing an earlier turn while keeping later ones invalidates every later thinking block; the reference says "no client-side shape avoids it".
- What keeps later blocks valid: a history that is only added to, and removing a leading run of thinking blocks, a trailing run, or all of them.
- A request that replays an invalid block is refused with a 400 on accounts created on or after 31 August 2026. An older account opts in to the same check by setting `thinking.block_binding.prefix_mismatch_behavior`, under the beta header `thinking-binding-controls-2026-08-01`. So the check can be tested from any account.
- With that option set to `drop_block` the provider drops the first invalid block and every thinking block after it, and lists them in `input_transformations` in the response.
- The reference lists "Messages not alternating user/assistant" among the causes of a 400.

Three findings came out of that reading and the code:

1. **A removal costs the reasoning of every later reply.** The text of those replies can still be sent; their thinking blocks cannot.
2. **The log already knows what each thinking block is bound to.** Every call recorded what it sent, in `context_selected`. Which blocks a removal invalidates can therefore be worked out before anything is sent.
3. **The harness may already send a shape the provider refuses.** Since Milestone 3 a failed or cancelled reply is left out and its prompt is sent, so the next request holds two user messages in a row. That was tried offline only. A removal produces the same shape.

Nothing asks the provider to cache yet, so a removal has no cache cost today.

## Decision

Decided by the owner:

1. **Any single item can be removed:** a prompt, a reply's thinking, a reply's text, each a row of the History panel. A message's line has a shortcut that removes all of its items.
2. **The harness works out which later thinking blocks a removal invalidates, from its own log, and leaves them out itself.** Each is recorded with a reason in `context_selected` before the request is sent. The provider's `drop_block` option is not used. The owner chose this by describing what they wanted to see: the affected blocks marked while a removal is being attempted, which only this option allows.
3. **The page warns first, then asks.** Pressing Remove arms the row and records nothing. The rows that would be lost with it light up, and a message says what the removal costs. The user confirms or cancels. A removal that costs nothing beyond the item itself happens on the first press.
4. **A removal is recorded at once and shown for the next request.** _[ADR-0020](0020-the-context-is-drawn-as-a-desk.md) moved the place: the next request is the desk in the Context panel, and the History panel stays a read-only ledger. What follows is as first written._ Confirming records the event, so the log and every client agree. Nothing is sent until the next prompt. The History panel gets a position after the newest request, "the next request", whose marks say what will be sent and what will be left out and why. Restore undoes a removal.
5. **C1 comes before the fork.** It is built for the conversation as it is, one line, with removals that apply to all of it. The removed set is handed to the selection as an input, so a later fork can give each branch its own. The fork gets its design discussion after C1.

Shown in the discussion and not objected to:

6. **A removal is an event, and so is a restore.** The history is not touched. What is sent is worked out from the history and those events together.
7. **Removal and restore are commands,** from the page or any protocol client. The terminal takes one prompt per run and cannot remove anything by itself.
8. **The increments, in this order:** a live test, approved first; whatever the test shows must change in what is sent today; removal in core, proven with curl; the page.
9. **The page works out the next request with the function the agent uses,** `selectContext`, which it may import because it is in core.
10. **Not part of C1:** editing or trimming an item (Milestone 5), an estimate of cache cost (Milestone 10), pinning (Milestone 11). _Editing, a tool result's included, is C3's ([ADR-0024](0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md)): an edit is an event, like a removal, and the edited text a new version of the item._

Mine, stated here and not discussed:

11. **A restore brings back the reasoning it cost, when the conversation matches again.** The other side of that: a reply written while an item was removed has reasoning bound to the conversation without it, and loses that reasoning when the item is restored. The warning has to say this for a restore as it does for a removal.
12. **The armed state lives in the page only,** like the request the reader chose to look at. Nothing has happened yet, so nothing is off the record.
13. **The reasons are named `removed` and `unbound`** in the sketches. The names are open until the increment that adds them.
14. **The exact rule for "invalid" is a hypothesis until the live test:** a thinking block may be sent when the items before it in the new request, thinking blocks aside, are the ones its own call sent, and the thinking blocks before it that are still sent are an unbroken run ending just before it.

## Options considered

The unit of removal:

| Option                 | For                                                      | Against                                                                  |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Any single item**    | What the goal says; reasoning can go and the answer stay | Some results are shapes the provider may refuse; the harness needs rules |
| Whole turns only       | The request keeps its shape whatever is removed          | Coarse                                                                   |
| Turns now, items later | A smaller C1                                             | The goal's "any single item" waits for Milestone 5                       |

Who leaves the invalid thinking blocks out:

| Option                        | For                                                            | Against                                          |
| ----------------------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| **The harness, from its log** | The cost is known before sending; no beta header; any provider | If the rule is wrong, a request is refused       |
| The provider (`drop_block`)   | Almost no logic of ours; the provider is the judge             | Known only after sending; a beta of one provider |
| Both, the provider as a net   | A wrong rule costs reasoning, not a refused request            | The most code; the beta header on every request  |

When the cost is shown:

| Option                       | For                                                       | Against                                                   |
| ---------------------------- | --------------------------------------------------------- | --------------------------------------------------------- |
| **Warn first, then confirm** | Seen before anything is recorded; works without a pointer | A second press when a removal costs something             |
| Highlight while pointing     | No second press                                           | Missed on a touch screen; a quick click beats the message |
| After, in the marks          | The least to build                                        | The cost is seen one step late                            |

When a removal takes effect:

| Option                                           | For                                                            | Against                                                       |
| ------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------- |
| **Recorded at once, shown for the next request** | The log and every client agree; undone before anything is sent | The History panel needs a position that is not a sent request |
| Staged in the page, then applied                 | The wording of `architecture.md`, taken literally              | Pending changes live in one browser tab, off the record       |
| Recorded at once, no preview                     | The smallest                                                   | The lost reasoning is found out afterwards                    |

The order with the fork:

| Option              | For                                                                           | Against                                                   |
| ------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| **C1 first**        | The headline feature next; real removals to look at when the fork is designed | The fork may want a removal to belong to a branch         |
| The fork first      | Removals designed on branches from the start                                  | The headline feature waits for a second design discussion |
| One design for both | One idea; the thinking rule falls out of it                                   | The page must show branches before it can remove anything |

## Trade-off analysis

The owner chose the recommended option for the unit, the timing and the order. For the thinking rule they answered with a question: whether what they pictured, later thinking blocks lit up and a message while a removal is being attempted, was the first option. It was that option with one addition, a warning before the removal is recorded where I had drawn it after. The addition became decision 3.

Decision 2 puts the risk on the harness. The provider is the only one that knows for certain whether a block is valid, and the harness will claim to know it first. The live test exists to check that claim, by sending requests that opt in to the provider's check. If the rule in item 14 turns out to be wrong in a way the test does not catch, a request is refused on an account that enforces the check; on one that does not, an invalid block reaches the model unnoticed.

Decision 4 changes the wording of a design rule in `architecture.md`, "a change to the context is pending until the user applies it". Its purpose is kept: nothing reaches the model before the user has seen what will be sent. What changed is where the pending state lives. It is in the log, as an event that has not yet shaped a request, and not in one browser tab.

## Consequences

- `selectContext` takes a second input, and `context_selected` gains two reasons.
- There are two new commands and two new kinds of event.
- The History panel can show a request that has not been sent, and the page runs the agent's selection function itself.
- The first increment of C1 costs money and writes no product code.
- **Open until the live test:** whether two user messages in a row are accepted; whether the owner's account enforces the check; what the harness does with a shape the provider refuses, such as a conversation that starts with a reply.
- **Open until the increments are briefed:** the names of the events and what they name as their parent; whether a removal is taken while a reply is arriving. _Settled in [ADR-0019](0019-a-providers-rule-for-reasoning-is-a-policy-the-adapter-picks.md), which also moves the rule of item 14 out of the selection and into a policy that the provider's adapter picks._

## Revisit when

- The live test returns: confirm or correct item 14, and decide what is done about message shapes. _It returned on 2026-11-12 ([the answers](../research/2026-11-12-edited-history-probe.md)). Item 14 held in the four cases tried. No message shape was refused, so nothing is to be done about them. The owner's account enforces the check by default, which makes decision 2 a necessity and not only a preference. Not tried: a thinking block removed from the middle, and item 11._
- The fork is designed: decide whether a removal belongs to a branch. _It was designed on 2026-11-12 ([ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)): a removal belongs to one conversation, and a split copies the desk as it stands. Not built yet._
- Caching is turned on: a removal then costs cache from the removed item onward, and the warning has to say so.
- The second provider arrives (Milestone 4): the rule for invalid reasoning is this provider's; another may have none.
- Tools arrive (Milestone 5): a tool call and its result are a pair, and removing one of them needs a rule of its own.
