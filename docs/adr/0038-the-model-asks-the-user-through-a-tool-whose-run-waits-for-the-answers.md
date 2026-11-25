# ADR-0038: The model asks the user through a tool whose run waits for the answers

**Status:** Accepted
**Date:** 2026-11-18
**Deciders:** Project owner

## Context

On 2026-11-18 the owner wrote: "if the model wants to ask me clarifying questions, the way its handled here and in other harnesses is I see a prompt that can appear and I can make a choice via UI or usually there is an 'other' field where I can type in my own response. I'd like to introduce something similar here."

What was found:

- **Until now, a model could ask only in its reply,** and the turn then ended; the answer was the next prompt, typed in full.
- **The harness already waits for the user,** before a call that does not only read (ADR-0025): `turn.ts` keeps the waits that are open, each with a function that settles it; `allow` and `deny` call it, and a stop calls it as "stopped".
- **A tool's run is already given things from its turn,** through its `RunContext`: what its conversation has seen of each file, what the rules hide, the agent's memory, and where to report output as it arrives.
- **A run the program left going is closed when its session is opened again,** as cancelled (ADR-0028).
- **A different list of tools discards the provider's cache,** and on Anthropic the reasoning kept with it.

The design was approved in the conversation on 2026-11-18, then the brief of increment 1 asked four questions.

## Decision

The owner's, from the design and the brief:

1. **A tool, `ask_user`,** takes one to five questions, each with two to four options, an option a label and an optional description, and whether more than one may be picked. The user may always answer in their own words instead ("Other"), which counts as one more pick: where one pick is allowed, the words replace it; where several are, they may come with picks (the recommended option).
2. **The answers come back together** (the recommended option, after the owner's "A model can ask up to five questions, we'd answer them one after another"): one `question_asked` holds every question of a call; the page steps through them and sends one `answer`; the model reads every question with its answer, in order.
3. **The wait lives in the tool's run** (the recommended option): the turn gives every run an `ask` in its `RunContext`, as it gives `output`. Core knows no tool by name.
4. **The model is offered the tool with the page** (the recommended option): increment 1 builds and tests it, and increment 2 adds it to `createTools`, once the window can answer.
5. **A turn's questions wait one call after another,** in the owner's words "we'd answer them one after another": a second call in the same reply puts its questions once the first call's are answered or stopped.
6. **A run with no window to answer** records its questions and that nobody answered, at once; the model reads that nobody can answer, and to ask in its reply.

Mine, shown in the brief or since:

7. **It only reads,** as far as permission goes: it changes nothing, so it is not asked about first. A deny rule naming `ask_user` still ends it, so the user can turn it off.
8. **The events:** `question_asked {questions}` under the run's `tool_run_started`; `question_answered {by: "client" | "nobody", answers?}` under it, each answer `{chosen, text?}`, the labels picked and the user's own words. A stop ends the wait with no answer; the run ends cancelled, as any stopped run.
9. **The command:** `answer {question, answers}`, naming the `question_asked`, one answer per question, the words trimmed and dropped when blank. Refused as `not_waiting` when no such wait is open, and as `wrong_count`, `unknown_option`, `repeated_option`, `one_only` or `no_answer` when the answers do not fit (`problemOfAnswers`, `src/core/question.ts`); a refused answer leaves the questions open.
10. **Labels are the answer's words,** so a call whose question gives two options the same label fails before anything is asked, and says why.
11. **The schema builder takes `minItems` and `maxItems` on an array,** so the counts are in the schema the model reads and checked before the run.
12. **The tool is offered even where nobody can answer,** so the list of tools stays the same when a session is opened from the terminal and later in the window.
13. **The model reads** each question, then `The user chose "React".`, `The user chose "A", "B", and wrote: "…"`, or `The user answered in their own words: "…"`, the labels and the words quoted.
14. **The terminal prints a line per question** with its options; the answers are in the run's own line, its result.

The increments:

1. **The harness:** the tool, the events, the command, the wait. Tested, not yet offered.
2. **The page:** the questions above the prompt box, one after another with Back, the card keeping questions and answers, the status line saying the agent waits for answers; the tool offered.
3. **A live check,** a few requests, approved before it runs: that a model calls the tool when it should, and reads the answers.

_Increment 2, 2026-11-18, built as briefed, every answer the recommended one: the box above the prompt box, a click picking (or toggling) and Next moving on, the answers listed before Send answers, the prompt box kept below with Stop. Mine: the picks wait in the page until sent and are on no record before; an open question makes the agent "waiting" wherever a permission ask does (the bar, its Calls row, its status line); the call's card shows each question with its answer in place of its result. `ask_user` is offered from this increment, last of the tools. Tried offline with a stand-in that asks; a real model has not called it yet._

_2026-11-25, at the owner's request ("the main textbox prompt at the bottom should hide or otherwise be unusable to draw attention to the question prompt"): while an agent waits on questions, or on a permission ask (ADR-0025), the box that waits takes the prompt box's place and the prompt box is hidden, its draft kept until it comes back; Stop moves into the waiting box, at the start of its buttons. The words of one's own are a box of several lines like the prompt box's: Enter moves on as Next does, Shift+Enter starts a line. The card says "Answer in the box below the conversation."_

_Increment 3, 2026-11-18, the live check ([2026-11-18-questions-probe.md](../research/2026-11-18-questions-probe.md)), five requests to `claude-opus-5-5`, about 4.1 cents: told to ask, the model called `ask_user` with an input that fit (two questions of four and two options, a description on each, no "Other" of its own); it read the answers, the user's own words included; with nobody to answer it asked in its reply instead; it called nothing for a plain question. Told only that a choice was undecided, it looked at the folder first and asked nothing yet, so whether it would reach for the tool unprompted is still open. The stock system prompt does not name the tool; by the owner's choice that is noted, not changed._

## Options considered

### Option A: the tool's run waits, through its context (chosen)

| Dimension    | Assessment                                                          |
| ------------ | ------------------------------------------------------------------- |
| Fit          | A tool like the others; its run is the call, its result the answers |
| Correctness  | A stop and a program that ends are handled as for any run           |
| Transparency | The events nest: the run, its questions, their answers, its result  |

### Option B: the turn spots the tool by name, before its run

| Dimension | Assessment                                                         |
| --------- | ------------------------------------------------------------------ |
| Fit       | Core would know one tool by name, and a second path for its result |

### Option C: each question put and answered on its own

| Dimension | Assessment                                                             |
| --------- | ---------------------------------------------------------------------- |
| Fit       | Each answer on the record as given, but none can be changed once given |

### Option D: ask only in the reply, as before

| Dimension | Assessment                                          |
| --------- | --------------------------------------------------- |
| Fit       | A choice is typed in full, and the turn ends to ask |

## Trade-off analysis

Waiting inside the run keeps core free of any one tool, and gets the stop, the program's end and the result for nothing; the price is a second map of waits beside the permission asks, and a run that is "running" while it waits for the user, which the page must tell apart. Answers sent together let the user go back before sending, at the price of answers given and not yet sent being nowhere on the record.

## Consequences

- **Easier:** a model can ask for a choice and go on in the same turn; the answer is a click.
- **Harder:** a turn can wait on the user mid-run, so a client must offer the answer or the stop.
- **Not done:** a time limit on the wait; questions from a subagent; a question's own header or chip.

## Revisit when

- A model asks questions it should answer itself, often: then the tool's description, or a rule that denies it.
- Subagents (O1) can ask: then whose window answers.
- A model is seen to choose for the user, or to ask in its reply, where `ask_user` would serve: then a line naming the tool in the stock system prompt.
