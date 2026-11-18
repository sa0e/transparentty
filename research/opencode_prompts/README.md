# opencode's prompts

Every text opencode sends to a model that is written into its own source, taken from opencode's `dev` branch at commit `fc30827099` on 2026-11-18. opencode is under the MIT license; its license is in [`LICENSE`](LICENSE).

## How it was taken

- **Prompt files** (`.txt`, and the two built-in skills' `.md`) are copied byte for byte, checked with `cmp`.
- **Prompts written inside TypeScript** are their exact text, read with TypeScript's parser. Nothing was run. Where part of a text is only known at run time, it shows as `${…}` with the source expression. Where a line is added only under a condition, the default case is shown (for example, Code Mode off).
- **Texts assembled at run time** are `.md` files that copy the exact source lines building them, under a short note.
- Each file names where it came from. Paths are under opencode's `packages/`.

## What a Claude model is sent, in order

For the default agent, Build:

1. **System prompt, first part:** [`system/base.txt`](system/base.txt), with its `${OPENCODE_TOOL_GUIDANCE}` replaced by the lines in [`system/tool-guidance.md`](system/tool-guidance.md), then [`system/model/anthropic.txt`](system/model/anthropic.txt) appended. Other model families get other files: see [`system/model-prompt-choice.md`](system/model-prompt-choice.md).
2. **System prompt, second part:** the list of skills, every `AGENTS.md` ([`system/project-instructions.md`](system/project-instructions.md)), then the date and environment ([`system/environment.md`](system/environment.md)). MCP guidance and the Code Mode catalog come first when present.
3. **The tools:** [`tools/`](tools/), one file per source file.
4. **The conversation,** with the texts opencode adds of its own: [`injected/`](injected/).

**Sizes, beside transparentty's:** our stock `system-prompt.md` is 682 characters. opencode's first part for Claude is about 1,770: the base is 731 characters, the tool guidance 740 more when shell, write and edit are all offered, and the Claude addition 300. Some families get far more in place of the base: GPT 2,572, GPT Astra 3,825, Trinity 7,684, Meta 7,853, Kimi 8,701.

## The files

### `system/`

| File | What it is | When it is sent |
| --- | --- | --- |
| `base.txt` | The base system prompt | Every request of an agent with no prompt of its own |
| `tool-guidance.md` | The lines put into `base.txt` for shell, write and edit | With `base.txt` and every model prompt |
| `model/anthropic.txt` | A note on code comments | Appended when the model id contains `claude` |
| `model/gpt.txt` | A full prompt | In place of the base when the id contains `gpt` |
| `model/gpt-astra.txt` | A full prompt | In place of the base when the id contains `gpt` and `astra` |
| `model/kimi.txt` | A full prompt | In place of the base when the id contains `kimi` |
| `model/meta.txt` | A full prompt; `{{MODEL_NAME}}` is filled in | In place of the base when the id contains `muse` |
| `model/trinity.txt` | A full prompt | In place of the base when the id contains `trinity` |
| `model-prompt-choice.md` | The rules above, as source | |
| `environment.md` | The date and the `<env>` block, and the order of the second part | Every request; a change mid-session is sent as an update |
| `project-instructions.md` | How `AGENTS.md` files are sent, and their diffs when they change | Every request; a nested one after a file beside it is read |

### `agents/`

| File | What it is |
| --- | --- |
| `agents.md` | The built-in agents (Build, General, Explore, Compaction, Title, Summary, Plan): names, descriptions, modes and permission rules |
| `explore.txt` | The Explore subagent's own system prompt, in place of the base |
| `title.txt` | The system prompt of the agent that names sessions |
| `title-input-first-message.txt`, `title-input-conversation.txt` | The message that agent is given |
| `summary.txt` | The system prompt of the agent that summarizes a session like a pull request description |

Compaction has no system prompt of its own. Its instruction (below) is appended as a user message to a request prepared from the session's own context (`summarize` in `core/src/session/compaction.ts`).

### `compaction/`

| File | What it is |
| --- | --- |
| `prompt-first.txt` | The whole instruction sent after the conversation, the first time a session is compacted |
| `prompt-update.txt` | The same when a checkpoint already exists (the branch for checkpoints in an older format is left out) |
| `summary-template.txt`, `summary-rules.txt` | The parts both of those include |
| `nudge.txt` | Sent once if the reply did not fill in the template |
| `how-it-is-sent.md` | How the instruction is built, the note on exchanges left out, and the `<conversation-checkpoint>` wrapper the summary later travels in |

### `injected/`

| File | When it is added to the conversation |
| --- | --- |
| `max-steps.txt` | On an agent's last allowed step, as an assistant message, with tools switched off |
| `output-limit.txt` | After a reply hits its output limit, as a user message, up to three times |
| `server-restart.txt` | When a turn is resumed after the server restarted |
| `plan-enter.txt`, `plan-leave.txt` | When the user switches to or from the Plan agent |
| `plan-mode.md` | When those two are sent and put back, and the error a blocked edit gets |
| `fork-notice.txt` | At the start of a forked session |
| `subagent.md` | Starting a subagent, its first message, the list of subagents in the tool's description, and its report to the parent |
| `system-update.md` | The wrapper for mid-session instruction updates, where a provider has no mid-conversation system role |
| `attachments.md` | How a file or folder the user attaches is sent |

### `goal/`

| File | What it is |
| --- | --- |
| `kickoff.txt` | Sent when the user starts `/goal` |
| `judge.txt` | The prompt of the model that judges whether the goal is met |
| `continuation.txt` | Sent to send the model back to work |
| `reminder.txt` | Added near the end of each request while a goal is active |
| `how-goal-uses-them.md` | How the placeholders are filled |

### `commands/`

| File | What it is |
| --- | --- |
| `initialize.txt` | `/init`, the guided `AGENTS.md` setup |
| `review.txt` | `/review`, a review of changes |
| `automation.txt` | Sent by the automation tool, with `$ARGUMENTS` filled in |
| `commands.md` | How `/init` and `/review` are registered |

### `skills/`

`opencode.md` and `report.md` are the two built-in skills. Only a skill's name and description are in the system prompt; the skill tool loads its text when the model asks for it.

### `tools/`

33 tools across 20 files. The heading of each file names its tools; each lists the tool's description, then the description of every schema field, grouped by the schema it belongs to (`Input` is what the model fills in).

| File | Tools |
| --- | --- |
| `artifact.md` | `artifact_create`, `artifact_read`, `artifact_update`, `artifact_delete` |
| `automation.md` | `automation_create`, `automation_list`, `automation_pause`, `automation_resume`, `automation_delete`, `automation` |
| `edit.md`, `write.md`, `patch.md` | `edit`, `write`, `patch` (its Lark grammar for models that take free-form input is `patch-grammar.txt`) |
| `read.md`, `glob.md`, `grep.md` | `read`, `glob`, `grep` |
| `shell.md` | `shell` (its description is built by a function, copied in full) |
| `question.md`, `todo.md`, `skill.md`, `subagent.md` | `question`, `todowrite`, `skill`, `subagent` |
| `webfetch.md`, `websearch.md` | `webfetch`, `websearch` |
| `image-generate.md` | `experimental_image_generate` |
| `mcp-events.md`, `mcp-resource.md` | `list_mcp_events`, `list_mcp_resources`, `read_mcp_resource` |
| `opencode.md` | `session_rename`, `session_move`, `worktree_create`, `worktree_list`, `worktree_remove`, `models` |
| `errors.md` | What the model reads when its input does not fit, the tool does not exist, or tools are switched off |

## Not included

- The Figma plugin's skills under `packages/plugins/figma`: a third-party plugin with its own notice.
- Texts that come from outside opencode's source: MCP servers' prompts and tools, the user's and the project's own agents, commands and skills, and `AGENTS.md` files.
- Code Mode's texts (`packages/codemode`), which is off by default.
- The one-line description of the `opencode` tool group (`core/src/tool/plugin/opencode.ts:115`).
- The Claude Agent SDK provider's handling of prompts (`core/src/plugin/provider/claude-agent/`).
- Most error texts the tools return. `tools/errors.md` has the three the loop itself writes.

## Refreshing

The script that took these is not in the repository. opencode moves often, so check the commit above before relying on a detail.
