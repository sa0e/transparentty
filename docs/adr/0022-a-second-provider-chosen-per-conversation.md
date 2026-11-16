# ADR-0022: A second provider behind the port, chosen per conversation

**Status:** Accepted
**Date:** 2026-11-13
**Deciders:** Project owner

## Context

Milestone 4 adds a second provider. On 2026-11-12 the owner asked: "I want to make sure we're not baking anything into the app that is specific to this particular endpoint. Have we tried the openai compatible endpoint that should be in the .env?" Their orchestration idea names the same endpoint: "Anthropic as the boss agent, and it can spawn 1-N agents for a different provider (like our open-AI access point)". So the aim is that their OpenAI-compatible endpoint, a server on their local network, works as a second provider, and that nothing in the program belongs to one provider.

A probe of that endpoint ([its answers](../research/2026-11-12-openai-compatible-probe.md)) named five things in the program that assume Anthropic's behaviour. What the code held when this discussion began:

- **Two of the five are gone.** Since [ADR-0019](0019-a-providers-rule-for-reasoning-is-a-policy-the-adapter-picks.md), core holds each rule for sending reasoning back as a named policy that the adapter picks, and the rule about reasoning without provider data belongs to Anthropic's policy only.
- **The endpoint's stream does not mark where a part of the reply starts.** Reasoning arrives in one field and the answer in another, with no record between them. Core's stream has an event for the start of each block. Every adapter so far translated each record on its own, keeping no memory between records, a principle the owner confirmed four times.
- **Every reply from the endpoint would fail.** `completeReply` refuses a reply without token counts, and this server counts only when asked to.
- **Anthropic's word for a finished reply is compared against in three places.** Core passes the provider's own stop reason through, and the terminal and the page compare it with `"end_turn"`. The endpoint says `"stop"`.
- **Core's request carries Anthropic's thinking setting,** `summarized` or `omitted`, and every model call records it.
- **About half of the Anthropic client is not Anthropic's:** sending the request, reading the event stream, reporting to the wire observer, classifying errors.
- **The configuration requires `ANTHROPIC_API_KEY`,** and `main.ts` builds Anthropic's client directly.
- **The probe kept summaries, not chunks.** Whether the first chunk is marked, exactly where reasoning gives way to text, tool calls and two requests at once are not known.

[ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md) made a conversation an event with an id of its own, which a provider can now be named on.

## Decision

Decided by the owner:

1. **The adapter works out where the parts of a reply begin, as an explicit fold.** Its translation keeps a small state between records (whether the reply has started, which part is open, the next index), written and tested as a pure step function like the accumulator. Core's stream stays strict, so a broken Anthropic stream is still caught. The principle is restated: an adapter keeps no hidden memory. Where its provider leaves something implicit, it keeps an explicit state that is tested; core never sees a provider's quirks.
2. **The provider is chosen per conversation, in this milestone.** A conversation names its provider and model. The first uses the one the configuration names; a split can name another, so one beginning can be answered by Anthropic on one side and the local model on the other. Reasoning is sent back only to the provider that wrote it; on any other it is left out, with its reason shown. _Widened on 2026-11-15 by [ADR-0029](0029-a-conversations-model-is-chosen-from-its-providers-own-list.md): a conversation may name any model its provider lists, not only the one the configuration names, and is answered by that model._
3. **Each adapter takes its own settings from the configuration.** Anthropic's thinking display is the Anthropic adapter's setting, not core's, and leaves `ModelRequest`. A model call records its provider and the settings its adapter used, so nothing the adapter adds is hidden.
4. **Whether the local endpoint's earlier reasoning is sent back is decided by a measurement.** The probe of increment 1 sends one conversation twice, with and without the reasoning, and compares the input counts the server reports. If the model sees the reasoning, the adapter says it is always sent back. If the server drops it, it is never sent back. The owner asked first what Anthropic does: there, reasoning is sent back unchanged with every request, counted as input, and refused if changed. _Measured on 2026-11-13 ([the answers](../research/2026-11-13-openai-compatible-second-probe.md)): the server counted 84 input tokens with the reasoning sent back and 84 without, so it drops it. This provider's rule is therefore never sent back._
5. **The reasoning rules are renamed to say what they mean,** in increment 2: `bound` becomes `while_unchanged`, `free` becomes `always`, and `never` is added if the measurement calls for it. The owner had read `free` as "costs nothing".

Shown in the discussion and not objected to:

6. **The stop reason becomes neutral and keeps the provider's word:** core says `end`, `length`, `refused` or `other`, and keeps the provider's own string beside it. The terminal and the page compare against the neutral word.
7. **The model that answered is recorded on the reply,** not only the one asked for. The local server ignores the name it is given.
8. **The adapter asks for token counts, and a reply without them still completes,** marked as not counted.
9. **The limit on silence can be set per provider.** A local model may load before its first byte.
10. **A contract suite every adapter must pass,** promised since [ADR-0005](0005-wire-observer.md): it reports its exchanges, redacts credentials, says what may be tried again, and its request reader names every field of a request.
11. **New variables for the configuration:** `OPENAI_BASE_URL` and `OPENAI_API_KEY`, the names the owner's `.env` already uses for the probe, and one that names the provider of the first conversation. _Changed by the owner at increment 4 (2026-11-13): the program names no provider and no model of its own. It has a list of the providers whose settings are present, which can grow, and each provider has its own model (`ANTHROPIC_MODEL`, `OPENAI_MODEL`) and its own settings (`ANTHROPIC_THINKING`). There is no variable that names a provider. Until increment 6 the first in the list answers, Anthropic before the OpenAI-compatible endpoint; from increment 6 the page chooses. `TRANSPARENTTY_MODEL` and `TRANSPARENTTY_THINKING` are refused with their new names._
12. **Six increments, in this order:** a second probe that keeps the raw chunks; core made neutral with Anthropic's behaviour unchanged; the shared HTTP and event-stream part moved out of the Anthropic client; the OpenAI-compatible adapter; the contract suite; the provider per conversation.

