# ADR-0026: Rules decide a call by its tool and main argument, and name themselves

**Status:** Accepted
**Date:** 2026-11-14
**Deciders:** Project owner

## Context

Milestone 7, permissions, follows Milestone 6. The owner opened its design discussion on 2026-11-14 with "Let's start the Milestone 7 design discussion", right after closing Milestone 6.

What the code and the documents held when the discussion began:

- **The shape was decided in 2026-11.** [ADR-0004](0004-permission-model.md) set it: a policy between the loop and the tools that answers deny, allow or ask; deny rules win over allow rules; "always allow" is saved in a project settings file; a run with no one to ask denies. It left the rule syntax to this milestone.
- **The wait the rules attach to exists.** [ADR-0025](0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), built in Milestone 6: a call is checked, then previewed, then waits for `allow` or `deny`, recorded as `permission_asked` and `permission_answered`. It says the fixed deny list becomes rules in Milestone 7.
- **The server review of 2026-11-14** noted that a rule added through the local server is as strong as the token, and left that question here ([`research/2026-11-14-local-server-review.md`](../research/2026-11-14-local-server-review.md)).
- **`architecture.md`'s design rule:** "Permission rules are deterministic and each has an id." The landscape check of 2026-11-11 found products that name the kind of source behind a decision, never the rule, and none that tries a rule against past decisions.
- **A shell command is an opaque string.** An allow rule for `git status` would match `git status; rm -rf .` (ADR-0004).
- **A rules file in the project is a file the tools can reach,** so `write_file` could write it unless it is protected.

## Decision

Decided by the owner:

1. **A rule matches a tool and its main argument.** A file tool is matched by a glob over its path (`src/**`), `run_command` by its first words (`bun test`), and any tool can be named alone. The rule says `allow` or `deny`, and has an id the user chooses. _Built in increment 1 (`src/core/rules.ts`, 2026-11-15). By the owner's choice `tool` is optional: a path rule without one covers every file tool, and a command rule covers `run_command`. A rule's path matches a path or any folder the path lies in, as `.gitignore` does, so `secrets` covers `secrets/key` (mine). The tool works out its main argument (`Tool.target`), so core knows no tool's fields; `list_files` and `search` give the folder they start in._
2. **"Always allow" on an ask makes a rule for this run only.** It is made from the ask (its tool and main argument), answers the ask, and lasts until the program stops. To keep it, the user copies it into the rules file, whose text the page shows. Nothing lasting changes through the server, so a stolen token cannot plant a rule for later runs. _Built in increment 3 (2026-11-15), as the `always_allow` command. What the rule takes from the ask, by the owner's choices: for a file, its folder (`src/core/a.ts` gives `src/core/**`), against my recommendation of the exact file; for a command, the words the user names, which must begin it, since a rule made from a whole command would also allow it with more arguments (`rm -rf build` would allow `rm -rf build /`). A file at the top of the folder gets a rule for itself alone, since its folder is the whole project (mine). An ask already open stays open when a rule that covers it is made (the owner's choice). A rule that cannot be made, for a command that chains or a path that holds `*`, `?` or `{`, is refused with the ask left open._ _On 2026-11-20 the owner reversed this for profiles ([ADR-0046](0046-a-profile-carries-a-rule-for-each-tool-that-asks.md)): a profile of the user's own carries a rule per tool that asks, saved from the page, so a lasting rule can come through the server into those files._
3. **An allow rule for `run_command` matches one simple command only:** its first words must be the rule's, and the command may hold no `;`, `&&`, `||`, `|`, backtick, `$(` or redirection. Anything else is asked about. Deny rules match on the first words alone, wherever such a command stands, so a chain cannot hide a denied command. _Built in increment 1. A single `&` and a line break also make a command more than one (mine, beyond the list above): `bun test & rm -rf .` runs two. Quotes are not read, so `bun test "a;b"` counts as a chain and is asked about. By the owner's choice a deny rule sees the command as written, cut at those operators and at parentheses and braces: `env rm`, `bash -c "rm …"` and `\rm` do not begin with `rm`, and go on to the allow rules and the user. A deny rule for a command guards against habits; the ask is the wall._
4. **Trying a rule against past decisions waits for sessions, Milestone 8.** The owner chose this against my recommendation, which was to try a rule against the asks of the run in memory now. _Built in core and on the protocol in Milestone 8 increment 4 (ADR-0027, decisions 4 and 13): `POST /rules/try`. The Rules panel's Try is increment 5._ _The Rules panel's Try was built in increment 5 the same day._

