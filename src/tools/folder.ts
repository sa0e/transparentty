/**
 * The folder the file tools work in, and the checks every path from the
 * model passes before a tool opens it (ADR-0025, decision 7).
 *
 * A path is resolved inside the folder, any link on it is followed and the
 * result checked again, and both the path given and the path a link leads to
 * are checked against the deny list. What fails says why, in words the model
 * reads. `/proc` and the program's own environment are outside the folder, so
 * no read tool reaches them.
 */

import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type Folder = {
  /** The folder's absolute path, with any link on it followed. */
  readonly root: string;
  /** Where a path from the model leads, if a tool may open it. */
  resolve(path: string): Promise<Resolved>;
};

export type Resolved =
  | {
      readonly ok: true;
      /** The absolute path, every link followed: what the tool opens. */
      readonly real: string;
      /** The path as the model should see it, relative to the folder. */
      readonly shown: string;
    }
  | { readonly ok: false; readonly problem: string };

/** @throws the system's error if `root` does not exist. */
export async function openFolder(root: string): Promise<Folder> {
  const real = await realpath(root);
  const within = (path: string): string | undefined => {
    if (path !== real && !path.startsWith(real + sep)) return undefined;
    return relative(real, path) || ".";
  };

  return {
    root: real,
    async resolve(path) {
      const given = JSON.stringify(path);
      const shown = within(isAbsolute(path) ? resolve(path) : resolve(real, path));
      if (shown === undefined)
        return refused(`${given} is outside the folder this agent works in.`);
      if (isDenied(shown))
        return refused(`${given} is on the deny list: no tool reads or writes it.`);
      let followed: string;
      try {
        followed = await realpath(resolve(real, shown));
      } catch (error) {
        return refused(
          missing(error)
            ? `There is nothing at ${given}.`
            : `${given} cannot be opened (${codeOf(error)}).`,
        );
      }
      const leadsTo = within(followed);
      if (leadsTo === undefined)
        return refused(`${given} is a link that leads outside the folder.`);
      if (isDenied(leadsTo)) {
        return refused(
          `${given} leads to ${leadsTo}, which is on the deny list: no tool reads or writes it.`,
        );
      }
      return { ok: true, real: followed, shown };
    },
  };
}

/**
 * Whether no tool may read or write the path: `.env` and `.env.*`, wherever
 * they are and in any case, except `.env.example`, which holds no secret.
 */
export function isDenied(path: string): boolean {
  return path.split(/[\\/]/).some((part) => {
    const name = part.toLowerCase();
    return name !== ".env.example" && (name === ".env" || name.startsWith(".env."));
  });
}

function refused(problem: string): Resolved {
  return { ok: false, problem };
}

function missing(error: unknown): boolean {
  const code = codeOf(error);
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The system's code for a failure, such as `EACCES`, without the message, which names absolute paths. */
export function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "an unknown error";
}
