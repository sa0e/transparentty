# ADR-0021: A prompt names its conversation, and a fork starts a new one

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

In increment 5 of Milestone 3 the owner asked whether the refusal of a second prompt came from the provider, and then: "could we have two outgoing prompts at the same time and a 'split' in the context history somehow?" It does not come from the provider, and they could. The owner chose "Refuse now, fork later" ([ADR-0015](0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md), item 3), and ordered the fork's design discussion after C1. C1 closed on 2026-11-12, and this is that discussion. It has no code.

The same day the owner wrote a second idea into [`investigate.md`](../investigate.md): a "boss" agent in the main chat that starts workers on another provider and speaks to them again. A branch of a fork and a worker are both a second line of conversation in one log. So the discussion asked first whether to decide for both what a prompt names.

What the code held when the discussion began:

- **One turn at a time.** `createTurns` in `src/core/turn.ts` keeps a single running turn, and `cancel` stops it without naming it. The stop switch, the retries and the watch for silence are already inside each turn.
- **One line of history.** The fold in `src/core/history.ts` adds every prompt to one list in the order of the log, and `prompt_submitted` names no parent. "The conversation so far" is the whole log.
- **Two replies at once are already kept apart,** by the model call each belongs to ([ADR-0014](0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md)). That has a unit test and has never run.
- **The rule for reasoning compares one line with itself.** The `bound` policy in `src/core/reasoning.ts` asks whether what stands before a block is what stood there when it was written. Both sides of a split only add after the same beginning.
- **Removals are one set for the whole log** (`src/core/selection.ts`). [ADR-0018](0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md) and [ADR-0019](0019-a-providers-rule-for-reasoning-is-a-policy-the-adapter-picks.md) left a removal's parent free for this discussion.
- **Three readers assume one line:** the Conversation panel's own fold, which reads by order; the prompt box, which has one Stop; and the terminal, which prints a reply as it arrives through one renderer, so two replies at once would mix their text.

## Decision

Decided by the owner:

1. **What a prompt names is decided once, for a fork and for a worker, and only the fork is built.** Orchestration stays a direction with no milestone.
2. **A prompt names its conversation.** A conversation is an event of its own, with an id that never changes. Prompts, requests to stop and removals all name it. A split is an act: a conversation is started after an item of another one, and then prompted. A second prompt while a reply is arriving is still refused, now per conversation: two conversations can each have a reply arriving.
3. **Each side of a split has its own desk.** A split copies the desk as it stands. From then on, throwing an item away or putting it back on one side leaves the other untouched. A removal's event names its conversation.
4. **The page shows one side at a time, chosen by a switcher in the bar.** Every panel follows the chosen conversation, the way the panels already share the chosen request. Two conversations side by side can be added on top of that later. _Changed by the owner on 2026-11-13, when increment 4 was briefed with a mockup of the switcher: the choice is made in a panel of its own, Conversations, which lists the conversations as a tree, a split under the one it was split from. They chose it over chips in the bar and a drop-down, knowing it was the most new drawing. Every panel but Events follows the chosen conversation, and the prompt box, Stop and the desk's buttons act on it, both also their choices then._

Shown in the discussion and not objected to:

5. **Four increments, in this order:** conversations in the log and the history read for one of them, with behaviour unchanged; the split in core; removals per conversation; the page.
6. **The page is built read-only first,** as the desk was: see and choose a side, then split and prompt from the page.
7. **One live run belongs to the second increment,** asked for when that increment is briefed: two requests at once that share a beginning with a thinking block.
8. **What this does not cover:** workers and everything else of orchestration; starting again with another model; comparing two sides by tokens and cost; joining two sides back together; deleting or naming a side; keeping any of it across a restart.

Mine, and not discussed beyond a sketch:

9. **The milestone is called C2.** The roadmap says the context has lettered milestones of its own. The owner has not been asked.
10. **The names on the wire are a sketch:** an event of the kind `conversation_started`, a `fork` command that names the item to start after, and a `conversation` field on a prompt. Each increment's brief settles its own names.
11. **A worker would be a conversation that starts from nothing,** under the tool call that made it. That is the reason for decision 2 and is not designed here.
12. **A fork should cost no reasoning.** That is read from the `bound` rule and from the provider's reference, which says a history that is only added to keeps its blocks valid. It has not been tried.

Left to the briefs of the increments:

- Whether the first conversation has an event of its own or is implied, and where a prompt goes that names none. The command line takes one prompt and has to keep working. _C2 increment 1 made the first conversation at start. Changed by [ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md) on 2026-11-15: the app opens with no conversation, and a prompt that names none, with none open, starts one._
- What a split copies exactly: the removals as they stood for the items up to the one it starts after.
- What the terminal prints when a second reply arrives while the first is still printing.
- Whether the Conversation panel moves to core's history before it learns to follow one conversation, or learns it in its own fold.

## Options considered

How far the discussion reaches:

| Option                          | For                                                    | Against                                                         |
| ------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| **Decide once, build the fork** | One answer to what a prompt names; nothing extra built | The worker's half is decided before it can be tried             |
| The fork only                   | The smallest discussion                                | Orchestration may need the naming changed                       |
| Both designed in full           | One design                                             | It rests on Milestones 4 and 5, which are not built; far larger |

What a prompt names:

| Option                | For                                                                                 | Against                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Its conversation**  | One id for a prompt, a stop, a removal and later a worker; the refusal stays a rule | A new kind of event; a split takes two commands                                                |
| The item it continues | One field and no new kind; a split is implied by a prompt that names an older item  | A side has no id, only its newest item, which moves; removals and workers need further answers |

In the owner's terms, the first is a table of conversations where each row may say which conversation it was split from and after which message, and every message carries its conversation's id. The second is an immutable linked list in which two lists share a tail.

What a removal on one side does to the other:

| Option                     | For                                               | Against                                                                                |
| -------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Each side its own desk** | A side can be pruned without a cost anywhere else | The same item can be on one desk and off another                                       |
| One removal for all sides  | An item is one thing; one set, as today           | A removal on one side can cost reasoning on another; the warning must count every side |

How the page first shows a split:

| Option                    | For                                                              | Against                                                                 |
| ------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **A switcher in the bar** | The least to build; the panels share one more choice             | Two replies arriving at once are not both in view                       |
| Side by side              | Both replies seen arriving, which the owner's question was about | Every panel must know which side it follows                             |
| A map of the split        | The only one that draws the split itself                         | The most new drawing; it shows one side's replies, as the switcher does |

## Trade-off analysis

The owner chose the recommended option four times in four.

Naming the conversation is the larger change of the two. It was recommended because the owner's orchestration idea needs a conversation with an identity whatever the fork does, and because with it the three things a client can say about a conversation, a prompt, a stop and a removal, all name the same thing. Naming the item a prompt continues would have needed no new kind of event, and would have left a side of a split without a name of its own.

The switcher does not show what the owner's question was about, two replies arriving at the same time, in one view. That was said in the discussion. It is the base the other two stand on: a second Conversation panel that follows a conversation of its own is an addition to it, not a replacement.

None of the three pages came from a description of the owner's. Their words were "a 'split' in the context history somehow". The question said so, and offered a fourth answer.

## Consequences

- What [ADR-0013](0013-history-is-worked-out-from-the-event-log.md) calls the history becomes a reading of the log for one conversation: what it took over from the conversation it was split from, and what was said in it since. The log stays the only record, and it is still only added to.
- The tree of ADR-0014 gets a level above the prompt: a prompt names its conversation as its parent.
- The questions three earlier ADRs left for this discussion are answered. A request to stop names a conversation (ADR-0015). A removal belongs to one conversation (ADR-0018), and its event's parent, kept free in ADR-0019, is that conversation.
- The page gets a second choice that every panel shares, beside the chosen request.
- A new kind of event at the start of a conversation shifts the ids in every test that names events by number.
- **Not tried:** two model calls at once, by anything in the program; and the same beginning, thinking block included, sent in two requests at the same time. Decision 12 rests on the second.
- **Not known:** whether the owner's local endpoint answers two requests at once or one after the other. It matters for workers, not for the fork.

## Revisit when

- Increment 2 is briefed: ask for the live run, and settle what the terminal does with two replies at once.
- Orchestration is designed: a worker's conversation, who started it, and which provider answers in it. Decision 11 is a sketch until then.
- The second provider arrives (Milestone 4): a conversation split from one provider's reply and continued with another's model. Reasoning is tied to the model as well as to the conversation.
- Sessions arrive (Milestone 8): conversations have to survive a restart, and the log needs an identity. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15._
- Two replies are wanted in view at once: add the second Conversation panel.
