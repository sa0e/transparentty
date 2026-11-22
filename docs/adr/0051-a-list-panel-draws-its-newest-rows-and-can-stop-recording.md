# ADR-0051: A list panel draws its newest rows and can stop recording

**Status:** Accepted
**Date:** 2026-11-21
**Deciders:** Project owner

## Context

The owner found that the Inspector and Events panels, and maybe Calls and others, grow without limit, and asked for a cap and a checkbox or button on each panel to turn it on and off.

What the code and the owner's saved sessions showed:

- **The page keeps one copy of the log, and every panel folds it from event 1.** A cap can only limit what a panel keeps or draws. The Agent and History panels and the desk need the whole log, and the session's file keeps it.
- **Nearly every event is a piece of a reply.** One saved session held 50,920 events from 12 requests. 25,422 of them were `reply · thinking_delta` and 25,387 were `wire_response_chunk`: 99.8% pieces, two events a piece. The Events panel drew a row for each.
- **The Inspector's weight was its drawing, not its rows.** One response of that session arrived in 15,416 chunks, 4.3 million characters. On every chunk the fold copied the list of chunks, and the drawing joined them all again and re-indented the whole request. So one reply cost the square of its length.
- **dockview keeps a panel behind another tab mounted.** It only takes the panel's element out of the page, so every hidden panel still folded and redrew on every piece, and the Monitor redrew every second too.

## Decision

The owner's, from a mockup of the Events panel recording and the Inspector paused:

1. **Events folds each run of a reply's pieces into one row** that says how many events it holds and of which kinds (recommended). A piece is a `reply` delta (`text_delta`, `thinking_delta`, `tool_input_delta`), a `wire_response_chunk` or a `tool_run_output`. The row opens to its first and last piece whole.
2. **Each list draws only its newest rows,** and its head says how many older ones it leaves out (recommended).
3. **The number is a picker in the panel's own head,** "Show newest", remembered by the window like the layout (recommended). Events offers 200, 1,000, 5,000 and All; the Inspector 20, 50, 200 and All; Calls 100, 500, 2,000 and All.
4. **Switching a panel off stops its recording** (against my recommendation, pause and catch up). Nothing that begins while the panel is off ever appears in it.
5. **An entry still arriving when recording stops is cut where it stopped** (against my recommendation, shown whole). It is marked, and its rest is never added, even after the switch is on again.
6. **The switch is remembered by the window** (against my recommendation, starting on again). A panel left off opens off, from event 1.
7. **Events, Inspector, Calls and the Monitor have the switch.** Any panel behind another tab also stops taking in events until it is shown, then catches up and misses nothing (recommended).
8. **One increment** (against my recommendation of three).

Mine, in the build:

9. **An entry is in a panel only if it began while the panel was recording.** For Events an entry is an event, and a run of pieces is only how the rows are drawn, so pieces after a switch-on form a new run. For the Inspector it is an exchange, by its `wire_request_sent`. For Calls it is a call, by its block.
10. **A switch-off keeps the entries begun since the last switch-on, as they stood then.** A line follows them: "Recording was off from event A to B", with the events it held (Events) or the requests sent or calls made then (Inspector, Calls). While still off the line says that nothing more is added. A cut exchange keeps its partial response under "Recording stopped here; the rest was not recorded"; its row's time reads "cut". A cut call reads "recording stopped" in the Ended column.
11. **The Inspector and Calls go on folding the whole log**, catching up when switched on, because core's history must not read a log with holes in it. What was recorded is chosen when the panel draws. The rows fold of Events starts again after each switch-on.
12. **The Monitor is a live view, not a list:** off, its folds and its clock stand still at the moment it stopped; on, it shows the present.
13. **The defaults:** Events 1,000 rows, the Inspector 50 requests, Calls 500 calls.
14. **While a response arrives, the Inspector draws only its last 65,536 characters,** from a line's start, with a note, and the whole once it has ended. Its request is worked out once. The exchange keeps its body as one growing text and the count of its chunks, and a chunk finds its exchange from the end.
15. **The switch's place:** what is recorded lives in the panel and lasts while it is open. A panel closed and opened again starts afresh, from event 1, as a panel opened late always has (ADR-0011).

## Consequences

- No new event and no harness change: the page's copy of the log, the harness's and the session's file still hold everything.
- A panel switched off costs nothing per event. A panel switched on again, or shown again, folds what it missed in one pass.
- What a panel left out is always said in it, by a line where the gap is or a count above the rows. That keeps to the transparency rule: a panel may show less, but it says so.
- The rows of a list are still all made when the limit is All; nothing is windowed (ADR-0011's revisit point stands).
- The page's memory still grows with the log. A request's body is kept in `wire_request_sent` and again in `context_sent`, and the folds of the Agent and History panels hold every turn.

## Revisit when

- The page's memory, not its drawing, is what grows too large: then bodies stored once, or the page's copy of the log trimmed of what no panel reads.
- A run of pieces needs to be read piece by piece in the page: open it into its rows.
