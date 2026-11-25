# Settings

The program's settings are set in the **Settings** sheet, behind the gear at the foot of the rail ([ADR-0049](adr/0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md)). This page lists the 17 by name, for anyone who sets one in the environment or reads the file, and the five read from the environment alone.

## Where they are kept

- **The file:** `$XDG_CONFIG_HOME/transparentty/settings.json`, else on Windows `%APPDATA%\transparentty\settings.json` (ADR-0058), else `~/.config/transparentty/settings.json`. Only the agent writes it, as a file only you can read (mode 600). It holds the names below, each value a string:

  ```json
  { "OPENAI_BASE_URL": "http://127.0.0.1:1234/v1", "TRANSPARENTTY_MAX_ROUNDS": "50" }
  ```

  A name that is not one of these, or a value that is not a string, stops the start with a message that names the file.

- **The environment, over the file.** A setting set in the environment wins for that run, and the sheet shows it locked, "environment". A blank value does not count. This is for one run: a test against a stand-in, a probe script, a container. The window passes the repository's `.env` to the agent while one exists, and "Keep in file" in the sheet moves its values over, one at a time.

- **When a change counts.** A provider or a limit saved from the sheet applies at once; the agent records a new `providers_available` or `tools_available`. The four folders count from the next start.

- **Keys** are never sent to the page or written to the log. The sheet shows one as "set · ends …a1b2", and the log as `"secret": "set"` or `"cleared"`. Every key in the environment or the file, in use or not, is masked in what a tool gives back.

## Providers

The program has no provider of its own. It offers every provider set up: Anthropic by its key, the OpenAI-compatible endpoint by its address, Gemini by its key. With none, the agent starts anyway, and the page asks for one. A model is not a setting: each agent's is chosen in the Session panel's picker, from its provider's list, and the picker starts on the one picked last (ADR-0050).

| Name                  | What it does                                                                                                                                                                                                                                                                                                                                                       | Without it                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `ANTHROPIC_API_KEY`   | Sets up Anthropic's Messages API, reached through the official SDK (ADR-0041). A key.                                                                                                                                                                                                                                                                              | Anthropic is off          |
| `ANTHROPIC_BASE_URL`  | Points Anthropic's requests at a proxy or gateway, the Admin key's read among them.                                                                                                                                                                                                                                                                                | Anthropic's own address   |
| `ANTHROPIC_THINKING`  | `summarized` asks for a readable summary of the reasoning; `omitted` sends no thinking setting.                                                                                                                                                                                                                                                                    | `summarized`              |
| `ANTHROPIC_ADMIN_KEY` | For the Usage panel's month: what the organization has spent, from Anthropic's Admin API (ADR-0056). Read when a session opens in the window, when the key is saved, and on the panel's Refresh. An Admin key, `sk-ant-admin…`, used for nothing else. Only an organization can make one: an individual Console account must be made an organization first. A key. | No month's spend in Usage |
| `OPENAI_BASE_URL`     | An OpenAI-compatible endpoint (OpenAI, OpenRouter, Ollama, LM Studio, a local llama.cpp server), up to and including its version: `http://<host>:8080/v1`. It is offered once `GET <address>/models` lists a model; its first listed model is its default.                                                                                                         | The endpoint is off       |
| `OPENAI_API_KEY`      | Sent when set; a local server may need none. A key. A hosted endpoint is billed.                                                                                                                                                                                                                                                                                   | None is sent              |
| `GEMINI_API_KEY`      | Sets up Google's Gemini API, reached through its Interactions API with nothing stored on Google's side (ADR-0052). A key. On a free key, Google may use what is sent to improve its products; a paid one is billed.                                                                                                                                                | Gemini is off             |
| `GEMINI_BASE_URL`     | Points Gemini's requests at a proxy or a stand-in, up to and including its version: `http://127.0.0.1:8080/v1beta`.                                                                                                                                                                                                                                                | Google's own address      |

`ANTHROPIC_CUSTOM_HEADERS` must not be set: the SDK would add it to every request.

