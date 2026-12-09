# ADR-0058: transparentty runs on Windows itself

**Status:** Accepted
**Date:** 2026-11-25
**Deciders:** Project owner

## Context

On 2026-11-25 the owner asked how to run the app on Windows. Until then it had only run on Linux. [ADR-0033](0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md) chose "Linux first" and lists "macOS or Windows is tried" among its reasons to revisit.

Bun and Electron both run natively on Windows. Two read-only surveys of `src/` and `desktop/`, checked against the code, found where ours does not:

- **It would not start.** The folders for sessions and settings were read only from `XDG_*` or `HOME`, and a plain Windows session sets neither.
- **Deny rules would stop protecting, silently.** The file tools name a path relative to the folder with `node:path`'s `relative`, which answers with `\` on Windows. The rules split paths only on `/`, so `secrets/**` would not match `secrets\key.txt`.
- **`run_command` would not work.** It spawns `bash`, which on Windows is WSL's launcher or nothing. It stops a command by its process group, `process.kill(-pid)`, which Windows does not have, so the time limit and Stop would end nothing.
- **The window would not start the harness, nor stop it cleanly.** It looked for `bun`, not `bun.exe`, under `HOME`. It called `app.setDesktopName`, Linux's alone. It stopped the harness with SIGTERM, which on Windows kills a process at once, so the harness's exit handler, which gives its session's lock back, never runs.
- **There is no app-menu entry.** `desktop:install` writes a freedesktop `.desktop` file, and `update.fish` needs fish.
- **Files with CRLF line endings,** which Git for Windows checks out by default, made most multi-line `edit_file` calls fail.

Some code was already written for Windows: showing a file in Explorer (`explorer /select,`), the prompt-file fence, the deny names split on both separators, the SSE reader taking CRLF, and a terminal that uses no raw mode.

## Decision

Decided by the owner, in the plan:

1. **A native port, not WSL2.** The window runs on Windows itself, with a Start-menu shortcut, and Explorer for Show in file manager.
2. **Each build is tried on a Windows PC the owner uses.** Nothing here can drive a Windows desktop, so the owner runs a checklist there and reports what they see.
3. **`run_command` offers both shells:** Git Bash by default, and PowerShell as a choice in Settings (build 2).
4. **Windows' own folders.** Settings, with the keys, go in `%APPDATA%\transparentty\settings.json`, beside the window's `desktop.json`, which Electron already puts there. Sessions, prompts, profiles and memories go in `%LOCALAPPDATA%\transparentty`, which does not roam with a domain profile.
5. **The work comes in builds, not small increments.** The owner rejected the working agreement of ~150-line increments for this port: "I don't want to test every little small tiny change before progressing. So let's make each windows build worth the time." `CLAUDE.md`'s working agreement was rewritten the same day: a brief, the build, `bun run check`, the documentation in the same change, then a stop.

Mine, built in build 1:

