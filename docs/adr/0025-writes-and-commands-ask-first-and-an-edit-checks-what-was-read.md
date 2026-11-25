# ADR-0025: Writes and commands ask first, and an edit checks what was read

**Status:** Accepted
**Date:** 2026-11-14
**Deciders:** Project owner

## Context

Milestone 6, the core toolset, follows C3. Its tools read and change files and run shell commands. The roadmap gives it three concepts: edit staleness, shell control and parallel reads. The owner opened its design discussion on 2026-11-14 with "Let's start the Milestone 6 design discussion", right after closing C3.

What the code and the documents held when the discussion began:

- **Nothing that writes or runs can be run.** `runToolCall` (`src/core/tool.ts`) refuses every tool that is not read-only, with "this harness cannot ask the user yet". [ADR-0004](0004-permission-model.md) says a write or a command asks the user until Milestone 7 brings saved rules, and that "the UI needs a prompt flow before any writing tool ships".
- **Two questions were left to this milestone.** [ADR-0024](0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md) left a pause inside a turn, so that a large result can be cut before the model first reads it, and throwing a tool off the desk. [ADR-0023](0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md) left reads that run at the same time (decision 13) and placed the review of the local server before this milestone (decision 17). [ADR-0009](0009-local-protocol-and-its-security-boundary.md) asks for that review "before" tools can cause shell commands to run, "including whether approval settings may ever be changed through it".
- **The program's environment holds its secrets.** Bun loads `.env` into it, or `--env-file` does, so `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `TRANSPARENTTY_SERVER_TOKEN` are there. A child process inherits them by default. With the token, a command could send the server commands of its own.
- **A read tool could read `.env`.** The key would then go to the provider, into the log, and from the log to every client.
- **The disk is shared.** A split starts a new conversation over the same files, so one conversation can change a file that another has read.
- **The terminal reads nothing.** It only prints. A client of the local protocol, the page among them, is the only way to answer anything.
- **Tools come first in every request.** A thinking block is tied to the tools as a set, so changing the set in the middle of a conversation costs every reasoning block, and the whole prompt cache.
- **A slow client has no limit.** `handler.ts` queues every event for a client whether it reads or not. File contents and command output will make events large.

## Decision

Decided by the owner:

