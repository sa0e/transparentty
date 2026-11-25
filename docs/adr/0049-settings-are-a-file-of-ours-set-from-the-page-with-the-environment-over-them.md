# ADR-0049: Settings are a file of ours, set from the page, with the environment over them

**Status:** Accepted; decision 3 amended by [ADR-0050](0050-a-model-is-chosen-in-the-picker-and-settings-set-up-only-the-endpoints.md) (the models leave the sheet: 16 settings, the endpoints only); decisions 3 and 5 amended on 2026-11-21 (the local server's port and token leave the sheet: 14 settings)
**Date:** 2026-11-20
**Deciders:** Project owner

## Context

On 2026-11-20, while asking how transparentty could be packaged as a release, the owner asked for a Settings page: a gear at the bottom of the rail that opens a sheet like the others, "a GUI way to set the various elements currently set in .env to give the user a way to never have to interact with a .env". They did not know where the result would be kept.

What the code held when it was asked:

- **Every setting comes from the environment,** which Bun fills from a `.env` file. There are 18:
  - **providers (7):** `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, `ANTHROPIC_THINKING`, `OPENAI_BASE_URL`, `OPENAI_MODEL` and `OPENAI_API_KEY`;
  - **limits (5):** `TRANSPARENTTY_MAX_ROUNDS`, `_SILENCE_SECONDS`, `_COMMAND_SECONDS`, `_SEARCH_SECONDS` and `_RESULT_CHARS`;
  - **the local server (2):** `TRANSPARENTTY_SERVER_TOKEN` and `_SERVER_PORT`;
  - **folders (4):** `TRANSPARENTTY_SESSIONS_DIR`, `_PROMPTS_DIR`, `_PROFILES_DIR` and `_MEMORY_DIR`.
- **The `.env` belongs to the source folder.** The window passes `--env-file=<repository>/.env` to the agent ([ADR-0033](0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md)), so a worktree needs the primary checkout's file named, and a release, which has no source folder, has no `.env` at all.
- **The agent reads its settings once, at start** (`loadConfig` in `src/main.ts`), and builds its providers then.
- **With no provider set up it does not start:** "No provider is set up. … Copy .env.example to .env to start." A fresh install could not reach a page that sets one up.
- **`~/.config/transparentty/` exists already.** The window keeps `desktop.json` there, mode 600; it is Electron's own folder for the window's state.
- **The system's keyring is not at hand on the owner's machine:** `secret-tool` is installed and KDE's KWallet is present, but the Secret Service (`org.freedesktop.secrets`) was not running and was not listed as one that can be started, checked read-only on 2026-11-20.
- **Nothing lasting changed through the local server until [ADR-0046](0046-a-profile-carries-a-rule-for-each-tool-that-asks.md),** which let a profile's rules be saved from the page and said what that adds to a stolen token: persistence.

The brief offered a mockup of the rail with the gear and the sheet open.

## Decision

The owner's:

1. **The settings are kept in `settings.json` in the config folder:** `$XDG_CONFIG_HOME/transparentty/settings.json`, else `~/.config/transparentty/settings.json`, mode 600 (recommended, over the keyring for keys, and over a `.env` written by the page).
2. **The `.env` file is retired, and the environment stays as an override for one run** (recommended, over reading no environment at all). A value set in the environment wins over the file, and the page shows it locked, saying where it comes from, so a save is never silently ignored. This is .NET's order: environment variables over `appsettings.json`. It keeps the stand-ins of test runs, the probe scripts' keys, and the way containers and CI hand in secrets. The owner asked whether it made sense to get rid of `.env` "at this point"; this was the answer they took.
3. **The page covers all 18 settings** (over the providers and limits only, which I recommended, and over the providers alone).

   _Amended by the owner on 2026-11-21: asked "do we even need to show them?" of the port and the token, they answered "Yes, take them off". The window sets both on every start, so in the window a value saved in the sheet was never used, and the sheet offered "Keep in file" for them, which would have written the window's one-time token into the file for a later start from a terminal. Both are read from the environment alone, and the file refuses them, as it refuses the models (ADR-0050, decision 5). The sheet holds 14 settings._
4. **A saved change to a provider or a limit applies at once,** without a restart (over Save restarting the agent, which I recommended). The agent builds its providers again and appends a new `providers_available`; each conversation's next call uses them.
5. **The server's port and token, and the four folders, apply at the next start** (recommended). The page talks to the agent through the port and the token, and open sessions hold files and locks in the sessions folder. The page marks each "applies at the next start".

   _Since 2026-11-21 this holds for the four folders alone, which the sheet marks "requires restart"; the port and the token are no longer settings (decision 3)._
6. **The gear sits at the foot of the rail,** below Profiles, Prompts, Rules and Tools, and opens Settings in a sheet like theirs. It is the rail's first icon, which amends [ADR-0035](0035-the-page-is-read-in-levels-and-shared-panels-sit-on-a-rail-outside-the-session.md), decision 5, for this one button.

Mine, shown in the brief:

7. **The file uses the environment's names,** `{ "ANTHROPIC_API_KEY": "…", "TRANSPARENTTY_MAX_ROUNDS": "50" }`, with every value a string, so one reader checks both: the file's values, then the environment's over them, then `loadConfig` as it is. A file that cannot be read as such stops the start with a message naming the file.
8. **The agent alone reads and writes the file.** The page asks for the settings and sends a change, as the Prompts panel's Save does. The agent makes the system's calls, as in ADR-0033.
9. **A key never goes back to the page or into the log.**
   - The page gets each setting's name, its value, and where it comes from (the file, the environment, or the default). A key comes only as "set · ends …a1b2", or "not set".
   - A change is recorded as a `settings_saved` event that names the file and each setting changed: a value as it is, a key as "set" or "cleared".
   - A key saved joins the secrets that are masked in what a tool returns, as the environment's keys are today. _Corrected 2026-11-24, during ADR-0056's increment 6a: only the keys in effect were masked, so a key in the file that the environment stood over, or one in the environment that no provider used, came back whole from a command that read the file or a `.env`. Every key in the environment and in the file is masked now, in effect or not._
   - The command that carries a key from the page is recorded without it.
10. **The agent starts without a provider.** It offers none, refuses a prompt with a message that points to Settings, and the page says so where a prompt is typed.
11. **A value from the environment can be copied into the file** with "Keep in Settings", so the owner's own `.env` can be moved over a value at a time and then deleted. The window goes on passing `--env-file=<repository>/.env`, which a missing file makes harmless.
12. **Settings are a level above the folder:** yours, on this machine. Its sheet's heading is "Settings", with no folder name after it.

## Options considered

| Option                                             | For                                                                                                                                                                                          | Against                                                                                                                                  |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **`settings.json` in the config folder (chosen)**  | The same protection as `.env` (a file only you can read), out of the source folder; shared by worktrees, the terminal and a release; how gh, the AWS CLI and .NET's user secrets keep theirs | The keys sit in plain text on the disk, as they do now                                                                                   |
| Keys in the system's keyring, the rest in the file | Encrypted at rest, unlocked at login                                                                                                                                                         | Not running on the owner's machine; a different service on each system; the agent would call `secret-tool` or D-Bus, an adapter for each |
| A `.env` written by the page, in the config folder | The format the owner edits today                                                                                                                                                             | The page's writes and hand edits trip over each other; quoting has to be ours                                                            |
| The file only, no environment                      | One source, nothing ever locked                                                                                                                                                              | Test runs need a scratch config folder; no one-run override; containers and CI lose their usual way in                                   |

## Consequences

- **A token now buys more for longer.** Whoever holds the page's token could point a provider's address at a server of their own, and the next request would carry the key there. While a run lasts the token is as strong as the user's shell anyway (the server review of 2026-11-14), and ADR-0046 already made rules last. A settings change lasts until it is changed back. Every change is a `settings_saved` event, so it can be seen.
- **`providers_available` is no longer appended once.** It comes again after each change, and every reader takes the newest.
- **A conversation whose provider is no longer set up** fails its next call with a message that says so, rather than with a provider's error.
- **`./update.fish reset` deletes the config folder,** and `settings.json` with it, keys included. Its list of what it deletes has to name the file.
- **`CLAUDE.md`'s rule** "Never read, print, or commit `.env`" has to name `settings.json` too.
- **`.env.example` goes** once the page holds every setting. Its explanations become the page's help, and the docs list the names for an override.
- **A release needs no source folder for its settings,** which settles where the keys go in the packaging question of the same day.

## Revisit when

- A keyring is wanted, or a system where one is always running is supported: the keys move to it behind an adapter, and the rest stays in the file.
- The owner wants the folders to switch while the agent runs.
- `./update.fish reset` should keep the settings while it deletes the rest.
