# What to check

What each build leaves for you to try, kept up to date with every build (`CLAUDE.md`, working agreement). Tick a box once you have checked it. Tell me what you saw, above all anything that differs from **Expect**. When a build's checks are all done, its section goes, and what it taught us goes into the handoff notes.

## W1 build 1: Windows, natively (2026-11-25)

What it is: [ADR-0058](docs/adr/0058-transparentty-runs-on-windows-itself.md). Everything below was tested on Linux only, with Windows imitated in the tests.

Build 1 is on GitHub on the branch `claude/app-windows-setup-c04aec`, not on `main`; the clone below checks that branch out. Since 2026-11-27 the branch also holds what `main` had then (`4c37ce5`: the two sections after this one), so the window's checks below cover it too.

### Set up the PC

- [x] **Install Git for Windows** from https://git-scm.com/download/win, with the installer's defaults. It brings Git Bash, which `run_command` uses.
- [x] **Install Bun for Windows**, in PowerShell: `powershell -c "irm bun.sh/install.ps1 | iex"`. Then open a new PowerShell window.
- [x] **Clone and install**, in PowerShell:
  - `git clone -b claude/app-windows-setup-c04aec https://github.com/sa0e/transparentty.git`
  - `cd transparentty`
  - `bun install`
- [x] **Run the checks:** `bun run check`. Your first run, 2026-11-25: typecheck and lint were clean, and 8 of 2,379 tests failed. Each failure was in a test written for Linux alone, and they are fixed.
- [x] **Run the checks again**, once the fixes are on GitHub: `git pull`, then `bun run check`. Your second run: 2,331 passed, 53 skipped, and 1 failed. At the time limit, `taskkill /T` ended bash but not a `sleep 30 &` it had started. You chose Git Bash's own `kill`, and it is built.
- [x] **Run the checks a third time**, once the fix is on GitHub: `git pull`, then `bun run check`. Your third run, 2026-11-27: 2,334 passed and 56 skipped, none failed. Git Bash's own `kill` ends what `taskkill /T` missed.
- [ ] **Run the checks a fourth time**, once the merge of `main` is on GitHub: `git pull`, then `bun run check`.
  - Expect: 2,432 tests: 2,376 passed and 56 skipped, none failing. Before the icon's fix below, 2,430 and 2,374.
  - `main`'s new tests, 40 more in all, run on Windows for the first time: subagents that leave the lists, a session's title, prompts read from the program, a session drawn once. None of them needs a skip there.
  - Paste me the last lines, and any failure in full.

### The window

- [x] **Open it:** `bun run desktop`. Your try, 2026-12-08: it opened, and performance seemed fine. The taskbar showed Electron's icon, fixed below.
- [ ] **The taskbar's icon.** `git pull`, then `bun run desktop` again.
  - Expect: the taskbar and Alt+Tab show our icon, a dark rounded square with `tt` and a green bar, not Electron's.
  - Do not pin it to the taskbar yet. A pin would probably start Electron by itself; build 2's Start-menu shortcut is for that.