6. **The paths the model and the rules see use `/` on every system.** `withinRoot` in `src/tools/folder.ts` makes `shown` and `canonical` in one place; `list_files` and `search` name a path below their start with `belowStart`, never with `relative`. On Windows the check that a path lies in the folder ignores case, as its file systems do, so `c:\proj\a.ts` lies in `C:\Proj`. A drive's root can be a folder, as `/` can.
7. **The folders are looked up in order:** a `TRANSPARENTTY_*_DIR` setting; else the `XDG_*` variable, so a stand-in still works; else, on Windows, `LOCALAPPDATA` or `APPDATA`; else `HOME`. Linux never reads the Windows variables. The paths are joined by the system's own rules.
8. **Git Bash is found once, when the harness starts** (`src/system/shell.ts`). It is looked for beside the `git.exe` on the `PATH` (`cmd`, `bin` or `mingw64\bin`), then where Git's installer puts it, for everyone or for the user. Nothing under the system's own folder is taken, so WSL's `System32\bash.exe` never is. `run_command`'s description names it with its path, so the model and the log say which bash runs. Without one, `run_command` refuses each call, before the ask, with "install Git for Windows".
9. **On Windows a command is ended through Git Bash's own process group, then its tree** (the owner's choice, 2026-11-25, after the suite's second run). Windows keeps no process groups, and `taskkill /pid N /T /F` follows only Windows' tree. The second run on the owner's PC showed that the tree misses what Git Bash starts in the background: at the time limit, a `sleep 30 &` outlived the call. Git Bash keeps groups of its own, which hold such a command.
   - Each command first prints, on the output's first line, its bash's number and the group Git Bash keeps it in (`/proc/$$/pgid`). Then it runs in a fresh bash that keeps the number (`GROUP_ANNOUNCEMENT`). The result never shows the line.
   - Where that bash leads its group, the group is ended with Git Bash's `kill -KILL -- -N`: at the time limit and at a stop, before `taskkill /T`, and once bash has ended, as on Linux (`groupOf`). A bash in another's group is never ended this way.
   - Both are at once, with no grace. What escapes both still holds the output, which is let go of after `GRACE_MS`, so the call ends.
10. **The window asks the harness to end by closing its stdin, on every system.** It starts the harness with `--until-stdin-ends`, and the harness treats the end of stdin as it treats SIGTERM: it gives the lock back and exits with 143. A window that crashes closes the pipe too, so the harness no longer outlives it. SIGKILL after 3 seconds stays as the fallback. A harness started without the flag, from a terminal, is unaffected.
11. **The window's application ID is set by each system's own call:** `setDesktopName` on Linux, and `setAppUserModelId` on Windows, which the taskbar groups by and build 2's shortcut will carry.

- On Windows the window is also given its own icon, `desktop/icon.ico`. Without it, the taskbar showed Electron's (the owner's try, 2026-12-08). Linux takes the icon from the app-menu entry, and Electron reads no `.ico` there.
- The `.ico` is `icon.svg` drawn by `rsvg-convert` at 16, 20, 24, 32, 40, 48, 64 and 256 pixels, the 256 kept as PNG. It is committed and made again by hand when the SVG changes.
- A pin of the running window is not ours yet: build 2's shortcut gives one the ID, the icon and the command.

12. **`edit_file` and `write_file` keep a file's CRLF endings.** Where a file ends its lines with `\r\n` and the model wrote `\n` alone, its text is read in the file's endings (`inEndingsOf`). The result says "It keeps the file's \r\n line endings." In a file of both, text found as given is used as given. The old hint, "The file ends its lines with \r\n, and the text to replace does not", is gone, since such a text is now found.
13. **Every text file is checked out with LF, on Windows too** (`.gitattributes`, `* text=auto eol=lf`). Git for Windows checks files out with CRLF by default. Biome formats to LF and would flag every file, and the recorded streams in `test/fixtures` would change. Found while writing build 1's checklist.
14. **What the owner should check is a file, `todo.md`, at the repository's root,** asked for on 2026-11-25: one box a check, with its steps and what to expect, kept up to date with every build (`CLAUDE.md`).
15. **The suite runs on Windows where it can** (`test/fixtures/system.ts`). Tests of named pipes and of bash are skipped there. Tests that make links run only where the system lets them, which on Windows takes Developer Mode; a test file makes its link only there, so the tests beside it that need none still run. File modes are checked only where POSIX keeps them. What the other tests can only imitate is tried on Windows itself (`windowsDescribe`): `run_command` with the system's own Git Bash and `taskkill`, at its time limit, at a stop, and with a command left running. The window's tests start Bun itself in place of the agent, on every system, so its stop by closing stdin is tried where it runs. The first run on the owner's PC, on 2026-11-25, failed eight tests, each written for POSIX alone: paths joined by Windows' rules, a POSIX path made a `file:` address by them, and `ENOENT` where POSIX says `ENOTDIR`. The one code change was `pathToFileURL(path, { windows: false })` for the freedesktop file manager's address. The second run, the same day: 2,331 passed, 53 skipped and one failed, the command started with `&` at the time limit (decision 9). Windows' own tests then became six: one checks first that a command's bash leads its Git Bash group.

