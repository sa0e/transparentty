# artifact_create, artifact_read, artifact_update, artifact_delete

Source: `packages/core/src/tool/plugin/artifact.ts`. Extracted from the source text, not from a running opencode.

## Tool `artifact_create` (line 73)

Parts of this description depend on run time. An expression is shown as `${…}`, its source. Where lines are added only under a condition, the default case is shown (for example, Code Mode off).

```text
${promptSnapshot.text}
```

## Tool `artifact_read` (line 97)

```text
Read an artifact's metadata and file contents so you can inspect or update it.
```

## Tool `artifact_update` (line 113)

```text
Replace an existing artifact's files at the same ID and URL.
```

## Tool `artifact_delete` (line 136)

```text
Delete an artifact and remove its stored copy.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `CreateToolInput`

- `title` (line 13): Human-readable artifact title.
- `files` (line 15): UTF-8 file map keyed by relative path (for example index.html and assets/app.js).
- `entry` (line 18): Entry file path relative to the artifact root. Defaults to index.html, index.md, or the sole file.
- `provider` (line 21): Artifact provider ID to override the default provider for this request.

### `ReadToolInput`

- `id` (line 26): Artifact ID (art_...) to read.

### `UpdateToolInput`

- `id` (line 30): Artifact ID (art_...) to update.
- `title` (line 31): Updated title, or omit to keep the current title.
- `files` (line 33): Replacement UTF-8 file map keyed by relative path.
- `entry` (line 35): Updated entry file path.

### `DeleteToolInput`

- `id` (line 39): Artifact ID (art_...) to delete.
