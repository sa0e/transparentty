# ADR-0043: The agent works until the task is done, and any text the harness adds is a prompt file recorded as an event

**Status:** Accepted
**Date:** 2026-11-19
**Deciders:** Project owner

## Context

On 2026-11-19 the owner wrote: "when I give a task to an agent, it fulfills it way too fast and comes up with an inferior product. I expect it's because of how our agent loop works in comparison to a more mature harness like opencode." They asked to use opencode as a guide, not to copy it.

Their own logs from 2026-11-18 (`~/.local/share/transparentty/sessions/temp-960883/`) hold three solitaire runs. All three used the TTTYDeveloper profile and the stock `system-prompt.md`, and none of them ran a check of any kind. They are read call by call in [`research/2026-11-19-why-the-agent-stops-early.html`](../../research/2026-11-19-why-the-agent-stops-early.html):

- **Building the game, on the local Qwen 27B model.** After the owner's answers, one reply wrote the whole page, 773 lines, with a single `write_file`. The next said it was done. 3 calls in all.
- **Fixing it, on the same model.** Two listings and one read, then one edit of 9 lines, and done. 5 calls, 68 seconds.
- **Fixing it, on Opus 5.5 at effort high.** One read and a long think, then 11 edits over 5 rounds and two partial reads. The 10th call asked for 4 more edits, which were skipped at the round limit ([ADR-0023](0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md), decision 2). The turn ended with no text from the model.

What the code holds now:

- **The loop** (`answer()`, `src/core/turn.ts`) asks, runs the calls, and asks again while the reply stops on `tool`, up to `DEFAULT_MAX_ROUNDS = 10`. Any other stop ends the turn, the output limit included.
- **The output limit** is 16,000 tokens for every model (`DEFAULT_MAX_TOKENS`, `src/config/config.ts`), and thinking counts toward it. The model's list gives each Anthropic model's own limit, `max_tokens`; [ADR-0036](0036-the-usage-panel-sums-the-log-per-agent-against-the-models-listed-limit.md), decision 5, does not keep it, since nothing used it.
- **The stock system prompt** (`STOCK_TEMPLATE`, `src/core/system-prompt.ts`) mentions checking once, as an option. Three of its lines read as advice to do as little as possible. It never asks the model to finish the whole task.
- **The harness sends the model no message of its own.** Besides the user's prompt file, the project's instructions, a memory and the user's words, all it writes reaches the model as a tool result in the log, such as "Not run: this prompt reached its limit of 10 rounds." The prompts a rationing or summarizing call is told are files in the user's prompts folder, written from a stock draft when missing ([ADR-0032](0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md), decision 6).

The [comparison of 2026-11-18](../../research/2026-11-18-agent-loop-opencode-comparison.html) found opencode's loop the same as ours. It differs in what surrounds the loop: no round limit by default, a nudge after the output limit, compaction mid-turn, prompts that steer in while the model works, and a judge for `/goal`. Its prompts for weaker model families ask for tests and checks, and its base prompt for Claude does not ([`research/opencode_prompts/`](../../research/opencode_prompts/README.md)).

The brief gave the diagnosis and asked four questions.

## Decision

The owner's, from the brief:

1. **There is no round limit by default.** The loop goes on while the model asks for tools, until a reply asks for nothing more, the turn fails, or the user presses Stop. `TRANSPARENTTY_MAX_ROUNDS` stays as a cap the user can choose. When it is set, it behaves as today: the calls are skipped, `round_limit_reached` is recorded, and the turn ends. This replaces ADR-0023's default, not its mechanism.
2. **Any text the harness adds to a conversation is a prompt file, and every send of it is an event.** The file lives in the user's prompts folder, written from a stock draft when it is missing, as `ration.md` is. It is listed and edited in the Prompts panel. The event names the file and carries the text as sent, so the history is still worked out from the log ([ADR-0013](0013-history-is-worked-out-from-the-event-log.md)) and the desk shows the message where it stood. The rule that the harness adds no hidden text holds: such a text is added only when an event records it, and only from a file the user can read and change.
3. **The work serves both models equally.** The loop changes for every model. A smaller model gets a fuller prompt through a profile that names a prompt file of its own ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)). The harness never picks a prompt from a model's name, as opencode does, since that is a choice the user would not see being made.
4. **There is no bench.** The owner judges each step by their own tries in the window.

