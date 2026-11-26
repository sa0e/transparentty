import type { AgentEvent, ErrorDescription, EventId, UsageReport } from "../core/agent-event.ts";
import type { Question } from "../core/question.ts";
import type { Rule } from "../core/rules.ts";
import type { ToolOutcome } from "../core/tool.ts";
import { type CostTotals, NO_COSTS, type TokenTotals } from "../core/totals.ts";
import { MAX_CONTINUATIONS } from "../core/turn.ts";
import { indent } from "./text.ts";

/**
 * Notes printed around a model's reply: the things that are part of the
 * response but not part of the answer, and would otherwise pass unseen.
 */

/**
 * One line stating what a response cost, including the share spent on
 * thinking. A provider may count nothing; then the line says so, and a count
 * it left out is a question mark, never 0.
 */
export function formatUsage(usage: UsageReport): string {
  const { inputTokens, outputTokens } = usage;
  if (inputTokens === undefined && outputTokens === undefined) {
    return "[tokens] not counted by the provider\n";
  }
  const thinking = usage.thinkingTokens === undefined ? "" : ` (${usage.thinkingTokens} thinking)`;
  const parts = [`${inputTokens ?? "?"} in`, `${outputTokens ?? "?"} out${thinking}`];

  if (usage.cacheReadTokens !== undefined || usage.cacheWriteTokens !== undefined) {
    const read = usage.cacheReadTokens ?? "n/a";
    const written = usage.cacheWriteTokens ?? "n/a";
    parts.push(`cache: ${read} read, ${written} written`);
  }
  return `[tokens] ${parts.join(" · ")}\n`;
}

/**
 * One line with a conversation's totals so far (ADR-0031): its requests, and
 * its input sent at the full price, read from the cache and written to it;
 * then what they cost at list prices, when a price is known (ADR-0056).
 */
export function formatTotals(
  conversation: EventId,
  totals: TokenTotals,
  costs: CostTotals = NO_COSTS,
): string {
  const requests = `${totals.requests} request${totals.requests === 1 ? "" : "s"}`;
  const hour = totals.writtenHour === 0 ? "" : ` (${totals.writtenHour} for an hour)`;
  const uncounted = totals.uncounted === 0 ? "" : ` · ${totals.uncounted} not counted`;
  return `[conversation ${conversation} so far: ${requests} · ${totals.sent} sent at full price · ${totals.read} read from the cache · ${totals.written} written to it${hour} · ${totals.generated} generated${uncounted}${costText(costs)}]\n`;
}

/**
 * What the calls cost, as the line's last part: an estimate when some were
 * priced, saying how many had no price; "free" when all were free; nothing
 * when no price is known, as for a provider with no table.
 */
function costText({ priced, free, unpriced, total }: CostTotals): string {
  if (priced > 0) {
    const unknown = unpriced === 0 ? "" : `, ${unpriced} with no price`;
    return ` · about ${dollarsText(total)} at list prices${unknown}`;
  }
  return free > 0 && unpriced === 0 ? " · free" : "";
}

/** Dollars to the cent, or to a hundredth of a cent under a dollar, where most calls are. */
export function dollarsText(dollars: number): string {
  return `$${dollars.toFixed(dollars < 1 ? 4 : 2)}`;
}

/** One line for a tool the model asks for, once its call has ended: the tool's name and its input as it arrived. */
export function formatToolCall(name: string, input: string): string {
  return input === "" ? `[asks for ${name}]\n` : `[asks for ${name} ${input}]\n`;
}

/** How much of a result is printed; the rest is counted, not shown. */
const RESULT_SHOWN = 500;

/** One line for a run that ended: what the tool gave back, that it failed, or that it was stopped. */
export function formatToolRun(name: string, outcome: ToolOutcome): string {
  switch (outcome.kind) {
    case "done":
      return `[${name}: ${shortened(outcome.text)}]\n`;
    case "failed":
      return `[${name} failed: ${shortened(outcome.text)}]\n`;
    case "cancelled":
      return `[${name} stopped]\n`;
  }
}

