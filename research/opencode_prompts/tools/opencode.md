# session_rename, session_move, worktree_create, worktree_list, worktree_remove, models

Source: `packages/core/src/tool/plugin/opencode.ts`. Extracted from the source text, not from a running opencode.

## Tool `session_rename` (line 119)

```text
Rename a session, or omit sessionID to rename the current session. Use a short, specific title that summarizes the work being done.
```

## Tool `session_move` (line 139)

```text
Move a session to another directory, or omit sessionID to move the current session. The current session moves at the next safe boundary; do not run destination-dependent tools in the same execute call.
```

## Tool `worktree_create` (line 176)

```text
Create a named worktree. Returns its directory.
```

## Tool `worktree_list` (line 190)

```text
List a repository's worktrees.
```

## Tool `worktree_remove` (line 202)

```text
Remove a worktree. The repository location selects configuration; directory identifies the worktree to remove.
```

## Tool `models` (line 234)

```text
Search the models available to use. Use this to turn a model name the user mentions into an exact reference for a tool that takes a model. Check your own provider first.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `RenameInput`

- `sessionID` (line 18): Omit to rename the current session.
- `title` (line 19): New session title.

### `MoveInput`

- `sessionID` (line 25): Omit to move the current session.
- `directory` (line 27): Destination directory, relative to the target session's directory or absolute. Supports ~.

### `WorktreeCreateInput`

- `name` (line 34): Worktree name.

### `WorktreeRemoveInput`

- `directory` (line 39): Absolute path of the worktree to remove.
- `force` (line 42): Discard modified and untracked files. Only set this when the user has confirmed forced removal.

### `ModelsInput`

- `query` (line 50): Text to search for in model names and IDs.
- `provider` (line 53): Provider ID or name to filter by. Try your own provider first.
- `type` (line 56): Which kind of model to list. Defaults to "chat". "chat": a language model (LLM). Powers sessions, agents and subagents, and can call tools. "image": generates or edits images from a prompt. It can't chat or call tools.
- `all` (line 63): Include older versions of each model family. By default only the newest version is listed.
- `limit` (line 66): Maximum number of models to return. Defaults to 20.
- `offset` (line 69): Number of models to skip, for paging through results.

### `ModelEntry`

- `id` (line 74): providerID/modelID
- `released` (line 77): Release date as a Unix timestamp in milliseconds, or 0 when unknown.
- `cost` (line 80): Pricing in USD per million tokens.

### `ModelsOutput`

- `providers.models` (line 89): Newest first.
- `providers` (line 91): Matching models grouped by provider. Your own provider comes first.
- `total` (line 92): Number of matching models across all pages.
- `next` (line 93): Offset of the next page, or null on the last page.
