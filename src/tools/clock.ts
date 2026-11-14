/**
 * The clock: the date and time the model cannot know, in a time zone when
 * asked (ADR-0023, decision 1). It reads nothing but the time, which is handed
 * in, and writes nothing.
 */

import type { Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { s } from "./schema.ts";

export function createClock(now: () => Date): Tool {
  return defineTool({
    name: "clock",
    description:
      "The current date and time, as ISO 8601 with its offset from UTC, with the weekday and the time zone. " +
      "Give a time zone for the time there; leave it out for this machine's own zone.",
    input: s.object({
      zone: s.optional(s.string({ description: "An IANA time zone, such as Europe/Oslo" })),
    }),
    readOnly: true,
    run: async ({ zone }) => {
      const format = formatIn(zone);
      if (format === undefined) {
        const text = `${JSON.stringify(zone)} is not a time zone this machine knows. Use an IANA name, such as Europe/Oslo.`;
        return { text, failed: true };
      }
      return { text: timeIn(format, now()), failed: false };
    },
  });
}

/** A format for the zone, or none if the runtime does not know it. A name in the wrong case is corrected. */
function formatIn(zone: string | undefined): Intl.DateTimeFormat | undefined {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      ...(zone === undefined ? {} : { timeZone: zone }),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      weekday: "long",
      timeZoneName: "longOffset",
    });
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/** `2026-11-13T14:05:09+01:00 (Friday, Europe/Oslo)`. */
function timeIn(format: Intl.DateTimeFormat, date: Date): string {
  const parts = format.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((each) => each.type === type)?.value ?? "";
  // The offset comes as "GMT+01:00", or as "GMT" alone where it is zero.
  const offset = part("timeZoneName").replace(/^GMT/, "") || "+00:00";
  const iso = `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}${offset}`;
  return `${iso} (${part("weekday")}, ${format.resolvedOptions().timeZone})`;
}