/** One line for a call that was not run, and why. */
export function formatToolSkipped(
  name: string,
  reason: "stopped" | "round_limit",
  rounds: number,
): string {
  const why =
    reason === "stopped"
      ? "the turn was stopped first"
      : `this prompt reached its limit of ${rounds} rounds`;
  return `[${name} not run: ${why}]\n`;
}

/** How many lines of a previewed diff the terminal shows; the rest are counted. */
export const DIFF_SHOWN = 40;

/**
 * Says that a call needs a decision, with what it would do and its diff
 * under the line. A rule, a client of the local server, or nobody makes it,
 * which the next line says (ADR-0026).
 */
export function formatPermissionAsked(
  name: string,
  preview?: { readonly summary: string; readonly change?: { readonly diff: string } },
): string {
  const head = `[${name} needs a decision${preview === undefined ? "" : `: ${preview.summary}`}]\n`;
  const diff = preview?.change?.diff ?? "";
  if (diff === "") return head;
  const lines = diff.split("\n");
  const shown = lines.slice(0, DIFF_SHOWN);
  const more = lines.length - shown.length;
  const rest = more > 0 ? [`… ${more} more ${more === 1 ? "line" : "lines"} of the diff`] : [];
  return `${head}${indent([...shown, ...rest].join("\n"))}\n`;
}

/** Names the rules that decide calls before they wait, and the file they came from. */
export function formatRulesInForce(
  file: string,
  rules: readonly { readonly id: string }[],
): string {
  const count = `${rules.length} ${rules.length === 1 ? "rule" : "rules"}`;
  return `[${count} from ${file}: ${rules.map(({ id }) => id).join(", ")}]\n`;
}

/** Names a rule Always allow made, and what it allows until the program stops. */
export function formatRuleAdded({ id, tool, path, command }: Rule): string {
  const on = path ?? (command === undefined ? undefined : JSON.stringify(command));
  const what = [tool ?? "any tool", ...(on === undefined ? [] : [on])].join(" ");
  return `[rule ${id} made for this run: allow ${what}]\n`;
}

/** Says how a wait for permission was answered; the user's words, if any, quoted as they came. */
export function formatPermissionAnswered(
  name: string,
  {
    answer,
    by,
    rule,
    text,
  }: {
    readonly answer: "allow" | "deny";
    readonly by: "client" | "nobody" | "rule";
    readonly rule?: string;
    readonly text?: string;
  },
): string {
  const ruled = by === "rule" && rule !== undefined ? ` by rule ${rule}` : "";
  if (answer === "allow") return `[${name} allowed${ruled}]\n`;
  if (by === "nobody") return `[${name} denied: nobody can answer in this run]\n`;
  const said = text === undefined ? "" : `: ${JSON.stringify(text)}`;
  return `[${name} denied${ruled}${said}]\n`;
}

/**
 * One line per question an `ask_user` run puts, with its options (ADR-0038).
 * The answers are in the run's own line, its result.
 */
export function formatQuestionAsked(questions: readonly Question[]): string {
  return questions
    .map(({ question, options }) => {
      const labels = options.map(({ label }) => label).join(" · ");
      return `[ask_user asks: ${question} ${labels} · or in your own words]\n`;
    })
    .join("");
}

/** Says that a reply reached its output limit, and which prompt file the harness sent it, which time in the turn (ADR-0043). */
export function formatHarnessMessage(prompt: string, count: number): string {
  return `[the reply reached its output limit; sent ${prompt}.md, ${count} of ${MAX_CONTINUATIONS}]\n`;
}

/** Says why relief was asked for, against what, and with which prompt file (ADR-0044). */
export function formatReliefStarted(
  event: Extract<AgentEvent, { kind: "relief_started" }>,
): string {
  const why =
    event.reason === "ceiling"
      ? `the context is about ${event.held} of the window's ${event.window} tokens, past its ceiling of ${event.ceiling}`
      : `the request was refused as longer than the window's ${event.window} tokens`;
  return `[relief: ${why}; asking ${event.provider} · ${event.model} for a summary with ${event.prompt}.md]\n`;
}