- [ ] **Set up a provider** in Settings (the gear at the rail's foot).
  - Expect: `%APPDATA%\transparentty\settings.json` exists afterwards.
  - Do not paste its contents: it holds your keys.
- [ ] **Open a session** in a scratch folder, and send a first prompt.
  - Expect: a folder appears under `%LOCALAPPDATA%\transparentty\sessions`.
- [ ] **Open the session's folder.** Click the folder's path in the Session panel.
  - Expect: Explorer opens at that folder.
- [ ] **Show the session's file.** Right-click the session's tab, then Show in file manager.
  - Expect: Explorer opens with the session's file selected.
  - If your user folder's name has a space in it, say whether it still selects the file. That case is a known risk.

### Deny rules

Set up the scratch folder first, then open a session in it:

- `secrets\key.txt`, holding any text.
- `.transparentty\rules.json`, holding:

  ```json
  { "rules": [{ "id": "no-secrets", "effect": "deny", "path": "secrets/**" }] }
  ```

- [ ] **Read the file.** Ask the model to read `secrets/key.txt`.
  - Expect: refused, naming the rule `no-secrets`.
- [ ] **The same file in other case.** Ask it to read `SECRETS/KEY.TXT`.
  - Expect: refused too.
  - This is the check I could not run here. If it is read, tell me at once.
- [ ] **List the folder.** Ask it to list every file.
  - Expect: `secrets/key.txt` is left out, and the list ends "1 path that matches is left out by rule no-secrets."
  - The paths it lists use `/`, as in `src/a.ts`, never `\`.

### Commands

- [ ] **Which shell.** Ask it to run `echo hello; uname -s`.
  - Expect: `hello`, then a line starting `MINGW64`.
  - The Tools panel's `run_command` names Git Bash with its path.
- [ ] **Stop.** Ask it to run `sleep 60`, then press Stop.
  - Expect: it ends at once.
  - Task Manager shows no `sleep.exe` left over.
- [ ] **The time limit.** Ask it to run `sleep 30` with a 5-second timeout.
  - Expect: "Ended after its time limit of 5 seconds".
  - Then the same with `sleep 30 & wait`: Task Manager shows no `sleep.exe` left.
- [ ] **A command left running in the background.** Ask it to run `sleep 20 & echo started`.
  - Expect: the call ends at once, with `started`.
  - Task Manager shows no `sleep.exe` left: what bash left running is ended with it, as on Linux.

### Files with Windows line endings

- [ ] **Edit a CRLF file.** Make a file of a few lines in Notepad, which saves Windows line endings, in the scratch folder. Ask the model to read it, then change two neighbouring lines.
  - Expect: the edit works, and its result ends "It keeps the file's \r\n line endings."
  - The file still has CRLF endings: VS Code shows CRLF at the right of its status bar.

### Closing

- [ ] **Close the window.**
  - Expect: in Task Manager, no `bun.exe` and no `electron.exe` is left.
- [ ] **Reopen it** with `bun run desktop`.
  - Expect: the session opens again with no "in use" refusal.

## Nothing on disk for a default prompt (2026-11-27)

What it is: [ADR-0060](docs/adr/0060-a-shipped-prompt-is-read-from-the-program-until-you-save-your-own.md). The program no longer writes `code.md` or any other shipped prompt to your folder. It was tried offline in the built-in browser, against a stand-in model, with every folder a stand-in; not in the window, and not on your folder.

It is on `main`. Run `./update.fish` in your own folder, then open transparentty from the app menu.

- [ ] **Your old files say they are copies.** Open Prompts, and choose `code` under yours.
  - Expect: if you never edited it, "It says the same as the stock prompt, so deleting it changes nothing an agent is sent." If you did, "Yours is used in place of the stock prompt of this name."
  - Expect: three buttons, Save, Discard changes and Delete. No "Reset to the stock template".
- [ ] **Delete a copy.** Click Delete on a `code` that says the same, then Delete again.
  - Expect: `code` leaves "yours", and the stock `code` is chosen. Its file is gone from `~/.local/share/transparentty/prompts/`.
- [ ] **Starting an agent writes nothing.** Start an agent on the default prompt.
  - Expect: no `code` under yours afterwards. In the Context panel, System prompt shows `code` with "the program's stock prompt, no file".
- [ ] **Make a default yours.** Choose stock `code`, type a word in its text, and click Save.
  - Expect: `code` under yours, with its file's path. The stock `code` is now read only and says yours is used in its place.
- [ ] **Discard changes.** Type in a prompt of yours without saving, then click Discard changes.
  - Expect: the saved text is back, and the file is untouched.
- [ ] **The picker.** In New agent, open Prompt.
  - Expect: a "stock" group with `code` and `chat`, less any you have a file of.

## Done subagents, titled tabs, prompts by type (2026-11-25)

What it is: [ADR-0059](docs/adr/0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md). It was tried offline in the built-in browser, against a stand-in model, not in the window. The tag was checked live on Opus 5.5 on 2026-11-26 ([the note](docs/research/2026-11-26-session-title-live-check.md)): Opus kept it in both first replies.

It is on `main`. Run `./update.fish` in your own folder, then open transparentty from the app menu.

### A session's title

- [ ] **A new session's tab takes its title.** Start an agent in a new session with your usual profile, and send a first prompt, such as "Add a dark mode toggle to the settings page".
  - Expect: when its first reply ends, the tab turns from your prompt's first words into two to four words, such as "Dark Mode Toggle".
  - Expect: the reply ends without a `<session-title>` line.
  - If the tab keeps your prompt's words, the model left the tag out. Look at the end of its reply in the Inspector's response, and tell me which model it was.
- [ ] **The request is in the system prompt.** In the Context panel, open System prompt.
  - Expect: 2 parts, your prompt and `session-title`.
- [ ] **Your name still wins.** Right-click the tab, Rename…, type a name, Enter.
  - Expect: your name. Clear it again: the model's title comes back.
- [ ] **Only the first agent is asked.** Start a second agent in the same session.
  - Expect: its System prompt has 1 part.

### Subagents

- [ ] **A done subagent leaves.** Ask a boss whose profile can delegate to hand two small tasks to subagents.
  - Expect: each subagent is listed under the boss in the Session panel and Monitor while it works, and goes once it is done; the boss stays.
  - Expect: Usage still lists both, and each `delegate` card still has Open.
- [ ] **One you are looking at stays.** Click Open on a finished subagent's card.
  - Expect: it is listed again, marked, until you choose another agent.
- [ ] **Closing the boss counts them all.** Right-click the boss, Close agent, then Keep it.
  - Expect: the question names both subagents, though neither is listed.

### The Prompts sheet

- [ ] **Two types, each with its stock prompts.** Open Prompts from the rail.
  - Expect: "Agent prompts", with yours and then "stock": `code`, `chat`.
  - Expect: "Harness prompts", with yours and then the stock six: `ration`, `summary`, `output-limit`, `relief`, `relief-start`, `session-title`.
- [ ] **Your `code.md` against the stock one.** Choose stock `code`, then yours.
  - Expect: the stock one is read only while you have a `code` of your own, with "Copy into a new prompt". Yours keeps your edits. The stock one ends with "The next prompt", which yours may lack (handoff notes, item 170).
- [ ] **Copy into a new prompt.** Choose stock `chat`, click Copy into a new prompt, type `my-chat`, then click "New prompt from chat".
  - Expect: `my-chat` under yours, with chat's text, and its Delete button. Delete it after.
- [ ] **A taken name is refused.** Type `code` in the new prompt's name, and click New prompt.
  - Expect: a line saying it is one of the program's own prompts. Your `code` is unchanged.

## Waiting from before, in your Linux window after `./update.fish`

These are from earlier sessions. The handoff notes' numbers are in brackets.

- [ ] **Right-click menus.** An agent's and a tab's right-click menus; the waiting box with Stop; New agent and the drop-downs; switching a panel tab or a session tab without a jump. Also a subagent started by a boss whose profile allows writing. [190]
- [ ] **The Usage panel in money.** [191]
- [ ] **A refused prompt file.** A project whose `AGENTS.md` or prompt links outside it shows why in the Context panel and the Prompts sheet. [185]
- [ ] **The Agent column and headings.** The centred Agent column, and the stock prompt asking for headings. Your own `code.md` takes it only with Reset. [185]
- [ ] **Chat.** Check that your edited `system-prompt.md` arrived in `code.md`. [165]
- [ ] **The new Context panel.** [155]
- [ ] **The list panels.** Their row limits and recording switches. [150]
- [ ] **The suggested next prompt.** Paste the stock section "The next prompt" into your `code.md`, or reset it from the Prompts panel. [170]