Mine, shown in the brief:

5. **The stock system prompt gets a working habit:**
   - understand the task and the code first;
   - plan work of several steps;
   - finish the whole task, within its scope;
   - check the work by running something (tests, a typecheck, a build, a syntax check, the program), fix what fails and check again;
   - say what was checked and what could not be.

   The three lines that read as "do little" go. `ask_user` is named for choices that are the user's. It is written in our own words, with opencode's prompts for weaker families as a guide. The owner's `system-prompt.md` is a copy of the old draft, so the new one reaches them through Reset in the Prompts panel.
6. **The output limit comes from the model's list, where it gives one,** and is kept as `ListedModel.outputLimit` beside `inputLimit`. Without one, the setting stays.
7. **A reply that stops on the output limit during a turn is answered with the stock `output-limit` prompt,** as the next user message, up to 3 times in a turn. It is the first text decision 2 covers. A tool call the limit cut off is not run.
8. **A working plan is a tool.** The model sends its whole list on every call, each item pending, in progress or done. The tool writes only harness state, so it runs without asking, as `remember` does. The list is the latest call's input, read from the log, with no store of its own. The Agent panel draws it. _Increment 4 (2026-11-19) added a fourth state, `dropped`, by the owner's choice, so a step given up stays in view; the tool counts as only reading, as `delegate` does, rather than running as `remember` does._
9. **Relief for context that fills during a long turn is not part of this milestone.** With no round limit it matters more. It gets a design discussion of its own: a threshold between rounds that offers a ration or a summary on the desk, against the input limit ADR-0036 keeps. ADR-0032 lists it as not covered. _Held on 2026-11-19, as step 6 of this milestone's plan, and decided in [ADR-0044](0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md): a summary of the turn so far, made at once past a ceiling below the window, as milestone A2._

The increments, as milestone A1, the agent at work. It is lettered by the roadmap's rule for an inserted milestone, so 13 to 16 keep their numbers:

1. **No round limit by default** (decision 1). The cap is opt-in.
2. **The stock system prompt rewritten** (decision 5). The brief also gives a fuller draft for the local model, which the owner adds as a prompt and names in a profile (decision 3); that part needs no code.
3. **Going on after the output limit** (decisions 2, 6 and 7): the listed limit, the `output-limit` prompt file and its event.
4. **A working plan, the harness** (decision 8).
5. **A working plan, the page,** briefed with mockups first.

_Increment 1, 2026-11-19. The brief drew a round count in the agent's status line and on each round in the Agent panel. The owner declined both: "I dont think we need a count? It can have the internal round limit that the agent respects but I don't think we have to display that". They kept the cap in `.env` alone, as recommended. Built: `DEFAULT_MAX_ROUNDS` removed, and the round check made only when `maxRounds` is given. Mine: a cap that is set is recorded as `maxRounds` on `tools_available`, beside the run's other settings, so the log says which limit a turn ran under; without one, the field is absent. Nothing on the page changed. Tested: a turn of 25 rounds runs to its end with no skip; the test of a set cap is unchanged. Tried offline against the stand-in: `tools_available` holds `maxRounds: 3` with the setting, and nothing without it._

