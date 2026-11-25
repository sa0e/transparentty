/**
 * Permission rules (ADR-0026): what a rule says, and how a call is decided by
 * them. A rule matches a call by its tool and its main argument, which the
 * tool works out (`Tool.target`): a path, as every link leads, relative to
 * the folder, or a command's text. Deny rules are checked before allow
 * rules, and the first that matches decides; when none does, the user is
 * asked. The built-in list (`.env`, `.git`) is the folder's, beneath every
 * rule, and no rule lifts it.
 *
 * Everything here is strings: the core reads no file and runs no shell.
 */

import type { ProfileRules } from "./agent-event.ts";
import { globToRegExp } from "./glob.ts";

export type Rule = {
  /** Chosen by the user; every decision the rule makes names it. */
  readonly id: string;
  readonly effect: "allow" | "deny";
  /** The tool it is about. Left out: any tool, which for a path is any file tool and for a command `run_command`. */
  readonly tool?: string;
  /** A glob over the path, relative to the folder. It matches a path, or any folder the path lies in. */
  readonly path?: string;
  /** A command's first words, as whole words. */
  readonly command?: string;
  /** For a deny rule: what the model reads after "Denied by rule <id>:". */
  readonly reason?: string;
};

/**
 * The tools that ask the user first: those that do not only read, but for
 * `remember`, which writes its agent's memory alone. A profile names these in
 * its rules (ADR-0046), and the page offers a choice for each; the tools'
 * test keeps the list true.
 */
export const ASKS_FIRST: readonly string[] = ["edit_file", "write_file", "run_command"];

/** A call's main argument, as its tool works it out. */
export type Target = { readonly path: string } | { readonly command: string };

/** Which kind of main argument a tool gives, so a rule for it can be checked before any call. */
export type Argument = "path" | "command";

/** A tool as the check of the rules sees it: its name, and what it is matched by, if anything. */
export type RuledTool = { readonly name: string; readonly argument?: Argument };

/** A deny rule's path, as one call's walk is told it: what lies under it is left out. */
export type Hiding = { readonly rule: string; readonly path: string };

/** The rules of a run, their globs read once. */
export type RuleBook = {
  /** The rule that decides a call, if any: the first deny rule that matches, else the first allow rule. */
  decide(tool: string, target: Target | undefined): Rule | undefined;
  /** The paths a walk by this tool leaves out: every deny rule with a path that covers the tool. */
  hiding(tool: string): readonly Hiding[];
};

/**
 * Reads the rules once. A rule that names no tool, path or command matches
 * nothing; a rule with both a path and a command matches nothing either,
 * since no call has both. The rules file refuses both (increment 2).
 *
 * @throws {SyntaxError} when a rule's path opens a `{` it does not close.
 */
export function ruleBook(rules: readonly Rule[]): RuleBook {
  const read = rules.map((rule) => ({
    rule,
    path: rule.path === undefined ? undefined : globToRegExp(rule.path),
    words: rule.command === undefined ? undefined : wordsOf(rule.command),
  }));
  type Read = (typeof read)[number];
  const matches = ({ rule, path, words }: Read, tool: string, target?: Target): boolean => {
    if (rule.tool !== undefined && rule.tool !== tool) return false;
    if (path === undefined && words === undefined) return rule.tool !== undefined;
    if (
      path !== undefined &&
      !(target !== undefined && "path" in target && within(path, target.path))
    )
      return false;
    if (words === undefined) return true;
    if (target === undefined || !("command" in target)) return false;
    // An allow rule takes one simple command only; a deny rule sees every part of a chain.
    if (rule.effect === "allow")
      return isSimple(target.command) && startsWith(target.command, words);
    return partsOf(target.command).some((part) => startsWith(part, words));
  };
  return {
    decide(tool, target) {
      const first = (effect: Rule["effect"]) =>
        read.find((each) => each.rule.effect === effect && matches(each, tool, target))?.rule;
      return first("deny") ?? first("allow");
    },
    hiding(tool) {
      return rules.flatMap(({ id, effect, tool: named, path }) =>
        effect === "deny" && path !== undefined && (named === undefined || named === tool)
          ? [{ rule: id, path }]
          : [],
      );
    },
  };
}

/** A profile, as far as its rules go: its name, which names them, and the rules. */
export type Profiled = { readonly name: string; readonly rules?: ProfileRules };

/**
 * A profile's rules as rules of the run's kind (ADR-0046): one per tool,
 * named by the profile and the tool, as `coder:write_file`. With `denyOnly`,
 * the deny rules alone, as the profile a boss names for its subagent gives.
 */
export function profileRules(agent: Profiled, denyOnly: boolean): Rule[] {
  return Object.entries(agent.rules ?? {}).flatMap(([tool, effect]): Rule[] =>
    denyOnly && effect === "allow" ? [] : [{ id: `${agent.name}:${tool}`, effect, tool }],
  );
}

/**
 * The profile rules an agent's calls are decided by (ADR-0046, decision 2,
 * as changed on 2026-11-25). An agent the user started has its profile's in
 * full. A subagent has its boss's in full, and the profile its boss named for
 * it adds its deny rules alone: a subagent may do without asking what its boss
 * may, never more, so the model cannot choose a profile to escape an ask. A
 * rule both profiles give, as when they are one profile, is kept once.
 */
export function agentRules(
  own: Profiled | undefined,
  boss?: { readonly profile: Profiled | undefined },
): Rule[] {
  const inherited = boss?.profile === undefined ? [] : profileRules(boss.profile, false);
  const named = new Set(inherited.map(({ id }) => id));
  const mine = own === undefined ? [] : profileRules(own, boss !== undefined);
  return [...inherited, ...mine.filter(({ id }) => !named.has(id))];
}

