/**
 * Globs over paths relative to a folder, shared by the tools that pick files
 * with them and by the permission rules that match a call's path (ADR-0026).
 * Pure strings: nothing here reads a folder.
 */

/**
 * A glob as a regular expression over a whole path: `*` is any run of
 * characters but `/`, `?` one such character, `**` any run at all (and `**`
 * followed by a slash any number of folders, none included), and `{a,b}`
 * either word.
 * Everything else stands for itself.
 *
 * @throws {SyntaxError} when a `{` is not closed.
 */
export function globToRegExp(glob: string): RegExp {
  let source = "";
  let braces = false;
  for (let at = 0; at < glob.length; at += 1) {
    const character = glob.charAt(at);
    if (character === "*" && glob.charAt(at + 1) === "*") {
      const folders = glob.charAt(at + 2) === "/";
      source += folders ? "(?:[^/]*/)*" : ".*";
      at += folders ? 2 : 1;
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else if (character === "{" && !braces) {
      source += "(?:";
      braces = true;
    } else if (character === "}" && braces) {
      source += ")";
      braces = false;
    } else if (character === "," && braces) {
      source += "|";
    } else {
      source += character.replace(/[.+^$()|[\]\\{}]/, "\\$&");
    }
  }
  if (braces)
    throw new SyntaxError(`The glob ${JSON.stringify(glob)} opens a { it does not close.`);
  return new RegExp(`^${source}$`);
}