Mine, and not discussed beyond a sketch:

13. **Names:** `anthropic` and `openai-compatible` for the two providers; `TRANSPARENTTY_PROVIDER` for the variable (dropped at increment 4, see item 11); the reason for reasoning left out on another provider is a sketch, `other_provider`. _At increment 6 (2026-11-13) the reason is `other_model`, shown as "written by another model", because a second model of one provider counts too; the owner chose a reason of its own, checked before the provider's rule. What the run can ask is the event `providers_available`, the owner's choice over carrying it on `server_started` or a request for it._
14. **Where a conversation names its provider:** fields on `conversation_started`, `provider` and `model`. The first conversation's are those of the configuration; a split's are its origin's unless the `fork` command names others. _Built at increment 6 as sketched. The `fork` command names a provider, not a model: each provider has one model, the one the configuration names (item 11). On the page the choice sits beside "Split after this", and each conversation's provider shows under its row, both the owner's choices._
15. **Reasoning goes back only to the provider and the model that wrote it.** Anthropic's reference says a block that another model cannot read is dropped by the provider without an error. Leaving it out ourselves follows C1's choice that the harness, not the provider, decides what is sent, and keeps the record honest. That a model switch within one provider needs it too is read, not tried.
16. **The shared helper is an increment of its own,** because it is a move and can be proven by identical captures, as Milestone 3 increment 2a was.

Left to the briefs of the increments:

- What the probe sends exactly, and whether it also tries a hosted endpoint. A hosted one is billed and needs approval.
- The names and fields of the neutral stop reason and of the recorded settings.
- How the page shows a conversation's provider, and how a split from the page chooses one. The owner expects the pass over the look to reorganise the page, so the first form can be plain.
- Which models the configuration offers for a split, and whether the local server's list of models is read.

## Options considered

Where the start of a part is worked out:

| Option                        | For                                                             | Against                                                                                            |
| ----------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **In the adapter, as a fold** | Core's stream stays strict; each provider's quirks stay with it | The principle "no memory" is restated as "no hidden memory"                                        |
| A looser stream in core       | The adapter maps each chunk on its own                          | Core no longer catches a missing block start; reasoning after the answer joins the first reasoning |

Who chooses the provider:

| Option                                  | For                                                                                        | Against                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| **Per conversation, in this milestone** | One beginning answered by two providers; what orchestration needs; uses C2's conversations | One increment more; reasoning across providers needs a rule |
| Per run now, decide later               | Smaller                                                                                    | Decided again later, probably with orchestration            |
| Per conversation, decided, built later  | Increments 2 to 5 shaped for it                                                            | The choice exists only on paper for a while                 |

Where a provider's own settings live:

| Option                 | For                                                        | Against                                     |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------- |
| **In each adapter**    | A server's own options have a place; the call records them | Each adapter reads its own variables        |
| A neutral word in core | Simpler                                                    | One word cannot name a server's own options |

Whether the local endpoint's reasoning is sent back:

| Option                   | For                                           | Against                                                     |
| ------------------------ | --------------------------------------------- | ----------------------------------------------------------- |
| **Decided by the probe** | Rests on a measurement, not on a recollection | The answer waits for increment 1                            |
| Always                   | The same as Anthropic, without its condition  | Requests grow by each turn's reasoning, perhaps for nothing |
| Never                    | Smallest requests                             | The model never sees its earlier reasoning                  |

## Trade-off analysis

The owner chose the recommended option in all five, after two rounds on reasoning. The first round they answered with a question, what Anthropic does with reasoning. The second showed that the name `free` read as "costs nothing", and the names are changed for that reason.

Choosing per conversation makes this the largest milestone so far: six increments, against four for C1 and C2. It is recommended because a conversation already exists as an event since C2, because the owner's orchestration idea and the goal of starting again with another model both need it, and because deciding it now shapes the request, the events and the configuration once instead of twice.

The restated principle is a real change. Until now an adapter's translation was a plain mapping, and putting things together was core's job alone. Now an adapter may hold state, but only as a fold with its own tests, the same discipline the accumulator, the history and the edits follow.

## Consequences

- `ModelRequest` loses `thinking`. `model_call_started` gains the provider and its settings; `reply_completed` gains the model that answered and the neutral stop reason.
- `conversation_started` gains a provider and a model. The turn asks the provider of the conversation it answers; `main.ts` builds every configured provider and hands them in.
- The selection gains a reason for reasoning left out on another provider. The desk shows it like every other reason.
- The terminal's and the page's checks for `"end_turn"` go.
- `ANTHROPIC_API_KEY` stops being required when the first conversation's provider is another.
- **Not tried:** tool calls on the local endpoint, two requests at once there, how long a model takes to load, and any hosted OpenAI-compatible endpoint. Increment 1 tries the first three.

## Revisit when

- The probe returns: settle which rule the local endpoint's reasoning follows, and whether the fold needs more than the probe's chunks show.
- Tools arrive (Milestone 5): a tool call in OpenAI's stream format has an index of its own; the fold's state grows with it.
- A third provider with a different structure is added, such as a stateful responses API: the weak spot named in `architecture.md`.
- The SDK swap (Milestone 12): the SDK-backed adapter must pass the contract suite unchanged.
- Orchestration is designed: a worker's conversation names its provider the same way.
