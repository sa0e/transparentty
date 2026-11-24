# ADR-0045: A reply is drawn as Markdown by elements of ours, and never becomes markup

**Status:** Accepted
**Date:** 2026-11-20
**Deciders:** Project owner

## Context

On 2026-11-20 the owner asked that the Agent panel draw a model's reply as Markdown, so that the models can answer in it. Until then the panel put a reply's text in one paragraph, as typed, so `##`, `**` and a table's pipes showed as characters.

[ADR-0010](0010-gui-in-react-served-by-the-agent.md) left one question open for this: how model output becomes markup without becoming script. A known debt adds to it. The page keeps its token in `sessionStorage`, where a script running in the page could read it. The page's content policy and its text-only drawing are the whole defence. [ADR-0007](0007-graphical-interface-in-web-technology.md), decision 7, lets the GUI take a renderer for Markdown as a dependency, with a stated reason, in an ADR at the point it is added.

What the page already has:

- **The content policy:** `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'`, with no frames and no forms.
- **The desktop window refuses new windows and any navigation away from loopback** (`desktop/src/main.ts`). A link clicked in a reply would do nothing there.

What `marked` 18.1.3's parser does, tried on 2026-11-20:

- **Text comes back unescaped:** `a < b && c` is as typed.
- **HTML stays text:** in a line and on its own, HTML is a token of kind `html` carrying its text.
- **A link keeps any address,** `javascript:` included.
- **A fence not yet closed runs to the end as code.**
- **A table's cell splits at a `|` even inside backticks,** as GitHub's Markdown has it.
- **A character reference such as `&amp;` stays as typed.** The parser resolves it only when it writes HTML itself.

## Decision

The owner's, from the brief:

1. **The reply is parsed by `marked` and drawn by our own code** (recommended). `marked` is one package, with no dependencies of its own, and only its parser (`lexer`) is used. This was chosen over `react-markdown`, which needs about 40 packages once tables are added, and over a hand-written subset.
2. **A link opens in the system browser** (recommended), in increment 2. Only http and https addresses open:
   - in the desktop window, through the window;
   - in a browser tab, in a new tab.

   Its real address is always shown beside its words. _Built otherwise in increment 2 (2026-11-20), by the owner's answers, each the recommended one:_
   - _The agent opens it, not the window: the page sends `open_link` with the address, and the agent runs `xdg-open` without a shell, as it shows a file (ADR-0033, decision 2). The log has `link_open_asked`, then `link_opened` or `link_not_opened` under it, with how the program ended; the terminal prints a line for each._
   - _One rule says which addresses open, `webAddress` in `src/core/link.ts`: http or https with a host, no space or control character, at most 2,048 characters. The page draws only such a link as clickable, and the agent checks the command against it again._
   - _A click opens at once, since the address is beside the words and in the link's tooltip. The page never follows the link itself; when nothing could open it, the reply says so under it._
   - _A picture's words open its address too; it is still never fetched._
   - _Every code block has a bar with its language and a Copy button, which says "Copied" for two seconds. A copy changes nothing in the conversation, so it is no event._
3. **No "As typed" switch** (against the recommendation). A reply's raw text stays in the Inspector, the Events panel and the desk.
4. **Replies first, the rest later** (recommended). The model's replies are drawn in increments 1 and 2. Reasoning and summaries come in increment 3, once the owner has seen the replies. _Built in increment 3 (2026-11-20), by the owner's choice of three of four: reasoning, at its own small size, a heading a bold line there; the summaries under a round and in force on the desk, Edit still opening the text as typed; and the one-line previews read for their words, so an agent's line in the Session panel and a subagent's work lines show no marks. Each such text is `ModelText`, whose links open through the agent. A subagent's prompt and its last reply in its boss's card stay raw, the reply like every tool result._

Mine:

5. **A reply's text never becomes markup.**
   - `gui/src/markdown.ts` reads the parser's tokens into a small tree of our own, `Block` and `Inline`.
   - `gui/src/markdown-view.tsx` draws each kind of part with a React element, and gives its words as text.
   - `dangerouslySetInnerHTML` is used nowhere.
   - Only `markdown.ts` imports `marked`, as only the Anthropic adapter imports the SDK.
6. **What is not drawn is shown as typed.**
   - HTML, in a line or on its own, keeps the text it was typed as, and so does any kind of token the reader does not know.
   - A link's reference definition is left out, since the links that use it carry its address.
7. **In increment 1, nothing in a reply opens or is fetched.**
   - A link is its words, then its address in the muted colour.
   - A link whose words are its address shows the address once.
   - A picture is "Picture: …" with its words, then its address.