**In the environment only,** for a prompt typed in the terminal and for the probe scripts, which have no picker:

- `ANTHROPIC_MODEL`: Anthropic's default model; without it, `claude-opus-5-5`.
- `OPENAI_MODEL`: the endpoint's default model, exactly as its list names it. The terminal waits for no list, so it uses the endpoint only with this set, and so does a server that lists no models.
- `GEMINI_MODEL`: Gemini's default model, as Google names it, `gemini-3.8-flash` say. The terminal uses Gemini only with this set. In the window, Gemini offers the models of Google's list that its table names, Gemini 3.8 Flash first.

The settings file refuses all three.

## Limits

| Name                            | What it does                                                                                                                                                                                                | Without it                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `TRANSPARENTTY_MAX_ROUNDS`      | How many model calls one prompt may make while the model asks for tools, 1 or more. When the last still asks, its calls are not run.                                                                        | No limit: the agent works until it asks for nothing more, or you press Stop   |
| `TRANSPARENTTY_SILENCE_SECONDS` | How long a call may receive nothing before it is ended as failed, and tried again if no reply had started. 0 switches it off. Set, it holds for every provider.                                             | 60 for Anthropic and Gemini, 300 for the endpoint, whose model may load first |
| `TRANSPARENTTY_COMMAND_SECONDS` | How long a command the model runs may take, from 1 to 600. The model may ask for longer for one command, up to 600.                                                                                         | 120                                                                           |
| `TRANSPARENTTY_SEARCH_SECONDS`  | How long one search may run before it ends with what it found, from 1 to 300.                                                                                                                               | 10                                                                            |
| `TRANSPARENTTY_RESULT_CHARS`    | The most characters one result of a file tool holds before it is cut, from 1000 to 1000000. Every result is sent again with each later request until it is trimmed: 30000 characters are about 7500 tokens. | 30000                                                                         |

## The local server

**In the environment only.** The window sets both on every start: the port it used last when that port is free, kept in `~/.config/transparentty/desktop.json` (on Windows `%APPDATA%\transparentty\desktop.json`), and a new token. They are for `bun run start --serve` from a terminal, opened in a browser. The settings file refuses both, and the sheet does not show them: in the window, a value saved there would never be used.

| Name                         | What it does                                                                                           | Without it                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `TRANSPARENTTY_SERVER_PORT`  | A fixed loopback port, from 1024 to 65535, so a browser's bookmark and saved layout survive a restart. | A free port is chosen at each start                          |
| `TRANSPARENTTY_SERVER_TOKEN` | A fixed token for the page, at least 32 characters, never printed. A key.                              | A new token is made at each start and printed in the address |

## Folders

These count from the next start. A project's own prompts and profiles are in its `.transparentty/` folder. On Windows, without `$XDG_DATA_HOME`, each default folder is under `%LOCALAPPDATA%\transparentty` instead of `~/.local/share/transparentty`, as `%LOCALAPPDATA%\transparentty\sessions` (ADR-0058).

| Name                         | What it keeps                                                                                                      | Without it                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `TRANSPARENTTY_SESSIONS_DIR` | Every project's sessions, one project to a subfolder.                                                              | `$XDG_DATA_HOME/transparentty/sessions`, else `~/.local/share/transparentty/sessions` |
| `TRANSPARENTTY_PROMPTS_DIR`  | Your prompts, for every project; `code.md` and `chat.md` are written from their stock templates whenever missing.  | `$XDG_DATA_HOME/transparentty/prompts`, else `~/.local/share/transparentty/prompts`   |
| `TRANSPARENTTY_PROFILES_DIR` | Your profiles, each a `<name>.json`. Its old name, `TRANSPARENTTY_AGENTS_DIR`, is still read from the environment. | `$XDG_DATA_HOME/transparentty/profiles`, else `~/.local/share/transparentty/profiles` |
| `TRANSPARENTTY_MEMORY_DIR`   | Your agents' memories; a project's agents keep theirs under `projects/<the project's folder>`.                     | `$XDG_DATA_HOME/transparentty/memory`, else `~/.local/share/transparentty/memory`     |
