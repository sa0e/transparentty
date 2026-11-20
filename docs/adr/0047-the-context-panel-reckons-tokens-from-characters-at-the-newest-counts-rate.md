# ADR-0047: The Context panel reckons tokens from characters at the newest count's rate

**Status:** Accepted; the panel is now Monitor ([ADR-0048](0048-the-monitor-panel-shows-every-agent-live.md)), which keeps this counting
**Date:** 2026-11-20
**Deciders:** Project owner

## Context

On 2026-11-20 the owner asked for the Context panel to be redone. It had grown too large to use: the desk's tiles, the summaries, the cache, effort and rationing choices, and every request sent. The owner wanted a new panel built from scratch, called Context, in the form of Claude Code's own context view:

- how much of the window is used, and of how much;
- one bar;
- a row for each part, with its tokens and share;
- the room kept free, and the free space.

The old panel stays, renamed, and its pieces move to the new one one by one, when the owner chooses.

The owner also asked for a live count while a reply arrives, as the Inspector counts characters, but without work that would slow a reply down. What the page already has:

- **Anthropic counts a request when its reply begins.** Its first stream event carries `input_tokens`, with the cache's reads and writes. That event is in the log as a `reply` event, and the totals fold (`src/core/totals.ts`) already merges it.
- **Output is counted only at the end.** Anthropic gives `output_tokens` in its last `message_delta`, and an OpenAI-compatible server (LM Studio) gives both counts only in its last chunk.
- **Every piece of a reply is an event:** reasoning, text, and a call's input.
- **No provider counts a part of a request.** Anthropic counts only the whole request (see the direction section in `docs/architecture.md`).
- **Claude's tokenizer is not published.** A local model's tokenizer would be a large download, and work on every change.

## Decision

The owner's, from the brief:

1. **Each part's tokens are its characters at the newest count's rate** (recommended). The rate is what the provider counted for the conversation's newest counted request, over the characters of that request's outline (`context_sent`). Each part of the desk (the system prompt's parts, the tools, each pile of messages, and what will not be sent) is its characters at that rate, drawn with `~`. Before any count, three characters make a token, relief's rule (ADR-0044), which errs high. The panel says which rate it used and where it came from. Rejected:
   - three characters a token everywhere, never fitted to the model;
   - Anthropic's counting endpoint, exact per part, but an extra request each time the desk changes, and for Anthropic only.
2. **The bar and the live count are one step** (the owner's choice over two).

The panel's design, built in that step:

3. **The parts are the desk's** (`deskOf`, ADR-0020), so the panel cannot disagree with what the next request sends.
   - The rows are System prompt, AGENTS.md, Memory, Tools and Messages, in the order a request sends them.
   - Messages opens into the desk's piles: You, Reasoning, Replies, Tool use and Other.
   - A reply still arriving is off the desk until it ends (`arriving`). It has a row of its own, "Arriving now", and is left out of "Off the desk".
4. **The window is the model list's input limit** (ADR-0036). "Kept free for relief" is the room ADR-0044 keeps below it, the window less `ceilingOf(window)`. Free space is what is left. Without a listed window the panel gives tokens, and no shares.
5. **While a reply arrives the panel adds it up live.** A fold of its own (`applyArrivalEvent`) adds each piece's characters, one addition a piece, for the calls still open. The input is the provider's own count as soon as it gives one. The output so far is its characters at the rate of the conversation's last counted reply. The provider's count replaces both when the reply ends.
6. **The old panel keeps its id** (`context`), so saved arrangements still find it. Its title is now "Context-old". The new panel's id is `fill`, and it opens as a tab beside the old one.

## Consequences

- No tokenizer runs and no request is added. The cost is a fold step a piece, and the desk worked out again on each draw, as the old panel already does.
- **The rows are estimates, and say so.** Their sum is exact only for the request the rate was taken from. As the desk grows past that request, the rows drift until the next count.
- **The live output can be off for a model whose reasoning is hidden.** Anthropic counts reasoning it does not show. The last reply's rate carries that, but only on average.
- A saved arrangement from before this has no new panel. It opens from the Panels menu, or with Reset layout.

## Revisit when

- The owner chooses what moves from Context-old: the tiles, edits, pins, splits, summaries, and the cache, effort and rationing choices.
- A provider counts parts of a request, or a tokenizer for a model in use becomes cheap to run.
