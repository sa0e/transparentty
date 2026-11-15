# ADR-0004: Permission model — ask, with saved allow rules

**Status:** Accepted (rule syntax deferred to Milestone 7; settled in [ADR-0026](0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md))
**Date:** 2026-11-10
**Deciders:** Project owner

## Context

The model emits tool calls; the harness decides whether they run. Once write and shell tools exist, a mistaken or manipulated model can delete files or run arbitrary commands on the developer's machine. Tool results and file contents are also a prompt-injection channel: text the model reads can try to steer what it does next. Some gate between request and execution is required, and where it sits shapes the architecture.

## Decision

Insert a `PermissionPolicy` between the agent loop and tool execution. For each validated tool call it returns `allow`, `deny` or `ask`.

- Tools declare `readOnly`. Read-only tools are allowed by default.
- Everything else is `ask`: the loop pauses and the UI prompts through a `PermissionPrompter` port, offering allow once, always allow, or deny.
- "Always allow" persists a rule in a project settings file. Deny rules take precedence over allow rules.
- A denial is returned to the model as an error tool result so it can adapt, rather than aborting the turn.
- With no interactive prompter available, `ask` resolves to `deny`.

The concrete rule syntax and matching semantics are designed in Milestone 7.

## Options considered

| Option                          | For                                                                                                          | Against                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Auto-run everything             | Trivial to build; fastest loop                                                                               | Unsafe on a real machine; the design never grows a policy seam |
| **Ask, with saved allow rules** | Human in the loop for every side effect; the model Claude Code and opencode use; forces a clean policy layer | Prompt fatigue; rules over shell strings are approximate       |
| OS-level sandbox                | Enforced by the kernel regardless of what the model tries                                                    | Platform-specific; substantial work before any tool can run    |
| Ask now, sandbox later          | Both layers eventually                                                                                       | More total work                                                |

## Trade-off analysis

A prompt is only as good as the attention paid to it, and allow rules trade safety for convenience by design. Still, the policy seam is the durable part: hooks, non-interactive modes and a sandbox all attach to it later. Building the seam first with the simplest real policy teaches the structure without committing to platform-specific sandboxing.

The known weakness is the shell tool. Its input is an opaque command string, so a rule such as "allow commands starting with `git status`" can be defeated by chaining (`git status; rm -rf .`). Dedicated tools with typed arguments are much easier to gate than shell strings, which is one reason to prefer them for common actions.

## Consequences

- The agent loop gains an explicit suspended state while waiting for a decision.
- Every tool must declare whether it is read-only; getting that flag wrong is a security bug, so it is part of tool review.
- The UI needs a prompt flow before any writing tool ships; Milestone 6 tools that write or execute stay behind a hard-coded "ask" until Milestone 7 lands the rule engine. _Milestone 6 builds that ask ([ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), 2026-11-14): Allow once or Deny, in the page, and a run with no page denies. Built in core in Milestone 6's increment 3: a call is checked before anyone is asked about it, and an answer names the wait it answers._
- The permission layer is a mitigation, not a boundary. Commands the user approves still run with the user's full privileges.

## Revisit when

- Designing rule matching in Milestone 7, especially for shell commands.
- Prompt fatigue leads to blanket allow rules; that is the signal to add a sandbox (bubblewrap on Linux) so broad approval is survivable.
- Hooks (Milestone 14) arrive, since they are a second source of allow and deny decisions.