1. **A tool that changes a file or runs a command asks first, in the page.** Before each such call the loop waits. The page shows the call with Allow once and Deny. A denial goes back to the model as an error result. A run from the command line, with no page, denies every ask, as ADR-0004 says for a run with no one to ask. There are no saved rules and no "always allow": those are Milestone 7's. _The wait and the answer are built in increment 3 as `permission_asked` and `permission_answered`, with the commands `allow` and `deny`. By the owner's choice a denial may carry the user's words, which the model reads quoted after "The user did not allow this to run." The page's buttons came in increment 6: on the call's card, beside a field for the words, with the preview's diff above them, and "Waiting for you" in the bar while any call waits. On 2026-11-20, by the owner's choice, they moved off the card into a box above the prompt box, as ADR-0038's questions are answered, after a `write_file` ask in the owner's window ended below the part of the transcript that could be scrolled to. The box holds the summary, the diff held to about a dozen lines, and the same answers; the card says "Answer above the prompt box." On 2026-11-25 the box took the prompt box's place, with Stop in it (ADR-0038's note of that day)._
2. **There is no pause to cut results before the model reads them. Results are capped instead.** A read gives at most a set number of lines, and a command's output is cut at about 30,000 characters, keeping its start and its end. Every cut result says what was cut. _In increment 2 the owner chose 30,000 characters for a read too, kept as a setting, `TRANSPARENTTY_RESULT_CHARS`, to be tuned in use. A read gives at most 2,000 lines._ A result is trimmed between turns, as C3 built. The owner chose this against the alternatives of a switch and a pause for large results only, which matches what they said in C3: "I don't think we should have any waits." The cost is that a large result is read once by the model before it can be cut.
3. **Throwing a tool off the desk is not in Milestone 6.** It is revisited with named scopes, where each scope has its own set of tools, or with MCP, where lists of tools grow large. Every request offers every tool until then.
4. **An edit names the exact text to replace, and the file must be unchanged since the model last saw it in this conversation.** The text must appear exactly once. "Last saw" means the most recent read, or the most recent write by the harness, in this conversation, and it is recorded in the log as a hash of the file. An edit or a write is refused when the file was never read in this conversation, when its hash now differs (the user's editor, another conversation or a command changed it), or when the text appears no times or more than once. The model is told why and can read the file again. A new file can be written without a read. _Built in increment 4a. By the owner's choice, `edit_file` also takes `replace_all`, which replaces every place the text appears. The record is keyed by the path every link leads to, so one file has one name, and a split starts with no record. In 4b, also by the owner's choice, the change is worked out before the ask, so an edit that would fail fails without asking. Built as a `preview` of the tool's own beside its `run`, so a preview cannot write by a tool forgetting a flag, and recorded on `permission_asked`; the run checks again after Allow._

Shown in the discussion and not objected to:

5. **The review of the local server is Milestone 6's first increment**, done before any tool that reads a file or runs a command is wired in. The review covers:
   - the environment and `.env`, as above;
   - a slow client's queue;
   - the socket half's missing test;
   - whether a decision sent through the server is allowed.

   This milestone sends one decision per call and never a setting. _Done on 2026-11-14 ([the review](../research/2026-11-14-local-server-review.md)). It fixed a slow client's queue, tested the listener over loopback, and made the terminal write out control characters. It adds two rules by the owner's choice. Every exact value of the program's own keys and token is masked in a tool's result before it is recorded, and the result's event says how many were masked (increments 2, 4 and 5). A decision names the wait it answers by event id, and is refused once that wait is closed (increment 3, mine)._
6. **Six tools.** `read_file`, `list_files` and `search` only read, and run without asking. `edit_file`, `write_file` and `run_command` ask first. The clock and the timer stay. Listing and searching are tools of their own, not shell commands, so they never need to ask, which is ADR-0004's point that typed tools are easier to gate than shell text.
7. **Tools reach only the folder the program was started in.** Paths are resolved, links included, and anything outside is refused. The folder is recorded as an event when the run starts. A fixed deny list applies to every tool: nothing reads or writes `.env` or `.env.*`, except `.env.example`, and nothing writes under `.git/`. Rules that change the list are Milestone 7's.
8. **A command is a fresh `bash -c` per call.**
   - **Where and how:** it runs in the folder, with nothing on stdin.
   - **Environment:** the user's, minus the program's own variables (`ANTHROPIC_*`, `OPENAI_*`, `TRANSPARENTTY_*`).
   - **Time limit:** two minutes unless the model asks for more, ten at most. A stop or the limit ends the whole process group.
   - **Output:** each piece is an event as it arrives, so the page can show it live. The result carries the exit code and is capped by decision 2.

   _Built in increment 5. By the owner's choice the default limit is a setting, `TRANSPARENTTY_COMMAND_SECONDS`, with the 10-minute ceiling fixed, and a non-zero exit marks the result failed. When the shell ends, what it left running in its group is ended too, so nothing outlives its call. Live output is held to whole lines before it is masked and recorded, so a secret is never cut in two; the names left out of a command's environment are recorded at start._
9. **Reads run side by side.** Read-only calls that stand together in one reply run at the same time. A call that asks runs alone, in the reply's order. Results go back in the reply's order whatever order the runs end in. This answers ADR-0023's decision 13. _Built in increment 2b: the history places each result at its call's position. A search is ended after `TRANSPARENTTY_SEARCH_SECONDS`, 10 by default, a setting by the owner's choice, and says how many lines took too long to match: Bun's engine gives up on one such line after about 250 ms and reports no match._
10. **Every write records its diff in the log.** Undo is not in this milestone. When it comes, it reads those events.
11. **Walking and searching are hand-written with `node:fs`**, with no ripgrep. They skip `.git` and `node_modules`. `.gitignore` is not read yet.
12. **The increments, in this order:**
    1. the review;
    2. the read tools with the folder, the deny list and reads side by side;
    3. the ask in core;
    4. `edit_file` and `write_file` with the check;
    5. `run_command`;
    6. the page;
    7. a live run on both providers, approved first.

    They are listed in `architecture.md`.

Mine, and not discussed beyond a sketch:

13. **The names of events and commands, and the shape of what they carry**, are settled in each increment's brief. A decision is an event of its own, and so is the wait for it, so the log shows who allowed what and when.
14. **The hash is SHA-256 of the file's bytes,** from `node:crypto`.
15. **A wait for a decision has no time limit.** A stop ends it, and the call is then not run, as a stopped call is today. While a conversation waits it is answering, so an edit of its items is refused as `busy` (ADR-0024).
16. **Text files only.** A file that is not valid UTF-8 is refused by the read tools and by `edit_file`.

## Options considered

How writes and commands are handled before Milestone 7's rules:

| Option                 | For                                                             | Against                                                                 |
| ---------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Ask, in the page**   | The milestone's concepts can be used; the ask ADR-0004 asks for | The loop gains a waiting state; the page is the only place to answer    |
| Reads only for now     | Smallest milestone; nothing on the machine changes              | The edit check and command control cannot be tried until Milestone 7    |
| Ask, page and terminal | An answer without opening the page                              | The terminal starts reading the keyboard; two answerers to keep in step |

A pause to cut results before the model reads them:

| Option                     | For                                                                 | Against                                                         |
| -------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------- |
| **No pause; caps instead** | No waits but the ask; every result bounded and says what was cut    | A large result is read once before it can be cut                |
| A switch, off by default   | A result can be cut before it is first sent; uses the ask's waiting | A second kind of wait, and a switch to remember                 |
| Only for large results     | No switch; small results flow as now                                | A size limit to choose; the loop stops at moments hard to guess |

Throwing a tool off the desk:

| Option                   | For                                                         | Against                                                        |
| ------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------- |
| **Not in Milestone 6**   | Decided where a tool set has a home: named scopes, or MCP   | Every request offers every tool until then                     |
| Chosen per conversation  | Fixed from a conversation's start, so nothing is lost later | A split with a different set loses the reasoning it takes over |
| Thrown away like an item | The desk's control covers its last pile                     | Costs every reasoning block and the cache, for little          |

How an edit checks what the model saw:

| Option                   | For                                                                                  | Against                                                             |
| ------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **Unchanged since read** | Catches a change by the user, another conversation or a command; covers whole writes | A record of reads per conversation, kept in the log                 |
| Exact text only          | Simplest; no record                                                                  | A whole-file write overwrites what the model never saw              |
| Line numbers             | Short inputs                                                                         | Any shift in the file breaks it, so it needs the hash check as well |

## Trade-off analysis

The owner chose the recommended option in all four questions. The ask is the largest piece: the loop gains its first wait on the user, which ADR-0004 foresaw ("the agent loop gains an explicit suspended state"), and the page becomes the place where a command is allowed. Doing it now, rather than with Milestone 7's rules, means the rules later attach to a wait that already exists and is already in the log.

Caps in place of a pause keep the ask the only wait, at the price of one request that reads a large result in full. The caps make that price bounded.

The edit check costs a record of reads per conversation. It buys a check that holds across the three ways a file changes behind the model's back, and the shared disk makes the third, another conversation, real.

## Consequences

- The loop can wait for a decision. A wait, a decision and a denial are events, and a stop ends a wait.
- Tools reach one folder, and the run records which. `.env` is out of every tool's reach, though a command the user allows can still read it: the ask is the guard there, a mitigation and not a boundary (ADR-0004).
- A command never sees the program's keys or token in its environment.
- The log grows: command output arrives as events, and every write records a diff. The review of the server bounds what a slow client is sent.
- ADR-0004's consequence, the hard-coded ask before Milestone 7, is built here. ADR-0023's decisions 13 and 17 are answered. ADR-0024's two questions for this milestone are answered.
- **Tried live on 2026-11-14 on both providers** ([the record](../research/2026-11-14-tools-live-run.md)): every tool and the ask worked; both models followed a denial's words and used the booleans in the schemas; both had an edit refused before the ask after a hand edit, then read again. Nothing needed changing.
- **Not covered:** saved rules and "always allow" (Milestone 7); undo; a sandbox; a tool that starts a worker (the orchestration direction); `.gitignore`; binary files; a shell that remembers `cd` or variables between calls; throwing a tool off the desk; a pause before results are sent.

## Revisit when

- Milestone 7 designs rules: a rule attaches to the wait built here, and the deny list becomes rules. _Answered by [ADR-0026](0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md) on 2026-11-14: rules attach to the wait, and the built-in list stays beneath every rule rather than becoming rules._
- A capped result turns out to be cut where it matters, or the first full read of a large result costs too much in use: the pause to cut results.
- Named scopes or MCP arrive: throwing a tool off the desk, or a set of tools per scope.
- Asking for every command tires the user: a sandbox, as ADR-0004 says.
