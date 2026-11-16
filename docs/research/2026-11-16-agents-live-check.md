# Milestone 9's system prompt and agents, live

One run on 2026-11-16, Milestone 9's sixth increment ([ADR-0030](../adr/0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)), in the owner's run to Milestone 11, which pre-approved billed runs under $1 in all, each once its dry run passed. The real program ran in serve mode inside a scratch project, never this repository, with the owner's `.env` read by the program alone. A throwaway driver sent three prompts as a client for each provider:

1. A conversation with the default prompt, `system-prompt.md` from the stock template, and the project's `AGENTS.md` ("Run bun run check before saying anything is done."): "In one sentence: what must you do before you say anything is done in this folder?"
2. A conversation as the agent `keeper-<provider>`, a project agent naming the project's prompt `keeper` and its provider: "Remember this for later: the owner's favourite colour is teal."
3. A new conversation as the same agent: "What is the owner's favourite colour? One sentence."

- **Anthropic:** `claude-opus-5-5`. 5 requests, 10,175 tokens in and 178 out, about 4.4 cents at $4 and $20 per million.
- **The endpoint:** not reached. The owner's server is on their local network, and this machine was refused a connection (`ECONNREFUSED`) both for its list of models and for every request; each prompt failed after three attempts. Its part waits for a run from a machine that can reach it.
- **Raw results:** [`2026-11-16-agents-live-check.json`](2026-11-16-agents-live-check.json): for each conversation its system prompt's parts and sizes, each request's tools and system blocks, its stop and counts, each tool run, the reply's text, and the memory after. The scratch folder's path is written `<scratch>`.
- **Dry run:** the same driver against a throwaway stand-in that asked for `remember` whenever it was offered. Every step ran, the third conversation's request carried the memory, the endpoint's steps were refused as not set up, and no file held a key.
- **Rebuilt from the log:** the driver stopped after the endpoint's steps, reading a memory that had never been written; the results were rebuilt from the session's log, with nothing sent again.

Everything below was seen once, with one model.

## What it shows

- **`AGENTS.md` reaches the model.** Asked what to do before saying anything is done, it answered "I must run `bun run check`", which only `AGENTS.md` says. The system prompt went as two text blocks, the stock template filled (839 characters) and `AGENTS.md` (50).
- **An agent's memory tool is offered only to the agent, and is used.** The ordinary conversation was offered 8 tools, the agent's 9. Told to remember, the model called `remember` with "The owner's favourite colour is teal." at once, the run wrote it with no ask, and the model answered "Remembered.", one word, as its prompt asked.
- **The next conversation reads it.** The new conversation as the agent sent three system blocks, the third the memory (39 characters); the model's reasoning read "the system prompt, which says the owner's favourite colour is teal and ends with that line", and it answered "The owner's favourite colour is teal."
- **An empty memory is not sent.** The second conversation's memory part, empty then, was recorded and its request held two blocks, not three, as increment 2 built.
- **Nothing reached the log that should not:** the key header was recorded as `[redacted]`, five times, and no key appears anywhere.

## Not tried

- **The OpenAI-compatible endpoint,** above. Its rule `never` means it takes no reasoning back, so an agent's memory reaches it as the joined system message; that was tested offline only.
- An agent naming a model other than its provider's set one, a split of an agent's conversation, and the Agents panel against a live model: the tests and the offline tries cover them.
- A memory that grows long: nothing cuts it; Milestone 11 is where that belongs.
