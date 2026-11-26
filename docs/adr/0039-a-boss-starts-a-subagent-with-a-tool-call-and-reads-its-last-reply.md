# ADR-0039: A boss starts a subagent with a tool call, and reads its last reply

**Status:** Accepted
**Date:** 2026-11-18
**Deciders:** Project owner

## Context

On 2026-11-12 the owner wrote into `investigate.md`: "The main chat is a discussion with a specific agent that is designated as the 'boss'. … The boss can spawn additional agents under a different 'provider'. … it's responsible for keeping those agents on task, compiling their results, reissuing directives etc." Their example is Anthropic as the boss and the local OpenAI-compatible endpoint for the agents it starts. On 2026-11-16, in G3's design, they asked for "conversations that can be children of other conversations", each "in a window of its own", and placed subagents in a milestone of their own after G3, O1 ([ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md), decision 6). "Direction: a boss and its workers" in `architecture.md` recorded the proposals.

What the code holds now:

- **Several agents answer at once** in one session, each with its own turn and stop (C2, ADR-0021); a split already hangs under the agent it came from, so the session's agents are a tree.
- **A tool's run can wait inside the harness** for something outside it, through its `RunContext` ([ADR-0038](0038-the-model-asks-the-user-through-a-tool-whose-run-waits-for-the-answers.md)); a stop ends the wait and the run is cancelled.
- **Profiles** name a prompt, and a preferred provider and model ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)); an agent can start from one.
- **Each agent's edits are checked** against what that agent last read of the file ([ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), decision 4).
- **ADR-0014 left open** what a subagent's first call names as its parent.
- **The local endpoint** streamed one tool call correctly on 2026-11-13; whether it answers several requests at once was never tried.

The brief drew a boss whose reply calls `delegate` twice, two subagents on the local model working side by side, and the boss reading both last replies; it asked four questions.

## Decision

The owner's, from the brief:

1. **A boss starts a subagent with a tool call, `delegate`, naming the task and one of the user's profiles,** which gives the subagent its prompt and its provider and model (the owner's choice, against my recommendation that the user choose, when starting the boss, what its subagents run as).
2. **A subagent sees only its task** (the recommended option): its profile's prompt as its system prompt, with the project's instructions as any agent's, and the task as its first prompt; nothing of the boss's conversation.
3. **A subagent has every tool an agent has** (the recommended option); whatever asks, asks the user, and the rules apply as to any agent.
4. **A subagent shows under its boss** in the Session panel's tree, with its status line; the boss's `delegate` card names it, and a click shows it in the Agent panel (the recommended option). In the owner's words for a subagent expanded on the page: "I would add a maximum height for the window of about 5-6 lines and then it needs a scrollbar", which increment 2's brief draws.

   _Note, 2026-11-25 ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md)):_ at the owner's word, a subagent has its row under its boss only while it works, while a call of its boss waits on it, or while it is the agent shown. A subagent that is done leaves the Session panel and the Monitor; its boss's card still opens it, and a new prompt to it brings its row back.

Mine, shown in the brief or since:

5. **The run waits for the subagent's turn to end,** and the subagent's last reply text is the call's result. A reply that failed, or a turn that reached its limit of rounds, is a result that says so; nothing is thrown at the boss.
6. **The tree:** a subagent's `conversation_started` hangs under the run of the `delegate` call that started it, and its first prompt is recorded with the source `agent`. This answers ADR-0014's open question: a subagent's first call names its prompt, which names the subagent, which names the call that made it.
7. **One level.** A subagent is not offered `delegate`.
8. **At most four subagents run at once for one boss;** a further call waits until one ends, and the wait is recorded.
9. **Stopping a boss stops its subagents,** and each of its `delegate` calls ends cancelled.
10. **`delegate` counts as only reading,** since it changes nothing itself and what its subagent does is asked about on its own: it is not asked about first, several in a reply run side by side, and a deny rule naming it turns it off.
11. **The profiles a boss may name are listed in the tool's description,** each with its description and model, as read when the session's tools are made, so the list of tools stays the same for the session. A profile is read again when it is named; one that is gone or does not fit is a failed result that lists those there are. A call that names none runs on its boss's provider and model with the default prompt.
12. **The edit check stands between subagents:** one that changes a file another has read makes the other's next edit of it fail, and say so.

The increments:

1. **The harness:** `delegate`, the profiles in its description, a subagent started under the call, its turn, its last reply as the result, the limit, and the stop that reaches the subagents. Tested; tried with a stand-in.
2. **The page:** subagents under their boss in the Session panel, the `delegate` card naming its subagent and opening it, a subagent's view naming its boss, and the expanded subagent of the owner's words; briefed with a mockup first.
3. **Speaking to a subagent again,** the owner's "reissuing directives": a second tool that sends one of the boss's subagents a new prompt and waits for its reply, so it keeps its history.
4. **A live check:** Anthropic as the boss and the local endpoint for its subagents, briefed with its cost first.