/**
 * Every reason a run's rules cannot be used, each naming its rule by place
 * and id (the owner's choice: strict, increment 2). A rule that could never
 * match is refused, since one that matches nothing looks like a protection it
 * is not, and so is one that would match more than it says. Empty when the
 * rules are fit to use. A rule that could not be read at all stands as
 * `undefined`, so the others keep their places.
 */
export function problemsOf(
  rules: readonly (Rule | undefined)[],
  tools: readonly RuledTool[],
): string[] {
  const names = tools.map(({ name }) => name).join(", ");
  const firstWith = new Map<string, number>();
  return rules.flatMap((rule, at) => {
    if (rule === undefined) return [];
    const { id, effect, tool, path, command, reason } = rule;
    const problems: string[] = [];
    if (id.trim() === "") problems.push("its id is empty");
    const earlier = firstWith.get(id);
    if (earlier === undefined) firstWith.set(id, at);
    else problems.push(`its id is the id of rules[${earlier}] too`);
    if (tool === undefined && path === undefined && command === undefined)
      problems.push("it names no tool, path or command; a rule names at least one");
    if (path !== undefined && command !== undefined)
      problems.push("it has both a path and a command; a call has one or the other");
    if (path?.trim() === "") problems.push("its path is empty");
    if (command?.trim() === "") problems.push("its command is empty");
    if (reason !== undefined && effect === "allow")
      problems.push(
        "it has a reason, which only a deny rule gives: the model reads it after a denial",
      );
    if (path !== undefined) {
      try {
        globToRegExp(path);
      } catch (error) {
        // Its own message ends a sentence; the label's full stop ends this one.
        problems.push((error instanceof Error ? error.message : String(error)).replace(/\.$/, ""));
      }
    }
    const named = tools.find(({ name }) => name === tool);
    if (tool !== undefined && named === undefined)
      problems.push(`${JSON.stringify(tool)} is not a tool of this run; the tools are ${names}`);
    const wanted = argumentOf(rule);
    if (named !== undefined && wanted !== undefined && named.argument !== wanted) {
      problems.push(
        named.argument === undefined
          ? `${named.name} has no path or command; a rule names it alone`
          : `${named.name} is matched by its ${named.argument}, not a ${wanted}`,
      );
    }
    const label = `rules[${at}]${id.trim() === "" ? "" : ` (${JSON.stringify(id)})`}`;
    return problems.map((problem) => `${label}: ${problem}.`);
  });
}

/**
 * Why no rule can be made from an ask (increment 3). A command's rule needs
 * the words it allows, which must begin the command and cannot be widened
 * past one simple command; a path must be plain, or the rule would read it
 * as a glob.
 */
export type NoRule = "needs_words" | "not_its_words" | "not_simple" | "no_rule";

/**
 * What a rule made from an ask matches (the owner's choices, increment 3):
 * for a file, its folder, `src/core/**`, or the file alone when it lies at
 * the top of the folder, whose folder is the whole project; for a command,
 * the words the user names, which must begin it.
 */
export function argumentFromAsk(
  target: Target | undefined,
  words: string | undefined,
): { readonly path: string } | { readonly command: string } | { readonly refused: NoRule } {
  if (target === undefined) return { refused: "no_rule" };
  if ("path" in target) {
    if (words !== undefined) return { refused: "not_its_words" };
    const slash = target.path.lastIndexOf("/");
    const path = slash === -1 ? target.path : `${target.path.slice(0, slash)}/**`;
    return /[*?{]/.test(target.path) ? { refused: "no_rule" } : { path };
  }
  if (words === undefined) return { refused: "needs_words" };
  if (!isSimple(target.command)) return { refused: "not_simple" };
  const named = wordsOf(words);
  if (named.join("") === "" || !startsWith(target.command, named))
    return { refused: "not_its_words" };
  return { command: named.join(" ") };
}

/**
 * For a walk: the id of the first rule that leaves a path out, if any.
 *
 * @throws {SyntaxError} as `ruleBook` does.
 */
export function hiderOf(hiding: readonly Hiding[]): (path: string) => string | undefined {
  const read = hiding.map(({ rule, path }) => ({ rule, glob: globToRegExp(path) }));
  return (path) => read.find(({ glob }) => within(glob, path))?.rule;
}

/** What a rule matches a call by, if it names more than a tool. */
function argumentOf({ path, command }: Rule): Argument | undefined {
  if (path !== undefined) return "path";
  return command === undefined ? undefined : "command";
}

/** Whether the glob matches the path or a folder it lies in, so `secrets` covers what `secrets/` holds. */
function within(glob: RegExp, path: string): boolean {
  const parts = path.split("/");
  return parts.some((_, at) => glob.test(parts.slice(0, at + 1).join("/")));
}

/**
 * Whether a command is one simple command: nothing that chains another to it
 * (`;`, `&`, `&&`, `|`, `||`, a line break), runs one inside it (a backtick,
 * `$(`) or redirects it (`<`, `>`). Quotes are not read, so `"a;b"` counts
 * as a chain, which errs towards asking.
 */
export function isSimple(command: string): boolean {
  return !/[;&|`<>\n\r]|\$\(/.test(command);
}

/**
 * A command cut where another may begin: at the operators `isSimple` names
 * and at parentheses and braces. Only what is written is seen: `env rm` or
 * `bash -c "rm …"` does not begin with `rm` (the owner's choice), and goes
 * on to the allow rules and the user.
 */
export function partsOf(command: string): string[] {
  return command.split(/[;&|`\n\r(){}]/);
}

function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/);
}

function startsWith(command: string, words: readonly string[]): boolean {
  const given = wordsOf(command);
  return words.every((word, at) => given[at] === word);
}
