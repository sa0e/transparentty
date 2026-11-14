# ADR-0024: An edit is a new version of an item, made between turns

**Status:** Accepted
**Date:** 2026-11-14
**Deciders:** Project owner

## Context

C3, editing and trimming, follows Milestone 5 by the owner's choice of 2026-11-13 ([ADR-0023](0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md), decision 5). The owner opened its design discussion on 2026-11-14 with "Let's start the C3 design discussion", after closing Milestone 5. It is the second half of the headline goal the owner named on 2026-11-11, "a dedicated panel where the user sees everything in the model's context and can edit or delete it": C1 built the delete half as throwing away and putting back ([ADR-0018](0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md)). As placed in Milestone 5's discussion, C3 was to change an item's text, cut a tool result down, and bring a switch that makes the loop wait before each next request, so that a result can be cut before the model first reads it.

What the code and the documents held when the discussion began:

- **The rule for reasoning compares ids, not text.** Anthropic's rule, `while_unchanged` (`src/core/reasoning.ts`, [ADR-0019](0019-a-providers-rule-for-reasoning-is-a-policy-the-adapter-picks.md)), sends a thinking block back only while the ids of the items before it are the ones its own call sent. An edit that kept the item's id would pass unseen, and the request would carry reasoning that no longer fits; on the owner's account such a request is refused (the live test of 2026-11-12).
- **The history is never changed, and a change to the context is an event.** `architecture.md`'s design rules: "Evicting, restoring, pinning or editing an item is a recorded event, and what is sent is computed from the history and those events together." Removals are built that way, per conversation ([ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)).
- **The limits are named:** a thinking block is signed, so it can be dropped and not edited; a tool call and its result are a pair, and throwing one away takes the other (ADR-0023, decision 15); editing the model's own words is allowed and stays marked; every change costs cache from the changed item onward.
- **An edit has not been tried.** C1's live test tried removal only; `architecture.md` lists "an edit" as not yet tested. The provider's documentation, read on 2026-11-11 and 2026-11-12, says an edit invalidates later reasoning as a removal does.
- **The tools are part of what a thinking block is tied to.** They stand before the system prompt and every message, so throwing a tool off the desk would lose every piece of reasoning and the whole prompt cache.
- **The loop sends the next request at once** after the last run of a round (`src/core/turn.ts`), which is where a switch would wait.

## Decision

Decided by the owner:

1. **Any text item can be edited:** a prompt, the text of a reply, a tool result. A reasoning block cannot, since it is signed, and neither can a call's input, since the call already ran. An edited item stays marked as edited.
2. **A tool result is cut down by editing its text freely.** No note is written for the user, and there are no set cuts (keep the first or last lines). The call keeps its result, so the pair stays whole.
3. **Editing happens between turns.** There is no pause inside a turn: results go back to the model at once, as they do now, and an edit applies from the next prompt on. The owner: "I don't think we should have any waits. The editing would only really be done between turns." Asked again once the switch's one use was explained, a pause inside a turn so that a result can be cut before the model first reads it, they chose to leave it out of C3 and have Milestone 6's design discussion decide whether its large results need it. ADR-0023 carries a note. _Increment 3 makes this a rule, by the owner's choice against my recommendation: an edit or a revert is refused as `busy` while its conversation is answering. A removal, unlike it, is taken while a reply is arriving._
4. **Throwing a tool off the desk is not part of C3.** With only a clock and a timer there is little to gain, and it costs every piece of reasoning and the cache. It belongs to Milestone 6, where tools grow.

Shown in the discussion and not objected to:

5. **An edit is an event, and the edited text is a new version of the item with the event's id.** What is sent uses the newest version in the item's place, and `context_selected` lists the version's id, so the rule for reasoning finds everything after the item changed without being touched, and the log says which version each request sent. The history keeps the item as it was said. _Changed in increment 3, by the owner's choice: `sent` keeps listing the item's id, and a field of its own on `context_selected`, `edited`, names the version each edited item went out as. The page reads `sent` as item ids in four places, so it keeps working before increment 4. The rule for reasoning is still given the version's id where the item stands, as decided._
6. **Putting the original back is an event too.** Nothing is lost by editing.
7. **The page warns first, as for a removal** (ADR-0018, decision 3): an edit that costs reasoning written after the item is held and shown before it is recorded.
8. **The increments, in this order:** a live test, approved first; whatever the test shows needs changing; editing in core; the page. Listed in `architecture.md`.

Mine, and not discussed beyond a sketch:

9. **Edits belong to a conversation,** like removals: an edit names its conversation as its parent, and a split takes over what its origin had edited of the line it takes over, as it takes over what was thrown away.
10. **An edit replaces the whole text of one block.** Editing a block again makes a newer version; the newest is sent. A block that is thrown away and edited is thrown away; putting it back brings back its newest version.
11. **The live test is Anthropic's, about ten requests, briefed and approved on its own:** an edited prompt, an edited reply, an edited tool result, each with the reasoning written after it, and whether a thinking block keeps fitting when only text after it in its own message is edited. The OpenAI-compatible endpoint never takes reasoning back, so an edit costs it only cache.
12. **Names:** a command `edit` with the item and its new text, an event `context_item_edited`, and a way back to the original; each increment's brief settles its own.

## Options considered

What can be edited:

| Option              | For                                                                   | Against                                                         |
| ------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Any text item**   | The whole goal; the model's words can be corrected, marked as changed | Changing what the model said changes what it believes it said   |
| Prompts and results | The model's words stay as written, thrown away but never changed      | A wrong reply cannot be corrected in place                      |
| Tool results only   | Smallest: trimming alone                                              | Prompts cannot be corrected; the goal's "edit" shrinks to "cut" |

How a result is cut down:

| Option               | For                                                      | Against                                                    |
| -------------------- | -------------------------------------------------------- | ---------------------------------------------------------- |
| Free edit and a note | Free cutting, and one click for the commonest cut        | A text written by the harness in the model's view          |
| **Free edit only**   | One way to change any item; nothing written for the user | Cutting a long result to a note means typing the note      |
| Set cuts only        | A result never says what the tool did not                | No free correction; a cut has to fit one of the set shapes |

The switch that would make the loop wait before each next request:

| Option                     | For                                                                          | Against                                                          |
| -------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Per conversation, off      | A result can be cut before the model first reads it                          | A pause the user must answer; with today's tools, nothing to cut |
| **Not in C3; Milestone 6** | Edits between turns cover every case today; decided where large results come | A large result is read once before it can be cut, until then     |
| Drop it for good           | Simplest                                                                     | Closes the door before the case exists                           |

Throwing a tool off the desk:

| Option             | For                                               | Against                                                  |
| ------------------ | ------------------------------------------------- | -------------------------------------------------------- |
| **Milestone 6**    | Tools there are large enough to be worth dropping | Every request offers every tool until then               |
| An increment of C3 | The desk's control covers its last pile           | Costs every piece of reasoning and the cache, for little |

## Trade-off analysis

The owner chose the recommended option in two of four questions, and in the follow-up question on the switch. On cutting a result they chose the smaller of the two that edit freely, and on the switch they questioned it first: in their view editing is done between turns. They were right about where editing happens without it, and the one case the switch serves, a result cut before the model first reads it, does not arise with a clock and a timer. Leaving it to Milestone 6 keeps C3 to one change, edits as versions, and puts the pause where large results first appear.

Making an edit a new version with an id of its own costs one more id per edit in what a request records, and buys three things: the rule for reasoning is not touched, the log says exactly which text each request sent, and putting the original back is one more event rather than a rewrite.

## Consequences

- The selection sends an item's newest version in its place and lists the version's id; `context_selected` names versions, and the page's desk and chain read them.
- The rule for reasoning is unchanged: an edit is a change of id where the item stood.
- The desk gains Edit beside Throw away, and an edited item is marked where it is shown; the history panel and the conversation keep what was said, with the edit beside it. _Built in increment 4, by the owner's choice, the History panel marks a block sent as an edit and shows the text that went out. The Conversation panel keeps what was said, unmarked, as it does for a thrown-away item._
- ADR-0023's decision 5 is answered in part: C3 changes an item's text and cuts a result down, and the switch is left to Milestone 6's discussion.
- ADR-0018's decision 10, which left editing out of C1, is answered.
- **Not covered:** a pause inside a turn; throwing a tool off the desk; editing a reasoning block or a call's input; a note written for the user; an estimate of what an edit costs in cache (Milestone 10); pinning (Milestone 11).
- **Not tried:** an edit, on either provider. The live test asks. _Tried on Anthropic on 2026-11-14 ([the answers](../research/2026-11-14-edits-probe.md)). An edited prompt, an edited reply text and a cut-down tool result each made the provider drop exactly the reasoning written after the edit, as a removal does. Reasoning before the edited text, in the same reply, kept fitting. The request the selection will send, with that reasoning left out, was accepted with nothing set, for all three kinds. So increment 2 is empty, and the first "Revisit when" did not happen. Not tried: reasoning in the reply that makes a call, since that reply had none._

## Revisit when

- The live test shows that Anthropic treats an edit differently from a removal.
- Milestone 6 adds tools whose results are large: whether a pause inside a turn is wanted, and throwing a tool off the desk. _Answered by [ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md) on 2026-11-14: no pause, results are capped instead, and throwing a tool off the desk waits for named scopes or MCP._
- Milestone 10 estimates what a change costs in cache, an edit included.
