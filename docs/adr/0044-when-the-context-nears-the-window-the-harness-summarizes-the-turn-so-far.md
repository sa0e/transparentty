# ADR-0044: When the context nears the model's window during a turn, the harness summarizes the turn so far, at once

**Status:** Accepted
**Date:** 2026-11-19
**Deciders:** Project owner

## Context

[ADR-0043](0043-the-agent-works-until-the-task-is-done-and-added-text-is-a-prompt-file.md), decision 9, left relief for a context that fills during a long turn to a design discussion of its own. Without a round limit, a turn can now go on until the context reaches the model's window. The owner asked for the brief as "step 6" of A1, and the discussion was held on 2026-11-19.

**What the owner's runs of 2026-11-18 reached**, read from their session log:

- **Opus 5.5:** about 27,000 tokens after 10 rounds, of a window of 1,000,000 ([ADR-0036](0036-the-usage-panel-sums-the-log-per-agent-against-the-models-listed-limit.md)). That is about 2,400 tokens a round, so hundreds of rounds would fit.
- **The local Qwen model:** about 13,800 tokens in 8 replies. The window is unknown, because the owner's server lists no limit. This is the agent that will fill first, and the harness cannot see it coming.

**What happens today when the context fills.** Rationing runs only once a turn has ended ([ADR-0032](0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)). Summaries, edits and removals are refused as `busy` while a turn runs. Not one of the three endings below has been tried:

1. **Anthropic refuses the request** with a 400, `invalid_request_error`. From what I know, and not seen in our logs, its message begins "prompt is too long". It is not retried, so the turn fails.
2. **The reply is cut at the window.** The stop reason `model_context_window_exceeded` (Claude 4.5 and later, by the API reference) is read as `other`, so the turn ends quietly. This is the gap that ADR-0043, decision 7, closed for the output limit.
3. **The local server**, a guess: it refuses the request, or it drops the middle of the conversation without a word. The second would be invisible to the harness. _A try on 2026-11-19 (increment 1) found that it refuses: an error inside a stream that had begun, with OpenAI's code `context_length_exceeded`._

**What opencode does,** read in `packages/core/src/session/compaction.ts` and `runner/llm.ts`:

- **On by default.** Before every model call it checks the context against a ceiling: the window less the larger of 15% and 16,000 tokens. The measure is the provider's newest count plus an estimate of the text since.
- **Past the ceiling,** everything but the newest messages becomes one summary, and the work goes on. The summary follows a template: objective, requirements, decisions, work completed, active and blocked, next move, relevant files, important context.
- **A refusal for length** brings the same relief, then the request is tried again. Each later try aims at 85%, then 70%, 50% and 35% of the refused size.
- **A window it does not know** is never compacted by size, only after a refusal.
- **A background summary** starts 60,000 tokens before the ceiling.

Claude Code, from what I know and not read, compacts by itself near the window and goes on. Its summary cannot be edited.

The brief drew four mockups and asked three questions:

- the Agent panel, with relief made at once;
- a box above the prompt box, if the turn waits for the user;
- the desk after relief;
- the local model's window as a field in the Usage panel.

## Decision

The owner's, from the brief, each the recommended option:

1. **Relief is a summary of the turn so far.**
   - **It stands for:** the earlier turns and this turn's rounds, the newest round excepted, in what is sent.
   - **Kept whole:** the prompt that started the turn, in the user's words, and the newest round, whose results the model has not read yet.
   - **Why a summary:** it also shrinks the model's own long tool inputs, such as a whole file written or a run of edits, which rationing never touches.
2. **It takes effect at once, and the turn goes on.**
   - **On the page:** a note under the round, and the summary on the desk, marked as the harness's.
   - **Between turns,** the user can edit it or undo it, as with a summary of their own. An unattended run does not stop to ask.
3. **The window of a model whose list gives none is set on the page.**
   - **Where:** the Usage panel's "no limit listed" becomes a field.
   - **Kept:** in the user's settings across sessions, and each change is an event.
   - **Precedence:** a window the list gives is used as listed.

   _Replaced in increment 2 (2026-11-19), by the owner's answers in its brief. The owner said the window on their server "is highly variable", and the server turned out to give it in its list: a loaded model's `context_length`, fitted when the model loads, with `native_context_length`, the most the model takes. So the window is read from that list, again before each request to a provider whose windows change, and there is no field for now. A field waits for a server that tells nothing._

