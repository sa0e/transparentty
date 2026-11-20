# ADR-0032: Tool results are rationed as edits when a turn ends, and old turns are summarized

**Status:** Accepted
**Date:** 2026-11-16
**Deciders:** Project owner

## Context

Milestone 11, compaction, follows Milestone 10. Its design discussion was held on 2026-11-16, within the owner's run to Milestone 11, which stops for each milestone's design discussion.

What the code and the documents held when the discussion began:

- **The roadmap's compaction** ("Direction after the landscape check" in `architecture.md`): a summary of old turns the user can read and edit before it takes effect, and "Pin": items compaction and clearing must leave alone. An editable summary needs our own summarizer: Anthropic's compaction is signed and OpenAI's encrypted.
- **The owner's idea,** written in `docs/investigate.md` under "Context Compaction" and not yet committed: "A separate option that we can enable somewhere that passes every tool result through a rationing process after the initial goal is completed", asking what information is needed for the long-term goal, and how to compress it so the important parts stay.
- **Edits exist** ([ADR-0024](0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md)): any text item, a tool result included, can be edited between turns; an edit is a new version with an event of its own, shown on the desk, sent in the item's place, and put back by another event; the reasoning written after it is left out by the rule that compares ids.
- **Tool results are the largest items:** a result is cut at 30,000 characters (`TRANSPARENTTY_RESULT_CHARS`) and every later request carries it.
- **The cache** ([ADR-0031](0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md)): a change writes the cache again from the last marker before it, once; the desk estimates it before the next request.
- **The memory** of an agent (ADR-0030) is read whole and never cut; a debt that names this milestone.

The brief drew one turn whose two large tool results, once the turn ended, became two short edits by a rationing call, the originals kept in the history.

## Decision

Decided by the owner:

