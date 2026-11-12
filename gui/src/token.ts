/**
 * How the page comes by the token and where it keeps it.
 *
 * The agent prints an address ending in `#token=…`. The part after `#` stays
 * in the browser: it is never sent to a server. The page moves the token out
 * of the address bar into storage that lasts as long as the tab does.
 */

const KEY = "transparentty.token";

/** The parts of the browser this needs, so tests can pass stand-ins. */
export type Page = {
  /** Read each time it is needed: the address can change while the page is open. */
  readonly location: { readonly hash: string; readonly pathname: string; readonly search: string };
  readonly history: { replaceState(data: unknown, unused: string, url: string): void };
  readonly storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  /** Where the browser announces that the part of the address after `#` changed. */
  readonly events: {
    addEventListener(type: "hashchange", listener: () => void): void;
    removeEventListener(type: "hashchange", listener: () => void): void;
  };
};

/** The token in an address's fragment, if it has one. */
export function tokenFromFragment(fragment: string): string | undefined {
  const token = new URLSearchParams(fragment.replace(/^#/, "")).get("token");
  return token === null || token === "" ? undefined : token;
}

/** The token from the address if it carries one, otherwise the one this tab already holds. */
export function takeToken(page: Page): string | undefined {
  const fromAddress = tokenFromFragment(page.location.hash);
  if (fromAddress === undefined) return page.storage.getItem(KEY) ?? undefined;

  page.storage.setItem(KEY, fromAddress);
  // Out of the address bar, so it is not copied, bookmarked or read over a shoulder.
  page.history.replaceState(null, "", page.location.pathname + page.location.search);
  return fromAddress;
}

/**
 * Takes a token that arrives in the address while the page is already open.
 * A browser does not load a page again when only the part after `#` changes,
 * so pasting the printed address into a tab that shows the page ends up here.
 * Returns a function that stops watching.
 */
export function watchForToken(page: Page, onToken: (token: string) => void): () => void {
  const check = (): void => {
    if (tokenFromFragment(page.location.hash) === undefined) return;
    const token = takeToken(page);
    if (token !== undefined) onToken(token);
  };
  page.events.addEventListener("hashchange", check);
  return () => page.events.removeEventListener("hashchange", check);
}

export function keepToken(page: Page, token: string): void {
  page.storage.setItem(KEY, token);
}

export function forgetToken(page: Page): void {
  page.storage.removeItem(KEY);
}
