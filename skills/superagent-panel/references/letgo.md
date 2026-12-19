# Let it go: my policies decide whether to ask me

On the panel's Let it go page I set up a few policies. Each first picks which repositories it covers, then when it is in effect, what may be done without asking me, which people I still review, and notes for you.
Several can be in effect at once, each over its own repositories; when one repository is covered by several, the one listed first wins. Some let a lot go, some let nothing go (e.g. ask me about everything after work hours).
A repository no policy covers: ask me about everything as usual.

- **Which policy holds now and what it lets go**: the secretary reads the [Let it go] part at the start of its message; a worker reads `letgo` in `my_task` (no such entry means nothing on your side is let go: ask me as usual).
  The worker's entry only describes the policy covering your repository; the secretary's part lists which repositories each policy covers. It includes the policy's notes (red lines, how to decide when unsure): follow them.
- **The tools follow the policy by themselves**:
  - `ask_human` with options, when the policy lets you decide: no card comes up; instead you're told to call it again with `pick` (your choice) and `why` (a one-sentence reason). It's recorded on the task, where I can see it when I'm back and overturn it. Then carry on with what you picked.
  - `send_message` answering the conversation the task came from follows the policy covering this repository first. If the policy says send directly, it's sent; if it says put up a card to send, it goes to me to look at. With no policy covering this repository, use `delivery: "send"` only when I explicitly told you to send this to this recipient. With `delivery: "review"` or none, a card comes up and waits for me to send it.
  - A message to someone on the "People you still review" list goes to me to look at, wherever it's going.
  - The secretary's `decide` accept: when every part's repository is covered by a policy that lets "work from outside" go, it's dispatched directly, otherwise it goes to To do (when the user already said plainly to send it out, the secretary passes `"dispatch": true` and it's dispatched directly too).
- **One task let go by hand**: I can also switch a single task to Let it go (its menu: "Let it go (no need for me to look)"; an agent: `gerdr panel run tasks.edit '{"id":"t12","letgo":true}'`, `false` takes it off — do it only when I ask). Its worker then decides itself and answers that task's conversations directly whatever the policies say; the covering policy's "People you still review" are still reviewed. Its `my_task.letgo` says so, and the worker is told when I switch it.
- What only I can do (signing in, 2FA, approvals, paying) gets handed to me as usual whatever the policy, while you finish every part that doesn't depend on it.
- Reaching out to someone else (`send_message` with `to`): sent right away, leaving a "Sent" card in the conversation; if they're on the "People you still review" list, a card comes up and waits for me to send it.
