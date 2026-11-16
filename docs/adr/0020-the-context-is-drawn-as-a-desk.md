# ADR-0020: The context is drawn as a desk, in the Context panel

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

[ADR-0018](0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md) planned the last increment of C1 as buttons in the History panel: Remove and Restore on its rows, and a position after the newest request that shows what will be sent next. I briefed it that way, with rows of equal height and a column of marks.

The owner stopped the brief with a question: "I'm viewing it like a desk, a visual representation of what is on the desk and that I can throw away items on the desk that I no longer think are relevant or want to explicitly get rid of. Are we steering towards that or did I mislead us a bit somewhere?"

They had not misled anyone. The mechanics built so far are that desk: an item can be thrown away and put back, what else goes with it is known before it happens, and nothing reaches the model unseen. What had drifted was mine, in two ways.

- **The panel.** The History panel is a ledger: everything that was said, with a mark for what one request did with it. The desk is the context: what is in front of the model. On 2026-11-11 the owner had described "a dedicated panel where the user sees everything in the model's context and can edit or delete it". In C1's design discussion every option I offered had the buttons in the History panel, so the desk was never on the table.
- **The picture.** Rows of equal height do not show size. On a desk a long piece of reasoning is a large thing and a short prompt a small one.

Nothing built in increments 1 to 3 depends on the picture.

## Decision

Decided by the owner:

1. **The context is drawn as a desk, in the Context panel.** Each item is a tile sized by how much text it holds. What is not sent is in a strip of its own, each item with its reason. The History panel stays a read-only ledger.
2. **The desk is sorted into piles by kind:** what the user said, the model's reasoning, its replies. Each pile has a heading with how many items it holds and how much text. The owner asked for this after looking at a first version that laid the items out in the order they are sent, a reply's tiles in a frame.
3. **Clicking an item shows, under the desk, the chain it belongs to as a small graph:** what it was written with, and what was written later with it in view. That is the dependency the log records for every call, and the one the warning rests on. Built as increment 4a2, with three further choices of the owner's: a prompt is treated like any other item, so it has on its left what was on the desk when it was sent and appears on the right of everything that was in front of it; an item that is off the desk is still drawn as a node, dimmed, with its reason; and each side shows the six items nearest the chosen one and says how many more there are.
4. **The piles are stacked,** one under another, each across the panel's width.
5. **It is built in steps, each looked at in the browser:** 4a, the desk in piles, read-only; 4a2, the graph; 4b, Throw away, Put back and the warning.
6. **The Context panel opens at the desk.** With no request chosen it shows what will be sent next. The Inspector and the History panel keep opening on the newest request that was sent.
7. **Requests that were sent stay as rows.** They are read back from their bytes, as [ADR-0012](0012-context-panel-reads-an-outline-the-agent-records.md) decided, and rows against tiles also say at a glance whether the past or the desk is shown.
8. **Throw away and Put back are below the desk, beside the chain of the chosen item,** not on the tiles. The user is then looking at what was written with an item at the moment of deciding. Built as increment 4b.
9. **"Throw away this turn" is there too:** the prompt and every block of its reply, for the turn the chosen item belongs to.
10. **The piles stay in the order You, Reasoning, Replies,** and are to be thought of as the first of more. The owner named what another harness shows for its context: messages, system tools, MCP tools, the system prompt, skills, and free space, "letting us know how much space we have to work with". None of those exist in this harness yet. Each becomes a pile when it does, and free space is wanted. _Milestone 5 increment 6 (2026-11-13) added two: "Tool use", each tool call next to its result, and "Tools offered", read-only, the system tools of the list above._ _The system prompt's parts become piles of their own in Milestone 9, each named by the event that recorded it ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decision 12)._

Shown in a brief and not objected to:

11. **Inside a pile the items keep the order they are sent in,** oldest first. The order across piles is not drawn; the graph shows it for one item.
12. **One strip, "Off the desk", holds everything that will not be sent,** whether the user threw it away or a rule left it off.
13. **Sizes are in characters.** The provider counts a whole request, never one item. The desk's last line gives the provider's count for the last request it answered.
14. **The words are the owner's:** "throw away" and "put back". The events keep their names.
15. **The shortcut that throws a whole reply away moves to the graph,** since a reply's reasoning and text now lie in different piles.
16. **Not in a first version:** dragging. How full the desk is against the model's window was on this list too; the owner has since asked for it as free space (decision 10).

How it was carried out, reported after the code and not discussed before it:

17. **The desk is worked out in the page** by `selectContext`, from the history, the edits and the policy the newest model call recorded (`gui/src/desk.ts`). Before any model was asked there is no policy, and so no desk.
18. **A tile's width and the lines it shows grow with its text and stop at a limit.** A tile at the limit takes the room left beside it; a smaller one keeps its size, so a short prompt stays small.
19. **The piles are laid out as You, Reasoning, Replies, then Other** for anything the harness does not model. A kind with nothing on the desk has no pile.
20. **Next, from the newest sent request, goes to the desk.** Newest goes to the newest sent request, and a fourth button, Desk, to the desk.
21. **A tile or a chip opens its item whole below,** as a row does in the other panels, under its chain.
22. **The chain is drawn as three rows,** what the item was written with, the item, and what was written with it, each wrapping by itself. The mockup the owner chose from had one line with arrows; with real data the left side is too long for that. No line is drawn between two nodes.
23. **Every node is a button that chooses its item,** so a chain can be walked.
24. **The working-out reads only what calls recorded as sent** (`chainOf` in `gui/src/desk.ts`): what an item was written with is what its call sent before it, and the earlier blocks of its own reply; what was written with it is every item that has it on that list. Something written while an item was off the desk is therefore not in its chain.
25. **The model's own words are drawn a shade back from the user's.**

Of increment 4b, reported after the code:

- **A change that costs something is held in the page, not recorded,** and worked out again on every draw, so the warning follows the log while it is held (`costOf`, `fatesOf` in `gui/src/desk.ts`). Only one change is held at a time.
- **While a change is held, the items it touches are marked on the desk and in the chain:** about to be thrown away, would fall off with it, would come back.
- **Put back is warned about by the same rule,** since it can cost the reasoning of a reply written while the item was gone. One that costs nothing happens at once.
- **An item a rule left off the desk has no button of its own.** A turn's button leaves out what is already thrown away and what is never sent.
- **A change is sent as one command per item,** and stops at the first the agent refuses, which is shown as a line above the desk.
- **What a throw-away costs is always among the reasoning that the chain shows as written with the item,** and is all of it unless the item is reasoning itself. A test holds the two together.

## Options considered

| Option                                | For                                          | Against                                                        |
| ------------------------------------- | -------------------------------------------- | -------------------------------------------------------------- |
| **The desk, in the Context panel**    | The picture the owner has had from the start | More to build; a second way of drawing in one panel            |
| Rows, moved to the Context panel      | The right place, with little new drawing     | Still no sense of size                                         |
| Rows in the History panel, as briefed | The quickest way to a working button         | The buttons are in the ledger, and the context stays read-only |

How the desk is laid out:

| Option                               | For                                                                                    | Against                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Piles by kind, and a graph**       | Shows what takes up the room; reasoning, the cheapest thing to throw away, is one pile | The order is not drawn, except for the item chosen |
| In the order sent, replies in frames | The order the model reads is on the page                                               | No sense of what kind of thing fills the desk      |

What the graph shows:

| Option                                                  | For                                                   | Against                                   |
| ------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------- |
| **What an item was written with, and what followed it** | The real dependency; explains what a throw-away costs | Longer for an item late in a conversation |
| Its turn and the turns beside it                        | Short and easy to read                                | Order in time, not what depends on what   |

In how many steps:

| Option                  | For                                                  | Against                                                           |
| ----------------------- | ---------------------------------------------------- | ----------------------------------------------------------------- |
| **Each step looked at** | The picture is judged before anything is built on it | The desk cannot be acted on until the last step                   |
| One increment           | Working end to end the first time it is opened       | If the picture is wrong, the buttons were built on it for nothing |

## Trade-off analysis

The owner chose the recommended option each time, and then changed the picture after seeing it, which is what the first step was for. Looking at the desk laid out in the order sent, they asked whether similar items should be grouped, and for a graph of an item's chain. I think both are right, and they need each other: piles hide the order, and the graph gives it back for the one item being looked at. The cost of the desk is that the Context panel now draws in two ways, tiles for what will be sent and rows for what was. That is kept on purpose: a sent request is read from its bytes and carries no item ids, so its rows could not be matched to the desk's tiles anyway.

The larger lesson is in how the drift happened. The design discussion asked four questions, and each option under them shared an assumption nobody had chosen: that the buttons belong in the History panel. A question can only be answered within its options.

## Consequences

- ADR-0018, decisions 3 and 4, change in one respect: the warning and the position for the next request are in the Context panel, on the desk, and not in the History panel. Their substance stands.
- The Context panel shows something else when it is first opened than it did.
- `gui/src/desk.ts` is a third reader of the history in the page, beside the History panel's and the Conversation panel's.
- The desk's shape is set through the element's style, a length and a count. Colours still come only from the stylesheet's tokens.
- The first version, in the order sent with replies in frames, was built, looked at and replaced within the same increment. It is not in the repository's history.
- **Looked at in dark colours only**, in a panel about 600 pixels wide, with three turns.

## Revisit when

- The owner has looked at the graph and the warning: the three rows, the length of the labels on dimmed nodes, the bar.
- A system prompt, tool definitions or skills first exist in the harness: each is a pile, and each needs an id an item can be named by, which a setting of a request does not have today.
- Free space is built: it needs the size of the model's window, which the program does not hold, and a size in tokens, which the provider gives for a whole request only.
- The owner has looked at the desk: sizes, the frame, the strip.
- Tools arrive (Milestone 5): a tool result is likely the largest thing on a desk, and a call and its result are a pair.
- The window's size is known to the program: draw how full the desk is.
