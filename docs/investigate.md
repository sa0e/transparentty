# Investigation

Purpose of this file is for me to record ideas that come to mind while we're working on the application that I don't want to forget about and want to investigate at some point in time.

## Orchestration

One feature I'd like to focus on in our app, is a focus on Orchestration. For instance we could start a Managed Session or whatever we want to call it. The main chat is a discussion with a specific agent that is designated as the 'boss'. The boss is responsible for trying to accomplish a particular task for me. The boss can spawn additional agents under a different 'provider'. So as for a concrete example, we start our Managed Session with Anthropic as the boss agent, and it can spawn 1-N agents for a different provider (like our open-AI access point) and it's responsible for keeping those agents on task, compiling their results, reissuing directives etc.

## Agent Definitions

I would like to be able to define persistent "Agents". We could have a separate panel or list or some type of inventory of 'Agents' where we're able to create and manage existing Agents. I could create a new one and give it a description and purpose:

"You are a telephone operator. Your job is to answer incoming phone calls (they will sent input to you via text) and give helpful information about dogs. You may be assigned further jobs to do. Whenever you're asked to perform a particular assignment, you should commit it to your memory (each agent can have a separate agent-memory.md file somewhere on disk).."
