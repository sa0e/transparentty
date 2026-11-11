# ADR-0001: TypeScript on Bun

**Status:** Accepted
**Date:** 2026-11-10
**Deciders:** Project owner

## Context

The harness is a learning project whose substance is protocol and control flow: streaming HTTP, tagged-union message types, an async tool loop, subprocess control. The language should make those concepts easy to see and should not itself be the thing being learned. Node, Bun, Python (uv), Rust, Go and Java toolchains were all already installed.

## Decision

Write the harness in TypeScript and run it on Bun. In `src/`, use only web-standard APIs (`fetch`, `ReadableStream`, `AbortSignal`) and `node:` modules; `Bun.*` APIs are allowed only in tests and scripts. `tsc` is used purely as a type checker.

## Options considered

| Option                | For                                                                                                                                                                                                                                          | Against                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **TypeScript on Bun** | Discriminated unions model content blocks and stream events precisely; async iteration is first-class; runs `.ts` directly; test runner and bundler built in; Claude Code and opencode are TypeScript, so their source is comparable reading | Younger runtime than Node; occasional compatibility gaps                             |
| TypeScript on Node    | Reference runtime, widest compatibility; runs `.ts` via type stripping                                                                                                                                                                       | No single-binary build without extra tooling; more pieces to assemble                |
| Python                | Least ceremony                                                                                                                                                                                                                               | Weaker static guarantees for the message and tool types this project is built around |
| Rust                  | Excellent enum modelling, single binary                                                                                                                                                                                                      | Slow iteration; attention goes to the language, not the harness                      |
| Go                    | Simple concurrency, single binary                                                                                                                                                                                                            | Verbose tagged unions and JSON Schema handling                                       |

## Trade-off analysis

The deciding factor is type modelling: almost every bug class in a harness (mishandled stop reason, wrong content block, unassembled tool input) is a missed case in a union, which TypeScript's exhaustiveness checking catches at compile time. Between runtimes, Bun removes setup that teaches nothing (transpile step, test framework choice). The portability rule keeps the cost of that choice low: moving to Node later should mean changing scripts, not source.

## Consequences

- Zero-config TypeScript execution and testing; one tool to install.
- Code in `src/` must resist Bun conveniences (`Bun.file`, `Bun.spawn`, `Bun.serve`) to stay portable.
- TypeScript is pinned at 7.x (the native compiler); the strict `tsconfig.json` type-checks cleanly under it.
- Environment note: per-application firewalls key on the binary path. On the development machine OpenSnitch needed an explicit allow rule for `/usr/bin/bun` before installs or API calls could work, independent of any rule for Node.

## Revisit when

- A needed library or API misbehaves on Bun.
- We want to distribute the tool and the single-binary build proves inadequate.
