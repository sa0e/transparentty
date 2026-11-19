# ADR-0023: Tools run in a loop with a limit, their input checked by a schema builder of our own

**Status:** Accepted
**Date:** 2026-11-13
**Deciders:** Project owner

## Context

Milestone 5 adds tools and the agent loop. The owner opened its design discussion on 2026-11-13 with "Let's start the Milestone 5 design discussion", after closing Milestone 4 and placing their agent definitions in Milestone 9.

A tool is a function the harness describes in the request: a name, a description and a schema for its input. The model can answer with a call instead of, or after, its text, and stop to ask for it. The harness checks the input, runs the function and sends the result back in a new request. The loop repeats that until the model stops for another reason.

What the two providers put on the wire. Anthropic's column is from its documentation as I know it, not read again for this discussion; the endpoint's is from the probe of 2026-11-13 ([its answers](../research/2026-11-13-openai-compatible-second-probe.md)):

| On the wire            | Anthropic                                                                 | The OpenAI-compatible endpoint                                                                     |
| ---------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Tools in the request   | `tools`, each with `name`, `description`, `input_schema`                  | `tools`, each `{type: "function", function: {name, description, parameters}}`                      |
| The call as it streams | A `tool_use` block with `id` and `name`; the input as pieces of JSON text | `delta.tool_calls` by `index`, with `id` and `function.name`; the arguments as text split anywhere |
| How the reply stops    | `stop_reason: "tool_use"`                                                 | `finish_reason: "tool_calls"`                                                                      |
| The result going back  | A `tool_result` block in the next user message, naming `tool_use_id`      | A message of its own, `role: "tool"`, naming `tool_call_id`                                        |

Both send the input as JSON text in pieces, so it can be put together and parsed once, when the call ends. What core must hide is where a result goes: a block in a user message on one side, a message of its own role on the other.

What the code held when the discussion began:

- **A turn is one request and one reply** (`answer()` in `src/core/turn.ts`). There is no loop.
- **A tool call arrives and is kept, not understood.** Anthropic's `tool_use` block becomes an `unrecognized` block, the endpoint's `tool_calls` an `unrecognized` event, and both replies stop as `other`, with the provider's word kept.
- **Only text and reasoning can be sent.** `ModelBlock` has neither a call nor a result, and `ModelRequest` has no field for tools. The selection leaves out what it does not model, so a call would drop out of the next request.
- **[ADR-0014](0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md) left a question for this milestone:** whether a tool call hangs under the call that asked for it or under the prompt.
- **[ADR-0004](0004-permission-model.md) settles permission in outline:** a tool declares whether it only reads; read-only tools run without asking, everything else asks, and tools that write wait for Milestone 7. So this milestone can only ship tools that touch nothing.
- **Rules already in force:** a tool's input is checked against its schema before it runs; a failing tool is an error result, never a throw; one stop signal per turn reaches every tool. `zod` had been deferred to this milestone.
- **A call and its result are a pair,** and the provider refuses one without the other. Anthropic, as I understand its documentation, also needs the reasoning before a call sent back with its result; the rule `while_unchanged` already does so. Not tried.
- **Not learned from the probe:** two calls in one reply, and a call with no reasoning before it.

## Decision

Decided by the owner:

1. **The first tools are a clock and a timer.** Neither reads nor writes anything. The clock gives the date and time, in a time zone when asked, which the model cannot know; an unknown zone is an error result. The timer waits from 1 to 60 seconds, so that a stop during a run and two calls in one reply can be seen.
2. **The loop goes on by itself while the model asks for tools, up to a limit of rounds per prompt,** which is a setting. Reaching the limit is an event and ends the turn; a new prompt goes on. A stop ends a model call or a running tool alike. _[ADR-0043](0043-the-agent-works-until-the-task-is-done-and-added-text-is-a-prompt-file.md) (2026-11-19) made the limit opt-in: by default there is none, and Stop is the bound. A limit that is set still works as decided here._
3. **A tool writes its input with a small schema builder of our own, shaped like zod.** One definition gives the TypeScript type of the input, the check, and the JSON Schema that is sent, as the provisional `Tool` sketch in `architecture.md` asked. No dependency is added; `zod` is not. The owner asked first for the options to be compared for three things: how easily tools are added later, how easily it is built, and how easily it is read. On those I recommended `zod`, with the builder second for keeping `src/` free of dependencies. The owner chose the builder.
4. **A tool run hangs under the model call whose reply asked for it, and every model call of a prompt hangs under the prompt.** This answers ADR-0014. Which call carried a result back is read from its `context_selected`, as for every item. The tree stays two levels deep however many rounds there are.
5. **Editing and trimming is a context milestone of its own after this one, C3.** It changes an item's text and cuts a tool result down, and brings a switch that makes the loop wait before each next request, so a result can be trimmed before it is first sent. This milestone stays the protocol and the loop. _[ADR-0024](0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md) (2026-11-14) changed C3: editing happens between turns, and the switch that would make the loop wait inside a turn is left to Milestone 6's design discussion._