Mine, shown in the brief:

4. **The ceiling is opencode's:** the window less the larger of 15% and 16,000 tokens. It is checked between rounds, before each request. _Increment 4, by the owner's choice: the 16,000 is never more than half the window, so a window of 8,448 has its ceiling at 4,224._
   - **The measure:** the newest request's input as the provider counted it (`contextOf`, ADR-0036), plus an estimate of what was added since.
   - **Worked out:** for Opus 5.5, 850,000 of 1,000,000. For a window of 65,536, 49,536 (76%).
   - **A model with no known window** has no ceiling.

   _Increment 2 found the owner's model loaded with 8,448 tokens, less than the 16,000 this keeps free, and less than the 16,000 a request to it asks for as its output limit. Increment 4's brief scales both to the window._
5. **A refusal for length, or a reply cut at the window, also brings relief once,** then the request is tried again. A second refusal ends the turn as it does today. _Increment 4 brings relief after a refusal only. With the output limit fitted to the room left (decision 13's note), a reply cannot run past the window unless the reckoning ran low; one that does still ends the turn, recorded as increment 1 made it._
   - **The record:** each of the two becomes its own kind in the log, so the log says why, even where relief cannot help: a refusal for length as a failure of its own, and `model_context_window_exceeded` as a stop kind of its own.
   - **The local server's refusal** is recognised once a try has shown what it sends.
6. **The summary's prompt is a new file, `relief.md`,** written from a stock draft when missing (ADR-0043, decision 2). It uses opencode's template as a guide, in our own words. _Increment 3's probe found that a summary of all the work, the kept round included, made the model read the kept round as a second look. So the draft tells the summarizer that the newest round stays whole, and is not to be summarized._
   - **It asks for:** a summary that says it is one, the task's state, the newest plan as it stands, and the files that matter.
   - **The model's own summary** is the only text it adds. There is no separate "go on" message.
7. **The summary is written by the conversation's own model.**
   - **Not the rationing model:** it may have a smaller window than the context it would have to read.
   - **Two ways to make the call,** settled in increment 4's brief:
     - **Recommended:** the conversation's request as it stands, with `relief.md` as its last message, so it reads from the cache;
     - ADR-0032's way: the turns as text.
   - **A tool call in its answer** counts as a failed summary.
8. **Relief is recorded like ADR-0032's summary calls.**
   - **Its events:** one when it starts, with the reason (ceiling, refusal or window), the count and the window; the wire under it; then the summary applied, or the failure and why.
   - **Their names** are settled in increment 4's brief.
   - **The originals stay in the history,** which stays append-only. The summary stands for them in what is sent, as an ADR-0032 summary stands for its turns. It runs through an event within the running turn, rather than through whole turns.
9. **Only the harness changes the context during a turn, and only by relief.**
   - **The user's own changes** (edits, removals, summaries, undoing relief) are still refused while a turn runs.
   - **This is the first change in the middle of a turn,** and each one is an event.
10. **The reasoning written with the summarized items in view is left out,** by the rule that compares ids. Whether Anthropic accepts the kept round without its reasoning is checked by the probe in increment 3. If it refuses, the newest round goes into the summary too. _Increment 3's probe, 2026-11-19: accepted, and the answer was right. The round kept whole, its reasoning included, was refused as "bound to a different conversation", so the owner's account runs the history check, and the leaving out is required._
11. **Pins hold:** a pinned item is kept whole beside the summary. How it is placed is settled in increment 4's brief. _Increment 4: the summary stands only for what comes after the newest pinned message, and goes after that message when it is the user's or a tool's._
12. **Relief covers every agent, subagents included,** each against its own model's window.
13. **The output limit is not fitted to the room left** (ADR-0043, increment 3, left this here). From what I know, current Anthropic models stop with `model_context_window_exceeded` rather than refuse a request whose output limit runs past the window. The probe checks it. Relief then covers the cut, by decision 5. _Increment 3's probe, 2026-11-19: Claude Haiku 4.5 answered, not refused, a request of 195,973 tokens that asked for up to 64,000 more against its window of 200,000. Its model ended on its own after 123 tokens, so no cut at the window was seen. Reversed in increment 4 by the owner's answer, "fit it to the room left": where the window is known, a request asks for its limit or the room left, whichever is less, and never under 1,024 tokens. It changes nothing on Opus 5.5 under its ceiling._
14. **Rationing is unchanged:** it still runs when a turn ends, where it is on.

The increments, as milestone A2, room to keep working. It is lettered as an inserted milestone, so 13 to 16 keep their numbers. Each has a brief of its own:

1. **The window reached, recorded** (decision 5): the stop kind for `model_context_window_exceeded` and the failure kind for a refusal for length. The terminal and the page say so, and the turn still ends.
2. **The window set on the page** (decision 3): the Usage panel's field, kept in the user's settings, each change an event, and read by core where a list gives none. Briefed with mockup D. _Became the window read from the server's list, before each request; see its note below._
3. **A live probe on Anthropic,** with its cost given first:
   - whether the request after relief is accepted with the newest round kept and without its reasoning;
   - whether the summary call reads from the cache;
   - whether a request whose output limit runs past the window is answered with a cut rather than a refusal.
4. **Relief in core** (decisions 1, 4 to 12):
   - the ceiling, `relief.md` and its draft;
   - the summary call and its events;
   - the summary sent in place of the rounds;
   - one try again after a refusal or a cut.

   Proven offline against a stand-in.
5. **Relief on the page** (decision 2): the note under the round, and the desk's summary named as the harness's, with Edit and Undo between turns.
6. **A live check:** the local model on a task long enough to need relief, with its window set small on the page so that relief comes within a few rounds.

_Increment 1, 2026-11-19, both answers the recommended ones: build against the known shape of Anthropic's refusal now, and record the real one in increment 3; try the owner's server once. The design wrongly said the increment would use Anthropic's recorded bodies. None is recorded, so its tests use the message as opencode's tests have it, "prompt is too long: 210000 tokens"._

_The try: one request of 1.5 MB to the owner's server, refused after 11.5 s._

- _The server answered with a 200, a first chunk, and then an error chunk, `invalid_request_error` with code `context_length_exceeded`. Its message: "Message too long: 468905 tokens exceeds the 8448-token context window. Try increasing the Context Length in Model settings, or shorten the conversation."_
- _So this server refuses rather than cutting silently, and the model the endpoint is set up with is loaded with a window of 8,448 tokens._
- _Nothing of the try is committed but its wording, in a test. The script read the endpoint's settings from `.env` without printing them, and masked the host._

_Built:_

- _`StopKind` gains `window`, and Anthropic's `stopKindOf` maps `model_context_window_exceeded` to it._
- _`ApiError.window`, set by the adapter as `retryable` is: Anthropic's (`refusedForWindow` in `wire.ts`) for an `invalid_request_error` whose message begins "prompt is too long", before the stream or in it; the OpenAI-compatible adapter's for the code `context_length_exceeded`, which its error reader now reads._
- _`ErrorDescription.window` carries it into `reply_failed`._
- _The terminal says `[the reply reached the model's window: …]`, or begins a failure with `[longer than the model's window]`._
- _On the page, the round's line says "It reached the model's window", in the colour of a wait, and a failure begins "Longer than the model's window ·"._
- _No new event; a session written before keeps what it said._

_Tried offline: the program, against a stand-in that answered as Anthropic, made one request that was refused and not retried, and the log held `window: true`; in a second run, a cut reply's `reply_completed` held `stop: "window"`. Not tried: Anthropic's real answers (increment 3), and the page in a window. About 90 lines of source._

_Increment 3, 2026-11-19: the live probe, [its note](../research/2026-11-19-relief-probe.md). The brief gave its cost first, about 35 to 37 cents. The owner chose to include the request whose output limit runs past the window ("Include it", against my recommendation to leave it out), and to send the billed run once the dry run passed (recommended). `scripts/probe-relief.ts` and its tested plan sent eight requests, six on Opus 5.5 and two on Claude Haiku 4.5, about 30 cents in all. Its findings:_

- _A kept round without its reasoning is accepted (decision 10 holds)._
- _A round kept whole is refused, because the owner's account runs the history check._
- _The summary call read all 8,931 tokens before it from the cache (decision 7's recommended form holds)._
- _A summary that also covers the kept round confuses the model (decision 6's note)._
- _Anthropic's real refusal reads "prompt is too long: 212509 tokens > 200000 maximum", and increment 1's test and comment now use it._
- _An output limit past the window is not refused, though no cut was seen (decision 13's note)._

_Not tried: a real cut at the window, relief twice in a turn, and the `drop_block` setting._

_Increment 2, 2026-11-19. The owner opened its brief with: "Know that context window on my server is highly variable". Read-only asks of the owner's server found that its `GET /models` now gives, for the one model it has loaded: `context_length` 8,448, `max_context_length` 8,448, `vram_fit_context_length` 8,448, and `native_context_length` 262,144. The four models it has not loaded give none. Its own `/props` and `/slots` say `n_ctx` 8,448 too; they are left alone, as one kind of server's. The recording of the list from 2026-11-12 has none of these fields. My guess from the names: the server fits the window to the machine's free memory each time it loads a model. Both answers were the recommended ones: read the list again before each request, and no field for now (decision 3's note)._

_Built:_

- _The OpenAI-compatible list reads `context_length` as `inputLimit` and `native_context_length` as a new `ListedModel.nativeLimit`, each only as a whole number above nought._
- _A provider says `windowsChange` in its port; the OpenAI-compatible one does._
- _Before each request to such a provider, the turn awaits `rereadModels`. `main.ts` records it as `models_asked` with the new reason `request`, under the turn's prompt, and its answer as `models_listed`, at most 5 seconds (`REREAD_SECONDS`), so the output limit, the Usage panel and later the ceiling read the window as loaded now._
- _The fold does not show such a read as asking, so the model picker's line does not flicker, and a read that fails keeps the list as it was._
- _The terminal says nothing for a read that answers, and still says when one gives no list._
- _The Usage panel's hover names the most the model takes when the server loaded it with less. A model not loaded still reads "no limit listed", its hover saying a server gives a window only for a model it has loaded; the brief's mockup said "no window yet", which would need the page to know which providers' windows change._

_Tried offline: the program, against a stand-in that played the owner's server and changed its window from 8,448 to 6,144 between two rounds, read the list before each of its two requests, and the log held both windows. Not tried: a run against the owner's server itself, and the page in a window. About 130 lines of source, over the brief's 100: the asking in `main.ts` moved into a function both askings share._

_What 8,448 means: the local agent's first request on 2026-11-18 held 2,316 tokens before the longer stock prompt and `update_plan`, and the solitaire page is roughly 6,300 tokens to read, so it cannot hold that page with its prompt. Relief cannot help a single read past the room left; a longer context length in the server's settings can._

_Increment 4, 2026-11-19. The brief proposed three steps; the owner chose "One step". The other three answers were the recommended ones: the ceiling capped at half the window, the output limit fitted to the room left, and `relief.md` taken as drafted._

_Built:_

- _`src/core/relief.ts`: `ceilingOf`, the reckoning (`tokensOf` at 3 characters a token, `charactersOf`, `reckonRequest`), `fittedOutput` with its floor of 1,024, and `withAfter`._
- _The turn measures before each request. The newest reply's count is used when it came after the newest relief, with what came after it reckoned (reasoning left out where the provider never takes it back); with no such count, the whole request is reckoned._
- _Past the ceiling, `relieve` makes the summary call: the conversation's own request as it stands, with `relief.md` after the newest results. It is recorded as `relief_started {conversation, reason, held, window, ceiling, through, after?, provider, model, prompt, text}`, its wire under it, then `relief_applied {text, usage}` or `relief_failed {why, error?, usage?}`. A summary that is empty, asks for a tool, or is no shorter than what it replaces is not used, and relief at the ceiling is then not asked for again that turn._
- _A refusal for length brings relief once and the request goes again._
- _`model_call_started` gains `fittedFrom`._
- _The summaries fold keeps each conversation's newest relief in force (`reliefIn`). `reliefSpan` places it. The selection sends the turn's prompt with the summary after it, and the newest round and its results; the rule that compares ids leaves out the kept round's reasoning._
- _The totals count relief's call as its own kind, never as the context. `relief.md` is written from its draft the first time it is needed. The terminal has a line for each relief event._
- _Mine, not in the brief: the brief's `ceiling_passed` event is folded into `relief_started`, which carries the reckoning. Relief comes only between rounds, when the newest message holds results, so a turn's first request is never relieved._

_The offline try found two faults in the local adapter's request, older than this step. A tool message's text block was dropped, so the summary call would never have carried `relief.md` to the owner's server. And a user message's texts were joined with nothing between them, which ran the prompt into the summary, and an ADR-0032 summary into the prompt after it. Now a text after a tool's results goes out as the user's message after them, and a user's texts are set apart by a blank line; a reply's texts are joined as before._

_Tried offline: the program, against a stand-in that played the owner's server with a window of 3,000, read a file twice. It reckoned 4,434 tokens against the ceiling of 1,500, wrote `relief.md`, asked for and applied the summary, and sent the prompt with the summary, then the newest round and its result. Every request asked for 1,024 tokens of output, fitted from 16,000. Not tried: a real model writing a summary, relief on Anthropic past a real ceiling, relief twice in a turn, and a refusal from the owner's server mid-turn. About 490 lines of source added and 44 removed, against the brief's 330: the request's building moved into one function that relief, the measure and the request share, and the adapter's fix was not foreseen._

_Increment 5, 2026-11-19, briefed with mockups. The note under the round and Undo as drawn were the recommended answers; the owner chose one step over two. Built:_

- _Core: the commands `edit_relief {relief, text}` and `undo_relief {relief}`, refused while the agent works, recorded as `relief_edited` and `relief_undone` under the conversation. Only the relief in force, the newest, can be edited or undone, and an edit needs a text that is not empty._
- _The fold keeps each conversation's reliefs in a list, oldest first. An edit is a new version, `Relief.version`, the id the selection sends, so the rule that compares ids leaves out reasoning written after the old text. Undoing the newest brings back the one before, which stood for less, or nothing._
- _The Agent panel's fold hangs a relief on the round whose results set it off. The note under that round is folded to a line in the colour of a wait, "Summarizing the turn so far…", then "The context neared its window · the harness summarized the turn so far with relief.md", or why no summary was used; opened, it gives the numbers and the summary._
- _The status line says the agent is writing a summary while relief's call runs._
- _The desk's own selection is told the relief in force, so the relieved items stand off "in a summary" and the estimate of the next request is right. Its Summaries part lists the relief, "Relief · by the harness in the turn …, stands for N messages", with Edit (a text to change and Save) and Undo._
- _The Usage panel counts reliefs with the summaries, "put in place by relief" on hover, and their calls' tokens in that column._
- _Mine: a relief between turns stays as it is; one that is undone is replaced only when a later round passes the ceiling again, since relief comes only between rounds._

_Tried offline: the run of increment 4, its log folded through the page's own code, gave the note under round 2, opened to "About 4,434 of the window's 3,000 tokens, past its ceiling of 1,500…" and the summary; the desk's line with Edit and Undo; and one relief in the Usage panel. The page builds. Not tried: the page in a window, which the built-in browser could not open on loopback, and Edit and Undo through the page; the turns' tests cover them in core. About 350 lines of source added and 24 removed, as the brief said._

_A gap this leaves, my reading, closed in increment 7: a turn's first request is never relieved, since relief comes only between rounds. A conversation whose context is past its ceiling when a new prompt arrives, after an Undo for example, sends it as it is. If the window then refuses it, the turn ends, because relief after a refusal also needs a newest round._

_Increment 6, 2026-11-19: the live check, [its note](../research/2026-11-19-relief-live-check.md). The owner chose that I run it, on `unsloth/Qwen3.8-27B-GGUF` "for a large context", and that the check come before closing the gap. The plan's small window set on the page had gone with increment 2, so the check took the window the server loaded the model with: 164,096. `scripts/relief-live.ts` and its tested plan sized 20 files to it and summarized the session's log. The run took 295 seconds and cost nothing. Relief came once, at about 145,035 tokens against the ceiling of 139,482, after the 15th file. The real model's summary, 1,904 characters, kept all 15 keys and the running sum, and said what was left. The next request held 13,517 tokens, and the answer gave all 20 keys and the right sum. All five hopes held. The summary listed the kept round's key too, as the probe's draft had, but harmlessly this time. Not tried: relief twice in a turn, a small window, and the gap._

_Increment 7, 2026-11-19: relief at a turn's first request, the gap increment 5 found, added at the owner's word after the check. Both answers were the recommended ones: a second prompt file, `relief-start.md`, as drafted, and the note at the top of the turn. Built:_

- _`relieve` has a second shape. When the newest message is the turn's own prompt, the summary stands for everything before it, from after the newest pin. `relief-start.md` is sent after the new prompt in the summary call, the prompt is kept whole, and the summary goes ahead of it in the same message: the claude-api reference's simple compaction, nothing older replayed._
- _`relief_started` gains `shape`, `round` or `start`, which the fold keeps. `reliefSpan` places a start's summary `ahead` of the prompt, and the selection sends it as the prompt's first block._
- _After a refusal for length, the list of a provider whose windows change is read again before relief looks for the window. On the owner's server the refused request may be the one that loaded the model, and its window was unknown before._
- _On the page, a relief made before a turn's first request is the turn's `opening`, drawn under its prompt: "The context neared its window · the harness summarized the earlier turns with relief-start.md". The desk says "at the start of the turn"._

_Tried offline: the real turns and the real local adapter, against a stand-in with a window of 3,000. Turn 1 read a file; turn 2's prompt found about 2,617 tokens against the ceiling of 1,500. The summary call carried the conversation with `relief-start.md` after the new prompt, and the next request was one message, the summary and then the prompt. Not tried: a real model, a refusal from the owner's server at a turn's start, and a relief whose newest message is the harness's own `output-limit.md`, which still is not relieved. About 165 lines of source added and 35 removed, against the brief's 180._

## Options considered

What relief does:

| Option                           | For                                                             | Against                                                 |
| -------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------- |
| **A summary of the turn so far** | Shrinks everything, the model's own tool inputs too; one call   | Detail is lost; the model may read a file again         |
| Rationing first, then a summary  | Reuses ADR-0032's rationing, earlier; the work's own words stay | Two mechanisms, more calls; inputs untouched by rations |
| A summary of earlier turns only  | The desk's summaries, made automatically; smallest              | Does nothing for one long turn, as the solitaire runs   |

Who decides:

| Option                          | For                                                          | Against                                           |
| ------------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| **At once, shown and undoable** | The turn goes on; the rationing's way; every relief an event | A summary nobody read stands for the work         |
| The turn waits for the user     | ADR-0032's rule that a summary is read before it is accepted | An unattended run stops until the user comes back |
| A choice per agent              | Each user picks                                              | More to build; an agent left off fails as today   |

Where an unlisted window comes from:

| Option                  | For                                                         | Against                                             |
| ----------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| **A field on the page** | The owner works in the page; kept, and each change an event | A settings store the agent does not yet have        |
| A setting in `.env`     | Smallest, like the round cap                                | The command line's; a page field later anyway       |
| Ask the server          | Exact, with nothing to type                                 | Code for one kind of server; a probe first          |
| Only after a refusal    | Nothing to set                                              | A server that cuts silently never refuses (a guess) |

## Trade-off analysis

A summary made at once keeps a long task working without the user, which A1 set out to do. Its price is that something the model read is lost before anyone has looked. The desk shows the summary, Undo brings the originals back, and every relief is an event, so nothing happens that the user cannot see afterwards.

Changing the context during a turn bends ADR-0024's rule that a change is made between turns. Keeping that change to the harness, by one mechanism, each time recorded, keeps the user's own changes where they were, and keeps the history append-only.

Writing the summary with the conversation's own model costs more than a cheaper rationing model would. It reads the whole context, though, which the cheaper model's window may not hold. Sent as the conversation's own request, it reads that context from the cache.

## Consequences

- **Easier:** a turn on the local model goes on past its window rather than failing or losing its middle unseen. The log says why a turn ended at the window, even where relief cannot help.
- **Harder:**
  - each relief is one more call that reads the whole context, and the cache is written again after it;
  - the model may read a file again that the summary only described;
  - undoing relief between turns can bring the context back over the ceiling, and the next request brings relief again.
- **The user's prompts folder** holds one more file the program writes when missing, `relief.md`.
- **Not done:**
  - a summary written in the background before the ceiling (opencode's);
  - shrinking again after a second refusal;
  - a summary made by the provider (Anthropic's compaction is signed, so it cannot be edited);
  - asking the local server for its window.

## Revisit when

- A summary loses something the work needed: then a longer tail kept whole, or rationing first.
- Relief comes often in one turn: then a background summary, or a lower ceiling.
- A local server is found to cut without refusing: then a check of its counts against the estimate. The owner's refused, in increment 1's try.
- The owner wants to read a summary before it takes effect: then decision 2's alternative, as a choice.
