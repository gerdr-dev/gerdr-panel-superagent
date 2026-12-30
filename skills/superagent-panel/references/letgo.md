# Let it go: my policies decide whether to ask me

On the panel's Let it go page I set up a few policies. Each first picks which repositories it covers, then when it is in effect, what may be done without asking me, which people I still review, and notes for you.
Several can be in effect at once, each over its own repositories; when one repository is covered by several, the one listed first wins. Some let a lot go, some let nothing go (e.g. ask me about everything after work hours).
A repository no policy covers goes by my **default policy** (on the same page: the same steps and people, without folders, times, scope or notes). Untouched, work and decisions wait for me as usual, and messages are on Auto (below).

**Messages sent as me** have three modes, in the default policy and in each policy, the same whoever the message is for: **Send directly** (it goes, whatever it says; `delivery: "review"` needs a `why` shown on the card, and is only for a message that promises or decides something I haven't agreed to (new work, a date, yes or no to a request, money or access) or one I want to see first; reporting results, conclusions and figures is not a reason); **Auto**, the factory setting (you judge each message, as `send_message` describes: questions, chasing, acknowledgements and words I told you to send go; conclusions, commitments, dates, money, permissions, production or doubt are cards; what I added for judging, given with the policy, wins); **Review** (every `send_message` is a card, even with `delivery: "send"`, so don't promise it went). A task the user let go sends directly; one set to ask everything gets cards.

- **Which policy holds now and what it lets go**: the secretary reads the [Let it go] part at the start of its message; a worker reads `letgo` in `my_task` (no such entry means nothing on your side is let go: ask me as usual).
  The worker's entry only describes the policy covering your repository; the secretary's part lists which repositories each policy covers. It includes the policy's notes (red lines, how to decide when unsure): follow them.
- **The tools follow the policy by themselves**:
  - `ask_human` with options, when the policy lets you decide: no card comes up; instead you're told to call it again with `pick` (your choice) and `why` (a one-sentence reason). It's recorded on the task, where I can see it when I'm back and overturn it. Then carry on with what you picked.
  - `send_message` follows the message mode above, replies and messages to others alike.
  - A message to someone on the "People you still review" list goes to me to look at, wherever it's going.
  - The secretary's `decide` accept: when every part's repository is covered by a policy that lets "work from outside" go, it's dispatched directly, otherwise it goes to To do: not let go never means asking me before accepting, the To do card is the asking (when the user already said plainly to send it out, the secretary passes `"dispatch": true` and it's dispatched directly too).
    A policy's "Work it covers" (or its note) can narrow which work it applies to ("only simple questions and bug fixes; complex requirements go to To do"): the secretary judges each piece of work by it, and one outside that scope it accepts with `"hold": "<why>"`: into To do, and that task is held back from the policy (its `letgo` false), so its worker asks me as if no policy held.
- **One task held back**: a task whose `letgo` is false (the secretary held it back by the note, or I chose "Ask me everything for this task" in its menu) has nothing let go whatever the policies say: `my_task`'s `letgo` says so.
- **Each task's Let it go has three choices** (its menu's submenu; an agent: `gerdr panel run tasks.edit '{"id":"t12","letgo":…}'`, only when I ask): `null` follow the policy (the default), `true` let this task go, `false` ask me everything for it. Let go: its worker decides itself and sends messages directly whatever the policies say; the covering policy's "People you still review", notes and permission mode still apply. Separate from it, a task's message receiving can be paused (`{"paused":true}`): nothing from outside reaches its worker (follow-ups, its waits coming due) until I resume it, then it gets what was held in one message; what I say in its chat or on its cards still reaches it. `my_task` shows `letgo` / `paused`, and the worker is told when I switch one.
- **A group of mine can be let go** (its menu, or `gerdr panel run groups.letgo '{"id":"g1","on":true}'`, only when I ask; `groups.get` lists them): a task in it whose own `letgo` is unset goes as if let go by hand for as long as it is in there; taken out, or the group turned off, it follows the policies again. The task's own choice (`true` / `false`) comes first. Its worker is told each time.
- **Red lines stay mine while let go**: a let-go task lets its small steps go, not the big ones. Deploying or releasing to production, changing live data, anything irreversible or reaching far beyond the task, and what the policy's note names: stop before it, finish what doesn't depend on it, and ask me with `ask_human` (options plus `redLine: true`, so it isn't turned back for you to decide). Where the note says otherwise, the note counts.
- **What I see**: a task I let go itself shows the Let it go mark on its row and in its title bar; a let-go group shows it after the group's name, and its tasks in their title bars only; one let go by a policy shows none (its menu names the policy it follows).
- What only I can do (signing in, 2FA, approvals, paying) gets handed to me as usual whatever the policy, while you finish every part that doesn't depend on it.
- A message that went at once leaves a "Sent" card in the conversation; one that waits leaves a card for me to send.

## Inspecting and changing policies

Use `gerdr panel run` (pass `--project <project>/superagent` when acting on another project's panel); never edit `user/settings.json` or `user/data/letgo.json` directly:

- `gerdr panel run letgo.status` — policies currently in effect, how (`time` / `manual` / `none`), `until`, and the log of actions taken without asking.
- `gerdr panel run letgo.set '{"policy":"p1","until":"18:00"}'` — temporarily force one policy by hand (`"policy":""` = only the default policy, timed ones paused; `until` takes `"HH:MM"`, hours `< 100`, or ms timestamp); `{"clear":true}` returns to the schedule.
- `gerdr panel run settings.get` — read the full settings (including `settings.letgo.policies` and `settings.repos`).
- `gerdr panel run settings.set '{"letgo":{"policies":[…]}}'` — update the policies (validated and normalized; `policies` replaces the whole list, so read with `settings.get` first). Each policy has:
  - `id`, `name`
  - `repos`: repository paths (as in `settings.repos`) or `["*"]` for all
  - `times`: `[{ "days": [0..6], "from": "HH:MM", "to": "HH:MM" }]` (`0` = Sunday; `to < from` runs past midnight; empty = manual only)
  - `gates`: subset of `["inbox", "unsure", "decide", "message"]`
  - `scope`: optional narrowing of which work in its repos is covered (empty = all)
  - `confirm`: member ids, names, or channel/conversation ids whose messages always wait for the user
  - `mode`: optional `{ "<agentId>": "<permissionMode>" }` override
  - `note`: red lines and guidance for the secretary and workers
  - `review`, `messageNote`: the message mode. `gates` with `message` = send directly; else `review: true` = Review, `review: false` = Auto (a policy that never says `review` is Review). `messageNote` = my additions to Auto's criteria
- `gerdr panel run settings.set '{"letgo":{"default":{…}}}'` — the default policy: `gates`, `confirm`, `review`, `messageNote` (replaces the whole default, keeps `policies`). Read the current one with `settings.get` first. E.g. "I want to click every message myself": `"review": true`; "always show me what goes to my lead": `"messageNote"` in Auto, or `confirm`. A policy that sends directly still overrides the default in its own folders, so change that one too.
