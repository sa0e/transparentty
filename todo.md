# What to check

What each build leaves for you to try, kept up to date with every build. Tick a box once you have checked it. Tell me what you saw, above all anything that differs from **Expect**. When a build's checks are all done, its section goes, and what it taught us goes into the handoff notes.

The Windows build (W1, ADR-0058) keeps its own section on its branch, `claude/app-windows-setup-c04aec`. When the two branches meet, both sections stay.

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
