# Handoff notes for the next session

Written 2026-11-12 during the third working session, after increment 2b of Milestone 3. Milestone G1 was finished and Milestone 3 planned on 2026-11-11. Milestone 2 was closed earlier in the same session, the interface direction was changed, and a landscape check set the longer-term goals. Read this before briefing increment 3 of Milestone 3. It records what is not obvious from the code, the ADRs or the git history. When a note here stops being true, fix or delete it.

## Where things stand

- **Milestones 0, 1 and 2 are complete, and G1 is complete but for the history panel, which the owner moved to Milestone 3.** 478 tests pass with `bun run check`.
- **Milestone 3 is under way: increments 1, 2a and 2b are built, and the agent now remembers.** From the second prompt of a run on, each request carries the conversation so far. Increment 1 is the history in core (`src/core/history.ts`). The owner split increment 2 in two: 2a is the `Provider` port, the Anthropic adapter behind it and the turn in core, with `main.ts` reduced to wiring; 2b is the step from history to what is sent (`src/core/selection.ts`) and the event that records it. Four increments are left: the history panel, links, cancellation, retry. The milestone's design discussion was held on 2026-11-11 and its outcome is [ADR-0013](../adr/0013-history-is-worked-out-from-the-event-log.md) and the list of six increments in `architecture.md`. Removing and restoring items of the context, which the roadmap had in Milestone 3, is now a milestone of its own after it, named C1.
- **All of it is on `main` and pushed.** After Milestone 3 increment 2b the owner asked for the notes to be updated and the work to be pushed and brought to `main`. `main` was fast-forwarded, with no merge commit, in the primary checkout (`/home/sa0e/Projects/transparentty`) and pushed to the private repo `sa0e/transparentty`. Its last two commits are Milestone 3 increment 2b (`a97ac33`) and the commit that carries these notes.
- **The direction changed after Milestone 2, and G1 comes before Milestone 3.** The owner decided on a graphical interface with panels, built in web technology, beside a plain terminal one ([ADR-0007](../adr/0007-graphical-interface-in-web-technology.md)). It stands on the event log ([ADR-0008](../adr/0008-agent-event-envelope-and-event-log.md)) and the local protocol server ([ADR-0009](../adr/0009-local-protocol-and-its-security-boundary.md)).
- **The graphical interface is a workspace of four panels.** It is written in React, lives in `gui/`, and is served by the agent itself ([ADR-0010](../adr/0010-gui-in-react-served-by-the-agent.md)). The panels open, close, resize, stack as tabs and move, by the docking library `dockview` ([ADR-0011](../adr/0011-panel-workspace-with-dockview.md)). Conversation shows the reply as it streams and sends prompts. Inspector shows each request to the provider as sent and its response as it arrived. Events shows every event in the log, and the chosen one as JSON. Context shows what one request held: its settings and the items the model was given, each with its size, read-only ([ADR-0012](../adr/0012-context-panel-reads-an-outline-the-agent-records.md)). It is the first layer of the headline goal. There is no history panel yet.
- **Dragging a tab to another place has not been tried.** The automated drag in the built-in browser did not move one, which says nothing either way. The owner was asked to try it by hand and had not reported back when these notes were written. It is the main thing the library was chosen for, so ask.
- **A landscape check set the longer-term goals without changing the order of the roadmap.** The report and its notes are in [`../research/`](../research/), and what the owner agreed from it is the section "Direction after the landscape check" in `architecture.md`. Read that section before briefing an increment.
- **Two session branches are left over on origin**, both fully contained in `main`: `claude/milestone-2-start-bf429e` and `claude/milestone-5-continuation-f28fa8`. Deleting them is the owner's call; nothing depends on them.
- **The second branch name is misleading.** It says "milestone-5" because the third session opened with "start Milestone 5", which turned out to mean the next step of Milestone 2 (my guess: increment 5 was meant). Roadmap Milestone 5, tools and the agent loop, is not started.
- **What the user sees now:** `bun run start "Say hi in five words"` prints the thinking summary and then the answer while they arrive. With `--wire` the raw event stream prints live and the reply follows once the stream has ended. With `2>/dev/null` only the answer is printed. With `--serve` the program also listens on a loopback port, prints an address that ends in `#token=…` on stderr, and runs until interrupted; the prompt is then optional. Opening that address in a browser shows the workspace, once the page has been built with `bun run gui:build`. With `TRANSPARENTTY_SERVER_PORT` set, the port and so the address stay the same from run to run, and the arrangement of the panels is remembered. Any other client can read the event log and send prompts with the token in a header. A conversation exists only with `--serve`, because the command line takes one prompt per run: there, a follow-up prompt is answered with the earlier turns in view, the Context panel shows several items for a request, and each request is preceded in the Events panel by a `context_selected` event.

**Before anything else next session:** run `git branch -a` and `git log --oneline -5`, and compare with the list of commits below. Then run `bun install` (React and `dockview-react` are dependencies of the `gui` workspace) and `bun run gui:build` (`gui/dist/` is not committed). A new session gets a fresh branch cut from `main`, in the same worktree folder (`.claude/worktrees/milestone-2-start-bf429e`, named after an older session). Work that is not merged into `main` is therefore invisible to the next session, which then also reads old notes. That happened at the start of the third session and cost a round of confusion. If `main` does not end with a commit that carries these notes, say so before doing anything else.

The session-three commits:

| Commit    | What                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| `3a5c67d` | The wire observer reports a response as start, chunks and end; the printer chooses by content type; ADR-0006 |
| `2547278` | `streamMessage` on the client: an async generator from HTTP body to `StreamEvent`s                           |
| `9430d34` | `src/ui/stream-renderer.ts` and `createLineWriter`; `main.ts` streams                                        |
| `2c482c0` | The non-streaming path and its two JSON fixtures removed; `architecture.md` brought up to date               |
| `3cbbc70` | ADR-0007 and the revised `architecture.md`: the GUI decision and milestone G1                                |
| `d33fe46` | The landscape report under `docs/research/` and the direction section in `architecture.md`                   |
| `cb87bdd` | G1 increment 1: the `AgentEvent` envelope, the in-memory event log, the wire recorder; ADR-0008              |
| `9ecf0d2` | G1 increment 2: the terminal prints from the event log alone; `reply_completed` and `reply_failed`           |
| `5d534fe` | G1 increment 3: the local protocol server behind `--serve`, commands, three new event kinds; ADR-0009        |
| `4dafd5d` | Full control of the context recorded as the headline goal in `architecture.md`                               |
| `ba83a6b` | These notes, as they stood after G1 increment 3                                                              |
| `1bb4279` | G1 increment 4: the React page in `gui/`, served by the agent; the own-origin rule; a fixed token; ADR-0010  |
| `fee9125` | These notes, as they stood after G1 increment 4                                                              |
| `06608c4` | G1 increment 5: the panel workspace, the inspector and events panels, a fixed port; ADR-0011                 |
| `46611e1` | These notes, as they stood after G1 increment 5                                                              |
| `f18e340` | G1 increment 6: the `context_sent` event, the request reader, the Context panel; ADR-0012                    |
| `3bb3324` | These notes, as they stood after G1 increment 6                                                              |
| `8add580` | The plan of Milestone 3: ADR-0013, the six increments and milestone C1 in `architecture.md`                  |
| `6d11601` | These notes, as they stood after the Milestone 3 plan                                                        |
| `57a44ef` | Milestone 3 increment 1: `src/core/history.ts`, the history as a fold over the event log                     |
| `d2901f9` | These notes, as they stood after Milestone 3 increment 1                                                     |
| `29887fa` | Milestone 3 increment 2a: the `Provider` port, the turn in core, `main.ts` as wiring; behaviour unchanged    |
| `36eb262` | These notes, as they stood after Milestone 3 increment 2a                                                    |
| `a97ac33` | Milestone 3 increment 2b: `selectContext`, the `context_selected` event, requests built from the history     |