/** Says that relief's summary now stands in for the turn so far, and how long it is. */
export function formatReliefApplied(text: string): string {
  return `[relief: the summary, ${text.length} characters, now stands in for the turn so far]\n`;
}

/** Says why relief put no summary in place. */
export function formatReliefFailed(event: Extract<AgentEvent, { kind: "relief_failed" }>): string {
  const why =
    event.why === "failed"
      ? `the call failed: ${event.error?.message ?? "no reason given"}`
      : event.why === "empty"
        ? "the answer held no text"
        : event.why === "asked_for_tools"
          ? "the answer asked for a tool"
          : "the summary was no shorter than what it would replace";
  return `[relief: no summary put in place; ${why}]\n`;
}

/** The next prompt the reply that ended a turn suggested (ADR-0055). */
export function formatPromptSuggested(text: string): string {
  return `[suggests: ${text}]\n`;
}

/** The title the reply that ended a session's first turn gave the session (ADR-0059). */
export function formatSessionTitled(title: string): string {
  return `[session title: ${title}]\n`;
}

/** Says that a prompt made as many model calls as it may, and the turn ended there. */
export function formatRoundLimit(rounds: number): string {
  return `[this prompt reached its limit of ${rounds} rounds, so the turn ends here]\n`;
}

function shortened(text: string): string {
  const more = text.length - RESULT_SHOWN;
  return more <= 0 ? text : `${text.slice(0, RESULT_SHOWN)}… (${more} more characters)`;
}

/** States why the model stopped, for a reason other than having finished its turn. */
export function formatStopReason(stopReason: string): string {
  return `[the model stopped with reason: ${stopReason}]\n`;
}

/** Says that a reply was cut at the end of the model's window, in the provider's word too (ADR-0044). */
export function formatWindowReached(stopReason: string): string {
  return `[the reply reached the model's window: ${stopReason}]\n`;
}

/**
 * One line saying why no reply was obtained, with the underlying cause when
 * there is one, and the wait the provider asked for when it asked for one. A
 * request refused as longer than the model's window says so first (ADR-0044).
 */
export function formatFailure(error: ErrorDescription): string {
  const window = error.window === true ? "[longer than the model's window] " : "";
  const asked =
    error.retryAfterMs === undefined
      ? ""
      : ` The provider asked to wait ${seconds(error.retryAfterMs)}.`;
  return `${window}${reason(error)}${asked}\n`;
}

/** What went wrong, and what was behind it when that is known. */
function reason(error: ErrorDescription): string {
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${error.message}${cause}`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Says that an attempt failed and why, and when the same request goes out again. */
export function formatRetry(retry: Extract<AgentEvent, { kind: "retry_scheduled" }>): string {
  const { attempt, maxAttempts, waitMs, waitFrom, error } = retry;
  const why = waitFrom === "provider" ? ", as the provider asked" : "";
  return (
    `[attempt ${attempt - 1} failed: ${reason(error)}]\n` +
    `[trying again in ${seconds(waitMs)}${why}: attempt ${attempt} of ${maxAttempts}]\n`
  );
}

/** Heads a reply, or what is printed about a call, in another conversation than the first. */
export function formatConversation(conversation: EventId): string {
  return `[conversation ${conversation}]\n`;
}

/** Says that a protocol client asked for the reply to be stopped. */
export function formatCancelRequest(what: "reply" | "run" = "reply"): string {
  return `[a client asked to stop the ${what}]\n`;
}

/** Says that the reply ends here because it was stopped, so what was printed is not all of it. */
export function formatCancelled(): string {
  return "[cancelled: the reply was stopped before it ended]\n";
}

/** Flags a content block the harness received but does not know how to show. */
export function formatUnrecognizedBlock(wireType: string): string {
  return `[unrecognized content block "${wireType}": run with --wire to see it]\n`;
}

/** Flags stream events of a type the harness does not know, and how many of them arrived. */
export function formatUnrecognizedEvents(providerType: string, count: number): string {
  const times = count === 1 ? "" : ` ×${count}`;
  return `[unrecognized stream event "${providerType}"${times}: run with --wire to see it]\n`;
}
