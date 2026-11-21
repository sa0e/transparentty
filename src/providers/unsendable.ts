/**
 * What an adapter finds it cannot put on the wire, before anything is sent:
 * shared by the adapters that refuse such a request themselves, with words of
 * their own, rather than leave it to the provider.
 */

import { isRecord, type JsonObject } from "./json.ts";

/** A request holds something this adapter cannot put on the wire. Nothing was sent. */
export class UnsendableRequestError extends Error {
  override readonly name = "UnsendableRequestError";
}

/**
 * A call's input as an API that takes it as an object wants it. The text that
 * arrived empty is an empty object. `at` is the message's place, for the error.
 *
 * @throws {UnsendableRequestError} if the input is not a JSON object.
 */
export function inputObjectOf(text: string, at: number): JsonObject {
  let value: unknown;
  try {
    value = text.trim() === "" ? {} : JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (!isRecord(value)) {
    throw new UnsendableRequestError(
      `Message ${at + 1} holds a tool call whose input is not a JSON object, which the API would refuse.`,
    );
  }
  return value;
}
