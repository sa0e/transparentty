/**
 * What a provider's own account says has been spent (ADR-0056): read by an
 * adapter with a key of its own, apart from any model call, and recorded as
 * the account gave it. The port and its types, and the fold of its events
 * the page draws from; pure.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
import type { CallOptions } from "./provider.ts";

/** A model's share of the month; `model` is `null` for cost no model made. */
export type ModelSpend = { readonly model: string | null; readonly spent: number };

/** The month so far, in US dollars, as the account gives it: after discounts, before credits. */
export type MonthSpend = {
  /** The month read, in UTC: `2026-11`. */
  readonly month: string;
  readonly spent: number;
  /** The largest first. */
  readonly byModel: readonly ModelSpend[];
  /** Where the account's complete data ends (RFC 3339); absent when it gave none. */
  readonly refreshedAt?: string;
};

export interface AccountReader {
  /** The provider whose account it reads, as its `Provider` is named: `anthropic`. */
  readonly provider: string;
  /**
   * Reads the month `now` falls in, from its first day at 00:00 UTC.
   *
   * @throws as a provider's call throws: `ApiError`, `NetworkError`, a malformed response, or the call's abort.
   */
  readMonth(now: Date, options?: CallOptions): Promise<MonthSpend>;
}

/** What the log says of the account, for the page (ADR-0056). */
export type AccountState = {
  /** An asking says a key is set; a save that cleared the key says none is. */
  readonly keyed: boolean;
  /** The newest asking, while nothing has come of it. */
  readonly asking?: EventId;
  /** The newest month read, and when it came. */
  readonly read?: MonthSpend & { readonly at: number };
  /** Why the newest asking came to nothing, when it did; a month read clears it. */
  readonly failed?: { readonly message: string; readonly at: number };
};

export const NO_ACCOUNT: AccountState = { keyed: false };

export function applyAccountEvent(state: AccountState, event: AgentEvent): AccountState {
  switch (event.kind) {
    case "account_read_asked":
      return { ...state, keyed: true, asking: event.id };
    case "account_read": {
      const { kind, provider, id, time, parent, ...month } = event;
      const { asking, failed, ...rest } = state;
      return { ...rest, ...(asking === parent ? {} : { asking }), read: { ...month, at: time } };
    }
    case "account_not_read": {
      const { asking, ...rest } = state;
      return {
        ...rest,
        ...(asking === event.parent ? {} : { asking }),
        failed: { message: event.error.message, at: event.time },
      };
    }
    case "settings_saved":
      return event.changed.some(
        (change) =>
          change.name === "ANTHROPIC_ADMIN_KEY" &&
          "secret" in change &&
          change.secret === "cleared",
      )
        ? NO_ACCOUNT
        : state;
    case "session_started":
      // A saved session opened again: what an earlier run read is not this one's.
      return event.resumedAfter === undefined ? state : NO_ACCOUNT;
    default:
      return state;
  }
}

/** The month `now` falls in, in UTC: `2026-11`. */
export function monthOf(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