Shown in the discussion and not objected to:

5. **Every decision names what made it.** A rule's decision is a `permission_answered` with `by: "rule"` and the rule's id, recorded right after its `permission_asked`, so the log, the page and the terminal show it as they show a user's answer. A deny rule's `reason`, when it has one, is what the model reads: "Denied by rule no-lockfile: The lockfile changes only through bun install." _Built in increment 1. An allow rule's ask carries the call's preview, so the log shows what the rule let through; a deny rule's carries none, since it decides first. The denial's `tool_run_skipped` names the rule too. The terminal's line for an ask now says the call "needs a decision", true whoever makes it, where it said it waits for a client._
6. **The rules file is `.transparentty/rules.json` in the folder,** as ADR-0004 decided. It is read when the program starts and listed by id on a start event; a file that cannot be read or does not fit refuses the start, with the reason; editing it takes a restart. Rules of the user's own, apart from any project, wait for named scopes (Milestone 9). _Built in increment 2 (`src/config/rules-file.ts`, 2026-11-15), each answer the owner's and the recommended one: the file is an object, `{"rules": [ … ]}`, so later fields can stand beside the list; no file is no rules; the start event, `rules_available {file, found, rules}`, records every rule whole, not only its id; the terminal prints one line naming the rules in force; and the check is strict. Refused, with every problem at once: a field a rule does not have, a tool the run does not offer, a path on a tool matched by its command or the reverse (each tool declares which, `Tool.argument`), a path or command on a tool with neither, a reason on an allow rule, an empty or repeated id, a rule that names nothing or both a path and a command, and a bad glob. A rule that matches nothing looks like a protection it is not, and a misspelled field can leave an allow rule wider than it reads._
7. **The built-in list stays beneath every rule:** nothing reads or writes `.env`, nothing writes under `.git`, and now nothing writes under `.transparentty`. No rule can lift it. _Built in increment 2: `.transparentty` anywhere in a path, through links too, as for `.git`. Reading it is allowed. A command the user allows can still write the file; what it writes takes effect at the next start._
8. **Deny rules are checked before allow rules,** and the first that matches decides. Deny rules apply to the read tools too, so a path can be kept from being read; an allow rule there changes nothing, since reads never ask. _Built in increment 1. A deny rule is checked before the preview, so a denied file is not read to make a diff, and allow rules after it. By the owner's choice `list_files` and `search` leave out what a deny rule covers, and each result says how many paths or files each rule left out, so a search from the top of the folder cannot read past a deny rule. A rule that names no tool, path or command, or both a path and a command, matches nothing; the rules file refuses both._
9. **A file rule matches the path every link leads to,** relative to the folder, so a link cannot dodge a deny rule.
10. **A rule holds for every conversation of the run.** _Except a profile's rules, since 2026-11-20 ([ADR-0046](0046-a-profile-carries-a-rule-for-each-tool-that-asks.md)): they hold for the agents started with that profile, and their allow rules only for an agent the user started._
11. **The increments, in this order:**
    1. rules in core;
    2. the rules file;
    3. "Always allow" for the run;
    4. the page, briefed with mockups first.

    No live run: no provider sees anything new. They are listed in `architecture.md`.

    _All four built on 2026-11-15. Increment 4, the page, each answer the owner's and the recommended one: a Rules panel of its own beside Tools, listing every rule with its source and how many calls it decided; a tag under a call's head naming the rule that decided it, or the rule an Always allow made; Always allow beside Allow once and Deny, with a field for a command's words that holds the whole command to begin with, so widening it is the user's own edit; and the rules file with this run's rules added, to copy whole. `tools_available` records what each tool is matched by, for the page. Copy was not verified: the built-in browser refuses clipboard writes._

Mine, and not discussed beyond a sketch:

