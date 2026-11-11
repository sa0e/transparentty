/** Helpers for reading JSON that came off the wire, which is untrusted until checked. */

export type JsonObject = Record<string, unknown>;

/** True for a JSON object: not `null`, not an array, not a primitive. */
export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
