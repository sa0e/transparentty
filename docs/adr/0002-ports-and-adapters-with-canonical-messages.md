# ADR-0002: Ports and adapters with a canonical message model

**Status:** Accepted
**Date:** 2026-11-10
**Deciders:** Project owner

## Context

The harness must talk to two wire formats from the start: Anthropic's Messages API and OpenAI-compatible Chat Completions. They disagree on nearly everything structural:

| Concern           | Anthropic Messages                                            | OpenAI Chat Completions                                           |
| ----------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- |
| Assistant content | Ordered list of typed blocks (`text`, `thinking`, `tool_use`) | A `content` string plus a separate `tool_calls` array             |
| Tool results      | `tool_result` blocks inside a `user` message                  | Separate messages with `role: "tool"`                             |
| System prompt     | Top-level `system` field                                      | A message with `role: "system"`                                   |
| Streaming         | Named SSE events per content block                            | Unnamed `data:` chunks with index-keyed deltas, ended by `[DONE]` |
| Reasoning         | Signed `thinking` blocks that must be replayed unchanged      | Varies by vendor; often absent or a non-standard field            |

The agent loop, tools, permissions, sessions and UI should not care which one is in use. The same seam is also what lets tests run without a network.

## Decision

1. **Ports and adapters.** A pure `core/` defines the domain types and the interfaces it needs (`Provider`, `Tool`, `PermissionPolicy`, `SessionStore`). Adapters implement them. `core/` imports nothing else; `main.ts` wires concrete adapters in by constructor injection.
2. **Canonical message model shaped like Anthropic's content blocks.** A message is a role plus an ordered list of typed blocks. Each provider adapter translates to and from its wire format.
3. **Opaque passthrough.** Blocks may carry `providerMetadata` that the core never inspects and the originating adapter replays byte-for-byte.
4. **Normalized stream events.** Adapters emit one `StreamEvent` union; a reducer in the core folds it into an assistant message.

## Options considered

| Option                                | For                                                                                                                                        | Against                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| **Canonical model, Anthropic-shaped** | It is the superset: ordered blocks can represent text interleaved with tool calls and thinking; the OpenAI shape maps onto it without loss | Bias toward one vendor's structure; the OpenAI adapter carries more translation |
| Canonical model, OpenAI-shaped        | Widest ecosystem familiarity                                                                                                               | Cannot express block ordering or signed thinking blocks without bolt-ons        |
| Lowest common denominator             | Simple                                                                                                                                     | Drops thinking, caching and block order, which later milestones need            |
| No abstraction: one loop per provider | Nothing to design                                                                                                                          | Duplicates the loop, tools and tests; defeats the two-provider goal             |
| Adopt an existing abstraction library | Solved problem                                                                                                                             | Hides exactly what this project exists to learn                                 |

## Trade-off analysis

An abstraction designed against one provider is usually wrong; two providers from the start force it to be honest. Choosing the richer shape as canonical means translation is lossy in only one direction (toward OpenAI), and that loss is of features the target lacks anyway. The cost is indirection: every wire detail passes through a mapping function. That is acceptable because those mapping functions are small, pure and fixture-tested.

## Consequences

- The loop, tools, permissions and UI are written once and tested with a scripted fake provider.
- A shared contract test suite defines what "being a `Provider`" means; the SDK-backed adapter in Milestone 12 must pass it unchanged.
- History must be append-only, since the model gives adapters no licence to rewrite past blocks.
- Vendor features outside the canonical model need either a model extension or `providerMetadata`; deciding which is a recurring design question.
- More files and types up front than a single-provider script would need.

## Revisit when

- A third provider does not fit the block model (for example a stateful, server-held conversation API).
- `providerMetadata` starts carrying data the core wants to read; that is a sign the canonical model is missing a concept.
