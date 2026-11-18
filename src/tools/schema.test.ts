import { describe, expect, expectTypeOf, test } from "bun:test";
import { type Checked, type Infer, s } from "./schema.ts";

const timer = s.object({
  seconds: s.integer({ minimum: 1, maximum: 60, description: "How long to wait, in seconds" }),
});

const clock = s.object({
  zone: s.optional(s.string({ description: "An IANA time zone, such as Europe/Oslo" })),
});

/** Shaped like a search tool Milestone 6 may have, to use every kind at once. */
const search = s.object({
  pattern: s.string({ description: "A regular expression" }),
  path: s.optional(s.string()),
  ignoreCase: s.optional(s.boolean()),
  show: s.optional(s.enum(["lines", "files"])),
  globs: s.optional(s.array(s.string())),
});

const edits = s.object({
  edits: s.array(s.object({ path: s.string(), line: s.integer({ minimum: 1 }) })),
});

function problemsOf<T>(checked: Checked<T>): readonly string[] {
  return checked.ok ? [] : checked.problems;
}

describe("the JSON Schema it sends", () => {
  test("gives the timer's schema, every keyword named as the definition names it", () => {
    expect(timer.json).toEqual({
      type: "object",
      properties: {
        seconds: {
          type: "integer",
          minimum: 1,
          maximum: 60,
          description: "How long to wait, in seconds",
        },
      },
      required: ["seconds"],
      additionalProperties: false,
    });
  });

  test("writes its keys in the same order every time, so a request's bytes do not change", () => {
    expect(JSON.stringify(timer.json)).toBe(
      '{"type":"object","properties":{"seconds":{"type":"integer","minimum":1,"maximum":60,' +
        '"description":"How long to wait, in seconds"}},"required":["seconds"],"additionalProperties":false}',
    );
  });

  test("sends no `required` when every field is optional, as the probe's clock did", () => {
    expect(clock.json).toEqual({
      type: "object",
      properties: {
        zone: { type: "string", description: "An IANA time zone, such as Europe/Oslo" },
      },
      additionalProperties: false,
    });
  });

  test("gives each of the other kinds its own keywords", () => {
    expect(s.boolean({ description: "Match either case" }).json).toEqual({
      type: "boolean",
      description: "Match either case",
    });
    expect(s.enum(["lines", "files"]).json).toEqual({ type: "string", enum: ["lines", "files"] });
    expect(s.array(s.string(), { description: "Files" }).json).toEqual({
      type: "array",
      items: { type: "string" },
      description: "Files",
    });
    expect(s.integer().json).toEqual({ type: "integer" });
  });

  test("nests an object's schema inside an array's", () => {
    expect(edits.json).toMatchObject({
      properties: {
        edits: {
          type: "array",
          items: {
            type: "object",
            required: ["path", "line"],
            additionalProperties: false,
          },
        },
      },
    });
  });
});

