# experimental_image_generate

Source: `packages/core/src/tool/plugin/image-generate.ts`. Extracted from the source text, not from a running opencode.

## Tool `experimental_image_generate` (line 257)

```text
Generates a new image, or edits existing ones.
Only call this when the user asks you to create or edit an image. If you think an image would help but the user didn't ask for one, ask them first instead of generating it.
Images you pass are used as the source to edit, or as references for style and subject.
Each call makes one image. For several images, call it once per image.
It runs in the background: the call starts a job and returns right away, and you are notified automatically when the image is saved, with its path. Never poll, sleep, or check for the file while you wait.
Don't repeat a request unless the user asks.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `prompt` (line 50): What to create, or for edits, what to change. Be specific about subject, style, composition and any text that should appear in the image.
- `images` (line 56): Images to edit, or to use as references for style and subject when creating a new image, in order. Local file paths (relative to the session directory or absolute) or http(s) URLs.
- `model` (line 60): NEVER set this unless the user explicitly asks for a particular image model or variant. The value is written as "providerID/modelID", or "providerID/modelID#variant" to include a variant. Do not guess the ID: look it up with the models tool using type: "image", filtering to your own provider first.
- `path` (line 64): Where to save the image, relative to the session directory or absolute. The extension is replaced with the image's real format, and an existing file is overwritten. Defaults to a new file in the session's temp folder.

### `Output`

- `id` (line 70): The image job's ID, repeated in its completion notice
- `path` (line 71): Where the image is saved, without its extension
- `model` (line 72): providerID/modelID
