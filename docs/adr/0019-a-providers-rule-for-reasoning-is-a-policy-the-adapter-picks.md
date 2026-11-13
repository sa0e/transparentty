# ADR-0019: A provider's rule for reasoning is a policy in core, and the adapter picks it

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

[ADR-0018](0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md) decided that the harness itself works out which later thinking blocks a removal invalidates, and leaves them out. Its item 14 states the rule. A live run the same day confirmed it in four cases ([the answers](../research/2026-11-12-edited-history-probe.md)).

After that run the owner asked that nothing specific to one provider be built into the program, and whether the other endpoint had ever been tried. A probe of it followed ([its answers](../research/2026-11-12-openai-compatible-probe.md)). On that endpoint reasoning is plain text with no signature, and nothing ties a reply to what came before it. So the rule of item 14 is Anthropic's alone, and putting it into the selection as a fact about every provider would be exactly what the owner asked not to do.

There is a second constraint. ADR-0018 has the page work out the cost of a removal before anything is recorded, with the function the agent uses. The page may import only `src/core/`. A rule that lives in an adapter is out of its reach.

This is the third increment of C1: removal in core, with no page yet.

## Decision

Decided by the owner:

1. **Core holds each known rule for reasoning as a named policy, and a provider's adapter says which one is its own.** There are two: `bound`, where a piece of reasoning fits only the conversation it was written in, and `free`, where it may always go back. The Anthropic adapter says `bound`. The policy in force is recorded with every model call, in `model_call_started`, so an interface can read it.
2. **A removal's event names its item in a field of its own and names no parent,** like a prompt today. The kinds are `context_item_removed` and `context_item_restored`. When the fork is designed, prompts and removals get their place on a branch in the same way.
3. **The rule and removal are one increment,** not two. I had recommended a split.
4. **A removal is taken while a reply is arriving.** It shapes the next request that is built. A call that is being made has already chosen what it sends.

Shown in the brief and not objected to:

5. **Two commands on the existing endpoint:** `{"kind":"remove","item":N}` and `{"kind":"restore","item":N}`, answered `202` with the id of the event, `409` when the history holds no such item or the command would change nothing, and `400` when no item is named.
6. **Two reasons in `context_selected`:** `removed`, for an item the user took out, and `unbound`, for reasoning that no longer fits.
7. **The rule about reasoning without provider data, `unsigned`, moves under the same switch.** It is part of `bound`. Under `free` such reasoning is sent.
8. **The terminal prints one line for a removal and one for a restore.**

How it was carried out, reported after the code and not discussed before it:

9. **The rule compares what is sent now with what the reply's own call sent,** read from `context_selected`, with reasoning kept apart from everything else. Everything else must be exactly the same. Earlier reasoning may be gone from the front, but what remains must be an unbroken run ending just before the block.
10. **A reply's later blocks count its earlier ones as their past.** The provider wrote them in that order.
11. **Reasoning whose origin the log does not record fits only a conversation nothing was removed from.** That is the cautious reading; in a running program every reply has a call on record.
12. **An item is a block of the history:** a prompt, or a block of a reply, in any state. Removing one that would not be sent anyway, such as a block of a failed reply, is accepted and changes nothing in what is sent.
13. **The removed set and what each call sent are a fold over the log** (`applyEditEvent`), beside the history's own fold. The turn keeps both. The page will run the same fold.
14. **A removed prompt gets one reason, `removed`,** not a second one for its now empty message.
15. **The policy is a property of the `Provider` port.** A test's stand-in provider has to state one.

## Options considered

Where the rule lives:

| Option                                  | For                                                            | Against                                                                        |
| --------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Policies in core, the adapter picks** | The page can run it; core states no provider's rule as its own | A provider with a rule core has not seen needs a new policy in core first      |
| A port: the adapter answers             | Core knows no rule at all                                      | The page cannot reach an adapter; the agent would compute every warning for it |
| In the selection, as plain code         | The least to build                                             | Anthropic's rule applied to every provider                                     |

What a removal's event names:

| Option                         | For                                                             | Against                                                                |
| ------------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **A field, and no parent yet** | The parent stays free for a place on a branch, as a prompt's is | The tree does not show under an item what was done to it               |
| The item as its parent         | Readable in the tree today                                      | Uses the one parent; a fork could not say which branch a removal is on |

One increment or two:

| Option  | For                                                          | Against                                            |
| ------- | ------------------------------------------------------------ | -------------------------------------------------- |
| Two     | A change with no effect proven apart from one with an effect | The rule is reviewed without seeing it do anything |
| **One** | The rule is seen at work in the diff that adds it            | A larger review                                    |

During a reply:

| Option                | For                                             | Against                                                    |
| --------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| **Taken at any time** | The user can prune while reading                | The reply being written will lose its reasoning afterwards |
| Refused while busy    | Judged against a conversation that stands still | The user has to wait, or stop the reply                    |

## Trade-off analysis

The owner chose the recommended option three times in four. The fourth was the size: I recommended adding the rule first, with nothing able to remove, and proving that nothing changed. They chose one increment. The proof that nothing changes for a conversation without removals was made all the same: the ten captures of the program's output, request bytes included, are identical before and after.

A policy is weaker than a port in one way. A port lets an adapter hold any rule; a policy has to be one core already knows. That is accepted because the page must be able to apply the rule, and because the rules seen so far are few: two providers, two rules, one of them "none".

The name of the property on a rule's question was first `then`. An object with a property of that name looks like a promise to `await`. The linter caught it, and the property is `whenWritten`.

## Consequences

- `selectContext` takes the edits and the policy as a second argument. It has no default: a caller has to say which provider's rule applies.
- `model_call_started` has one more field, and every stand-in provider in the tests states a policy.
- Core has a second fold over the log beside the history's.
- The object that takes prompts now also takes removals. Its name, `Turns`, no longer says all it does.
- **Tried offline only:** the path from a command to the next request. The rule itself rests on the live run of the same day for four cases.
- **Not tried against the provider:** reasoning removed from the middle of three, a reply's text removed while later reasoning stays, and a restore after a reply was written while the item was gone. All three have unit tests that follow from the rule.
- **Still shaped by one provider:** the request's `thinking` setting and the stream's block starts. Both are listed in the probe's document and wait for Milestone 4.

## Revisit when

- The page is built (increment 4): it reads the policy from the log and runs the same two folds. If it needs anything the log does not hold, add it as an event, not as a call to the agent.
- A second provider is added (Milestone 4): its adapter picks a policy. The local endpoint probed today would say `free`, or a third policy, "never sent back", if that is what its models expect; the probe did not settle it.
- A provider turns up with a rule that is neither: add a policy.
- The fork is built: the parent that decision 2 kept free becomes the removal's conversation ([ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md), designed on 2026-11-12).
- The owner approves a second live run: try the three cases above.