The path a reply takes today: `fetch` body → `TextDecoder` → `createSseParser().push` → `toStreamEvents` → the Anthropic provider (`src/providers/anthropic/provider.ts`) hands them through the `Provider` port → in `src/core/turn.ts`, the turn appends each event to the log as a `reply` event and folds it with `applyStreamEvent` → `completeReply`, appended as `reply_completed`. Nothing prints directly: the terminal view (`src/ui/terminal-view.ts`) is subscribed to the log, and with `--serve` the protocol handler sends the same log to each client. A prompt reaches `turns.submit()` from the command line or from `POST /commands`, and is recorded as `prompt_submitted` either way. The turn keeps the history up to date by listening to the log, and builds each request from it: `selectContext` (`src/core/selection.ts`) chooses what of the history is sent, the choice is appended as `context_selected`, and only then is the provider asked. So every request is described twice in the log: `context_selected` before it, with what was meant, and `context_sent` after it, with what went out. The other direction: `toMessagesRequest` in `src/providers/anthropic/wire.ts` turns the request into the wire format. `main.ts` builds the pieces, passes the 120 second timeout in, and decides what a failed turn means for the process.

The path an event takes in the page: `followEvents` in `gui/src/connection.ts` reads `GET /events` with `fetch`, through the same `createSseParser` (now in `src/core/sse.ts`) → `createEventStore().add` keeps the page's copy of the log → `useFold` runs a pure step function over it (`applyAgentEvent` in `gui/src/conversation.ts`, which reuses core's `applyStreamEvent`) → a component draws the result. A prompt goes out through `sendCommand` and comes back as events; the page never shows what it sent until the log says so.

How the page is put together: `App` (`gui/src/app.tsx`) owns the token, the connection and the store, and puts the store, the token and the request the reader chose into a React context (`gui/src/session.ts`). The chosen request is the one piece of state that panels share: the Inspector and the Context panel both read and set it. `Workspace` (`gui/src/workspace.tsx`) draws the bar and hands the rest to `dockview`. Each panel is one entry in `PANELS` (`gui/src/layout.ts`), one component that calls `useSession()`, and one fold: `applyAgentEvent` for Conversation, `applyWireEvent` in `gui/src/exchanges.ts` for Inspector, the store's own list for Events, and `applyContextEvent` in `gui/src/context.ts` for Context. Text that is displayed is made in `gui/src/text.ts`. A list that follows its newest entry uses `useFollow` (`gui/src/follow.ts`).

The path a request's outline takes: the client reports a request to the wire recorder (`src/core/wire-recorder.ts`), which appends `wire_request_sent` and then asks the reader it was given for an outline. The reader is a port in core (`RequestReader` in `src/core/context.ts`); `main.ts` passes the Anthropic adapter's `outlineMessagesRequest` (`src/providers/anthropic/outline.ts`), which parses the body that was sent. The result is appended as `context_sent` with the request as its parent. The terminal prints nothing for it.

The roadmap and design live in [`../architecture.md`](../architecture.md); decisions with alternatives are in [`../adr/`](../adr/).

## How the owner works

The working agreement is in `CLAUDE.md` and was followed all session. Observations beyond it:

