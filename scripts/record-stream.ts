// Records one streaming response from the Anthropic Messages API as a test fixture.
//
//   bun run scripts/record-stream.ts <output-file> [prompt]
//
// This makes a real, billed API call. It saves the response body only: headers
// carry account identifiers and are never written. The message id and the
// thinking signature are replaced with placeholders before anything is saved.
//
// Not recorded: where the network split the body into chunks. Tests split the
// saved text themselves, at every offset.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { ANTHROPIC_VERSION, toMessagesRequest } from "../src/providers/anthropic/wire.ts";

const DEFAULT_PROMPT = "Say hi in five words";
const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

const PLACEHOLDER_ID = "msg_01RecordedStream";
/** Base64 of "placeholder-signature", the same stand-in the JSON fixtures use. */
const PLACEHOLDER_SIGNATURE = "cGxhY2Vob2xkZXItc2lnbmF0dXJl";

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

/** Replaces every match's middle capture group and reports how many matches there were. */
function scrub(text: string, pattern: RegExp, placeholder: string): [string, number] {
  let count = 0;
  const result = text.replace(pattern, (_match, before: string, after: string) => {
    count += 1;
    return `${before}${placeholder}${after}`;
  });
  return [result, count];
}

const [outputPath, prompt = DEFAULT_PROMPT] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun run scripts/record-stream.ts <output-file> [prompt]");
  process.exit(2);
}

const loaded = loadConfig(await withSettingsFile(process.env));
// These scripts only ever talk to Anthropic.
const config = { ...anthropicOf(loaded), maxTokens: loaded.maxTokens };
const request = {
  ...toMessagesRequest(
    {
      model: config.model,
      maxTokens: config.maxTokens,
      messages: [{ role: "user", blocks: [{ type: "text", text: prompt }] }],
    },
    { thinking: config.thinkingDisplay },
  ),
  stream: true,
};

const response = await fetch(`${config.baseUrl ?? DEFAULT_BASE_URL}/v1/messages`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-api-key": config.apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
  },
  body: JSON.stringify(request),
  signal: AbortSignal.timeout(TIMEOUT_MS),
});
const body = await response.text();

log(`status: ${response.status}`);
log(`content-type: ${response.headers.get("content-type")}`);
if (!response.ok) {
  log(body);
  process.exit(1);
}

const [withoutId, ids] = scrub(body, /("id":\s*")msg_[^"]*(")/g, PLACEHOLDER_ID);
const [scrubbed, signatures] = scrub(
  withoutId,
  /("signature":\s*")[^"]+(")/g,
  PLACEHOLDER_SIGNATURE,
);

await writeFile(outputPath, scrubbed);
log(`replaced ${ids} message id(s) and ${signatures} signature(s)`);
log(`wrote ${scrubbed.length} characters to ${outputPath}`);
