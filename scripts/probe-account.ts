// The account probe (ADR-0056, increment 1): asks Anthropic's Admin API which
// organization the key belongs to and what the month has cost so far, whole,
// by model, and by cost and token type, and writes down what came back. The
// key is an Admin key (`sk-ant-admin…`) or an organization's key linked to a
// user or service account (`sk-ant-usr…`), which the Admin API also takes;
// what that key may read is the API's to say, and the report says what it did.
//
//   read -s -P "Admin key: " key; env ANTHROPIC_ADMIN_KEY=$key bun scripts/probe-account.ts <report> <recording>
//
// Every request is a GET and none is billed. It goes through the SDK, as the
// harness will (ADR-0041), with the program's observing fetch, so each
// exchange is kept with its credentials redacted. The amounts are printed
// here, for the owner to set against the Console's Cost page, and kept out of
// both files: the report gives the checks and the shape, its ids replaced;
// the recording is the first page of each read, its amounts made up.
//
// The key is read from the environment alone, never from the settings file,
// which does not know the name yet. Set ANTHROPIC_BASE_URL to send everything
// to a stand-in instead.

import { writeFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import type { WireObserver, WireRequest } from "../src/core/wire-observer.ts";
import { observedFetch } from "../src/providers/observed-fetch.ts";
import {
  ANALYTICS_BETA,
  bodyShapeOf,
  type CostPage,
  checksOf,
  dollarsOf,
  failureOf,
  keyKindOf,
  MAX_PAGES,
  plainOf,
  queryOf,
  READS,
  type ReadName,
  type ReadOutcome,
  recordingOf,
  rowsOf,
  SIDE_READS,
  type SideReadName,
  sideQueryOf,
  withoutIds,
} from "./probe-account-plan.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 60_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [reportPath, recordingPath] = process.argv.slice(2);
const { ANTHROPIC_ADMIN_KEY: adminKey = "", ANTHROPIC_BASE_URL: baseUrl = DEFAULT_BASE_URL } =
  process.env;
if (reportPath === undefined || recordingPath === undefined) {
  log("Usage: env ANTHROPIC_ADMIN_KEY=… bun scripts/probe-account.ts <report> <recording>");
  process.exit(2);
}
const keyKind = keyKindOf(adminKey);
if (keyKind === undefined) {
  log("ANTHROPIC_ADMIN_KEY must hold an Anthropic key, which starts with sk-ant-.");
  process.exit(2);
}
const sentTo = baseUrl === DEFAULT_BASE_URL ? "Anthropic" : "a stand-in";

/** Each exchange as the observer saw it; the newest one's body tells why a read failed. */
type Exchange = { request: WireRequest; status?: number; headers?: object; body: string };
const exchanges: Exchange[] = [];
const exchangeOf = (request: WireRequest) => exchanges.find((each) => each.request === request);
const observer: WireObserver = {
  requestSent: (request) => exchanges.push({ request, body: "" }),
  responseStarted: (request, { status, headers }) => {
    Object.assign(exchangeOf(request) ?? {}, { status, headers });
  },
  responseChunk: (request, text) => {
    const exchange = exchangeOf(request);
    if (exchange !== undefined) exchange.body += text;
  },
  responseEnded: () => {},
  requestFailed: (request, error) => {
    Object.assign(exchangeOf(request) ?? {}, { body: String(error) });
  },
};

// As the provider makes its client: nothing done that the log would not show, nothing read from the environment.
const client = new Anthropic({
  apiKey: adminKey,
  baseURL: baseUrl,
  fetch: observedFetch(fetch, observer),
  maxRetries: 0,
  timeout: TIMEOUT_MS,
  openTelemetry: false,
  logLevel: "off",
  webhookKey: null,
});

/** The newest exchange's failure, for a read the SDK refused to go on with. */
const failed = (): ReadOutcome => {
  const newest = exchanges.at(-1);
  return { status: newest?.status ?? 0, error: failureOf(newest?.body ?? "") };
};

log(`sending to ${sentTo}, with a key of the kind ${keyKind}…`);
let organizationType: string | undefined;
try {
  ({ type: organizationType } = await client.beta.organization.retrieve());
  log(`the key belongs to: ${organizationType}`);
} catch {
  log(`organizations/me: ${JSON.stringify(failed())}`);
}

const now = new Date();
const outcomes: Partial<Record<ReadName, ReadOutcome>> = {};
for (const read of READS) {
  try {
    const pages: CostPage[] = [];
    let page = await client.beta.organization.analytics.cost.list(queryOf(read, now));
    pages.push(plainOf(page));
    while (page.hasNextPage() && pages.length < MAX_PAGES) {
      page = await page.getNextPage();
      pages.push(plainOf(page));
    }
    outcomes[read.name] = { status: 200, pages };
    log(`${read.name}: ${pages.length} pages, complete to ${pages[0]?.data_refreshed_at}`);
    for (const row of rowsOf(outcomes[read.name])) {
      const named = Object.entries(row.group).filter(([, value]) => typeof value === "string");
      const label = named.map(([key, value]) => `${key} ${value}`).join(", ") || "the month";
      log(
        `  ${label}: $${dollarsOf([row], "amount").toFixed(2)} (list $${dollarsOf([row], "list_amount").toFixed(2)})`,
      );
    }
  } catch {
    outcomes[read.name] = failed();
    log(`${read.name}: ${JSON.stringify(outcomes[read.name])}`);
  }
}

// The side reads, which tell a refusal of the month's cost apart: the older reports, the usage, the key list.
const sides: Partial<Record<SideReadName, object>> = {};
for (const read of SIDE_READS) {
  try {
    const body = await client.get<unknown>(read.path, {
      query: sideQueryOf(read, now),
      ...(read.beta ? { headers: { "anthropic-beta": ANALYTICS_BETA } } : {}),
    });
    sides[read.name] =
      read.name === "apiKeys" ? { status: 200 } : { status: 200, ...bodyShapeOf(body) };
  } catch {
    sides[read.name] = failed();
  }
  log(`${read.name}: ${JSON.stringify(sides[read.name])}`);
}

const checks = checksOf(organizationType, outcomes, now);
for (const { expects, held } of checks) log(`${held ? "as expected" : "DIFFERS"}: ${expects}`);

const shapeOf = (outcome: ReadOutcome | undefined) =>
  outcome === undefined || !("pages" in outcome)
    ? outcome
    : {
        status: outcome.status,
        pages: outcome.pages.length,
        rows: rowsOf(outcome).length,
        refreshedAt: outcome.pages[0]?.data_refreshed_at,
        fieldsSet: [
          ...new Set(
            rowsOf(outcome).flatMap(({ group }) =>
              Object.entries(group).flatMap(([key, value]) => (value === null ? [] : [key])),
            ),
          ),
        ],
      };
const report = {
  sentTo,
  when: now.toISOString(),
  keyKind,
  organizationType,
  reads: Object.fromEntries(READS.map(({ name }) => [name, shapeOf(outcomes[name])])),
  sides,
  checks,
  exchanges: exchanges.map(({ request, status, headers, body }) => ({
    request: { method: request.method, url: request.url, headers: request.headers },
    status,
    headers,
    bodyCharacters: body.length,
  })),
};
await writeFile(reportPath, `${withoutIds(JSON.stringify(report, null, 2))}\n`);
const recording = Object.fromEntries(
  READS.map(({ name }) => {
    const outcome = outcomes[name];
    const first = outcome !== undefined && "pages" in outcome ? outcome.pages[0] : undefined;
    return [name, first === undefined ? null : recordingOf(first)];
  }),
);
await writeFile(recordingPath, `${JSON.stringify(recording, null, 2)}\n`);
log(`wrote ${reportPath} and ${recordingPath}`);
