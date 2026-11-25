# What to check

What each build leaves for you to try, kept up to date with every build (`CLAUDE.md`, working agreement). Tick a box once you have checked it. Tell me what you saw, above all anything that differs from **Expect**. When a build's checks are all done, its section goes, and what it taught us goes into the handoff notes.

## W1 build 1: Windows, natively (2026-11-25)

What it is: [ADR-0058](docs/adr/0058-transparentty-runs-on-windows-itself.md). Everything below was tested on Linux only, with Windows imitated in the tests.

Build 1 is on GitHub on the branch `claude/app-windows-setup-c04aec`, not on `main`; the clone below checks that branch out.

### Set up the PC

- [x] **Install Git for Windows** from https://git-scm.com/download/win, with the installer's defaults. It brings Git Bash, which `run_command` uses.
- [x] **Install Bun for Windows**, in PowerShell: `powershell -c "irm bun.sh/install.ps1 | iex"`. Then open a new PowerShell window.
- [x] **Clone and install**, in PowerShell:
  - `git clone -b claude/app-windows-setup-c04aec https://github.com/sa0e/transparentty.git`
  - `cd transparentty`
  - `bun install`
- [x] **Run the checks:** `bun run check`. Your first run, 2026-11-25: typecheck and lint were clean, and 8 of 2,379 tests failed. Each failure was in a test written for Linux alone, and they are fixed.
- [x] **Run the checks again**, once the fixes are on GitHub: `git pull`, then `bun run check`. Your second run: 2,331 passed, 53 skipped, and 1 failed. At the time limit, `taskkill /T` ended bash but not a `sleep 30 &` it had started. You chose Git Bash's own `kill`, and it is built.
- [ ] **Run the checks a third time**, once the fix is on GitHub: `git pull`, then `bun run check`.
  - Expect: 2,390 tests, none failing, about 56 skipped.
  - The six `run_command on Windows itself` tests now end a command through Git Bash's own `kill` of its process group. The first of them checks that each command's bash leads a group of its own. If it fails, the others will too: paste it in full.
  - Paste me the last lines.

### The window

- [ ] **Open it:** `bun run desktop`.
  - Expect: the window opens. The first time, Electron's download takes a while.
  - If the window says Bun was not found, tell me where `bun.exe` is (`where.exe bun` in PowerShell).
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
