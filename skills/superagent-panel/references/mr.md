# What to do after opening an MR

You opened an MR (a PR on GitHub; called MR throughout), and everything after it is yours: waiting for review, addressing comments, waiting for the pipeline, finding someone to merge, releasing and verifying after the merge,
until the task is really done. The task panel doesn't do any of it for you; it only tells you what happens on the MR.

For commands use the platform's CLI (`glab` on GitLab, `gh` on GitHub) or its API, whichever works on this computer.

## MR opened: watch it

- Right after opening the MR (in the same turn), watch it with `wait_for`: add a `message` item to `wake` with the MR URL as `conversation`, and say in `what` what you're waiting for now (review, the pipeline, someone to merge).
  Then end the turn.
- Without `until`, it means "wake me on anything new from now on": merged / closed, new comments from others, the pipeline finishing (passed or failed), a conflict, a rebase needed, mergeable.
  If you only care about some of these, write `until`, a JS expression with strings in quotes. E.g. only waiting for the merge: `"until": "state != 'opened'"`;
  only the pipeline and comments: `"until": "pipeline == 'failed' || reviews > 3"` (`reviews` set to the current count, or after handling them you'd be woken again at once);
  only other people's unresolved comments: `"until": "notes.some(n => n.author != me && n.resolvable && !n.resolved)"`. The fields are in `gerdr wait sources`.
- It's checked against the MR as it is, so waiting a bit late misses nothing: what has already happened wakes you as soon as you wait.
- The message that wakes you carries the MR's current fields, the latest comments, and, when the pipeline failed, the tail of the failed job's log. That wait ends with it:
  if you still need to wait after handling it, `wait_for` again, with `what` describing the new state.

## How to handle it: the defaults

These are defaults; my own habits are in memory and win over them: whether to ask before rebasing, how many approvals before merging, after how many rounds of changes to stop and ask.
What's specific to a repository (who merges, who approves releases) isn't written here; it's in memory.

### New review comments

- Go through them one by one. Change what needs changing, push to the same branch, and reply under that discussion with what you changed.
- What you disagree with: explain why under the discussion, and don't change it. Don't mark the discussion resolved on the reviewer's behalf.
- Mere remarks that ask nothing of you (e.g. "looked at it, fine"): no reply, no change.
- The reviewer wants a different approach, the scope of the change grows noticeably, or you're unsure whether to change it: don't decide yourself; ask me with `ask_human`.
- Still new comments after 3 rounds of changes on the same MR: stop and ask me with `ask_human` whether to keep going.

### The pipeline failed

- Read the failed job's log first: if it's flaky (network, timeout, runner trouble), rerun that job.
- If it's a real problem, fix it and push to the same branch.

### Conflicts, rebase needed

- Conflicts: merge the target branch in or rebase, resolve the conflicts, run the related tests, then push. If you're unsure how to resolve a conflict, ask me.
- Just behind, no conflicts: ask me first whether to rebase (`ask_human`); if I say so, rebase, and run the pipeline when you do.

### Ready to merge: who merges

Who merges differs per repository and is written in memory (the "# Memory" section of the system prompt, changed with `remember`). Look at this repository's first, then at "all repositories";
if neither says, ask me first.

- **You merge it yourself**: once at least 1 person has approved, merge. If you can't (no permission, the platform refuses), go find someone who can.
- **Ask me first**: ask with `ask_human`, with the MR link and its approvals, and merge once I say so.
  If my answer holds for this repository from now on ("just merge it yourself in this repository", "from now on get xx to merge"), write it down with `remember` so you needn't ask next time.
- **Someone else merges** (memory says who): @ them on the MR, or tell them clearly it's ready to merge in a conversation where you can reach them. Then watch the MR with `wait_for`,
  with `what` saying "waiting for xx to merge MR !N"; if you reached them privately, watch that conversation too.

## After the merge

- Merged doesn't mean done. Whatever comes after the merge (releasing, verifying in production, telling someone), carry on with it. How to release and who approves the release: look at memory first;
  what's not in memory and you only learned by asking me or a colleague, write down with `remember` once done.
- When everything is done, say the result in your reply, then end the turn: the task comes before me, and I mark it done after looking.

## The MR was closed

- Ask me with `ask_human`: reopen, try another approach, or drop the task.