1. **Both kinds, rationing first, then summaries of old turns.**
2. **Rationing, when its option is on, applies each shorter result at once as an edit** of the item (ADR-0024's), shown on the desk beside its original and with its cost in the cache; it takes effect at the next request, and "Put back the original" undoes it.
3. **A turn's tool results are rationed when the turn ends:** once the model's reply stops without asking for more tools, every result that turn read is rationed against the prompt that started it.
4. **The rationing is done by a model the user chooses** beside the option, the conversation's own until another is picked; each compression is a recorded model call of its own. The summaries use the same choice.

Mine, shown in the brief or following from the owner's answers:

5. **The option is per conversation, off until it is switched on,** an event under the conversation that names the model; a split keeps its origin's. _On the page since increment 2 (2026-11-16): "ration tool results" on the desk beside the cache's lifetime, "no" or "when each turn ends", and when on, "rationed by" the model picker; a rationed tile and chip say "rationed by" their model where an edit says "edited"._
6. **What a rationing call is told is a prompt file,** `ration.md` in the user's prompts folder, written from a stock template when missing and kept as edited, as `system-prompt.md` is (ADR-0030): no hidden text of the program's. The request carries that prompt as its system prompt and, as its one message, the prompt that started the turn, the call (its tool and input) and the result.
7. **A rationing call is recorded like a model call,** with events of its own kind under the turn's prompt, so the Inspector shows its wire; its answer becomes `context_item_edited` with the rationing call named as its source. A call that fails leaves the result whole and says why. _Built in increment 1 (2026-11-16): `rationing_set {on, provider, model}` under the conversation (the command `set_rationing`; `rationingOf` walks to the origin); when a turn's last reply asks for nothing more and it was not stopped, each result its calls got, one after another, is sent with `ration.md` as the system prompt and `rationInput` (the task, the call, the result) as the one message; `ration_started` under the turn's prompt, the wire under it, then `ration_finished {text, usage, applied}` or `ration_failed`; an answer that is empty or no shorter is not applied; `context_item_edited` gains `ration`. The rationing call's counts join the conversation's totals; its reply's events are not recorded as `reply` events, which the history would read as the conversation's._
8. **Not every result is rationed:** one shorter than a floor (1,000 characters), one that failed, and one the user already edited are left as they are.
9. **Summaries come after rationing, in increments of their own:** a run of whole turns the user chooses on the desk is replaced in what is sent by one summary item, written by the chosen model and shown for editing before it is accepted; the originals stay in the history and can be brought back; pinned items are left alone. The details are settled in their brief. _Built in core in increment 3 (2026-11-16): turns named by their prompts, `from` through `to`'s turn (`turnsSpan`); `summarize` runs the rationing model, or the conversation's own, with `summary.md` and the turns as text (`transcriptOf`, edited items as their versions), `summary_started` under the conversation, then `summary_proposed` or `summary_failed`; `accept_summary`, as written or with the user's text, is `summary_accepted`, whose id names the summary; `undo_summary`, `pin` and `unpin` are events too. The selection leaves the turns out as `summarized` and sends the summary as the first block of the prompt after them, so roles keep alternating, or alone when no prompt follows; the reasoning written with the turns in view is left out by the rule that compares ids. A range that holds a pinned item is refused as `pinned`. A split does not take its origin's summaries._
10. **Compaction's cost is the cache's:** the desk's preview (ADR-0031, decision 4) says what the next request writes again, and the rationing call's own counts join the conversation's totals.

## Options considered

What to build:

| Option                              | For                                                      | Against                              |
| ----------------------------------- | -------------------------------------------------------- | ------------------------------------ |
| **Rationing first, then summaries** | Tool results are where the context grows; edits carry it | The largest milestone of the roadmap |
| Rationing only                      | Smaller                                                  | Long conversations still grow        |
| Summaries only                      | The roadmap's plan                                       | The largest items stay whole         |

How a rationed result takes its place:

| Option                               | For                                                   | Against                                 |
| ------------------------------------ | ----------------------------------------------------- | --------------------------------------- |
| **At once, as an edit you can undo** | The owner's "option"; nothing new to accept; undoable | A result is shortened before it is read |
| Proposed, accepted one by one        | Nothing changes unasked                               | An accept for every result              |
| Only when asked, per result          | Smallest                                              | Not an option that runs by itself       |

When a goal is met:

| Option                       | For                                        | Against                                  |
| ---------------------------- | ------------------------------------------ | ---------------------------------------- |
| **When a turn ends**         | Needs no button; the model said it is done | A turn that only paused is rationed too  |
| When the user says so        | Exact                                      | A button every time                      |
| When the next prompt is sent | Results whole while read                   | The next request waits for the rationing |

Who rations:

| Option                  | For                                                | Against           |
| ----------------------- | -------------------------------------------------- | ----------------- |
| **A model you choose**  | A cheaper model, or the free endpoint, when wanted | One more choice   |
| The conversation's own  | Nothing to choose                                  | The dearest model |
| The local endpoint only | Free                                               | None without it   |

## Trade-off analysis

Making a rationed result an edit reuses everything C3 built: the event, the version sent in the item's place, the reasoning rule, the desk's marks and the way back, so the user sees and can undo every rationing before it reaches a request. The price is a result shortened right after its turn, which the original in the history and "Put back" answer. Rationing when a turn ends needs no button, at the price of rationing a turn that only paused. A model of the user's choosing lets rationing be cheap or free; the prompt it is given is a file the user can read and change, so the program keeps no hidden instruction.

## Consequences

- With the option on, a conversation's tool results shrink once each turn ends, and every later request carries the shorter text.
- Every rationing is a recorded model call and an edit the desk shows; the cache is written again once from the first edited result.
- The user's prompts folder holds a second file the program writes when missing, `ration.md`.
- **Not covered:** rationing an agent's memory; rationing anything but tool results; summaries made by the provider; compaction that runs by itself on a size threshold. _Since [ADR-0044](0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md) (2026-11-19): during a turn, past a ceiling below the model's window, the harness summarizes the turn so far at once._

## Seen live

On 2026-11-16 (increment 5, [the note](../research/2026-11-16-compaction-live-check.md)), on Anthropic with Claude Haiku 5.5 as the rationer, about 4.3 cents: an 8,315-character result was rationed to 108 characters that kept the value the next question asked about; the conversation's model noticed that its earlier read now held a summary, not the file, and checked again with a tool before it answered; a summary of the first turn, accepted as written, stood in for it, and the next answer used it.

## Revisit when

- A rationed result makes the model read again: whether a rationed result should say it was rationed, which would be text the program adds.

- Rationing loses something a later turn needed: a goal that is not met when a turn ends.
- A summary should run by itself near the model's window.
- An agent's memory crowds its context.
