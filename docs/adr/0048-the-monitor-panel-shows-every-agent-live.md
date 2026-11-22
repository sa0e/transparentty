# ADR-0048: The Monitor panel shows every agent live

**Status:** Accepted
**Date:** 2026-11-20
**Deciders:** Project owner

## Context

ADR-0047 built a new Context panel for the chosen agent: a bar of its window, a row for each part, and a reply counted as it arrives. Seeing it, the owner wanted more: one place to see a little of everything every agent of the session is doing, live. The owner listed what that means:

- **Context bars** that stay meaningful for the whole session.
- **The turn's numbers:** current, untruncated, and moving fast enough to show that something is happening.
- **No total number at the top.**
- **The tool calls,** in a small section of their own.

What the page already had:

- each agent's status line, as the Session panel draws it (`agentStatusOf`);
- every tool call of every agent, newest first, as the Calls panel lists them (`callRowsOf`);
- each call's provider counts (`src/core/totals.ts`);
- the reply arriving, counted as it comes (ADR-0047).

## Decision

The owner's, from two mockups:

1. **The panel is called Monitor** (over Live and Overview), like a system monitor, with agents in place of processes. It replaces the Context panel of ADR-0047, whose counting it keeps; Context-old stays.
2. **Each agent has a section,** in the Session panel's order, with a subagent indented under the agent that started it. Each section has:
   - **Context:** its bar and its share of the window, which hold across turns;
   - **Current turn:** "Last turn" while it is idle, with its numbers kept;
   - **Tool calls:** its own, newest first.

   The owner's words: "a section 'current turn' that lists the live stats for that turn and context is in a separate section". Each agent and subagent gets its own section of calls.
3. **The parts open on a click of the bar** (recommended), over a single colour key with bars that never open. The rows are ADR-0047's: the parts, the room kept for relief, the free space, what is off the desk, and the rate used. Messages still opens into its piles.

   _Note, 2026-11-22 (ADR-0053):_ a piece of the bar now opens the Context panel at that part, and so does each row; the rows open from a ▸ beside the word Context.
4. **The turn's numbers are In, Out, Speed, Rounds and Time.** They are written in full in figures of one width, so they do not jitter as they change.
   - **In** is every token the turn's requests sent; each round sends the whole context again.
   - **Out** is every token its replies wrote, the one arriving reckoned until it is counted.
   - **Speed** is the arriving reply's tokens over the time since its first piece. It is shown after half a second, and is a dash otherwise.
   - **Rounds** is the turn's model calls.
   - **Time** runs until now while the agent works, and until its last reply ended once it is idle.

   In is a dash until a provider has counted any of it: an OpenAI-compatible server (LM Studio) counts only at a reply's end.
5. **An agent's 4 newest calls** each show:
   - how long ago it was taken up ("4s", "2m"), which counts on as time passes (the owner's addition);
   - the tool and what it names;
   - how it stands, and how long it took.
6. **The built questions:**
   - The panel draws itself again each second while open, so its clocks move without an event.
   - A turn is from a prompt to its last reply, kept per conversation by a fold of its own (`applyTurnEvent` in `gui/src/monitor.ts`).
   - The panel's id is `monitor`. A saved arrangement that names the retired `fill` panel has it taken out before it is restored, rather than losing the whole arrangement.
7. **One step** (the owner's choice over two).

## Consequences

- No new event, and nothing new counted by the agent: the panel is drawing over folds the page already had, and two small ones of its own.
- **The panel works out every agent's desk on each draw.** While a reply arrives that is a draw per piece. In a session of many agents this is the panel's cost; it has not been measured on a long session.
- In and Out are the turn's, not the agent's whole life. The Usage panel keeps the sums since an agent started.

## Revisit when

- A session with many agents makes the panel slow: then only the sections in view, or only working agents, are worked out per piece.
- The owner moves pieces of Context-old here.