_Increment 2, 2026-11-19, both answers the recommended ones. The stock prompt is taken as drafted: four short sections (how to work, check your work, asking, when you are done), 1,964 characters against 682. It also asks for a large file to be built in parts, which keeps a write under the output limit until increment 3. The fuller draft for the local model is written as `local.md` in the owner's prompts folder, outside the repository; no session was open, so no event records the write. The owner names it in a profile with their Qwen model. Mine: the cache, effort and questions probes keep the old text as `RECORDED_TEMPLATE` (`scripts/recorded-template.ts`), so a re-run sends what its recorded run sent; a test checks that every tool the stock prompt names is offered. The offline captures before and after differ only by the system prompt's text and the `content-length` that follows from it. The owner's own `system-prompt.md` is unchanged until they press Reset in the Prompts panel._

_Increment 3, 2026-11-19, as one step by the owner's choice, against my recommendation of two (harness, then page). The stock `output-limit.md` is taken as drafted. On the limit, the owner first asked what opencode and Claude Code do. opencode asks for the model's catalog limit, never above 256,000, fitted to the room left in the window. Claude Code's documentation gives a per-model default that `CLAUDE_CODE_MAX_OUTPUT_TOKENS` can lower; on a cut it ends the turn and the user types continue. The owner chose the listed limit, with fitting to the window left to the context-relief design discussion. Built:_

- _`ListedModel.outputLimit`, from Anthropic's `max_tokens`, which a request to the model asks for in place of the 16,000 setting (128,000 for Opus 5.5). Rationing and summary calls keep the setting._
- _A reply that stops on `length`, unless the turn was stopped, is answered with the user's `output-limit.md`, written from its stock draft the first time (`prompt_file_written`), at most `MAX_CONTINUATIONS` (3) times a turn. A set cap of rounds also ends it._
- _Each send is `harness_message_sent {prompt, text, reason: "output_limit", count}`, under the cut call. The history holds it as a user message with source `harness` and the file's name, in the call's conversation. The cut reply's calls are not run, and the selection leaves them out as unanswered. A file that gives no text ends the turn as before._
- _The terminal says `[the reply reached its output limit; sent output-limit.md, 1 of 3]`. The page shows "It reached its output limit · the harness sent output-limit.md" under the round, folded over the text, in amber. The desk names the tile "the harness (output-limit.md)", and the History panel says "Message · from the harness, output-limit.md"._

_Tried offline: the ten captures are identical to increment 2's, since a run from the command line asks for no list of models. From the command line, against a stand-in that cut its first reply, the harness wrote the file, sent it, and the second reply ended the turn. In serve mode, with the recorded list, a protocol client's prompt went out with `max_tokens: 128000` on both requests, and the log held the same events. Not tried: the page itself, which the built-in browser could not open on loopback; a real model's cut; and whether Opus 5.5 accepts a cut reply whose unfinished call is left out after signed reasoning._

_Increment 4, 2026-11-19, both answers the recommended ones: four states, with `dropped`; and both prompts point to the tool. Built: `update_plan {items: [{text, state}]}` in `src/tools/update-plan.ts`, at most 50 items, offered to every agent after `ask_user`. It counts as only reading, so it runs without asking and side by side, and a deny rule naming it turns it off. It keeps nothing: the plan is the newest call's input, in the log. The model reads back one line of counts (`Plan updated: 1 of 4 done, 1 in progress, 2 pending. In progress: "…".`, or `Plan cleared.`), facts only. The stock prompt's line on plans now names the tool; the owner's `local.md`, outside the repository, had its step 3 rewritten the same way at their word. Mine: the name, no check of one item in progress, the result's wording. The resume probe's count of the harness's tools went from 11 to 12, as it did for `delegate`. The offline captures differ from increment 3's only in each request's offer of the new tool, the prompt's one line, and the `content-length`. Not tried: a real model using it. The page draws it in increment 5; until then each call is an ordinary tool card._