_Increment 1, 2026-11-18, built as briefed, both answers the recommended ones: the boss reads a line naming the subagent's id, profile and model, then its last reply; a call that names no profile runs like its boss. Mine: a subagent the user stops directly ends its call as stopped, a failed result; an empty task starts nothing; the wait for a place is `subagent_waiting {running}` under the run; a profile is unusable when what it runs on is not set up or its prompt cannot be read. Tried in the terminal with a stand-in: two subagents, one as a profile, both answered and came back with their lines; neither was offered `delegate`._

_Increment 2, 2026-11-18, the page, from a mockup the owner took as drawn once its third part was drawn in place: subagents under their boss in the Session panel, the boss's line saying it waits for them; the `delegate` card naming its task and its subagent, with Open, and "Its work", the subagent's replies and calls in a box of about six lines that scrolls, open while the subagent runs and folded once it is done (the owner's choice, against mine, folded until opened); a subagent's own view, the Agent panel as for any agent, naming its boss with Open its boss, its boss's prompts labelled as its boss's, and its prompt box kept (the owner's choice). Tried in the window offline with a stand-in boss and two subagents._

_Increment 3, 2026-11-18, speaking to a subagent again, both answers the recommended ones: a second tool, `message_subagent {subagent, text}`, offered where `delegate` is; a subagent that is answering a prompt already, perhaps the user's, is refused at once as busy. A subagent that is not there, or that another boss started, is refused, each listing the boss's own. A subagent's every prompt from its boss records the call that sent it (`prompt_submitted.run`), so the page shows on each card the work of its own prompt. Tried in the terminal and the window with a stand-in: the subagent answered its second prompt with its first exchange in view._

_Increment 4, 2026-11-18, the live check ([2026-11-18-subagents-live-check.md](../research/2026-11-18-subagents-live-check.md)): the program itself, a boss told to delegate two readings to the profile `local` and then to speak to the first subagent again. A free rehearsal with the local endpoint as the boss too, then Anthropic's `claude-opus-5-5` as the boss, about 3.1 cents: on both, the boss delegated twice and spoke again, the two subagents on the local endpoint read their files with `read_file` at the same time, the subagent spoken to again answered from its history, and the boss's answer held the three numbers. Not tried: a subagent that writes, more than four at once, a stop during the work._

## Options considered

### Option A: a subagent is an agent a tool call starts, and its last reply is the result (chosen)

| Dimension    | Assessment                                                                                |
| ------------ | ----------------------------------------------------------------------------------------- |
| Fit          | A model can only write and call tools; a subagent is one more agent in the session's tree |
| Correctness  | Stop, limits, permissions and the edit check are the ones every agent has                 |
| Transparency | Everything a subagent is sent and writes is in the log, under the call that started it    |

### Option B: the user chooses, at the boss's start, what its subagents run as

| Dimension | Assessment                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------- |
| Fit       | More control and a fixed tool list, but the boss cannot match a profile to a task; the owner declined it |

### Option C: a subagent starts as a split of its boss

| Dimension | Assessment                                                                   |
| --------- | ---------------------------------------------------------------------------- |
| Cost      | It would send all the boss had seen with every request, on a smaller context |

### Option D: a subagent's work inside its boss's conversation

| Dimension    | Assessment                                                                    |
| ------------ | ----------------------------------------------------------------------------- |
| Transparency | One history for two models: neither the desk nor the cache could be per agent |

## Trade-off analysis

Letting the boss name a profile lets it match a task to a model, at the price of a tool description that changes with the profiles; reading the list once per session keeps the cache, and a profile added meanwhile can still be named. Running subagents side by side is what the owner's "1-N agents" asks for; four at once bounds what one reply can start, and the waits are on the record.

## Consequences

- **Easier:** a billed boss can hand reading and drafting to a local model, and the user sees every word each subagent was sent and wrote.
- **Harder:** asks can come from several agents at once; the user answers them where each agent is shown.
- **Not done:** subagents of subagents; a subagent that starts from a copy of its boss; limits on what a boss spends.

## Revisit when

- A boss starts subagents it does not need, or more than it should: then a rule, a lower limit, or asking first.
- The local endpoint answers requests one at a time: then subagents on it run one after another in effect, and the limit could say so.
- A profile added during a session should be listed at once: then the tool list changes, and its cost with it.