- **They want to take part in design decisions.** Each increment's brief raised its open points as questions with two or three concrete options, a sketch for each, and a recommendation. Through Milestone 2 they chose the recommended option every time. In G1 they chose against it five times out of twenty-one. Four times they picked the larger scope (the reply's outcome events in increment 2, events out together with the prompt command in increment 3, the whole first page in increment 4, and the Events panel beside the inspector in increment 5). The fifth went the other way: in increment 6 I recommended building the history panel from the log, and they left it for Milestone 3. In the design discussion of Milestone 3 they chose against it once in three: I recommended keeping remove-and-restore as the last increment of the milestone, and they made it a milestone of its own. My reading, a guess from six cases: they would rather review one complete piece than two halves cut for size, and they would rather not have a thing built on ground that is not there or not understood yet (a panel before the history it shows, a feature before the provider's rule for it was tried). In Milestone 3 increment 2 they took a split for the first time, and it was the one I recommended: a move with no change in behaviour apart from the change in behaviour. I had said the reason was not size but that each diff is then about one thing, and that the move can be proven by identical output. Offer a split only when the halves are each worth reviewing, give the reason, and say plainly when a piece would stand on something untested.
- **When a question is outside what they know, they answer it with a question.** In increment 4 three of the four questions came back as "Compare React vs Vue?", "Can you explain the pros and cons again? I'm having a difficult time making this choice and understanding", and "Could this also go into our .env?". I explained each in plain text, with a diagram of who serves what and a table per choice, wrote no code, and gave the recommendations again. They answered "Yes, all three". A request like the third is also a design input: the fixed token in configuration exists because they asked for it.
- **When the request does not match the repository, say so in plain text first.** The third session opened with a request that contradicted these notes. I answered with a question dialog and they dismissed it; what they wanted was the facts (what git shows, what is and is not done), and then the questions.
- **They commit after every increment**, by asking for it, as a single commit. Never commit or push unasked. They ask for the branch to be pushed and brought to `main` at their own moments: when Milestone 2 closed, after G1 increments 1 and 2, after each of increments 3, 4, 5 and 6, after the plan of Milestone 3, and after each of its increments so far. Offer both whenever committed work is not on `main`, since unmerged work is lost on the next session (see above). `main` is checked out in their primary folder, so the fast-forward has to be run there, and only when that folder is clean. Commit messages have a subject, a short paragraph on why, a body with bullets, and the co-author line.
- **They ask "where does X go?" about anything that might be silently lost.** Every brief and every report had an explicit list of what is dropped or not covered. Keep doing that.
- **Increments are meant to stay near 150 lines of source, and in G1 they did not.** Milestone 2: 168 added, 103, 180, then 24 added with 139 removed. G1: 196 added (estimated 150), 211 added with 100 removed, 440 added with 23 removed (estimated 280, after the owner chose not to split it), then 1,011 added in increment 4 (estimated 600; the stylesheet alone is 212 lines and was not in the estimate), then about 930 added in increment 5 (estimated 1,000), then about 500 added in increment 6 (estimated 700 with the history panel, so about 550 without it). Every overrun was reported at the top of the summary and committed without comment. My reading, unchanged: an honest report matters more to them than the number. My estimates ran low six times and held three times, in G1 increments 5 and 6 and in Milestone 3 increment 1 (152 lines against 170), where everything was counted and half was added on top. Keep doing that. Milestone 3 increment 1 was the first increment since Milestone 2 near the 150 lines the agreement names; the owner chose it that way, core only, over adding the history panel. Increment 2a added about 235 lines against 280 estimated, and 2b about 115 against 160.
- **Live API calls cost them money.** Two were made in the third session, each after they approved it in a question that named the prompts and the cost. For the second, in Milestone 3 increment 2b, I asked at the start of the increment for a go-ahead that held only if the offline proof passed first, and they gave it; that saved a stop in the middle. The other choices offered were to see the offline result first and to make no live call. Prefer the recorded fixture and the offline stub (see "Environment facts").
- **Facts from documentation are checked, not remembered.**
- **Their background is C# and enterprise software, not web development.** They said so when the GUI came up, and their first instinct was that web applications are slow and second-rate. Explaining the trade-offs plainly, with a mapping to what they know (XAML to HTML, `ResourceDictionary` themes to CSS variables, MVVM to component frameworks), settled it. Do not assume web vocabulary.
- **A brief with a diagram, the bytes on the wire and a C# mapping worked.** The increment 3 brief had one diagram of who can reach the server and which check stops them, the HTTP as it appears on the wire, a line each mapping the parts to `HttpListener`, `IObservable<T>` and `ICommand`, and then the questions with a sketch per option. They answered without a follow-up question.
- **They think visually, and a picture changed the plan.** Three terminal layouts drawn as mockups made them say what they actually wanted, which was none of the three. Show something to look at early when the subject is the interface. The mockups were drawn in the conversation and are not in the repository; ADR-0007 lists the panel set they established.
- **They push back on a recommendation when it does not sit right**, and want the honest downsides, not reassurance. They challenged the web approach once and accepted it after the costs (memory, startup, long lists) were stated next to the benefits.
- **They use a coding agent for nearly everything on their PC and their Mac**, and still want this project on the coding-harness side, not the always-on personal-agent side. They said so when asking how the harness could differ from mainline ones.
- **They ask for an opinion, not only a summary.** After the landscape report they asked what I thought the takeaways were, and added that they liked where the project was already heading. Say first whether a finding confirms or changes the plan, then give a ranked view.
- **A milestone's design discussion is a unit of its own.** For Milestone 3 it was: the code and the provider's documentation read first; one diagram of the flow (drawn in the conversation, not in the repository); the bytes of a second-turn request; a finding stated before the questions; the proposed increments; three questions with a sketch per option. The answers went into an ADR and the roadmap, with no code, and the owner had that committed and pushed on its own before any increment. They answered without a follow-up question.
- **The hand-off notes are rewritten when a milestone closes**, as a step of their own after the last increment is reviewed, not only at the end of a session. They chose this in the third session. In G1 they have also asked for an update after each of increments 3, 4, 5 and 6, each time once I had said the notes were out of date. Say so when the notes fall behind `main`; do not rewrite them unasked.

## Decisions made in conversation that are not in an ADR

Still in force from earlier sessions:

- **Name:** `transparentty`. `-vvv` is a candidate for the maximum-verbosity flag when verbosity levels are designed.
- **No short command yet.** The program is run with `bun run start`.
- **Default model is `claude-opus-5-5`**, chosen by the owner. Override with `TRANSPARENTTY_MODEL`.
- **Thinking summaries are on by default** (`TRANSPARENTTY_THINKING=omitted` turns them off).
- **A polished, customizable, themeable UI is a real goal**, deliberately late. Themes last.
- **`zod` is deferred** to Milestone 5. There are still no runtime dependencies.
- **There is no session-handoff skill, on purpose.** The procedure lives in `CLAUDE.md` under "Ending a session".

The stream event model, decided on 2026-11-11 in the second session:

| Question                                    | Decision                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Where the accumulator lives                 | In `src/core/`, with minimal provider-neutral types. Roles and history wait for Milestone 3.           |
| How the thinking signature travels          | As its own `block_metadata` event carrying opaque `providerMetadata`. A second one for a block throws. |
| Where usage is merged                       | In core. Events carry a `UsageUpdate` (running totals), and `mergeUsage` overlays later on earlier.    |
| How the end of a reply is modelled          | Two core events: `message_delta` (stop reason if known, plus usage; may repeat) and `message_end`.     |
| How a mid-stream provider error is modelled | `ApiError` with `status: undefined`.                                                                   |

One principle runs through them: **the adapter's mapping keeps no memory between records, and anything that needs combining is combined in core.** The owner confirmed it a fourth time in the third session (see "truncation" below). If a later design needs a stateful adapter, raise it.

Decided on 2026-11-11 in the third session (the observer protocol, the chunk payload and the printer's content-type rule are in ADR-0006 and not repeated here):

| Question                                 | Decision                                                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The shape of `streamMessage`             | A lazy async generator. Nothing is sent until the first `next()`, and every failure is thrown from the iteration.                                                |
| Who detects a truncated stream           | Each layer its own. A body that ends mid-record is the client's `NetworkError`. One that ends between records without `message_stop` is left to `completeReply`. |
| How unrecognized stream events are shown | Held back and printed when the reply ends, one note per type with a count. An unrecognized block is flagged where it starts.                                     |
| Rendering under `--wire`                 | The raw stream prints live; the reply is rendered after the stream ends, through the same renderer, so the two do not run together on a terminal.                |
| The two non-streaming JSON fixtures      | Deleted. They are in git history, and `test/fixtures/README.md` names them.                                                                                      |

Two things in the code are my proposals that the owner saw in a brief and did not object to, rather than choices they made:

- A caller that stops reading a stream early, or a record that maps to an error, is reported to the observer as `requestFailed` with the reason, and the rest of the body is cancelled.
- `architecture.md` says, under "Still provisional", that tool calls are expected to become a block type with an input delta in the index-addressed scheme. I flagged this as my judgement in the report. Confirm it when Milestone 5 is designed.

Still on offer, unanswered: an ADR for the stream event model. Its decisions are recorded only in the tables above and in commit messages. G1's event envelope now wraps that model whole (`{ kind: "reply", event }`), so it is part of what a client receives.

The interface decisions of 2026-11-11 are in ADR-0007 and are not repeated here. Read its "Decision" section with care: it separates what the owner chose (GUI over a full terminal UI, a plain terminal UI kept, web technology, G1 before Milestone 3) from what I proposed and they did not object to. Of those proposals, the event log behind every panel is now decided in ADR-0008, the local server in ADR-0009, which replaces item 8, and dependencies in the GUI only in ADR-0010. The GUI is for now a page in the user's own browser, so "a separate GUI process" is true without anything having been built for it. Still unconfirmed: Electron as the eventual wrapper. Confirm it when packaging is briefed.

Milestone 3 increment 2 has no ADR of its own either. The owner made two decisions in its brief, and both are in `architecture.md` under the list of increments: to split it into 2a and 2b; and, for 2b, that a reply that failed is never sent to the model while its prompt is. Shown in the briefs and not objected to, all for 2b: one event per request (`context_selected`, a name of mine) that lists the ids sent and the ids left out with a reason; and four things that are always left out, a reply still arriving (`arriving`), a block the harness does not model (`unmodelled`), a thinking block with no provider data to go back with it (`unsigned`), and a message with nothing left to send (`empty`). Mine alone in 2b, listed in the report and committed without comment: the turn keeps the history by listening to the log and reads the log once when it is created; the choice is recorded before the request is built, so it is in the log even when the request then fails; and a left-out block is named by its own id while a left-out whole message is named by the message's id. Mine alone in 2a, listed in the report and committed without comment:

- A failed call resolves the turn and does not throw. The turn hands back what was thrown, and `main.ts` decides whether it was an expected failure or a bug. A bug still ends the program.
- A thinking block without an Anthropic signature makes the adapter refuse the request before anything is sent (`UnsendableRequestError`), naming the message that holds it. It counts as a failed call.
- A message that is exactly one text is sent as plain text, whatever its role. That keeps a single prompt's bytes as they always were.
- `system` is part of `ModelRequest` although nothing sets it yet, because the old builder supported it.
- The signal that ends a call is made by a function passed to the turn, so core does not read the clock.

Milestone 3 increment 1 has no ADR of its own. Its two decisions are the owner's and are written into `architecture.md` under the core types that are built: a reply that failed or was cut off stays in the history as far as it arrived, marked as failed; and whether any of it is sent back is left to increment 2. Naming a message and a block by the id of the event that started them was in the brief and not objected to. Mine alone, listed in the report and committed without comment:

- The fold never throws. A reply event that cannot follow what has arrived leaves the message as it was.
- A log in an odd order still gives a history: a reply with no prompt before it is a message on its own, an outcome with no reply before it is a message with no blocks, and a prompt in the middle of a reply is added after it while the reply keeps filling its own message.
- An assistant message's id is the first event recorded for the reply: its first `reply` event, or the failure event when nothing arrived.
- A user message keeps where its prompt came from (`source`).

The decisions of Milestone 3's design discussion are in ADR-0013. Items 1 to 3 are the owner's (history worked out from the log, the `Provider` port now, removal as a milestone of its own). Items 4 to 6 were in the discussion and not objected to (the order of the increments, thinking blocks replayed unchanged, live calls approved one at a time). Items 7 to 10 are mine and were listed in the report: the step from history to what is sent is still built in Milestone 3, the new milestone is called C1, C1 begins with a live test, and the outline of ADR-0012 stays as the check on what went out. The owner has not said whether the name C1 suits them.

The G1 decisions are in ADR-0008 to ADR-0012. All five separate what the owner chose from what I proposed in the brief. In ADR-0012, items 1 to 4 are the owner's, items 5 and 6 were in the brief and not objected to, and items 7 to 17 are mine: they were listed in the report after the code and committed without comment. Two smaller things in increment 6 are in no ADR and are mine alone: an item's `role` is an open text, empty when the request named none; and the provider's cache counts are shown in brackets beside the input tokens whenever it reported them, a reported zero included.

The owner's choice to leave the history panel for Milestone 3 changed the plan of G1, and `architecture.md` says so.

In ADR-0011, items 1 to 5 are the owner's, items 6 to 11 were in the brief and not objected to, and items 12 to 20 are mine: they were listed in the report after the code and committed without comment. Smaller things in increment 5 that are in no ADR and are mine alone:

- The inspector shows the newest exchange until the reader chooses one, and a wire event that names no exchange is counted and shown as a number, not dropped.
- A list counts as "at its end" within 24 pixels of it.
- The arrangement is stored under the key `transparentty.layout.1`. Change the number to make every saved arrangement be dropped on purpose.
- `TRANSPARENTTY_SERVER_PORT` must be four or five digits, from 1024 to 65535. Anything else, and a port that is taken, stops the program with exit code 2.
- The Events panel labels a step of a reply as `reply · <type>` and gives the time of day to the millisecond, in the browser's time zone.

In ADR-0010, items 1 to 5 are the owner's, items 6 to 10 were in the brief and not objected to, and items 11 to 15 are how I carried out "the agent serves the pages": the own-origin rule, pages without the token, pages read into memory, the content policy, and `sessionStorage`. They were described to the owner, in the explanation before the code or in the report after it, and committed without comment. Smaller things in increment 4 that are mine alone:

- The token must be at least 32 printable ASCII characters, and a shorter one stops the program at start-up with a message.
- A page that the agent refuses forgets its token and shows the paste form with "The agent refused the token. If it was restarted, it has a new one."
- The stream is retried after 500, 1000, 2000 and then every 5000 milliseconds, with no limit on attempts.
- The status line counts refused requests ("3 refused"), and displayed text has trailing blank lines removed.
- `bun run gui:watch` exists and rebuilds on save. I found no record that it was ever run; treat it as untried.

A few things in increment 3 were in neither the brief nor a question; I listed them in the report and the owner committed without comment, so treat them as mine:

- A prompt typed on the command line is also recorded as `prompt_submitted`, with `source: "command_line"`. The terminal prints nothing for it.
- The terminal spells out control characters in the path and origin of a refused request, because the sender chooses those strings.
- A command body is cut off at one million characters and answered with 413.
- `localhost:<port>` is accepted in the `Host` header beside `127.0.0.1:<port>`.
- With `--serve`, a prompt on the command line is optional and is run first.

The direction of 2026-11-11 is in `architecture.md` under "Direction after the landscape check" and is not repeated here. The owner agreed to the takeaways as I listed them in conversation; the wording in the document is mine. Around it:

- **Full control of the context is the headline goal.** The owner raised it after G1 increment 3: a dedicated panel where the user sees everything in the model's context and can edit or delete it. I answered with a mockup of the panel and the limits, and they said to record it. The goal, its five layers and the design rules are in `architecture.md`; the wording, the layers and the four limits are mine, and the mockup was drawn in the conversation and is not in the repository. It showed one row per item (kind, first line, tokens, pin, edit, evict), pending changes highlighted, and a bar with the size of the next request and a cache estimate.
- **The order to build toward** was said in conversation before that and is not in the document: first fork, replay and compare together with edit-and-resend; next the audit half of permissions; later editable context; named scopes alongside. The headline above overtakes the "later" for context. The rest is still my proposal, and the owner did not object.
- **"Schedules" in the not-goals list is my addition.** The document says "runs started by inbound messages or schedules". The owner agreed to staying session-bound and user-started; scheduled runs were not named. I flagged it and got no answer.

## Environment facts that cost time

- **A worktree has no `.env`.** The file is gitignored, so it stays in the main checkout. Run anything that needs the key with `bun --env-file=/home/sa0e/Projects/transparentty/.env run <script>`. Bun loads the file; never read or print it. Checking only whether it exists is fine.
- **The whole program can be exercised offline, for free.** Start a small Bun server on `127.0.0.1` that answers `POST /v1/messages` with `test/fixtures/anthropic/stream-thinking-summarized.sse` in small pieces a few milliseconds apart, then run `ANTHROPIC_API_KEY=anything ANTHROPIC_BASE_URL=http://127.0.0.1:<port> bun src/main.ts "prompt"`. Serving only the first N bytes imitates a stream that breaks off; a JSON body with status 400 exercises the error path. The stubs used in the third session were throwaway files in the session's scratch folder, which a new session does not have: one that ran the program in five situations with and without `--wire` and saved stdout, stderr and the exit code for a before-and-after comparison, and one that stayed up as a slow stand-in for the API. Both will have to be written again. Worth offering: keep them in `scripts/`.
- **Serve mode can be exercised the same way.** Start the stand-in, run `bun src/main.ts --serve` with stderr sent to a file, read the port and the token out of the `[open http://127.0.0.1:<port>/#token=…]` line in that file, and call it with `curl -H "Authorization: Bearer $TOKEN"`. `curl -N` shows the event stream as it arrives. Mask the token in anything that is shown.
- **The page can be exercised the same way, in the built-in browser of the desktop app.** Run `bun run gui:build`, start the stand-in and the agent with `--serve`, and open the printed address. A stand-in that answers slowly makes the streaming visible. A second small server on another loopback port, serving a page that calls the agent, is how the cross-origin rules were tried. The scripts for all of this (`capture.ts`, `upstream.ts`, `other-origin.ts`, `demo.sh`) were again throwaway files in the session's scratch folder, as were the three small pages that tried each docking library under the agent's content policy.
- **A fixed port makes this easier.** Start the agent with `TRANSPARENTTY_SERVER_PORT=<port>` in its environment and the address does not change between restarts, so the browser tab can stay open. Browser storage belongs to an address, port included: without a fixed port every run starts with the default arrangement.
- **What the built-in browser does and does not do.** Its screenshots use a frame of 800 by 500 whatever the emulated size, and click coordinates are in that frame. A screenshot can show the state one step back, so read facts with a script or the page's text. It does not open `about:blank`. Going to the same address with only a new `#token=…` does not load the page again, in any browser; the page now listens for that. A scripted drag did not move a `dockview` tab.
- **After a rebuild, make sure the browser runs the new script.** The agent reads `gui/dist/` once, so restart it. Then go to a different path of the same address (`/` and `/index.html` serve the same page), because a change after `#` alone does not load anything. The bar is a quick check: it has a button per panel.
- **A panel behind another tab can be brought forward from a script** by sending a `pointerdown` event to its `.dv-tab` element and waiting about a second. Until then the panel is not in the page and has no text to read.
- **A saved arrangement does not know panels added after it was saved.** The new panel stays closed, with its button in the bar unpressed. The test browser's arrangement on port 41873 is such a one.
- **The recorded fixture reports cache counts of zero**, so the offline stand-in shows "0 read from its cache, 0 written to its cache" in the Context panel.
- **Serve mode can be driven with curl for more than one turn.** Read the port and the token out of the agent's stderr file into shell variables, then `POST /commands` once per prompt and wait about four seconds between prompts when the stand-in answers on `/slow`. A prompt sent sooner gets a 409, which is a quick check of the one-at-a-time rule. A last `curl -N --max-time 1` on `/events` gives the whole log as `data:` lines to count or parse.
- **The offline captures under `--wire` print the request**, so comparing them before and after a change also proves the request bytes did not change.
- **A live run never needs `.env` read.** A variable set on the command line wins over the same one in a file given with `--env-file` (tried with a throwaway file). So start the agent with a port and a token of your own: `TRANSPARENTTY_SERVER_PORT=<port> TRANSPARENTTY_SERVER_TOKEN=<32 or more characters> bun --env-file=/home/sa0e/Projects/transparentty/.env src/main.ts --serve`. Otherwise a token fixed in `.env` is used, is never printed, and cannot be known. When summarising a live run, show header names only, never values, and the length of a signature, never the signature. Delete the files that hold the exchange afterwards.
- **A stand-in that keeps what it is sent.** `stand3.ts` in the session's scratch folder wrote every request body to a file and cut its second reply off partway. Three prompts against it show what a request holds after a failed turn. It is a throwaway like the others.
- **Bun installs packages in isolation.** `gui/node_modules/dockview-react` is a link; the files, type declarations included, are under `node_modules/.bun/`.
- **A stylesheet is imported from the stylesheet, not from TypeScript.** `import "….css"` in a `.tsx` file fails the type check (TS2882). `gui/src/styles.css` starts with `@import "dockview-react/dist/styles/dockview.css";` and Bun's bundler resolves it.
- **Biome checks the order of CSS rules.** A rule such as `.tools button` placed before the plain `button` rule fails lint (`noDescendingSpecificity`). More specific rules go later in the file.
- **`gui/dist/` is not committed, and the agent reads it once.** Without a build, `GET /` answers 404 with `The graphical interface is not built. Run: bun run gui:build`. After a rebuild the agent has to be restarted, or it keeps serving the old files. Nothing warns that a build is older than the source.
- **The GUI is a Bun workspace.** `bun install` at the root installs React for it. `bun test` at the root also runs `gui/src/*.test.ts`, and `bun run typecheck` checks two projects (`tsconfig.json` and `gui/tsconfig.json`). GUI code imports core code by relative path (`../../src/core/…`), and only from `src/core/`.
- **Stop a background process by its process id, not with `pkill -f <script name>`.** The pattern also matches the shell that is running the command, which then dies with exit code 144 and skips the rest of the command. A bracketed pattern such as `pkill -f "[u]pstream.ts"` does not match itself.
- **The shell is zsh.** Write `"${branch}:path"` rather than `$branch:path` (zsh reads `:p` as a modifier), and quote globs such as `--include='*.ts'`.
- **OpenSnitch runs on this machine** and filters outbound connections per binary. `/usr/bin/bun` is allowed. Symptom of a blocked binary: connections time out while `curl` and Node work. Evidence is in `/var/log/opensnitchd.log`. Never change firewall rules; tell the owner and wait. Any new binary that needs the network will hit this.
- **Toolchain:** Bun 1.4.4, TypeScript 7.0.2, Biome 2.6.6. The GUI uses React 19.3.1 and `dockview-react` 8.9.0, both pinned exactly, and is bundled by Bun (`bun build gui/index.html`); there is no Vite and no second type checker.
- **Biome formats Markdown and reflows TypeScript.** Run `bun run format` after writing any file and before `bun run check`, or lint fails. It rewrites files on disk, so re-read a file before editing it by exact match.
- **The `deep-research` skill writes to `reports/` and `research_notes/` at the repository root**, with spaces in the file names. Biome then fails lint on them until `bun run format` is run. The one report so far was moved to `docs/research/` under a dated name.
- **`tsconfig.json` includes `scripts/`**, so scripts are typechecked. `Bun.*` and `process` are allowed there.
- **Strict compiler settings that shape the code:**
  - `noPropertyAccessFromIndexSignature`: read fields of a `Record<string, unknown>` by destructuring, not dot access.
  - `exactOptionalPropertyTypes`: build objects with optional fields using a conditional spread, never by assigning `undefined`.
  - `erasableSyntaxOnly`: no enums and no constructor parameter properties.
  - `noUncheckedIndexedAccess`: indexing an array yields `T | undefined`.
- **`test.each` spreads a row that is an array into separate arguments.** A row meant to pass one array as the value has to be wrapped in another array.
- **A default parameter value replaces an explicit `undefined`.** A test helper `setup(pages = BUILT)` called as `setup(undefined)` still gets the default. Use a sentinel such as `"not built"` when "nothing" is a case to test.
- **Tests may not open sockets, so the protocol handler takes a web `Request` and returns a `Response`.** `src/server/listener.ts`, which binds the port, has no unit test and is checked by running it. The page's code follows the same idea: `followEvents` and `sendCommand` take a `fetch` to replace, and `token.ts` takes a small `Page` object in place of `window`, so all of it is tested without a browser.
- **React components have no unit tests** (ADR-0010, item 10). What a component decides is meant to be in a view model or a plain function that has tests; the components are checked by running the page. `workspace.tsx` strains this: it holds how a saved arrangement is restored and where a panel opens, and none of that has a test. The same goes for the hook in `follow.ts`; only its `isAtEnd` is tested.
- **A `ReadableStream` that is errored drops what it had queued.** A test body that should deliver a piece and then break must use `pull`, one step per read, as `bodyOf` in `client.test.ts` does.
- **The official streaming guide** is at `https://platform.claude.com/docs/en/build-with-claude/streaming.md` and can be fetched. The `claude-api` skill bundles a shorter reference; load it before writing provider code.

## What the live API taught us

Verified with real calls on 2026-11-10 (non-streaming, a path that no longer exists in the code):

- Requests need `x-api-key`, `anthropic-version: 2026-10-21` and `content-type`.
- A response contains a `thinking` block before the text even when no thinking setting is sent. Its text is empty and it carries a `signature`.
- Sending `thinking: {"type": "adaptive", "display": "summarized"}` fills that block with a readable summary.
- `usage.output_tokens` includes thinking; the share is in `usage.output_tokens_details.thinking_tokens`.
- The body arrives Brotli-compressed and is decoded by `fetch` before our code sees it.
- Response headers include rate-limit counters and account identifiers. Never commit headers; fixtures record bodies only, with the message `id` and thinking `signature` replaced by placeholders.

Verified with one real streaming call on 2026-11-11 (the recording):

- `"stream": true` returns `content-type: text/event-stream; charset=utf-8`.
- The event order is `message_start`, then per block `content_block_start`, deltas and `content_block_stop`, then `message_delta` and `message_stop`. Every record's JSON `type` repeats its SSE `event:` name.
- Line endings are LF only. There were no comment lines and no `id:` or `retry:` fields.
- **Most `data:` lines pad their JSON with a run of spaces before the closing brace.** The guide does not mention it. My guess is that it hides token lengths from anyone watching packet sizes; that is unverified. `JSON.parse` ignores it.
- One `ping` arrived, right after the first `content_block_start`.
- Usage is reported twice. `message_start` has the input count and a preliminary output count. `message_delta` has the final output count and the thinking share.
- The thinking block starts with `"signature": ""`. The real signature arrives in a single `signature_delta` just before `content_block_stop`.
- Deltas split mid-word.
- `message_delta` also carries `stop_sequence`, `stop_details` and `container`, which we do not model.

Verified with one real call through the finished CLI on 2026-11-11 (`bun run start "Say hi in five words"`):

- The whole streamed path works against the real API: thinking summary, answer, `end_turn`, and `15 in · 26 out (13 thinking)`.
- The first output appeared about 1.9 seconds after the process started; the rest followed within about 0.1 seconds. The reply is too short to say more about pacing.
- Not exercised against the real API: `--wire`, any error status, any mid-stream failure. Those were checked against the offline stub only.

Verified with one real run in serve mode on 2026-11-11, two prompts ("What is a monad? Answer in one sentence." and "Say that in five words."):

- **A second turn that replays the first reply's thinking block, signature included, is accepted.** The second request held the first prompt as plain text, the first reply as a thinking block and a text block, and the new prompt. The answer was a 200, and the reply could only have been written with the first turn in view.
- The signature of that thinking block was 1,044 characters for a summary of 191.
- Two user and one assistant message cost 188 input tokens on the second request, against 23 for the first prompt alone. The replayed reply is counted as input, thinking block included.
- The second reply had no thinking at all (0 thinking tokens), with thinking set to adaptive.
- Both replies reported cache counts of 0 read and 0 written; nothing asks for caching yet.
- The whole run cost 211 input and 169 output tokens, about 0.4 cents at the listed prices.
- Not shown by this run: anything about a history that was edited. Nothing was removed or changed, so the rule that an edit makes later thinking blocks invalid is still only read, not tried. Nor whether two user messages in a row are accepted, which was tried offline only.

Taken from the official streaming guide on 2026-11-11 and not yet seen by us:

- A stream has "one or more `message_delta` events". We have only seen one.
- The `usage` on `message_delta` is cumulative, and may carry only `output_tokens`.
- A mid-stream error looks like `event: error` with `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`. Only `overloaded_error` is named.
- `ping` events can appear anywhere, in any number.
- New event types may be added and clients should handle unknown ones gracefully.
- With server-side fallback, a `fallback` content block arrives as a start and stop pair with no deltas. We do not send that parameter.

Taken from the token counting guide on 2026-11-11 (`https://platform.claude.com/docs/en/build-with-claude/token-counting.md`) and not tried by us:

- `POST /v1/messages/count_tokens` takes the same input as a real request and returns one number, `input_tokens`, for the whole of it. There is no count per message or per block.
- It is free, with a limit of its own (5,000 requests a minute at the lowest tier) that is separate from the limit on messages.
- The count is called an estimate, and it can include tokens the provider adds itself, which are not billed.
- It does not use the cache, and it rejects server tools and images or documents given by address.
- Thinking blocks of earlier turns count as input on models that keep them.

Taken on 2026-11-11 from the reference bundled with the `claude-api` skill (dated 2026-11-03) and not tried by us. ADR-0013 repeats the first group:

- On `claude-opus-5-5` a thinking block's signature is tied to the conversation before it: the system prompt, the tools and every earlier message. Editing, reordering or removing an earlier item while keeping later ones makes every later thinking block invalid.
- For API accounts created on or after 31 August 2026 a request that replays an invalid block is refused with a 400 `invalid_request_error`. Older accounts are not refused unless the request sets `thinking.block_binding.prefix_mismatch_behavior`. Whether the owner's account is old or new is not known. A request that edits history and gets a 400 naming the beta header means it is enforced.
- The two ways through: take every thinking block out of what is sent, or set `prefix_mismatch_behavior` to `drop_block` with the beta header `thinking-binding-controls-2026-08-01`. The provider then drops the first invalid block and every thinking block after it, and lists them in `input_transformations` in the response.
- What keeps blocks valid: a history that is only added to; changing settings outside the system prompt, the tools and the messages; removing thinking blocks from the front, oldest first, from the end, or all of them; adding or moving cache markers.
- Thinking blocks are also tied to the model. Another model that cannot read a block has it dropped by the provider without an error. This matters from Milestone 4.
- Errors worth a retry are 429 (`rate_limit_error`), 500 (`api_error`) and 529 (`overloaded_error`). 400, 401, 402, 403, 404 and 413 are not. A 429 carries `retry-after` in seconds and `x-ratelimit-*` headers. The official SDKs retry twice by default.

Taken from the API reference and not yet verified by us:

- On API version `2026-10-21`, sending `temperature`, `top_p` or `top_k` returns a 400.
- Thinking blocks must be sent back unchanged, signature included, when history is replayed. This is why history is append-only, and it matters from Milestone 3.
- Current models reject a forced `tool_choice` (`any` or a named tool). Relevant in Milestone 5.
- A response can stop with `refusal` or `pause_turn`; neither is handled beyond printing the stop reason.

Verified offline on 2026-11-11 with throwaway scripts, on Bun 1.4.4 (nothing here touched the real API):

- `node:http` under Bun can write a web `ReadableStream` to a client piece by piece, and the response's `close` event fires when the client goes away.
- A web `Request` built in Bun keeps a `host` header that is given to it, so the handler can check the header the client really sent.
- `Readable.toWeb(incoming)` with `duplex: "half"` works as the body of a `Request`, and the body stays unread until something reads it.
- The agent in serve mode, called with curl: 401 without the token, with a wrong one, or with it in the URL; 403 for a spoofed `Host`, for an `Origin` that is not the server's own address, and for a preflight; the event stream replays and then follows; `Last-Event-ID` resumes at the next id; a prompt gets 202 and a second one while the first runs gets 409; the token appears nowhere in the stream.
- Without `--serve`, ten captures of the program's output (five situations, with and without `--wire`) are byte-identical before and after each of G1's increments 2 to 6, and after Milestone 3 increments 2a and 2b.
- After Milestone 3 increment 2b, with a stand-in that cut the second of three replies off: the third request held the first prompt, the first reply as blocks, the second prompt and the third prompt; the cut-off reply was left out and listed in `context_selected` as `failed`.
- After Milestone 3 increment 2a, in serve mode: two prompts in a row each made a request holding only its own prompt; a prompt sent while a reply was arriving got 409; two prompts gave 111 events, as before the move.
- A fixed port that is taken, and a port outside 1024 to 65535, each stop the program with a message and exit code 2.

Tried in a real browser on 2026-11-11 (Chromium, the built-in browser of the desktop app), against the offline stand-in:

- The page connects from the printed address, removes the token from the address bar, keeps it for the tab, shows a reply while it streams, and rebuilds the conversation from the log after a reload. A wrong token brings back the paste form with a message. The console showed no errors, so the content policy does not block the page's own script, style or connections.
- From a page on another loopback port: a `fetch` with the `Authorization` header was stopped at the preflight, even with the right token. A plain form-style POST reached the server, carried an `Origin`, and was refused for it. A no-cors GET of the stream carried no `Origin` and was refused for its missing token. A cors GET of the page was blocked.
- Three docking libraries, each built into a page served with the agent's content policy: `dockview` 8.9.0, `flexlayout-react` 0.11.1 and `react-resizable-panels` 4.21.0. None caused a violation, and none adds a `<style>` element in normal use. The worry in the earlier notes, that `style-src 'self'` would leave a library unstyled, did not come true. `dockview` adds one only for pop-out windows, which the page never asks for.
- The workspace: both new panels fill while a reply streams; the splitter resizes; a panel closes from its tab and from the bar and opens again with its content; reset works; light and dark both take their colours from the page's own names; the arrangement survives restarts of the agent on a fixed port; the Events list holds its place during a reply once scrolled up while the conversation follows; a refused page reconnects when the new address is pasted into the same tab.
- The Context panel: it fills when a prompt is sent; the provider's count appears when the reply completes; Previous, Next and Newest work across two requests; a request chosen there shows as chosen in the Inspector, and the other way round; an item opens whole. Looked at in the dark colours only. Not tried, because the harness cannot send them yet: a request the reader cannot read, an `other` item, a signed thinking block, a system prompt.
- After Milestone 3 increment 2b: the Context panel listed four items for a second request (user text, assistant thinking marked as signed, assistant text, user text), and the thinking block opened whole. Read from the page's text; the screenshot did not render because the window was in the background.

Known from web standards and still not tried:

- With DNS rebinding the browser sends the attacker's name in `Host`. The Host check rests on this.
- Any browser other than Chromium.
- Dragging a tab to another place in the workspace, by hand.
- The browser's `EventSource` cannot set request headers. The page uses `fetch`, so nothing depends on trying it.

Taken from the landscape report of 2026-11-11. Its sources were read through a summarizing tool and not checked again, so verify each claim against its source before a design relies on it:

- Anthropic's compaction summary can be read but is signed, and a changed one is rejected with a 400. OpenAI's is encrypted. An editable summary therefore needs our own summarizer.
- Server-side clearing of tool results selects by age and tool name, not by item, and invalidates the cached prefix.
- A web page in the user's browser can reach a server on loopback, and WebSocket connections are not covered by CORS. The report lists five vulnerabilities of this kind in agent products. The advisories were not read again for ADR-0009.
- "Not found" in the report means not found in one pass, not that a feature does not exist.

## Known debts

| Debt                                                                                                                                                                                                                                                        | Planned fix                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `main.ts` hard-codes a 120 second timeout, which bounds the whole stream. In serve mode a call that hits it stops the whole program, and the server with it                                                                                                 | Milestone 3, increment 5: cancellation                                                     |
| `ApiError` has no notion of "retryable", `retry-after` is not read, and nothing reads `ApiError.status`                                                                                                                                                     | Milestone 3: retry classification                                                          |
| `completeReply` throws when no input or output token count was ever reported                                                                                                                                                                                | Milestone 4: some OpenAI-compatible endpoints report none                                  |
| A token count that is not a number is treated as not reported, without a word                                                                                                                                                                               | Milestone 4, with the point above                                                          |
| `stopReason` in core is the provider's own string                                                                                                                                                                                                           | Milestone 4: normalize once the second provider is known                                   |
| No contract suite asserts that every adapter reports its exchanges and redacts credentials (promised in ADR-0005)                                                                                                                                           | Milestone 4                                                                                |
| Content streamed into an `unrecognized` block is not kept in the reply                                                                                                                                                                                      | Milestone 5, when tool calls are modelled                                                  |
| `stop_sequence`, `stop_details`, `container` and other unmodelled fields are dropped, visible only under `--wire`                                                                                                                                           | Later: an ignored-fields report; `stop_details` with refusals                              |
| A reply that fails mid-stream prints no tokens line, because usage is taken only from a completed reply                                                                                                                                                     | Milestone 3 or 10: show what the draft holds                                               |
| A caller that stops reading at `message_end` is reported to the observer as having stopped early                                                                                                                                                            | Revisit if a consumer ever does that                                                       |
| A success response that is not an event stream, or has no body, gets no check of its own; it fails as a truncation                                                                                                                                          | Revisit with the second provider                                                           |
| The wire printer prints live only for `text/event-stream`                                                                                                                                                                                                   | Milestone 4, if a provider streams another format                                          |
| The event log is in memory only and grows without limit; from Milestone 3 stored request bodies grow with the square of the number of turns                                                                                                                 | Milestone 8: persistence, bounds, bodies stored once                                       |
| Reply events are not linked to the exchange that produced them or to the prompt that asked for them; they are related by order only                                                                                                                         | Milestone 3: give the observer per call, and link a reply to its prompt                    |
| A protocol client that connects and does not read makes memory grow                                                                                                                                                                                         | When a client is slow in practice                                                          |
| `src/server/listener.ts` has no unit test, because tests may not open sockets                                                                                                                                                                               | The owner's call: allow loopback sockets in tests, or keep checking it by hand             |
| Commands answered with 400, 409, 413 or 415, and clients connecting and leaving, are not recorded as events                                                                                                                                                 | Revisit when the GUI shows connection state                                                |
| A client that reconnects to a restarted agent with an old `Last-Event-ID` gets the wrong events or none. With a fixed token and a fixed port the page does exactly this and shows wrong data without a word; with a per-run token it is refused and says so | Milestone 8: give the log an identity                                                      |
| A per-run token is printed on stderr inside an address and stays in terminal scrollback. A fixed token from configuration is never printed, and lives as long as the owner leaves it                                                                        | When the GUI is packaged: the window reads the token itself                                |
| A wrong invocation or configuration is printed by `main.ts` directly and is not an event                                                                                                                                                                    | Later: decide whether start-up failures belong in the log                                  |
| `main.ts` has no unit tests. It wires the pieces, passes the timeout in, and turns a turn's end into an exit code or a thrown bug                                                                                                                           | It is wiring only since Milestone 3 increment 2a; revisit if it grows logic again          |
| `CLAUDE.md` was reworded in increment 4 (four lines, my wording, not yet reviewed by the owner). Its architecture rules still do not mention `src/server/`, or that `gui/` may import from `src/core/` only                                                 | The owner's review                                                                         |
| The agent serves the files it read at start-up, and nothing says when `gui/dist/` is older than the source                                                                                                                                                  | When working on the interface by hand becomes common: a development server (ADR-0010)      |
| Every list creates a row for every entry. The browser skips painting rows off screen, but nothing is windowed, and the Events panel has one row per event                                                                                                   | When a list stutters: render only the rows on screen (ADR-0011)                            |
| Text is shown as plain text                                                                                                                                                                                                                                 | A decision of its own before markdown is rendered                                          |
| The prompt of a failed turn is sent again with every later request, by the owner's decision, and costs tokens each time                                                                                                                                     | C1, when the user can remove an item                                                       |
| `context_selected` is shown only as raw JSON in the Events panel, and the Context panel does not show what was left out                                                                                                                                     | Milestone 3, increment 3                                                                   |
| `context_selected` does not name the request it was made for; the two are next to each other in the log                                                                                                                                                     | Milestone 3, increment 4: links                                                            |
| A thinking block with no provider data is left out as `unsigned`, which is right for Anthropic and may be wrong for a provider whose thinking needs none                                                                                                    | Milestone 4                                                                                |
| Two folds read the log into a conversation: core's `applyHistoryEvent` and the page's `applyAgentEvent` in `gui/src/conversation.ts`                                                                                                                        | Milestone 3, increment 3: the page builds on core's                                        |
| The history matches a reply to the prompt before it by order                                                                                                                                                                                                | Milestone 3, increment 4: links                                                            |
| The React components, `main.tsx` and `use-fold.ts` have no unit tests, and `workspace.tsx` now holds logic: restoring an arrangement and placing a panel                                                                                                    | Move that logic into `layout.ts` behind a small stand-in for the library, or accept it     |
| The page reconnects forever, and its only sign of a stopped agent is the word "Reconnecting" in the bar. Increment 5 did not change this                                                                                                                    | Undecided; raise it with the owner                                                         |
| The page is 0.66 MB of script and 145 kB of styles, three times what it was. The library's stylesheet ships themes that are not used                                                                                                                        | When themes are built: a theme of our own, and see whether the unused ones can be left out |
| With a fixed port, whoever listens on it while the agent is stopped owns that address in the browser, and can read the saved arrangement and ask for the token                                                                                              | When the GUI is packaged: the window chooses the port itself (ADR-0011)                    |
| The saved arrangement is in the library's own format and is dropped without a word when it cannot be read                                                                                                                                                   | Milestone 8, if the arrangement moves to the agent                                         |
| A panel behind another tab loses its scroll position unless it was following the end                                                                                                                                                                        | Revisit if it annoys                                                                       |
| The workspace cannot be rearranged from the keyboard as far as we know, and was not tried on a narrow screen                                                                                                                                                | Check what the library offers before keyboard use matters                                  |
| The page keeps the token in `sessionStorage`, where a script running in the page could read it. The content policy and text-only rendering are the whole defence                                                                                            | Before markdown, code or diffs are rendered                                                |
| Evicting an item from the sent context may conflict with the rule that replayed thinking blocks need unaltered history                                                                                                                                      | C1, which begins with a live test; ADR-0013 has the provider's rule                        |
| Each item's text is in the log twice, in the request and in its outline (`context_sent`)                                                                                                                                                                    | Milestone 8: bodies stored once; or outlines that point into the request                   |
| A reply's token count is given to the newest request without one, by order. With retries only the last request gets it, and a request that is not a model call would get a count that is not its own                                                        | Milestone 3: link a reply to its request                                                   |
| The request reader models only a plain text block and a thinking block. A text block with a cache marker, an image, a tool call are all shown whole as `other`                                                                                              | Milestones 5 and 10, as each is built                                                      |
| No contract suite checks that an adapter's `RequestReader` reports every field of a request (ADR-0012)                                                                                                                                                      | Milestone 4, with the suite ADR-0005 promised                                              |
| A saved arrangement hides any panel added after it was saved, until the reader opens it from the bar                                                                                                                                                        | Revisit if panels are added often; the storage key can be changed to reset everyone        |
| The project's name means "transparency, in a TTY" and the project is no longer terminal-only                                                                                                                                                                | The owner's call; undecided                                                                |
| `scripts/record-stream.ts` was adapted to `toMessagesRequest` in Milestone 3 increment 2a and only type-checked, since running it makes a live call                                                                                                         | The next time a recording is needed, which is an approved live call anyway                 |
| The `Provider` port is shaped by its one implementation, and the turn asks for a reply with no way to say which prompt an exchange serves                                                                                                                   | Milestone 4 for the shape; Milestone 3 increment 4 for the link                            |
| `scripts/record-stream.ts` does its own `fetch` instead of using the client                                                                                                                                                                                 | When a second recording is needed                                                          |
| ADR-0005's other "revisit" items: traces that outlive the session, more than one observer at a time                                                                                                                                                         | Milestone 8                                                                                |

## What is left

Milestone 2 has nothing left. The plan approved at the start of the third session covered Milestone 2's increment 5 only and is fully carried out. G1 has nothing left but the history panel, which is now part of Milestone 3. Milestone 3 is planned (ADR-0013); its increments 1, 2a and 2b are built, and increment 3 is next.

Open with the owner:

1. The ADR for the stream event model, yes or no.
2. Whether to delete the two leftover session branches on origin.
3. Whether the project keeps its name.
4. Whether scheduled runs are really a non-goal (see the decisions section).
5. Whether to keep the offline scripts in `scripts/` (see "Environment facts"). There are now four of them, and each new session writes them again.
6. Whether tests may open a loopback socket, so the listener can have one.
7. A look at the four lines of `CLAUDE.md` that increment 4 reworded.
8. Whether dragging a tab to another place works when they try it by hand.
9. What should show that the agent has stopped, beyond the word "Reconnecting" in the bar.
10. Whether the name C1 suits them for the milestone that removes and restores items.

**Next: Milestone 3, increment 3: the history panel.** The owner has seen the list of increments and agreed to it; it is in `architecture.md` and ADR-0013. Each increment gets a brief of its own with its questions. What follows is my thinking per increment. The owner has seen none of it except where it says so.

Increment 3, the history panel. The owner saw a mockup in the increment 6 brief: one row per prompt and per block of each reply, with kind and size. It was drawn in the conversation and is not in the repository. The two lists now both exist as events, `context_selected` (what was meant) and `context_sent` (what went out); my view is to keep both and show them side by side. More for the brief:

- **The panel reads core's history.** `applyHistoryEvent` is in `src/core/`, so the page may import it. This is the moment to rebuild the page's own conversation fold (`gui/src/conversation.ts`) on top of it, so there is one reading of the log.
- **Show what was left out.** The history panel can mark each message and block as sent or left out in the newest request, with the reason, from `context_selected`. That is the first place the difference between history and context is visible, and it is what C1 will later put buttons on.
- **Start with a mockup**, as for every panel. Draw a history with a failed turn in it, since that is the case the owner decided on.
- **A fifth panel needs a place.** `PANELS` in `gui/src/layout.ts`, and remember that a saved arrangement hides a new panel until it is opened from the bar.
- **Count the markup and the stylesheet**, add half, and say the number at the top of the report.

Increment 4, links. Give the wire observer per call, so reply events and exchanges can name the prompt they serve as their parent. It closes the debts that say "by order".

Increment 5, cancellation. One `AbortSignal` per turn, set off by a cancel command, a button, and Ctrl-C in the terminal, replacing the 120 second timeout. An abort already travels through `streamMessage` untouched and is reported as `requestFailed`. Ask the owner what a second prompt during a reply does: it is refused with 409 today, and could queue, cancel the running reply, or stay refused.

Increment 6, retry and backoff. Hand-written, as `CLAUDE.md` says. It needs a "retryable" classification on `ApiError` and `NetworkError`, `retry-after`, and a rule for streams: my assumption is that a request may be retried only while no event has been handed to the caller. Every retry is an event, and ADR-0008 expects a relation from a retry to what it retries. A 429 or a 529 cannot be provoked, so this is tried against the offline stand-in.

Then C1, remove and restore. It begins with an approved live test of what the owner's account does with an edited history. Its design has to choose between the two ways through the thinking rule, show the three costs of a removal before it is applied (what is no longer sent, the cache, the reasoning), and say whether a change stays pending until applied, as `architecture.md` asks.

End-to-end check that holds today: `bun run start "Say hi in five words"` shows thinking, then the answer, arriving live; adding `--wire` shows the raw SSE text as it arrives and the reply after it; adding `2>/dev/null` prints the answer alone. After `bun run gui:build`, `bun run start --serve` prints an address ending in `#token=…` and waits; opening it in a browser shows "Connected" and four panels (open Context from the bar if a saved arrangement hides it), and a prompt typed there is answered in the Conversation panel and in the terminal at once, appears as a row in the Inspector, adds its events to the Events panel, and shows as one item in the Context panel. A second prompt typed there is answered with the first turn in view, and its request shows several items in the Context panel. `curl -N -H "Authorization: Bearer <token>" http://127.0.0.1:<port>/events` shows the same log, and a POST of `{"kind":"prompt","text":"..."}` to `/commands` with `Content-Type: application/json` starts a reply that appears in all three places.
