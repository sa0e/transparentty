# ADR-0050: A model is chosen in the picker, and settings set up only the endpoints

**Status:** Accepted
**Date:** 2026-11-21
**Deciders:** Project owner

## Context

[ADR-0049](0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md) put all 18 settings on the Settings sheet, two models among them. Once it reached `main`, the owner asked: "I don't think we need specific models in our settings dialog, do we? Just the endpoints?"

What the two model settings did:

- **In the page, every agent's model is already chosen** in the Session panel's picker, from the provider's own list ([ADR-0029](0029-a-conversations-model-is-chosen-from-its-providers-own-list.md)), and `start` names it. A profile can name one too.
- **`ANTHROPIC_MODEL` only chose the model the picker showed first,** and the model of a prompt typed in the terminal, which has no picker. Without it, `claude-opus-5-5`.
- **`OPENAI_MODEL` did more: it set the endpoint up.** The endpoint was in the list only when its address and its model were both set. It was also the only model offered when a server gave no list.

## Decision

The owner's:

1. **The sheet keeps only the endpoints** (recommended, over dropping Anthropic's model alone, and over keeping both as a "default model"). Anthropic is set up by its key; the OpenAI-compatible endpoint by its address alone. This amends ADR-0049, decision 3: the sheet holds 16 settings.
2. **The picker starts on the model picked last** (recommended, over always the first listed). The page keeps the last pick, overall and for each provider, in the window's storage, like the panel layout. A profile that names a provider alone starts on the last pick for that provider.

Mine, shown in the brief:

3. **The endpoint is offered once its list gives a model.** Set up without a model, it waits: the agent asks it for its models (at a session's start, on Refresh, and after a save), and when the list comes it records a new `providers_available` with the endpoint in it, its first listed model its default. A server that lists no models is never offered, and `models_unlisted` says why. The core is unchanged: a provider it is given always has a model.
4. **`ANTHROPIC_MODEL` and `OPENAI_MODEL` stay as environment variables,** for a prompt typed in the terminal and for the probe scripts, which have no picker. The terminal waits for no list, so it uses the endpoint only with `OPENAI_MODEL` set.
5. **The settings file refuses the two names,** saying "is no longer a setting: a model is chosen in the Session panel". This follows how the configuration treats a retired variable. They had been in the file for about an hour on `main`.
6. **The picker's note on the first model reads "default"** in place of "set up", since that model may come from a list.

## Consequences

- An endpoint set up from the sheet can be used in the page only once its list has come.
- A server without `GET /models` is reachable only from the terminal, with `OPENAI_MODEL` set.
- The first listed model is whatever the server lists first; LM Studio's order is its own. The last pick takes over after the first agent.

## Revisit when

- A server the owner uses gives no list: a model typed into the picker, or one kept per provider in Settings again.
