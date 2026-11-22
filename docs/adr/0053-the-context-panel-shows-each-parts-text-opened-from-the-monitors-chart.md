# ADR-0053: The Context panel shows each part's text, opened from the Monitor's chart

**Status:** Accepted
**Date:** 2026-11-22
**Deciders:** Project owner

## Context

On 2026-11-22 the owner asked for a new Context panel, to replace Context-old in time: "The original desk concept didn't pan out as I imagined … I'd like to be able to click anything in the Context chart, Tools for instance, and it would bring us to the Context panel and give me a view where I can see exactly what text is in that portion of the context. Presentation is important as I want it to look visually pleasing but functional."

The Monitor's bar (ADR-0047, ADR-0048) opened into rows that gave each part's size, but not its text. The text was reachable only through Context-old's desk tiles. What the code showed:

- **The desk already holds every part's text:** the system prompt's parts, each tool as the run listed it, and each item of the history with the version that is sent.
- **Summaries were missing from the desk.** A summary of turns (ADR-0032), or relief's (ADR-0044), is sent in place of what it stands for, but the desk only looked at the history's blocks. So the Monitor's Messages row read low, and a panel built on the desk would have shown nothing in the summary's place.
- **A subagent's desk listed a tool it is not offered.** The turn withholds a tool that starts subagents from a subagent (ADR-0039, decision 7); the desk withheld only the memory tool.
- **The desk is the harness's text, not the provider's bytes.** Each provider wraps it in its own form: Anthropic adds cache markers, and the endpoint and Gemini join the system prompt's parts into one.

## Decision

The owner's, from a mockup drawn in the conversation:

1. **The picture as drawn** (recommended): the bar on top, the parts as a list on the left, the chosen part's text on the right. One part is drawn at a time, so the panel stays quick in a long session.
2. **Messages are laid out in the order sent,** turn by turn, with You, Reasoning, Replies, Tool use, Summaries and Other as filter chips (recommended, over grouped by kind as the desk's piles were). A click on a kind in the Monitor opens Messages filtered to it.
3. **A piece of the Monitor's bar opens Context at that part** (recommended). The parts' rows open from a ▸ beside the word Context, and each row opens Context too. This changes ADR-0048's decision 3, where a click on the bar opened the rows.
4. **One step** (against my recommendation of two, the desk's fixes first).

Mine, shown in the plan the owner approved:

5. **The panel shows the next request only,** as the Monitor's bar does. Context-old and the Inspector keep stepping through the requests sent: a sent request's outline does not name AGENTS.md or Memory apart, so its parts would not be these.
6. **"Exactly" means every character as the harness hands it over.** Text is given to the page as text, never drawn as Markdown. A long entry is folded to its first 12 lines or 4,000 characters, with "Show all". A reply still arriving shows only its last 65,536 characters, as the Inspector does. A note under the text says the Inspector shows the bytes as sent.
7. **The desk is made to match what is sent.** It keeps the order the selection sends, summaries in their place; it counts the summaries in Messages; it keeps each tool's schema; and it leaves a subagent's delegating tool out as the turn does.
8. **The part chosen is page state,** like the chosen call (G3), so the Monitor can choose it and bring the panel to the front. Choosing another agent keeps the part.
9. **The panel's id is `contents`,** its title "Context", opening as a tab beside the Monitor. Context-old keeps its id and title.
10. **The Monitor and the panel share their working-out** (`agentContextOf` in `gui/src/fill.ts`) and their bar (`gui/src/context-bar.tsx`), so they cannot disagree. The kinds of message have colours of their own, shades of the messages' colour with a summary apart, in both panels.
11. **Tools are shown as the provider is sent them** (the owner's correction after the first build, which drew the Tools panel's cards: "What I was hoping for was the EXACT text that is part of the context"). Each tool is its JSON as the agent's newest request sent it, read back from the bytes by the provider's own reader (`context_sent`), re-indented for reading, its lines numbered like the system prompt's. A conversation offers the same list with every request, so this is the next request's too. Before any request, or once the list has changed, the panel shows the harness's own list and says so. It also says that the provider then turns the tools into the text its model reads, in a form of its own that no request shows. Each part and each entry can be copied.

## Consequences

- No new event, and nothing new counted by the harness: the panel draws over the folds the Monitor already had.
- **The Monitor's numbers change where a summary is in force,** now that its text is counted; and a subagent's Tools row is smaller by the tool it is not offered.
- **The panel works out its agent's desk on each draw,** as the Monitor does; while a reply arrives that is a draw per piece. It pauses behind another tab (ADR-0051).
- **The sizes are the bar's estimates** (ADR-0047): a part's characters at the newest count's rate.
- Throwing away, editing, pinning, splitting, and the cache, effort and rationing choices stay in Context-old.

## Revisit when

- The owner moves an action of Context-old here, or asks to step back through the requests sent.
- A search within a part is wanted, or a session's messages grow too many to lay out at once.