12. **Names:** the rule's fields are `id`, `effect`, `tool`, and `path` or `command`, and `reason` for a deny rule. The start event and the commands are named in each increment's brief.
13. **A rule made by "Always allow" has an id of its own,** such as `run-1`, and is recorded as an event when it is made, so the log says when each run rule began. _Built in increment 3: the first `run-N` that no rule of the file or the run has, checked by the same `problemsOf` as the file's rules. The answer is a `permission_answered` with `always: true`, and `rule_added {rule}` follows under it. The file's rules are offered before the run's._

## Options considered

What a rule matches:

| Option                         | For                                           | Against                                                      |
| ------------------------------ | --------------------------------------------- | ------------------------------------------------------------ |
| **Tool and its main argument** | Small enough to be safe, readable at a glance | A rule cannot look at a second field                         |
| The tool's name only           | Simplest                                      | "Allow edit_file" allows edits anywhere, `.github/` included |
| Any input field                | The most general                              | The hardest to read and to get right                         |

"Always allow" from the page:

| Option                  | For                                                                       | Against                                              |
| ----------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------- |
| **For this run only**   | Nothing lasting changes through the server; a stolen token plants nothing | A rule worth keeping is copied into the file by hand |
| Saved to the rules file | The most convenient                                                       | Whoever holds a run's token can plant a lasting rule |
| Only in the file        | The page changes no rule at all                                           | Every rule means editing a file and restarting       |

Rules for `run_command`:

| Option                      | For                                               | Against                                                  |
| --------------------------- | ------------------------------------------------- | -------------------------------------------------------- |
| **One simple command only** | Chaining, substitution and redirection always ask | `bun test && bun run lint` asks, though both are allowed |
| Each part must match        | More is allowed without asking                    | More to parse, and more ways to get it wrong             |
| No allow rules for commands | Commands always ask                               | Every test run asks                                      |

Trying a rule:

| Option                            | For                                                                | Against                                  |
| --------------------------------- | ------------------------------------------------------------------ | ---------------------------------------- |
| Against this run, now             | The landscape check found it nowhere; the run's asks are in memory | One run's asks are few                   |
| **With sessions, in Milestone 8** | Tried once, against every saved run                                | Nothing to try a rule against until then |

## Trade-off analysis

The owner chose the recommended option in three of four questions, and in the fourth the smaller piece, as they have before when the extra is a second thing rather than the rest of the same thing. A rule the size of a tool and its main argument keeps the rules file readable and keeps the dangerous rule ("allow edit_file") from being the easy one. Keeping page-made rules to the run gives up the convenience of saving from the page, and buys a server through which nothing lasting changes, which is the line the review drew. Matching a shell command only when it is one simple command will ask more often than strictly needed, and errs on the side the review and ADR-0004 asked for.

## Consequences

- A call that would wait is first offered to the rules; most known commands and edits stop asking once their rules are written.
- Every decision in the log names its maker: the built-in list, a rule by its id, or the user.
- The project gains a file of its own, `.transparentty/rules.json`, which no tool may write.
- ADR-0004's rule syntax is settled. ADR-0025's "the deny list becomes rules" is answered differently: the built-in list stays, beneath every rule, and rules extend it.
- **Built and closed on 2026-11-15,** in four increments, and tried in the real program each time, the last by clicks in the page; there was no live run, since no provider sees anything new. A rule decides a call before it waits and names itself in the log, in the terminal and on the call's card; Always allow makes a rule for the run, and the Rules panel offers the file with it added. Copy in that panel was not verified in a normal browser.
- **Not covered:** saving a rule from the page; rules of the user's own across projects (Milestone 9); trying a rule against past decisions (Milestone 8); a sandbox; a model that asks to widen its own permissions; rules over a second input field. _Milestone 9 leaves rules of the user's own out; they can follow it, in the user's folder it makes ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decision 15)._

## Revisit when

- Sessions arrive (Milestone 8): trying a proposed rule against past runs. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15: in the Rules panel, against this folder's saved sessions, once every call records its main argument._
- Named scopes arrive (Milestone 9): rules of the user's own, and rules per scope. _Not in Milestone 9 (ADR-0030, decision 15)._
- Asking for chained commands tires the user: "each part must match".
- Asking at all tires the user: a sandbox (ADR-0004).
