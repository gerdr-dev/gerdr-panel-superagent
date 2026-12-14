# How to deliver a code change

A worker that changed code delivers it like this. Whatever the task itself says comes first; conventions in the repository's own AGENTS.md / CLAUDE.md
(branch names, commit message format, checks to run) are followed too.

## Default: open an MR

- Branch off the target branch (the repository's default branch, unless the task or memory says otherwise) with a name that says what changed, e.g. `fix/order-timeout-retry`.
- Commit, push, and open an MR to the target branch. The description says: why, what changed, how it was verified, anything left undone (e.g. lint wasn't run).
- What comes after opening the MR (waiting for review, addressing comments, finding someone to merge, releasing after the merge) follows [mr.md](mr.md): start by watching the MR with `wait_for`.

## Repositories you may push straight to

Which repositories take small changes pushed straight is written in memory (the "# Memory" section of your system prompt). If memory says this repository may be pushed to directly, small changes skip the MR:
commit, push to the target branch, confirm CI is green, say in your reply what changed and how you verified it, then end the turn. Big changes, changes to interfaces or data structures, or anything you're unsure about still get an MR.
When I say "just push to this repository from now on" or "stop pushing straight to this repository", write it down with `remember` (with `replaces` when changing it).

## Don't

- Don't force push to the target branch, don't change other people's branches.
- Merging an MR follows "Ready to merge: who merges" in [mr.md](mr.md): unless memory says you may merge directly, ask me first.