Shown in the discussion and not objected to:

6. **Both providers from the start.** Each adapter translates calls and results, and the contract suite gains checks for them.
7. **Core's port takes plain things.** A tool gives core its name, its description, the JSON Schema object that is sent, a function that checks an input, whether it only reads, and `run(input, signal)`. Core never imports the builder; the builder and the tools live in `src/tools/`, wired in `main.ts`.
8. **A call is a block of the reply,** whose input arrives as text in its own delta and is parsed once, when the block ends. The stop reason gains a neutral word for "asks for a tool".
9. **Every failure is an error result the model reads:** input that is not JSON, input the check refuses, a tool that does not exist, and a tool that throws.
10. **Six increments, in this order:** a probe; a call that arrives; the schema builder; the port and the two tools; the loop; the page. Listed in `architecture.md`.
11. **Two live runs, each approved first:** the probe, and the loop once it is built.

Mine, and not discussed beyond a sketch:

12. **Names:** a block `tool_call`, a delta `tool_input_delta`, the stop word `tool`, events `tool_run_started` and `tool_run_finished`, and a setting `TRANSPARENTTY_MAX_ROUNDS` with 10 as its default. Each increment's brief settles its own.
13. **Several calls in one reply run one after another,** in the order the reply gives them. Running reads at the same time is Milestone 6's. _[ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md) (2026-11-14): read-only calls that stand together in a reply run side by side, and results go back in the reply's order._
14. **The results of one round are one message in the history,** which each adapter sends in its own form: one user message of `tool_result` blocks, or one `tool` message per result. _Since Milestone 6 increment 2b (2026-11-14), the results in that message stand in the order of the calls they answer, whatever order the runs ended in, so the bytes sent never depend on which run was faster ([ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), decision 9). The log still records each run's end when it happened._
15. **The selection keeps a call and its result together.** One without the other is left out, with a reason, and throwing one away takes the other with it. Replacing a result's content with a note, which `architecture.md` names, is C3's.
16. **A call written by one provider goes to another as a call in that provider's own form,** after a split that names another provider. Not tried.
17. **The review of the local server that is due before tools moves to before Milestone 6,** since this milestone's tools touch nothing. _ADR-0025 makes it Milestone 6's first increment, before any tool that reads a file or runs a command is wired in._

Left to the briefs of the increments:

- What the probe sends, and the recordings it keeps as fixtures.
- Which JSON Schema keywords the builder supports: those the clock, the timer and Milestone 6's tools need, and no more. A schema that asks for anything else is refused when the tool is made, so a schema never promises a check that is not made.
- The wording of the error results, which the model reads to correct its call.
- How the terminal prints a run, and how the page shows calls, results and the tools that were offered.

## Options considered

The first tools:

| Option                  | For                                                                           | Against                                                                                |
| ----------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **A clock and a timer** | Touch nothing; the model needs the clock; the timer shows a stop during a run | Not useful for real work                                                               |
| Read-only file tools    | Useful at once; run without asking under ADR-0004                             | Bring Milestone 6 forward; `.env` is a file in the project, so a deny list comes first |
| One test tool           | Smallest                                                                      | The model has no reason to call it                                                     |

The loop between rounds:

| Option                      | For                                                    | Against                                         |
| --------------------------- | ------------------------------------------------------ | ----------------------------------------------- |
| **By itself, with a limit** | What every harness does; Stop and the limit bound it   | A result is sent before anyone has looked at it |
| One round at a time         | The most transparent: the desk shows each next request | Slow; a Continue for every round                |
| By itself, with a switch    | Both                                                   | One more increment here; C3 now brings it       |

How input is checked, compared for the owner's three points with Milestone 6's `edit` tool written each way:

| Option                         | Adding a tool                                  | Building it                                  | Reading it                                                 | Dependency in `src/`       |
| ------------------------------ | ---------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------- | -------------------------- |
| Plain JSON Schema, our checker | About 12 lines; the type written again by hand | About 100 lines                              | Verbose, and exactly what is sent                          | None                       |
| **Our own builder**            | About 6 lines; one definition                  | About 150 to 200 lines, with type-level code | Like zod; its type-level part is the hardest code to read  | None                       |
| `zod`                          | About 6 lines; one definition                  | Nothing to build                             | The most compact and widely known; the schema is generated | The first, in `src/tools/` |
| `ajv`                          | About 12 lines; the type written again by hand | Little, with more setup                      | Like the plain schema; it writes code at run time          | The first, and large       |

Where a tool run hangs:

| Option                        | For                                                     | Against                                         |
| ----------------------------- | ------------------------------------------------------- | ----------------------------------------------- |
| **Under the call that asked** | Two levels however many rounds; who asked is the parent | Who carried the result back is read, not linked |
| A chain                       | The order is the tree                                   | One level deeper with every round               |
| All under the prompt          | Flat                                                    | Who asked for a run is only a field             |

Where editing and trimming goes:

| Option                    | For                                                                     | Against                                       |
| ------------------------- | ----------------------------------------------------------------------- | --------------------------------------------- |
| **C3, after Milestone 5** | Milestone 5 stays the protocol and the loop, as C1 followed Milestone 3 | The table's promise moves one milestone later |
| The end of Milestone 5    | One milestone                                                           | The largest so far                            |
| Later, with 10 or 11      | Where trimming saves the most                                           | The headline goal waits longest               |

## Trade-off analysis

The owner chose the recommended option in four of five questions. On checking input, my first recommendation was the plain schema with our own checker. Asked to compare for adding tools, building and reading, I changed it to `zod`, which costs nothing to build and reads best, and named the builder as the way to keep `src/` without a dependency. The owner chose the builder: the same short definitions as `zod`, and the work of writing it, about 150 to 200 lines, which makes it an increment of its own. Its hardest part is the TypeScript that works out an input's type from a definition.

A loop that goes on by itself sends a tool's result before the user has seen it. That departs from the letter of the design rule "Nothing reaches the model before the user has seen what will be sent", which was written for changes to the context. Every result is still on the record, and C3's switch lets a user who wants it see and trim each result before it is sent.

Six increments make this as large as Milestone 4. The probe comes first because two things it tries, two calls in one reply and Anthropic's reasoning around a call, shape the stream and the selection, and its recordings become the fixtures that the second increment and the contract suite are proven with.

## Consequences

- `AssistantBlock` gains a call, the stream a delta for its input, and `StopKind` a word for a reply that asks for a tool.
- `ModelRequest` gains the tools offered, and `ModelBlock` a call and a result. Each adapter writes and reads both in its own format, and its request reader shows them.
- The turn becomes a loop: each round is a `model_call_started` under the prompt, and each run hangs under the call that asked for it.
- The selection keeps a call with its result, and the desk gains piles for what was offered and what came back.
- The stop signal reaches a running tool, as the invariant in `architecture.md` promised for this milestone.
- ADR-0014's question about a tool call's parent is answered. Its question about a sub-agent's first call stays open.
- **Not tried:** two calls in one reply on either provider, Anthropic's reasoning around a call, and a call passed from one provider to another. The probe tries the first two. _Tried on 2026-11-13 ([the answers](../research/2026-11-13-tool-calls-probe.md)): both providers made two calls in one reply; a reply can begin with a call on both, Anthropic's with no reasoning at all; Anthropic refuses a call without its result and a result without its call, while the endpoint takes either; a call passed between the providers was accepted both ways. Whether Anthropic accepts a round whose own reasoning was left out was not tried, since its reply had none._ _Tried again through the loop on 2026-11-13, on both providers: two calls in one round, two rounds in a row, an error result, and the result of a run the user stopped, sent with the next prompt, were all accepted. A call passed from one provider to the other through the program, decision 16, was not tried._

## Revisit when

- Milestone 6 adds tools that read and run things: whether reads run at the same time, and the review of the local server before they ship. _Answered by ADR-0025 on 2026-11-14._
- Milestone 7 puts the permission step between the check and the run.
- C3 brings the switch that makes the loop wait, and trimming a result.
- An MCP client arrives (Milestones 13 to 16): its tools' schemas are written by others, and the builder checks only what it builds. Either their server checks their input, or the checker grows.
- Orchestration is designed: starting a worker is a tool, and a worker's conversation would hang under the run that started it.
