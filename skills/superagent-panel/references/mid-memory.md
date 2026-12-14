# Mid-term memory: the matters and people of the moment

Mid-term memory holds **what is happening right now and who it involves**: who is waiting on what, whom I asked something on a task's behalf, who has been working with me on what lately,
news on something under way. It lets later agents connect a message or a person to work already under way.
For example, I asked Lao Wang in my own DMs when he'll release (for t12), and his answer reached the secretary: the secretary looks up mid-term memory, sees
"Lao Wang: t12 is waiting on him to release the X service to prod", and knows to pass it to t12.

Write, change and delete with the `note` tool; look up with `gerdr panel run memory.mid` (optionally with `{"q":"word word"}`).
I can see and edit it in Settings → Memory → Mid-term.

## How it differs from long-term memory

- Long-term memory ([memory.md](memory.md)) is **rules that rarely change**, followed as rules, so it only holds what I said or confirmed.
- Mid-term memory is **facts of the moment**, just clues that help you connect things: what you observed yourself and what others said in messages from outside can both go in, without asking me.
- Long-term memory holds indefinitely; mid-term memory lasts hours to weeks and is deleted once the matter is settled.
- Long-term memory is per repository; mid-term memory is per person and per matter, attached to a task when there is one.

## When to write

- You start waiting on someone or something: who, and what you're waiting for them to do ("Lao Wang: t12 is waiting on him to release the X service to prod").
- You find out the key people on something: who is driving it, who can decide, who raised the issue.
- A message from outside brings news on something under way ("Lao Wang says he'll release today"): update the existing line, don't add another.
- I tell you whom I just asked, or who I'm working with on what ("I asked Lao Wang about the release", "Xiao Li has been working with me on project Y these two weeks").
- A message you didn't take that is about something under way, and may need matching later: one line on what it said and which matter it's about.

Don't write: a task's own progress details (they're in the task's conversation), passwords and tokens, your guesses, small talk that concerns nobody.

## How to write

- One line each, starting with the person or matter, using the full name or what I usually call them, and the project name: "Lao Wang (Wang Lei): will release the X service to prod today; once it's out, t12 should have the colleague who asked retest".
  Later agents match by names and keywords; "he says he'll release today" matches nothing.
- With a matching task, set `task`; a worker's line attaches to its own task even without it.
- Lines that go stale but don't end with a task: set `until` (YYYY-MM-DD).
- On news, change the old line with `replaces`; once the matter is settled (released, answered, dropped), give only `replaces` with `text` empty to delete it.

## When to look it up

- Secretary: a message that is in no task's conversation but looks like a reply, news or information for me — look it up before deciding not to take it (see [dispatch.md](dispatch.md)).
- Worker: when you need to find someone, or get a message whose background you can't place.

## Tidying

Every day, lines whose task has ended or that are past their date go to the secretary ([Tidy]): delete the settled ones; update the ones still useful;
one that is really a rule that rarely changes ("releasing the X service to prod needs Lao Wang's approval") gets confirmed with me following [memory.md](memory.md), written into long-term memory, and then deleted here.
