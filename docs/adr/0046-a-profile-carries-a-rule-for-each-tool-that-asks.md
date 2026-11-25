# ADR-0046: A profile carries a rule for each tool that asks

**Status:** Accepted
**Date:** 2026-11-20
**Deciders:** Project owner

## Context

On 2026-11-20 the owner asked for a Rules section in the Profiles panel: a list of the tools that ask first, each with a drop-down such as "Always allow", so that an agent running with that profile never asks about that tool.

What the code and the documents held when it was asked:

- **Rules exist, for the whole run.** [ADR-0026](0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md): a rule matches a tool and its main argument, and a rule may name a tool alone, which matches every call of it. Rules come from the project's `.transparentty/rules.json` and from Always allow on an ask, and "a rule holds for every conversation of the run" (decision 10). Deny rules are checked first; the built-in list (`.env`, `.git`, `.transparentty`) lies beneath every rule.
- **Nothing lasting changes through the server.** ADR-0026's decision 2 kept Always allow to the run, so that a stolen token cannot plant a rule for later runs. The local server review of 2026-11-14 had found that, while a run lasts, the token is as strong as the user's shell anyway: it can send a prompt and allow the command that prompt leads to.
- **The page already writes profiles.** [ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decisions 13 and 14: a profile is a small JSON file, checked strictly; the page writes the user's own, through `save_agent`; the project's are listed and edited as files. An agent records the definition it started with as `agent_set`.
- **The model can choose a profile.** [ADR-0039](0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md): `delegate` takes an optional profile, named from the list in its description.
- **Three tools ask:** `edit_file`, `write_file` and `run_command`. `remember` writes only its agent's memory and does not ask.

## Decision

Decided by the owner, each the recommended option:

1. **A profile's rules are set from the page.** The Profiles panel's Rules section saves them into the profile file, as its description and model are saved. This reverses ADR-0026's decision 2 for profiles only: a lasting rule can now come through the server, into the user's own profiles and nowhere else. What it adds to a stolen token is persistence: the rule outlasts the run, until the user next starts that profile.
2. **A profile's allow rules hold only for an agent the user starts.** A subagent that the model starts with the profile, through `delegate`, keeps the profile's deny rules and asks the user as any call does, so the model cannot choose its way out of an ask. _2026-11-25, at the owner's request ("subagent should inherit permissions of agent profile"), the recommended option: a subagent also works under its boss's profile rules, allow and deny, as `agentRules` in `src/core/rules.ts` gives them; the profile its boss names for it still adds only its deny rules. A subagent may then do without asking what its boss may, never more: "never more than its boss" below, with the named profile's denials on top. A rule both give is kept once, under the boss's id (`coder:write_file`), and counted on that row in the Rules panel. A split of a subagent has no boss, and takes its own profile in full, as before. The words of `delegate`'s description changed with it, so a session resumed after this drops its earlier reasoning once as written under other tools._
3. **Each tool that asks offers three choices:** Ask each time, the default and what a profile without rules does; Always allow; Always deny. A denial goes back to the model as a rule's denial does, naming the rule.
4. **A rule covers the whole tool.** Always allow `write_file` allows it anywhere in the folder; the built-in list stays beneath it and the project's deny rules still win. A path or a command's words, as the rules file allows, can come later.

Mine, and not discussed beyond a sketch:

5. **The file:** `"rules": {"write_file": "allow", "run_command": "deny"}`, a tool that asks mapped to `allow` or `deny`; a tool left out asks. Checked as strictly as the rest of the profile: a tool that does not ask, or a word other than the two, is refused with every problem at once.
6. **What is recorded:** the rules stand in the definition `agent_set` records, so the log says which rules an agent started with; a decision by one is a `permission_answered` with `by: "rule"` and an id that names the profile and the tool, such as `coder:write_file`.
7. **How a call is decided:** for an agent, its profile's rules join the file's and the run's. Deny rules are checked first, whatever their source; then the file's allow rules, the profile's, and the run's, the first that matches naming itself.
8. **Where they show:** a project's profile shows its rules read-only, as its other fields; the Rules panel lists a running agent's profile rules with their source, as it lists the file's and the run's; the card's tag names the rule that decided a call.
9. **The increments:**
   1. a profile's rules in the harness: the field, its check, `agent_set`, and the turn deciding each agent's calls by them, subagents keeping only deny rules; tried with a hand-written profile file;
   2. the page: the Rules section with its drop-downs, `save_agent` carrying the rules, and the Rules panel listing them.

   They are listed in `architecture.md`.

## Options considered

Where a profile's rules are set:

| Option            | For                                                   | Against                                                         |
| ----------------- | ----------------------------------------------------- | --------------------------------------------------------------- |
| **From the page** | The window is where the owner works; one place to set | A lasting rule comes through the server (ADR-0026, decision 2)  |
| Only in the file  | Nothing lasting changes through the server            | The page shows what it cannot change; every rule is a file edit |

A subagent started with such a profile:

| Option                    | For                                                       | Against                                                      |
| ------------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| **Only agents you start** | The model cannot pick a profile to escape an ask          | A worker you meant to write freely asks you through its boss |
| Never more than its boss  | A boss that may write can hand that on, and gains nothing | Two sets of rules to read to know what a subagent may do     |
| Subagents too             | Simplest                                                  | The model can choose the profile that never asks             |

The choices per tool:

| Option               | For                                                | Against                               |
| -------------------- | -------------------------------------------------- | ------------------------------------- |
| **Ask, allow, deny** | A profile that can never write, such as a reviewer | One more choice to read               |
| Ask, always allow    | Exactly what was asked                             | Denying stays with the project's file |

How wide a rule is:

| Option                 | For                                      | Against                                                  |
| ---------------------- | ---------------------------------------- | -------------------------------------------------------- |
| **The whole tool**     | One drop-down per tool, read at a glance | "Allow run_command" allows any command                   |
| A tool and a narrowing | Smaller rules, as the file allows        | A field beside each drop-down, more to fill in and check |

## Trade-off analysis

ADR-0026 kept the page from making anything lasting, and the owner now wants a profile to remember its permissions. The cost is persistence of what a token can do: a token already acts as the user's shell while a run lasts, and a profile rule lets what it planted outlast the run, in the user's own profiles only. Holding allow rules to agents the user starts keeps the model from choosing its way out of an ask, at the price of a delegated worker asking about what its profile would allow. A rule as wide as its tool is the easy one to read, and the dangerous one for `run_command`; the built-in list and the project's deny rules still lie beneath it.

## Consequences

- An agent started with a profile that allows a tool never waits on that tool; each such call still records its ask and the rule that answered it, so the log, the page and the terminal show it.
- A profile file gains a field, and an older profile without it asks as before.
- ADR-0026's decisions 2 and 10 and ADR-0030's decision 13 carry notes.
- **Not covered:** a path or command narrowing in a profile's rule; rules for a subagent that its boss hands on (_covered since 2026-11-25, see decision 2_); rules of the user's own for every project.

## Revisit when

- "Always allow `run_command`" proves too wide: a command's first words beside the drop-down, as the rules file allows.
- A delegated worker that asks about what its profile allows tires the user: "never more than its boss".
