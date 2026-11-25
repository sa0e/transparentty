/**
 * The endpoint's prices (ADR-0056): none. It is the owner's own server, so
 * every model it offers is free.
 */

import type { PriceTable } from "../../core/cost.ts";

export const ENDPOINT_PRICES: PriceTable = {
  asOf: "2026-11-24",
  source: "ADR-0056: the endpoint is the owner's own server",
  unlisted: "free",
  models: [],
};
