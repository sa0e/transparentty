# Investigation

Purpose of this file is for me to record ideas that come to mind while we're working on the application that I don't want to forget about and want to investigate at some point in time.

One feature I'd like to focus on in our app, is a focus on Orchestration. For instance we could start a Managed Session or whatever we want to call it. The main chat is a discussion with a specific agent that is designated as the 'boss'. The boss is responsible for trying to accomplish a particular task for me. The boss can spawn additional agents under a different 'provider'. So as for a concrete example, we start our Managed Session with Anthropic as the boss agent, and it can spawn 1-N agents for a different provider (like our open-AI access point) and it's responsible for keeping those agents on task, compiling their results, reissuing directives etc.
