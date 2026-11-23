/**
 * Where the window's page may go (ADR-0033): only to the agent's own origin,
 * the same scheme, host and port as the address the window opened. Another
 * place, another program on loopback included, would be given the bridge.
 */

/** Whether a navigation the page started, to `url`, stays on the agent at `address`; a URL that does not parse does not. */
export function staysOnAgent(url: string, address: string): boolean {
  const to = originOf(url);
  return to !== undefined && to === originOf(address);
}

/** The origin of `url`; `undefined` when it does not parse or has no origin of its own, as a `data:` address has none. */
function originOf(url: string): string | undefined {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? undefined : origin;
  } catch {
    return undefined;
  }
}
