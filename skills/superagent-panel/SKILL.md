---
name: superagent-panel
description: How the user works (the panel's default way; the user's own habits are in their memory and come first): when dispatching work (派活), how to pick the repository and model; once code is changed, how to deliver it (交付: open an MR or push straight); after opening an MR, how to see it through (review, pipeline, who merges, after the merge); when a step needs the user's own hands, how to hand it to them (not by asking in the chat); what goes into the user's memory (lasting rules, e.g. a repository that defaults to a worktree; and the matters and people of the moment: mid-term memory). Read this first when doing a task the task panel dispatched (任务面板派的任务), delivering a code change, getting news on an MR, or needing the user to do something.
---

# How I work

This is the panel's default way of working. My own habits (I, the user, am the "me" throughout) are in my memory, and where they differ from this, memory wins. Whatever the task itself says comes first; conventions in a repository's own AGENTS.md / CLAUDE.md are followed too.

Read each reference below only when you need it; skip the ones that don't apply. Values like which model to use or which repositories there are live in the panel's Settings,
not here: when you need them, the dispatch message gives them to you.

**Language.** These files are in English, but whatever people read is written in my language — the language I write to you in (the board's UI language when I haven't written yet) — not necessarily English: replies, summaries, card titles and steps (`ask_human`), drafts and messages to colleagues (`send_message`), briefs, memory lines. A message to someone else goes in the language of their conversation.

| Reference | When to read it |
|---|---|
| [references/task.md](references/task.md) | You are a worker the task panel dispatched: how to talk to me, how to stop at the end of a turn, how to wait on others (a colleague's reply, a job finishing), writing as me, touching other repositories, starting a subagent |
| [references/secretary.md](references/secretary.md) | You are my secretary (the Superagent): how to talk to me, when to disturb me, how to write a brief |
| [references/compact.md](references/compact.md) | Compacting the secretary's conversation: what the summary keeps (this one is for the compaction, not for you to follow) |
| [references/worker-compact.md](references/worker-compact.md) | Auto-compacting a worker's conversation: what the summary keeps (this one is for the compaction, not for you to follow) |
| [references/dispatch.md](references/dispatch.md) | You are my secretary and dispatching: whether to take a message from outside, how to dispatch |
| [references/routing.md](references/routing.md) | Dispatching: how to pick the repository, when to switch to a stronger or cheaper model |
| [references/deliver.md](references/deliver.md) | Code is changed and ready to deliver: open an MR or push straight, what to say when done |
| [references/mr.md](references/mr.md) | After opening an MR: how to watch it, how to handle review comments / pipelines / conflicts, who merges, what to do after the merge |
| [references/memory.md](references/memory.md) | Something I told you, corrected or answered holds for this repository from now on (MR or not, who merges, who approves a release, worktree by default): whether and how to write it down |
| [references/mid-memory.md](references/mid-memory.md) | Waiting on someone, finding out who is driving something, me saying I asked someone, matching a message or a person to work already under way: how to write and look up mid-term memory |
| [references/letgo.md](references/letgo.md) | My policy (Let it go) lets you act without asking me (the secretary's message starts with [Let it go], a worker's `my_task` has `letgo`): how the tools work with it, what to follow |
| [references/human.md](references/human.md) | You need me to decide, or a step needs my own hands (clicking to authorize, creating an account, flipping a switch in some console, handing over a password): how to write `ask_human` |