describe("the check", () => {
  test("passes an input that fits, giving the value", () => {
    expect(timer.check({ seconds: 30 })).toEqual({ ok: true, value: { seconds: 30 } });
    expect(search.check({ pattern: "a+", show: "files", globs: ["*.ts"] })).toEqual({
      ok: true,
      value: { pattern: "a+", show: "files", globs: ["*.ts"] },
    });
  });

  test("leaves an optional field out of the value when the model left it out", () => {
    const checked = clock.check({});
    expect(checked).toEqual({ ok: true, value: {} });
    expect(checked.ok && "zone" in checked.value).toBe(false);
  });

  test("says a required field is missing", () => {
    expect(problemsOf(timer.check({}))).toEqual(['"seconds" is missing']);
  });

  test("refuses a field the definition does not name", () => {
    expect(problemsOf(timer.check({ seconds: 5, reason: "pause" }))).toEqual([
      '"reason" is not a field of this input',
    ]);
  });

  test("converts nothing: a number written as text is the wrong kind", () => {
    expect(problemsOf(timer.check({ seconds: "5" }))).toEqual([
      '"seconds" must be an integer, and it is a string',
    ]);
  });

  test("refuses null for an optional field, which the model can leave out instead", () => {
    expect(problemsOf(clock.check({ zone: null }))).toEqual([
      '"zone" must be a string, and it is null',
    ]);
  });

  test("shows a number or a boolean that is the wrong kind as it is", () => {
    expect(problemsOf(timer.check({ seconds: 1.5 }))).toEqual([
      '"seconds" must be an integer, and it is 1.5',
    ]);
    expect(problemsOf(timer.check({ seconds: true }))).toEqual([
      '"seconds" must be an integer, and it is true',
    ]);
    expect(problemsOf(search.check({ pattern: 7 }))).toEqual([
      '"pattern" must be a string, and it is 7',
    ]);
  });

  test("holds a whole number to its limits, which are allowed themselves", () => {
    expect(problemsOf(timer.check({ seconds: 0 }))).toEqual([
      '"seconds" must be at least 1, and it is 0',
    ]);
    expect(problemsOf(timer.check({ seconds: 90 }))).toEqual([
      '"seconds" must be at most 60, and it is 90',
    ]);
    expect(timer.check({ seconds: 1 }).ok).toBe(true);
    expect(timer.check({ seconds: 60 }).ok).toBe(true);
  });

  test("names the words a choice allows, and cuts a long wrong word short", () => {
    expect(problemsOf(search.check({ pattern: "a", show: "count" }))).toEqual([
      '"show" must be one of "lines", "files", and it is "count"',
    ]);
    const [problem] = problemsOf(search.check({ pattern: "a", show: "x".repeat(500) }));
    expect(problem).toBe(`"show" must be one of "lines", "files", and it is "${"x".repeat(40)}…"`);
  });

  test("does not copy text into a problem, since it may be a whole file", () => {
    const [problem] = problemsOf(search.check({ pattern: "a", ignoreCase: "secret text" }));
    expect(problem).toBe('"ignoreCase" must be a boolean, and it is a string');
  });

  test("reports every problem at once, in the order of the definition, unknown fields last", () => {
    expect(
      problemsOf(search.check({ extra: 1, pattern: 1, ignoreCase: "yes", globs: "*.ts" })),
    ).toEqual([
      '"pattern" must be a string, and it is 1',
      '"ignoreCase" must be a boolean, and it is a string',
      '"globs" must be an array, and it is a string',
      '"extra" is not a field of this input',
    ]);
  });

  test("sends an array's bounds on its count, and checks them before its items", () => {
    const options = s.array(s.string(), { minItems: 2, maxItems: 4 });
    expect(options.json).toEqual({
      type: "array",
      items: { type: "string" },
      minItems: 2,
      maxItems: 4,
    });
    expect(options.check(["a", "b"])).toEqual({ ok: true, value: ["a", "b"] });
    expect(problemsOf(options.check([1]))).toEqual([
      "the input must hold at least 2 items, and it holds 1",
    ]);
    expect(problemsOf(options.check(["a", "b", "c", "d", "e"]))).toEqual([
      "the input must hold at most 4 items, and it holds 5",
    ]);
  });

  test("names a field inside an array by its path", () => {
    const input = { edits: [{ path: "a.ts", line: 3 }, { path: 4, line: 0, note: "" }, {}] };
    expect(problemsOf(edits.check(input))).toEqual([
      '"edits[1].path" must be a string, and it is 4',
      '"edits[1].line" must be at least 1, and it is 0',
      '"edits[1].note" is not a field of this input',
      '"edits[2].path" is missing',
      '"edits[2].line" is missing',
    ]);
  });

  test("calls the whole input the input", () => {
    expect(problemsOf(timer.check([]))).toEqual([
      "the input must be an object, and it is an array",
    ]);
    expect(problemsOf(timer.check("{}"))).toEqual([
      "the input must be an object, and it is a string",
    ]);
    expect(problemsOf(timer.check(null))).toEqual(["the input must be an object, and it is null"]);
  });
});

describe("the type it gives", () => {
  test("is worked out from the definition, an optional field marked as one", () => {
    expectTypeOf<Infer<typeof timer>>().toEqualTypeOf<{ readonly seconds: number }>();
    expectTypeOf<Infer<typeof clock>>().toEqualTypeOf<{ readonly zone?: string }>();
    expectTypeOf<Infer<typeof search>>().toEqualTypeOf<{
      readonly pattern: string;
      readonly path?: string;
      readonly ignoreCase?: boolean;
      readonly show?: "lines" | "files";
      readonly globs?: readonly string[];
    }>();
    expectTypeOf<Infer<typeof edits>>().toEqualTypeOf<{
      readonly edits: readonly { readonly path: string; readonly line: number }[];
    }>();
  });

  test("is the type of the value a passing check gives", () => {
    const checked = timer.check({ seconds: 5 });
    if (checked.ok) expectTypeOf(checked.value).toEqualTypeOf<{ readonly seconds: number }>();
    expect(checked.ok).toBe(true);
  });
});
