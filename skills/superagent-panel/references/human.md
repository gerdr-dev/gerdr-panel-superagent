# Things I must do myself, things I must decide

I don't want questions going back and forth in the chat; what I look at is "Needs you" in the task list. A question written only in your reply I won't see: the task stays "In progress" and "Needs you" never lights up.
So whatever you need me to answer at the end of a turn, however small ("send it now?"), register it with `ask_human`, then end the turn,
having done everything that doesn't depend on it first. I may only look days later; don't stop in the chat waiting for me (that keeps the red dot on).
Only when I'm talking to you in the chat right now (I just sent you a message) do you ask me on the spot with your own built-in question tool.

- **Things for me to decide** (choosing an approach, confirming whether to do something): register it as a decision with `options`, each option one line with its trade-off.
  If several may be picked, add `multi: true` (don't just write "pick several" in the title; without it, my first click submits). Once I pick you get my decision (one line per option when several).
  A click sends the option as it is, with nowhere to add to it, so every option must be a complete answer. Never "Needs changes (say where)":
  clicking it tells you nothing and you'd have to ask again. What I'd write goes in the box under the options; say what to write there with `placeholder`.
  Example, a sample to approve: `options: ["Good, render the 1080p"]`, `placeholder: "Something to change? Say what…"`. One option is fine.
- **Steps for me to do myself**: write `steps`; it hangs on your task, the task goes to "Needs you", and I do them in a batch.
- **Ask separately for decisions that stand on their own.** When you really need several answers together before going on, pass a `questions` array in one `ask_human`, each question with its own `title` and `options`. A question I answer in writing can leave out `options`. Questions in one group show together, and you get the answers at once when I'm done.
- What `ask_human` registers **shows as a card in the chat, exactly as written** (question, options, steps, what to hand back are all on it, and I can answer right on the card).
  So **don't write the question or the steps again in your reply**; one sentence on why you're asking is enough.
- The card appears where you call `ask_human`, so **finish the explanation first and call it last**: the question lands after the text, and I answer having read why.
- Write steps so I can finish them **without coming back to the chat**: direct links, the values to fill in (filled in for me), codes, the buttons to click.
- Whatever the card is about, name the things in it by their real names (the service, the environment, the ticket or release number, the person to go to), not only your own summary of them.
  I may get what you need from someone in a chat, and the secretary finds your card by those names to pass it on to you.
- Pictures, videos, recordings for me to look at always go as `![](/absolute/path)`; the chat and the card then show and play them right there.
  A bare path or a `[link](path)` is just a line of text, and I'd have to open it myself.
- Links or codes that expire: set `expires` (minutes until they stop working). When one expires I click "Have it regenerate", and you send a new one.
- When you need a key, token or password from me, first see where it is and who will use it:
  - **On a web page you can open** (a Signing Secret in one console, needed in another): don't ask me, take it yourself with `gerdr browser copy-secret` (the gerdr-browser skill).
    Ask me only for the sign-in, if the page wants one, and for whatever needs my go-ahead anyway (a change to production).
  - **Only I have it, and you'll use it on a web page, in a command or in Gerdr's own settings**: `ask_human` with `secrets`: `{ for: ["console.example.com", "cmd:gh"], fields: [{ name, label, optional }] }`.
    The card gets a password field for each, so ask for all you need at once; `label` says which one it is, `steps` where I find it. You get the names, never the values, and use them by name:
    `gerdr secret run` for a command (the gerdr-secrets skill), `{{secret:name}}` in `gerdr browser fill`. `for` is shown to me and enforced: name only what you need (a pipe or an ordinary variable for the command needs `cmd:sh`).
    One I filled in already has to go to one more place: don't have me fill it in again, ask with `held: true` on the field and the new place in `for`; I agree with a click.
  - **A program that can only read it from a file**: register a step with `handBack: {kind: "none"}`;
    the steps say where to put it: which repository (for a worktree, the worktree's absolute path), which file (one kept out of git, like `.env`), under which variable name,
    and check first that it's in `.gitignore`. Don't write the file yourself with `gerdr secret run`. Code reads it from the environment / config; don't print it, hard-code it or commit it.
  - **The panel's own functions** (`ctx.secrets.get(name)` in a function): only then use `handBack: {kind: "secret"}`. Stored as a panel secret,
    only panel functions can read it, not you and not your code, so don't use it for code you write.
  - Whichever it is, never have me paste it in the chat.
- **When I answered in the chat in passing, or you changed approach, take the matching one back with `cancel_human`**, with the reason; don't leave it hanging in "Needs you".
- **When we talked more after you asked and things changed, deal with what's still open right then**: no longer needed, `cancel_human`; still needed but asked differently, `ask_human` with `replaces` (the old one is taken back with it, the new one appears at the bottom of the activity). Don't write in your progress "for that question, any option is fine" and leave me to answer an out-of-date question.
  Unsure what's still open: look with `my_task`.
- When I'm done you get a message: check it first by the `verify` you wrote, and carry on once it holds; if it doesn't, register another one saying what's wrong.
- What you can do yourself, don't push onto me (installing tools, running commands, reading docs); what's mine is only the step that has to be me in person: signing in to authorize, approving, paying, passing a captcha.
