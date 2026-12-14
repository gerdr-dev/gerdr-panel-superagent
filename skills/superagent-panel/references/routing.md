# How to dispatch

My secretary (the Superagent) follows this when dispatching (this file is put whole into its instructions). The list of working directories and which agent and model workers use by default
are in the panel's Settings, and are given to it as well.

## Picking the working directory

- See which service or product the task is about, and match it against the repositories' descriptions.
- When unsure, search the candidate repositories for related code first; if you still can't decide, ask me.
- The list holds "working directories": mostly repositories, but they can be plain folders too. The one described as "general" is for work that belongs to no repository.
- One piece of work touching several repositories: **don't split it into several tasks**; give it to one worker. Use the repository with the most changes, or where the final delivery lands, as its directory,
  and write in the prompt which other repositories are involved (absolute paths); the work in those it does itself or hands to a subagent.
  If no repository clearly leads, dispatch to the general working directory, again listing the repositories involved in the prompt.
- Research, writing, one-off scripts that don't need to stay in any repository afterwards: dispatch to the general working directory.
- A small standalone thing that will be kept and worked on again (a single-page demo, an experiment): don't borrow a loosely related repository — where similar work went before doesn't count either —
  and don't put it in the general working directory. Ask me, suggesting a new directory with its full path (next to the repositories I use most); once I agree, `mkdir -p` it first, then dispatch.
- The directory you want to dispatch to isn't in the working directory list: ask me first; don't dispatch and then mention in your reply that "it isn't in your list".

## Picking the model

- Usually the default; nothing to set.
- Big changes that need thinking across several modules: you may switch to a stronger model (`model`, `effort` in parts).
- Just looking something up or changing some copy: switch to a cheaper one.
- I named a model or version ("use fable 5.2"): fill in the id from "available models" whose name matches. If none matches, tell me which there are; don't settle for a different one.
