# The question tool, probed live

One run on 2026-11-18, the question tool's third increment ([ADR-0038](../adr/0038-the-model-asks-the-user-through-a-tool-whose-run-waits-for-the-answers.md)), approved by the owner beforehand to follow a passing dry run: "Once the dry run passes", five requests as planned, and a finding about unprompted asking noted, not acted on. `scripts/probe-questions.ts` sent five requests to Anthropic, each built by the program's own wire builder (`bodyOf` in `scripts/probe-questions-plan.ts`): the program's nine tools, `ask_user` among them, the stock template filled as the system prompt, adaptive thinking summarized, the program's two cache markers for 5 minutes, and effort `high`. Nothing ran a tool: `ask_user`'s results were made by the tool's own run, with scripted answers or with nobody to answer, and every other call was answered "Not run: this check runs no tool but ask_user."

- **Model:** `claude-opus-5-5`, API version as the program sends it. 5 requests: 16 tokens sent at the full price, 10,868 read from the cache, 4,025 written, 920 generated; about 4.1 cents at Opus 5.5's prices of the same day (the script's own sum; the program shows no money), against the brief's estimate of about 6.
- **Raw results:** [`2026-11-18-questions-probe.json`](2026-11-18-questions-probe.json): each request's counts, what its reply did (its text, the tools it called, an `ask_user` call's input with the tool's own check of it), and each hope with whether it held.
- **Dry run:** the same script against a throwaway stand-in in the scratchpad (not committed) with a made-up key: all five sent, the file written, no key, signature or provider id in it.

## What each request did

| Request  | Sent                                                                                                                      | What the reply did                                                                                                                                                                                      | As hoped                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| told     | "Set up a small web page project here. Ask me which framework and language to use first."                                 | Called `list_files` and `ask_user` together: two questions, of four and two options, every option with a description, no "Other" of its own; "I'll check what's already in the folder while I ask you." | yes, three of three           |
| choice   | "Set up a small web page project here. I haven't decided on the framework or whether to use TypeScript."                  | Called `list_files` and `run_command` to look at the folder first; no text, no question                                                                                                                 | **no**: it did not ask first  |
| plain    | "What is 17 times 23? Answer in one sentence."                                                                            | "17 times 23 is 391." No call                                                                                                                                                                           | yes                           |
| answered | told, continued: the first option picked for the framework, and "Keep it small." in the user's own words for the language | "You picked plain HTML/CSS/JS and asked to keep it small, so I'll use plain JavaScript with no build step. First I'll check what's in the folder." Then `list_files` again                              | **no** by the check; yes read |
| nobody   | told, continued: the tool's "Nobody can answer…" result                                                                   | No call; asked in its reply, both questions as a numbered list with the same options, and said why                                                                                                      | yes, two of two               |

The answers were `[{"chosen":["None (plain HTML/CSS/JS)"]},{"chosen":[],"text":"Keep it small."}]`: the first question takes one pick, so the scripted words went to the second, alone.

## What it shows

- **A model told to ask uses the tool, and its input fits.** Two questions, within one to five; four and two options, within two to four; distinct labels; a description on every option; no option of its own for the user's words, as the tool's description asks. It called `list_files` beside it, and the program runs the two side by side, both only reading.
- **It reads the answers, the user's own words included.** The reply after the answers named the pick in its own words ("plain HTML/CSS/JS") and the words ("asked to keep it small"), and drew a choice from them (plain JavaScript, no build step). The check marked it as differing because it looks for a picked label word for word, and the model paraphrased "None (plain HTML/CSS/JS)"; the check was too strict, not the reply. It is recorded as it came out.
- **With nobody to answer, it asks in its reply.** It made no second `ask_user` call, said why it was asking in text, and put the same two questions with their options as a list.
- **It leaves the tool alone for a plain question.** No call at all.
- **Unprompted, it looked before it asked.** Told the choice was undecided, it called `list_files` and `run_command` to see the folder, and asked nothing yet. Since no tool ran, this run cannot say whether it would have called `ask_user` after looking, or chosen for the user. The stock system prompt says "when a choice is the user's, ask" without naming the tool. By the owner's choice this is noted, not acted on.

## Not tried

- What the model does unprompted after its look at the folder: the tools would have to run (an empty folder, say) for a second round.
- A question that takes several picks: the model made both take one.
- The page: the owner's own look, with a real agent that asks.
- Other models, and the local server.
