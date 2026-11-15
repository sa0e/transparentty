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

/** A call's main argument, as its tool works it out. */
export type Target = { readonly path: string } | { readonly command: string };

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

/**
 * For a walk: the id of the first rule that leaves a path out, if any.
 *
 * @throws {SyntaxError} as `ruleBook` does.
 */
export function hiderOf(hiding: readonly Hiding[]): (path: string) => string | undefined {
  const read = hiding.map(({ rule, path }) => ({ rule, glob: globToRegExp(path) }));
  return (path) => read.find(({ glob }) => within(glob, path))?.rule;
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