8. **GitHub's Markdown, with a single line break kept** (`gfm: true, breaks: true`).
   - Tables, struck text and tasks are read, and a bare address is read as a link.
   - A reply that breaks a line shows it broken, as it was shown before.
9. **A reply's headings are set below the page's own.** The bar's name is `h1` and a part's label `h2`, so a reply's `#` is `h3`, `##` is `h4`, `###` is `h5`, and anything deeper is `h6`. _Added on 2026-11-23, at the owner's word, after a reply of Opus 5.5 read as busy: it wrote its section titles as bold lines (`**How it works**`) and not as headings. A paragraph of bold words alone, a colon after them at most, is now set as a title: like a heading, it has more room above it than below, so it sits with what it names. It is still read as the paragraph it was written as; only its drawing differs. In the same change, a reply's parts are further apart (10px, and 4px between a list's items), and the conversation is one column held to a reading width (84ch) and centred, its text left-aligned. The widths and spaces are the owner's choices after seeing the first try (72ch, 12px and 6px)._
10. **The reply is read again whole each time it grows,** inside `useMemo`.
    - A part's place is its React key, since a reply grows only at its end.
    - A table or a `**` still being written shows as typed until the rest arrives.
11. **The version is pinned at 18.1.3.** It was the newest release more than two weeks old (2 November 2026); 18.2.0 and 18.2.1 were 11 and 4 days old. `marked` adds about 49 KB to the page, minified, or 15 KB compressed, against 867 KB in all.
12. **The stock system prompt is unchanged.** Models already write Markdown unasked; that is known for Claude and a guess for the owner's local Qwen. If a model writes plain text, a line in the user's prompt file can ask for Markdown. _Changed on 2026-11-20, at the owner's word, the same day. The owner's logs showed that every reply over 400 characters already used Markdown, 3 of 3 from Opus 5.5 and 4 of 4 from the local Qwen, but only backticks, bold and lists: no heading, fenced code or table. The stock prompt now ends with a section, "Your replies", that says the window draws Markdown and when to use each part, with plain sentences for a short answer. The same lines were added to the owner's `local.md`. The owner's `system-prompt.md` takes it with Reset in the Prompts panel._ _Changed again on 2026-11-23, at the owner's word, after the reply noted under decision 9: it had used no heading but three bold lines in their place, a bold label on each of its 16 list items, and about 35 backtick spans, for file types and numbers too. "Your replies" now asks for a ### heading at the start of each section of a long answer, not a line of bold words; for bold only where the reader must not miss something; and for backticks only around what the user would type or look up. The owner's `code.md` takes it with Reset in the Prompts panel._

## Options considered

| Option                                     | For                                                                                   | Against                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **`marked`, drawn by us** (recommended)    | One package, no dependencies of its own; tables built in; every element and rule ours | Its parser is close to CommonMark, not strictly it; about 100 lines of drawing are ours             |
| `react-markdown`, with `remark-gfm`        | Parser and drawing in one, safe by default, well tried                                | 11 direct dependencies and about 40 packages in all; its rules for links and HTML are its own       |
| `marked` or `markdown-it` to HTML, cleaned | The fewest lines                                                                      | Markup the model wrote goes into the page through `innerHTML`, and a cleaner is trusted to catch it |
| A hand-written subset                      | Nothing added                                                                         | Markdown's edge cases would be ours to get wrong; it teaches Markdown, not agents                   |

## Consequences

- **A reply's headings, lists, tasks, code, tables, quotes and rules are drawn.** The terminal still prints a reply as typed.
- **The page's token is defended as before,** by the policy and text-only drawing. Drawing Markdown opened no path from a reply to markup.
- **A character reference such as `&amp;` shows as typed.**
- **Code is in one colour.** A highlighter would be a dependency of its own.
- **The Session panel's card for an agent shows its last reply's first line with its marks,** for example `## What I changed`. That text is the card's, not this ADR's. _Read for its words since increment 3: `plainLines` in `gui/src/markdown.ts`._
- **The reply's raw text is one panel away,** since there is no switch: the Inspector, the Events panel and the desk.

## Revisit when

- **A link should open** (increment 2): the window's bridge, and which addresses it passes on. _Done on 2026-11-20 through the agent, not the window's bridge, with `webAddress` as the rule._
- **A relative link names a file in the session's folder:** open it through the agent, as Show in file manager does.
- **Reasoning and summaries should be drawn the same way** (increment 3). _Done on 2026-11-20._
- **Code needs colour:** choose a highlighter that writes no markup into the page.
- **A long reply stutters while it arrives:** read only its last parts again.