Build 2, to be briefed: the Start-menu shortcut, written with Electron's `shell.writeShortcutLink`, with a `desktop/icon.ico`; `update.ps1` with `install`, `build`, `menu`, `check` and `open`; the PowerShell choice, with a PowerShell reading of a simple command for the rules; refusing NTFS names with a trailing dot or space, or a stream (`:`); and whatever build 1's try turns up.

## Options considered

| Option                 | For                                                    | Against                                                                                                     |
| ---------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **Native (chosen)**    | Windows' own files, Explorer, Start menu; the end goal | Every Linux assumption has to go                                                                            |
| WSL2, no code changes  | Runs today                                             | The agent works on files inside the Linux side; Show in file manager opens a Linux one; the window via WSLg |
| WSL2 now, native later | Both                                                   | Two ways to support                                                                                         |

How the window asks the harness to end:

| Option                                    | For                                        | Against                                                            |
| ----------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| SIGTERM, as before                        | Nothing to build                           | On Windows it kills at once: no lock given back                    |
| A `quit` command over the local protocol  | On the record as a command                 | A command the page could send too; no help when the window crashes |
| **Closing stdin, behind a flag (chosen)** | Every system; also when the window crashes | Only for a harness started with the flag                           |
| Node's IPC channel                        | Messages both ways                         | Bun's channel and Node's are not known to speak to each other      |

How a command is ended on Windows:

- Git Bash's own `kill` of its process group, then `taskkill /T` (chosen by the owner on 2026-11-25): no native code, and it ends what bash started in the background.
- A Job Object would catch everything a command starts, native programs too, but needs native code (`bun:ffi`), against the rule of web-standard and `node:` APIs.
- `taskkill /T` alone, build 1's choice, misses a command started with `&`.
- Leaving that as a known limit keeps such commands running after Stop and the time limit.

## Consequences

- **On Linux:**
  - The window now stops the harness by closing its stdin, not with SIGTERM.
  - `edit_file` in a CRLF file now edits instead of refusing with a hint.
  - The folders are joined with `node:path`, which gives the same strings.
  - `run_command`'s description is unchanged ("with bash").
- **Rules match paths case-sensitively,** on the path every link leads to. On Windows that path comes from `realpath`, which I expect to give each name's case as it is on disk, so a path the model writes in other case still meets a rule written in the disk's case. This is a guess, not checked. The owner's try checks it: a denied file named in other case must still be refused.
- **Tried on Windows by the suite, on the owner's PC (2026-11-25 and 2026-11-27):** Bun's stdin end, destroying a child's pipes, `taskkill /T` on a command bash runs itself, Git Bash found, and the deny rules and `/` paths; and, in the third run, the Git Bash group: each command's bash leads one, and its kill ends what bash started with `&`. The whole suite passed there. Not tried there yet: the window itself. Here, Windows is injected: `path.win32`, the platform, and stand-ins for `taskkill`, the Git Bash group and the disk.
- **Known debts, not fixed in W1:**
  - Windows reuses process IDs quickly, so a stale session lock can name a live process.
  - File modes do not apply on Windows; privacy rests on the profile folder's ACL.
  - Renaming the settings over the old file can fail while antivirus holds it.
  - Environment names are compared case-sensitively where Windows does not.
  - Prompt names that differ only in case are one file on Windows.
  - What escapes both Git Bash's group and the Windows tree, left running by a command, outlives the call; its hold on the output is let go of after `GRACE_MS`.
  - `update.fish`'s `reset` has no Windows version.
- **Not covered,** as in ADR-0033: packages, signing, a CI job on a Windows runner.

## Revisit when

- The owner's try on Windows shows something these tests could not.
- A package is wanted (ADR-0033).
- Something escapes Git Bash's group and the tree, and outlives its call: a Job Object, with native code.