_Increment 5, 2026-11-19, both answers the recommended ones, after mockups: the plan in a strip above the prompt box, and the strip kept, folded to its line once the plan is finished. opencode does both of the drawn options: its app pins a todo pill above the prompt box only while a turn runs and work is left, and its terminal draws the whole list on every call. Built: `gui/src/plan.ts` reads the plans of the conversation shown from core's history, the input of each `update_plan` call whose result is done, so a refused or denied call changes nothing, and what each call changed against the plan before, matching items by their text. The strip is above the questions box. It is open while work is left, and folds to "Plan · 3 of 4 done" once every item is done or dropped and the agent is idle; a fold the reader makes stays while the plan is updated, and an empty plan removes the strip. Each call's card names the count, and shows its first plan whole, then only what a later call added, started, finished, dropped, put back or removed, in place of the line of counts the model read, which the History panel and the Inspector still show. Items are marked ✓, ▸, ○ and −, coloured by the page's tokens, a dropped or removed one struck through. Mine: the plan's shape moved to `src/core/plan.ts` with the tool's name, so the page can read it. Nothing new is on the wire, and the terminal is unchanged. Tried offline: the program, run against a stand-in whose model kept a plan over three rounds, recorded three calls through the real tool, and the page's reading of that log gave each card's changes and the strip. Not tried: the page in a window, which the built-in browser could not open on loopback; a real model keeping a plan._

_2026-11-20, the owner's choice after using it: the folded strip of a finished plan stayed for the rest of the conversation, and it opened again in full as soon as the next prompt was sent, until the model sent a plan. Now a finished plan stays folded until the user's next prompt, which removes the strip; the model's next plan, an update or a new one, brings it back. A message the harness adds is not a prompt of the user's. An unfinished plan stays through the user's prompts as before. Built in `stripPlan` in `gui/src/plan.ts`._

## Options considered

### Option A: no limit, a stock prompt that asks for checks, a working plan, added texts as prompt files (chosen)

| Dimension    | Assessment                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------- |
| Fit          | Each step answers something the owner's runs showed, or the next thing they would hit       |
| Size         | Five small steps; each can be tried on its own                                              |
| Transparency | The prompt is a file; the plan is a tool call; every added text is an event naming its file |

### Option B: the prompt alone

| Dimension | Assessment                                                                                    |
| --------- | --------------------------------------------------------------------------------------------- |
| Fit       | Cheapest, and likely the largest gain per line; but run 3 would still have been cut off at 10 |

### Option C: opencode's whole set at once

| Dimension | Assessment                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| Size      | Steering, a judge model, compaction mid-turn and a restart notice too: a milestone several times this size |
| Cost      | A judge is a further billed call whenever the agent goes idle                                              |

### Option D: keep the limit, with a summary and Continue at it

| Dimension | Assessment                                                                        |
| --------- | --------------------------------------------------------------------------------- |
| Fit       | Keeps a leash on cost, but every long task stops to ask; the owner chose no limit |

## Trade-off analysis

Taking the limit away trades a fixed bound on cost for work that finishes. The user still sees the cost as it grows, in the Usage panel, and Stop ends the turn at once. A cap stays for whoever wants one.

Letting the harness add text bends a rule this project has kept since Milestone 1. Making each such text a file the user owns, sent only when an event records it, keeps what the rule was for: nothing reaches the model that the user cannot see and change.

## Consequences

- **Easier:** a task of many steps runs to its end. The model is asked to check what it built and to say what it could not check. A reply cut off by its output limit goes on.
- **Harder:** a model that loops costs money until Stop is pressed. A long turn fills the context faster (decision 9).
- **Not done:**
  - steering a running agent with a new prompt;
  - a judge that sends the model back to work (opencode's `/goal`);
  - a check for the same call made again and again;
  - a tool that opens a web page so the agent can see it;
  - mid-turn compaction (decision 9).

## Revisit when

- A turn repeats the same call: then a check for repetition, recorded as an event.
- A turn's context overflows the model's window: then decision 9's design discussion, sooner.
- The model ignores the plan tool or the habit in the prompt: then a reminder, as a prompt file under decision 2.
- The owner wants a bound on cost again: then a cap by tokens or money rather than by rounds.
