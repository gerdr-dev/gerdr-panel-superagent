// The board's panel tools: what a worker (a session the board started) calls from inside a turn to ask the user,
// take an ask back, or talk to the people its task came from. Gerdr serves them to the worker over MCP;
// ctx.caller.session says which conversation called, so the task is looked up, never taken from the input.

import { checkFiles, deliverTo, SEND_WAIT, type Delivery } from "./_say";
import { activity, find, findAsk, load, newAsk, note, openAsks as open_, askInput, optionTexts, reqOf, update, type Ask, type Question, type Store, type Task, secretsInput } from "./_store";
import { compact, follows, handBack, isMain, placeOf, state as mainState, threadsOf, type Ev } from "./_main";
import { workflow } from "./_config";
import { draftLines, hold, pendingFor, withdraw } from "./_outbox";
import { eventCard } from "./_cards";
import { conversationKeys, open } from "./_waits";
import { secAsk, secCancel } from "./_secask";
import { isChat } from "./_chats";
import { SEC, secDrafts, secHold, secWithdraw } from "./_secout";
import { GENERAL, MEMORY, nameOf } from "./_memory";
import { skillFile } from "./_user";
import { replyOrigin } from "./assign";
import { agentText, confirmFor, letgoGroup, letgoOf, logDone, NOTE, policyFor, taskOpens } from "./_letgo";
import { HOLD_RULE_AGENT, messageMode, sends, type MessageMode } from "../ui/src/lib/letgo";
import { newFrom } from "./tasks";
import { L, T, lang, say, sayAll, setLang, type Text } from "./_i18n";

const STEP = {
  type: "object",
  properties: {
    title: { type: "string", description: "Short imperative (Authorize the meegle sign-in in the browser) or, for a decision, the question" },
    options: {
      type: "array",
      items: { type: "string" },
      description: "Makes it a decision: the choices, each a short line with its trade-off. The user picks one (or writes their own) on the board, maybe days later; you get their answer as a message. A click sends the option as it is, with nowhere to add to it: each must be a complete answer, never one that asks for words (\"Needs changes (say where)\"). What they'd write goes in the box under the options: say what to write there with placeholder.",
    },
    placeholder: {
      type: "string",
      description: "With options or a written answer: the hint in the box where the user writes, fitted to this question (Something to change? Say what…). Left out: a generic \"Other, write your own…\".",
    },
    multi: {
      type: "boolean",
      description: "With options: the user may pick several (ticks them, then submits). Their answer is the picked options, one per line. Say so here, not in the title or steps — without it a click on one option is the answer.",
    },
    steps: {
      type: "string",
      description:
        "Markdown the user reads without your chat: numbered steps, direct links, codes, values to paste. Something to look at before deciding (a screenshot, sample videos, a recording) MUST be written as ![](/absolute/path) — the board and the chat then show the image / play the video right there. A bare path or a [link](path) only shows as text: the user would have to open it themselves.",
    },
    handBack: {
      type: "object",
      description: "What the user gives back when done. kind none (just mark done) / value (a non-secret value) / secret (stored as a panel secret named name, never shown to anyone; only panel functions can read it through ctx.secrets.get, not you or the code you write). Keys you use on a web page, in a command or in Gerdr's settings: not this but 'secrets'. A key a program can only read from a file: kind none, and the steps say which file to put it in (a git-ignored one like .env, with its absolute path) and under what name; never ask for it in the chat",
      properties: { kind: { type: "string", enum: ["none", "value", "secret"] }, label: { type: "string" }, name: { type: "string" } },
    },
    secrets: {
      type: "object",
      description:
        "Keys / tokens / passwords only the user has, one or several: the card gets a password field for each, and you use them by name without ever seeing a value (gerdr secret run for commands and Gerdr's settings, {{secret:name}} in gerdr browser fill for web pages). Not for one shown on a web page you can open: take it yourself with gerdr browser copy-secret. for: where they will go, hosts (console.example.com) and programs (cmd:gh), shown to the user and enforced. Put in steps where the user finds them.",
      properties: {
        for: { type: "array", items: { type: "string" } },
        fields: { type: "array", items: { type: "object", properties: { name: { type: "string" }, label: { type: "string" }, optional: { type: "boolean" } }, required: ["name", "label"] } },
      },
      required: ["for", "fields"],
    },
    questions: {
      type: "array",
      items: { type: "object" },
      description:
        "For a worker that needs several answers together: [{ title (or question), options, multiSelect, placeholder }]. Omit options for a written answer. The questions appear together in one card. Ask for independent decisions in separate calls with title + options.",
    },
    replaces: {
      type: "array",
      items: { type: "string" },
      description:
        "What you asked before that this replaces (ids as my_task / the earlier result give them: a5, or a5#1 for one question of several): taken back with this one, so the user only sees the current question. Use it whenever the situation moved on since you asked (you talked it over with the user, found something out) and the question changed.",
    },
    pick: {
      type: "string",
      description:
        "With options, only when the policy in effect lets you decide (Let it go: the result of an ask_human without it says so, and my_task's letgo): the option you pick yourself. Then nothing is asked: your pick stands, is recorded on the task for the user to see (and overturn) later, and you carry on with it.",
    },
    why: { type: "string", description: "With pick: why this one, in a sentence the user reads later" },
    redLine: {
      type: "boolean",
      description:
        "With options, under Let it go: this decision crosses a red line (deploying / releasing to production, changing live data, anything irreversible or reaching far beyond the task, or what the policy's note names), so it is put before the user even though you could decide yourself. Without it, a let-go task's decisions are yours to pick.",
    },
    for: {
      type: "array",
      items: { type: "string" },
      description:
        "Secretary only, never a worker: the workers' items this question passes on (a241, or a241#2 for one question of several), when you ask the user something workers already ask — several when you merge what more than one worker waits on into one question. Once all of them are answered in the workers' chats (or taken back there), yours is taken back by itself; when only some are, you're told which are left, to narrow your question.",
    },
    verify: { type: "string", description: "How you will check it once the user says it's done" },
    minutes: { type: "number", description: "Roughly how long it takes the user" },
    expires: { type: "number", description: "Minutes until what you ask stops working (a sign-in link, a device code)" },
  },
  required: ["title"],
};

export const tools = {
  ask_human: {
    description:
      "Put something on the user's task panel that needs them: a step only they can do (give steps), or a decision (give options). It shows in this chat as a card with everything you put in it (the title, steps / options, what to hand back), answerable right there, and on their task panel: don't write the question or the steps again in your reply — a line on why you're asking is enough. A question written only in your reply doesn't count: the task isn't marked as needing the user and the user may never see it, so whenever a turn ends waiting on the user's answer, it ends with this call. Their answer / 'done' comes to you as a message, maybe days later. Each call is answered independently. A worker can pass several questions in one questions array when it needs their answers together before proceeding. cancel_human takes one back. The user may also ignore it (an ✕ on the card, usually because it went moot): you're told at the start of your next turn, and nothing waits on it any more. When and how to ask: the superagent-panel skill, references/human.md and task.md. The secretary uses it too, for anything it asks the user (a decision, a confirmation, a value, a step): its question shows as a card in its own chat and lights the Secretary button until answered or closed.",
    input: STEP,
  },
  cancel_human: {
    description:
      "Take back a step or question you asked the user for with ask_human (a5, or a5#1 for one question of several): they answered it in the chat already, you found another way, or it's moot. It leaves their task panel with your reason. Do it as soon as it's moot — never leave it for the user to answer with \"any is fine\". Asking a changed question instead: ask_human with replaces.",
    input: { type: "object", properties: { id: { type: "string" }, reason: { type: "string" } }, required: ["id", "reason"] },
  },
  hand_back: {
    description:
      "Give back a message that reached your task from its conversation (a Slack thread, a DM) but isn't for it: it asks for something beyond your task, is about another one, or answers something the user asked there about another matter. The Superagent then decides what it is (a new task, another task's, nothing). Your task also stops following that conversation: what is said there next goes to the Superagent first, and comes back to you only if it gives you something again. An open wait_for there stays open, but the secretary checks relevance before sending anything back. Don't answer it yourself, and don't just say in your reply that it isn't yours: the conversation stays on your task then and the Superagent never sees it. event: the message id given with it.",
    input: { type: "object", properties: { event: { type: "string" }, reason: { type: "string", description: "Why it isn't this task's, in a sentence" } }, required: ["event", "reason"] },
  },
  send_message: {
    description:
      "Write to someone as the user, in a chat (Slack, a Meegle work item…): the people in the conversations your task came from or follows, or anyone else (a colleague asked for a review, an approval, how something stands). to is always required: nothing is picked for you. A task may hold several conversations (two people's messages made one task): my_task's conversations lists them, each with the `to` that answers there, and each message passed to you comes with its id — decide yourself who each message is for. This is the only way to send a message as the user: never with another command-line tool or an API, so the user sees in the task what went out. " +
      `delivery says whether it goes at once (send) or waits on an editable Send / Don't send card for the user while you carry on without waiting (review; also when omitted). Their Let it go setting for messages says how far that is yours, the same whoever you write to: Review: every message is a card whatever you pass. Auto (unless they chose otherwise): you judge each message, and these are Auto's criteria only: send for asking a question, chasing or nudging, a simple acknowledgement, or words the user told you to send; review for a conclusion or an answer, a commitment or a date, anything about money, permissions or production, or when you are unsure; their own additions (my_task's letgo) win where they differ. Send directly: send it, whatever it says; review ${HOLD_RULE_AGENT}; pass why, or the call is refused. People on a policy's always-review list get a card in any case. To wait for their answer, wait_for a message item on the same conversation. ` +
      "Not for a task someone asked of the user through another panel (my_task shows requestedBy): that's reply_requester. " +
      "The secretary (no task) uses it too, only when the user told it to write (or a Let it go policy let it decide for them); to answer a message it was given, to is its cN.",
    input: {
      type: "object",
      properties: {
        text: { type: "string", description: "What they read, as you'd write it in that chat (they don't see your conversation)" },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Images or other files to send with the words, as one message: absolute paths on this computer (a screenshot in the task folder). The user sees them on the card. Refused when the chat's add-on doesn't take files",
        },
        to: {
          type: "string",
          description:
            "Where it goes. One of the task's conversations: the message id you answer (given with each message passed to you, or my_task's conversations[].to). Anyone else: a Slack DM id (D0…), a member id (U0…, opens a DM with them), a message link or event id for a thread, a channel id, or the link / key of something whose messages came in lately (a Meegle work item: posted there as a comment)",
        },
        name: { type: "string", description: "Who it is, as the user calls them (Alex, Big Joe), for the card; found by itself when they wrote here lately" },
        via: { type: "string", description: "Only when told: the source to send through (slack-me) when more than one add-on could take this to" },
        delivery: {
          type: "string",
          enum: ["send", "review"],
          description:
            "send: it goes at once; review (also when omitted): a card the user sends. How to choose is in the tool's description; their Let it go setting takes precedence.",
        },
        why: {
          type: "string",
          description: "One short sentence in the user's language, shown on the card where the message departs from their setting. On Send directly with delivery review (required): why they should look before it goes. On Auto with delivery send: why it can go without them looking (just a nudge). The reason, not what the message says",
        },
        replaces: { type: "string", description: "A draft of yours still waiting for the user (o1) that this one replaces: it is taken back" },
      },
      required: ["text", "to"],
    },
  },
  drop_reply: {
    description:
      "Take back a send_message draft still waiting for the user to send (o1; the ids come with messages passed to you and in my_task's outbox): the conversation moved on and it no longer fits — the user answered there themselves, the other side asked something else, it's already been said. Do it as soon as you see it's moot, so the user never sends an out-of-date reply. Writing a better one instead: send_message with replaces.",
    input: { type: "object", properties: { id: { type: "string" }, reason: { type: "string", description: "Why, in a few words (the user already answered on Slack)" } }, required: ["id", "reason"] },
  },
  reply_requester: {
    description:
      "Only for a task someone asked of the user (my_task shows requestedBy): answer whoever asked, through where the task came from (the team panel). deliver false: said to them now (a question for them, how it's going). deliver true: your delivery note — what was done, the result, how to check it — which is NOT sent: it fills the user's Reply and deliver box on their task panel, and they send it after looking at your work (only a person delivers). Write it once your work is done, then end your turn as usual. What you made that they should see (a screenshot, the HTML, a report) goes in the shared folder my_task names (shareDir): only what is there reaches them, at the same path on their computer, so write that path in your note. Never ask the user which channel to report on: this is it.",
    input: {
      type: "object",
      properties: {
        text: { type: "string", description: "Markdown, for the person who asked (they don't see this chat)" },
        deliver: { type: "boolean", description: "true: the delivery note for the user to send; false (default): said to them now" },
      },
      required: ["text"],
    },
  },
  new_task: {
    description:
      "Only when the user tells you to start a new task / a new agent (\"start a new agent and hand this over\", \"open another task for X\"): a new task on their panel, sent out now with your prompt, its own row in their list; the user then talks to it there. What it is for is only what your prompt says (taking this work over, a side job): this task goes on as it is, the user decides about it. Not for help you need while you carry on yourself: that is a subagent, your own tool's or one you start as a session (task.md). After it, say in your reply which task it is; don't wait for it.",
    input: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Its first message, for someone who hasn't seen your chat: the goal, the background and what's decided (with the user's rules for this work), how far it got, what's next, where things are (files, links, your conversation id for `gerdr session read` when it carries on your work)" },
        title: { type: "string", description: "Its name; default: worked out from the prompt" },
        repo: { type: "string", description: "Absolute path of the repository it works in; default: this task's. \"secretary\": the Superagent (the secretary) picks the working directory and agent, as for any task without one" },
        agent: { type: "string", description: "An agent id (gerdr session agents) when the user asked for one; default: the user's worker default" },
        model: { type: "string" },
        effort: { type: "string" },
      },
      required: ["prompt"],
    },
  },
  my_task: {
    description: "Your task as the task panel sees it: the brief you were first given (brief), status, summary, artifacts, what you asked the user for (open or done, with what was handed back).",
    input: { type: "object", properties: {} },
  },
};

/**
 * What Gerdr gives a conversation of this panel with these tools (its MCP instructions). Its system prompt keeps it,
 * so a worker still knows which task it is after /clear or compaction; the brief in its first message is gone by then
 * (t31 after /clear went looking for "question features in taskboard", 2026-11-05). "" for a conversation that
 * isn't a task's worker (a helper a worker started).
 */
export function instructions(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const who = ctx.caller.session;
  const t = who && load(ctx).store.tasks.find((x) => x.session === who || x.sessions?.includes(who));
  if (!t) return "";
  return (
    `You are the worker of task ${t.id} ("${t.title}") on the user's Superagent task panel. Opening the task there opens ` +
    `this chat: the user reads it here, so say things in your replies as you normally would, results in full. There is ` +
    `nothing to report: when your turn ends and you wait on nothing, the task goes before the user with what you said. ` +
    `Waiting on someone or something: wait_for; something only the user can decide or do: ask_human. A question left ` +
    `only in your reply ("Should I …?", "You can pick one: 1. … 2. …") is not a question to the panel: no card, the task ` +
    `isn't marked as needing them, and the user, scanning their list, never learns you need them. So if your turn would end on ` +
    `something the user must decide, confirm, approve or do, write the explanation, then call ask_human for it (options ` +
    `for a choice) as your last step. How to work on it ` +
    `is their superagent-panel skill, ${skillFile(ctx, "superagent-panel/references/task.md")}: read it before you stop. my_task shows the task as the panel sees it, ` +
    `with the brief your first message gave you (brief): after /clear or a compaction, read it again there instead of guessing what the task was. ` +
    `Your questions and steps for the user have ids (a5, a5#1) for your tools only: the panel doesn't show them, so to ` +
    `the user name the question itself ("the question about the plan's product settings"), never "card a5" or "a5#1". ` +
    `Everything people read (your summary, ask_human titles / steps / options, card text) is in the user's language: the one ` +
    `they write to you in (their memory may say so too); only with nothing else to go by, the board's UI is in ${lang() === "en" ? "English" : "Chinese"}. A send_message draft is in ` +
    `the language of that conversation. ` +
    ((ctx as any).projectMemory
      ? `What the user's memory says about this repository and about this project (all the board's work) is in your system prompt ` +
        `("# Memory" section, kept by Gerdr). Add to it with remember (repo "general" for what holds for all the board's work, kept in the project memory) `
      : (ctx as any).repoMemory && (ctx as any).panelMemory
      ? `What the user's memory says about this repository and about all the board's work is in your system prompt ` +
        `(Repository memory, kept by Gerdr for every session there; Panel memory, this board's, for all its conversations). ` +
        `Add to either with remember (repo "general" for the board's) `
      : (ctx as any).repoMemory
        ? `What the user's memory says about this repository is in your system prompt (Repository memory, kept by Gerdr for every ` +
          `session there); what holds for all of them came in your first message, file ${ctx.fs.root}/${MEMORY}/${GENERAL}.md. ` +
          `Add to either with remember `
        : `What the user's memory says about this repository and all of them came in your first message; the files are ` +
        `${ctx.fs.root}/${MEMORY}/${t.repo ? nameOf(t.repo) : "…"}.md and ${GENERAL}.md there — add to them with remember `) +
    `(when: ${skillFile(ctx, "superagent-panel/references/memory.md")}). ` +
    `The user may have a policy in effect (Let it go: policies by the clock, set on their panel) that lets you decide instead of asking ` +
    `and messages may go without them looking first. Before asking them or writing to someone as them, my_task's ` +
    `letgo says what holds right now (absent: nothing is let go, ask as usual); ask_human and send_message follow it by themselves. Anything you write to anyone as the user (a colleague asked for a review or an approval, a nudge) goes through send_message with to, never another tool: the user then sees in the task what went out.` +
    (t.origin?.reply && !t.assigned
      ? ` It came from a chat (${placeOf(t.origin as any)}${t.origin.url ? ` ${t.origin.url}` : ""}), and may hold more ` +
        `(my_task's conversations lists each, with the to that answers there): this task IS linked to them, even when the ` +
        `brief doesn't say so. To write to the people there, use send_message with that to, never another tool; ` +
        `nothing is picked for you — when two people's messages made this task, decide whom each message is for. ` +
        `Pass delivery on each message as send_message describes: it sends, or puts an editable Send / Don't send card before ` +
        `the user and you carry on without waiting. Their Let it go setting takes precedence.`
      : "") +
    (t.assigned
      ? ` ${t.assigned.by ?? "Someone"} asked the user for this task (through ${t.origin?.source ?? "another panel"}): they ` +
        `don't see this chat. Once the work is done, write the delivery note for them with reply_requester (deliver ` +
        `true): the user looks at it and sends it. Questions for them: reply_requester (deliver false). Don't ask the ` +
        `user where to report.` +
        (t.assigned.shareDir
          ? ` What they should see (a screenshot, the page, a report) goes in the shared folder ${t.assigned.shareDir}: ` +
            `copy it or write it there. It is the same path on their computer and is synced to them within seconds; ` +
            `nothing else of yours leaves this computer. Write paths there in your replies and the delivery note.`
          : "")
      : "")
  );
}

/** The task whose worker is the calling conversation. */
export function mine(s: Store, ctx: Ctx): Task {
  setLang(ctx);
  const who = ctx.caller.session;
  const t = who && s.tasks.find((x) => x.session === who || x.sessions?.includes(who));
  if (!t) throw new Error("This conversation isn't the worker of any task on the task panel (only sessions the task panel sent out can use these tools)");
  return t;
}

export async function closeSessions(ctx: Ctx, ids: string[]) {
  setLang(ctx);
  for (const id of ids) if ((ctx.sessions as any).close) await (ctx.sessions as any).close(id).catch(() => {});
}

/** What the box for a written answer says, as the agent gave it; undefined: the generic words. */
const hint = (v: unknown) => (typeof v === "string" && v.trim()) || undefined;

/** Each call creates its own ask. Questions share an ask only when passed together in that call. */
function addAsk(s: Store, t: Task, h: any): Ask {
  if (h.handBack?.kind === "choice" || h.handBack?.kind === "value") {
    return newQuestionAsk(s, t, [{
      title: String(h.title || L("要你决定", "For you to decide")),
      kind: h.handBack.kind,
      options: h.handBack.kind === "choice" ? h.handBack.options : undefined,
      multi: h.handBack.kind === "choice" ? h.handBack.multi : undefined,
      label: h.handBack.kind === "value" ? h.handBack.label : undefined,
      steps: h.steps ? String(h.steps) : undefined,
      placeholder: hint(h.placeholder),
    }]);
  }
  return newAsk(s, t, {
    expiresAt: Number(h.expires) > 0 ? Date.now() + Number(h.expires) * 60_000 : undefined,
    title: String(h.title || L("人工步骤", "A step for you")),
    steps: h.steps ? String(h.steps) : undefined,
    handBack: h.handBack?.kind ? { kind: h.handBack.kind, name: h.handBack.name, label: h.handBack.label, options: h.handBack.options, multi: h.handBack.multi, secrets: h.handBack.secrets } : { kind: "none" },
    verify: h.verify ? String(h.verify) : undefined,
    minutes: Number(h.minutes) || undefined,
    urgent: true, // it's holding up a worker
  });
}

function newQuestionAsk(s: Store, t: Task, questions: Omit<Question, "id" | "at">[]): Ask {
  const at = Date.now();
  return newAsk(s, t, {
    title: questions.length === 1 ? questions[0].title : L("{t}：{n} 个问题要你定", "{t}: {n} questions for you to decide", { t: t.title, n: questions.length }),
    handBack: { kind: "questions" },
    questions: questions.map((q, i) => ({ ...q, id: String(i + 1), at })),
    urgent: false,
  });
}

/**
 * What a card with `secrets` runs once Gerdr has kept them: tasks.complete, its value the names filled in. No box to
 * write in: a Gerdr too old to draw the fields would take the secret there, into the chat.
 */
const secretsChoose = (project: string, id: string) => ({ project, fn: "tasks.complete", input: { id }, field: "value", options: [], other: false });

/** What ask_human tells the worker about the card it made: the user sees it whole, so the reply needn't repeat it. */
const SHOWN = "This is already shown as a card in this conversation, just as you wrote it, and the user can answer right on the card: don't write the question or the steps again in your reply; a sentence on why you're asking is enough.";

export function ask_human(input: any, ctx: Ctx) {
  setLang(ctx);
  // The secretary has no task: its questions are its own (_secask.ts), counted on the Secretary (秘书) button
  // …and its chat conversations (_chats.ts): the same secretary
  input = askInput(input, Object.keys(STEP.properties));
  const secretary = isMain(ctx, ctx.caller.session) || isChat(ctx, ctx.caller.session);
  if (input.split && secretary) throw new Error("ask_human not taken: ask one question at a time (title + options). For several questions, call it several times. Nothing was put before the user this time.");
  if (secretary) return secAsk(input, ctx);
  if (input.secrets != null) {
    if (input.split || optionTexts(input.options).length || (input.handBack?.kind && input.handBack.kind !== "none")) throw new Error("ask_human not taken: secrets goes alone, without options, questions or handBack. Nothing was put before the user this time.");
    input = { ...input, secrets: undefined, handBack: { kind: "secrets", secrets: secretsInput(input.secrets, ctx.caller.session) } };
  }
  return update(ctx, (s) => {
    const t = mine(s, ctx);
    // What this one replaces goes first: a question changed since is asked anew, not left beside the old one
    const replaced = (Array.isArray(input.replaces) ? input.replaces : input.replaces ? [input.replaces] : []).map(String);
    for (const id of replaced) takeBack(s, t, id, T("superagent.reason.replacedByNew"));
    input = { ...input, replaces: undefined };
    if (input.split) return askSeveral(s, t, input.split, ctx, input.redLine === true);
    input = { ...input, options: optionTexts(input.options) };
    const decision = input.options.length > 0;
    // Let it go (decide): the worker's own pick stands and is recorded; nobody is asked
    // …except past a red line (redLine): asked as always, the gate lets small decisions go, not the big ones
    if (decision && input.redLine !== true && taskOpens(ctx, "decide", t)) return decideAlone(s, t, input, ctx);
    input = { ...input, redLine: undefined };
    const human = decision ? { ...input, steps: input.steps ?? "", handBack: { kind: "choice", options: input.options, multi: input.multi === true || undefined, label: L("你的决定", "Your decision") } } : input;
    const reviewed = t.status === "review";
    const h = addAsk(s, t, human);
    // Asked right after reporting a result to look at: the result wasn't the end, the choice is. Its feed line stops
    // saying "等你看" (t52, 2026-11-05)
    const root = reqOf(s, t);
    const last = root?.activity?.[root.activity.length - 1];
    if (reviewed && last?.kind === "review" && last.by === t.id) Object.assign(last, { kind: "progress", text: (typeof last.text === "string" ? last.text.replace(/^有结论了，等你看：?/, "") : last.text) || T("superagent.act.hasResult") });
    Object.assign(t, { reportedAt: Date.now(), nudges: 0, updatedAt: Date.now() });
    if (h.questions) {
      const gerdrCard = questionCard(h, ctx, h.questions[0]);
      return { id: gerdrCard.ref, note: SHOWN, gerdrCard };
    }
    if (decision) h.urgent = false; // a decision can wait: no warning mark, it just sits under 等你
    // gerdrCard: Gerdr draws this result as a card in the chat, so the user sees the step where they are too
    const back = h.handBack.kind === "secret" ? "\n\n" + L("做完要交回：密钥「{k}」（点对话标题栏上的「等你」里这一项存，不经过对话）", "Hand back when done: the key \"{k}\" (saved from this item under \"Needs you\" in the chat's title bar, never through the chat)", { k: h.handBack.label || h.handBack.name || "" }) : h.handBack.kind === "value" ? "\n\n" + L("做完要交回：", "Hand back when done: ") + (h.handBack.label || L("一个值", "a value")) : "";
    const left = h.expiresAt ? L("（{m} 分钟内有效）", " (valid for {m} min)", { m: Math.round((h.expiresAt - Date.now()) / 60000) }) : "";
    return {
      id: h.id,
      title: h.title,
      note: `Put on the user's task panel as needing them; you get a message once it's done. ${SHOWN}`,
      // ref: the drawer's jump scrolls to this card. choose: answered right in the chat, the same tasks.complete the
      // board calls. A secret isn't: it goes through Gerdr's password box on the board, never the chat.
      // type: drawn by ui/src/cards.tsx (it shows how the step ended once the board has it); the rest is the built-in card
      gerdrCard: decision
        ? {
            type: "task-step",
            ref: h.id,
            project: ctx.workspace.project,
            // One word on every card that needs the person, 等你 (2026-11-24): it was 等你决定 / 要你给 / 要你做 by the kind
            // of thing asked, which the title and the controls under it already say, plus 「不急，之后在任务面板上选也行」
            // on every card, which was noise
            kicker: L("等你", "Needs you"),
            title: h.title,
            body: h.steps || undefined,
            tone: "info",
            choose: { project: ctx.workspace.project, fn: "tasks.complete", input: { id: h.id }, field: "value", options: h.handBack.options, multi: h.handBack.multi, other: true },
          }
        : {
            type: "task-step",
            ref: h.id,
            project: ctx.workspace.project,
            kicker: L("等你", "Needs you") + left,
            title: h.title,
            body: `${h.steps ?? ""}${back}${h.handBack.kind === "secret" ? "\n\n" + L("做完点对话标题栏上的「等你」里这一项，在弹出的框里存密钥。", "When done, click this item under \"Needs you\" in the chat's title bar and save the key in the box that opens.") : ""}`,
            tone: "warn",
            secrets: h.handBack.secrets,
            choose:
              h.handBack.kind === "secret"
                ? undefined
                : h.handBack.kind === "secrets"
                  ? secretsChoose(ctx.workspace.project, h.id)
                : h.handBack.kind === "value"
                  ? { project: ctx.workspace.project, fn: "tasks.complete", input: { id: h.id }, field: "value", options: [], other: true }
                  : { project: ctx.workspace.project, fn: "tasks.complete", input: { id: h.id }, field: "value", options: [L("做完了", "Done")], other: false },
          },
    };
  });
}

/**
 * ask_human with options while the policy in effect opens `decide` for the task's repository: no card. Without a pick the worker is told
 * to choose (by the user's note) and call again with it; with one, it's recorded on the task (decided) and in the feed,
 * shown in the chat as a card the user reads later, and the worker carries on.
 */
function decideAlone(s: Store, t: Task, input: any, ctx: Ctx) {
  const title = String(input.title || L("要定的事", "A decision"));
  const options: string[] = optionTexts(input.options);
  const pick = String(input.pick ?? "").trim();
  if (!pick)
    return {
      asked: false,
      note:
        `The user's policy in effect (or this task's own let-go switch) lets you decide this yourself: don't ask them. By my_task's letgo (how, see ${skillFile(ctx, NOTE)}) pick from the options the one you'd recommend, ` +
        `then call ask_human again with the same title and options plus pick (your choice) and why (a sentence): it is recorded on the task, where the user sees it later and can overturn it. Then carry on with your pick. ` +
        `If this crosses a red line (deploying / releasing to production, changing live data, anything irreversible or reaching far beyond the task, or what the policy's note names), call it again with redLine: true instead: it goes to the user.`,
    };
  const why = String(input.why ?? "").trim() || undefined;
  const at = Date.now();
  t.decided = [...(t.decided ?? []), { title, options, pick, why, at }];
  // Said by what let it decide: the task's own 放手 switch, or a policy. A task let go by hand read "by policy" and
  // left the user asking who decided (2026-12-19)
  const letgo = letgoOf(ctx, t);
  const by = letgo ? "letgo" : "policy";
  note(t, why ? T(`superagent.note.${by}PickedWhy`, { t: title, pick, why }) : T(`superagent.note.${by}Picked`, { t: title, pick }));
  activity(s, t, { kind: "progress", by: t.id, text: why ? T(`superagent.act.${by}PickedWhy`, { t: title, pick, why }) : T(`superagent.act.${by}Picked`, { t: title, pick }) });
  t.updatedAt = Date.now();
  logDone(ctx, { kind: "decided", task: t.id, text: `${L("{t}：{p}", "{t}: {p}", { t: title, p: pick })}` });
  return {
    asked: false,
    note: "Recorded; the user will see it when they're back. Carry on with your pick; a sentence in your reply is enough.",
    gerdrCard: eventCard(ctx, t.id, "decided", `${L("{t}：{p}", "{t}: {p}", { t: title, p: pick })}`, {
      ...(letgo ? { kicker: `${L("Let it go 中，worker 替你定了", "Let it go: its worker decided for you")} · ${t.id}` } : {}),
      // Which decision on the task: the card offers the other options to change it (tasks.overturn)
      decision: at,
      body: [why, L("可选的：", "Options: ") + options.join(" / ")].filter(Boolean).join("\n") }),
  };
}

export function cancel_human(input: { id: string; reason: string }, ctx: Ctx) {
  setLang(ctx);
  if (isMain(ctx, ctx.caller.session) || isChat(ctx, ctx.caller.session)) return secCancel(input, ctx);
  return update(ctx, (s) => takeBack(s, mine(s, ctx), String(input.id), input.reason));
}

/** Takes back a step or one question (a5#2) that t asked the user: off their board, a line in the feed. */
function takeBack(s: Store, t: Task, id: string, reason: Text) {
  const { t: by, a: h, q: qid } = findAsk(s, id);
  if (by.id !== t.id) throw new Error(`${id} wasn't asked by your task`);
  // One question of several (a5#2): only it goes; the ask stays for the rest (or goes when nothing is left)
  if (qid && h.questions) {
    const q = h.questions.find((x) => x.id === qid);
    if (!q) throw new Error(`${h.id} has no question ${qid}`);
    if (q.answer != null) throw new Error(`The user already answered ${id}: ${q.answer}`);
    q.dropped = reason || T("superagent.reason.takenBack");
    note(t, T("superagent.note.workerTookBack", { t: q.title, why: reason }));
    activity(s, t, { kind: "join", by: t.id, text: reason ? T("superagent.act.tookBackDecideWhy", { t: q.title, why: reason }) : T("superagent.act.tookBackDecide", { t: q.title }) });
    const left = h.questions.filter((x) => !x.dropped);
    if (!left.length) Object.assign(h, { status: "dropped", doneAt: Date.now() });
    h.updatedAt = Date.now();
    // The rest were answered already (held until all were): this was the last one open, so the answers are the
    // caller's now, in this result — it is the worker, mid-turn
    const answered = left.length > 0 && left.every((x) => x.answer != null);
    if (answered) {
      const sum = left.map((x) => L("{t}：{a}", "{t}: {a}", { t: x.title, a: x.answer ?? "" })).join(L("；", "; "));
      Object.assign(h, { status: "done", handedBack: sum, doneAt: Date.now() });
      for (const x of left) x.sent = true;
      activity(s, t, { kind: "user", by: t.id, of: h.id, text: T("superagent.act.answeredN", { n: left.length, list: sum }) });
    }
    return {
      id,
      status: "dropped",
      left: left.filter((x) => !x.answer).map((x) => `${h.id}#${x.id}`),
      ...(answered ? { answers: left.map((x) => ({ id: `${h.id}#${x.id}`, title: x.title, answer: x.answer })), note: "The user answered all the other questions; the answers are in answers: carry on with them" } : {}),
      gerdrCard: takenBack(`${h.id}#${q.id}`, q.title, reason),
    };
  }
  if (h.status === "done") throw new Error(`The user already did ${h.id}${h.handedBack ? ` (handed back: ${h.handedBack})` : ""}`);
  if (h.status !== "dropped") {
    note(t, T("superagent.note.workerTookBack", { t: h.title, why: reason }));
    Object.assign(h, { status: "dropped", doneAt: Date.now(), updatedAt: Date.now(), dropReason: reason });
    // Said in the feed: the item leaving 等你 with no word was all the user saw (t55, 2026-11-05)
    activity(s, t, { kind: "join", by: t.id, text: reason ? T("superagent.act.tookBackDoWhy", { t: h.title, why: reason }) : T("superagent.act.tookBackDo", { t: h.title }) });
  }
  return { id: h.id, status: "dropped", gerdrCard: takenBack(h.id, h.title, reason) };
}

/**
 * The chat's record of a step / question taken back: one quiet line (ui/src/cards.tsx "task-taken-back"), not a card
 * shaped like a new ask — it read as one more thing to do, next to the ask's own card already saying 已撤回.
 */
function takenBack(id: string, title: string, reason: Text) {
  return { type: "task-taken-back", ref: `${id}:taken-back`, title: L("撤回了「{t}」", "Took back \"{t}\"", { t: title }), body: reason ? say(reason) : undefined, tone: "info" };
}

/** What t still asks the user, each with when it was asked: whole steps (a5) and open questions (a5#2). */
export function openAsks(t: Task) {
  const out: { id: string; title: string; at: number }[] = [];
  for (const h of open_(t)) {
    if (h.questions) for (const q of h.questions) if (!q.dropped && q.answer == null) out.push({ id: `${h.id}#${q.id}`, title: q.title, at: q.at ?? h.createdAt });
    if (!h.questions) out.push({ id: h.id, title: h.title, at: h.createdAt });
  }
  return out;
}

/**
 * The asks t made before the user last talked to it (in the drawer or its chat): the talk may have settled or changed
 * them, and workers kept leaving them for the user to answer "随便选一个" (t63, 2026-11-05). Said back on its next
 * report, so it takes them back or asks again. "" when there are none.
 */
export function staleAsks(s: Store, t: Task) {
  const root = reqOf(s, t);
  const said = Math.max(0, ...(root?.activity ?? []).filter((a) => a.kind === "user" && a.by === t.id).map((a) => a.at));
  const old = openAsks(t).filter((a) => a.at < said);
  if (!old.length) return "";
  return (
    `You are still asking the user ${old.map((a) => `${a.id} "${a.title}"`).join(", ")}, asked before what you talked about since. ` +
    `Still to ask, and the question unchanged: leave it; no longer needed: cancel_human (with the reason); the question changed: ask again with ask_human with replaces. Don't have the user answer an out-of-date question.`
  );
}

/** my_task, its stored texts as sentences in the caller's language (_i18n.ts). */
export function my_task(input: unknown, ctx: Ctx) {
  return sayAll(my_taskRaw(input, ctx));
}

function my_taskRaw(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const { store } = load(ctx);
  const t = mine(store, ctx);
  const humans = t.asks ?? [];
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    summary: t.summary,
    // What its first message said: /clear or a compaction takes that message away, and the system prompt only names
    // the task (t210, 2026-11-23: the user asked whether a cleared worker could carry on). The chat since may have
    // changed it; the latest words win.
    brief: briefOf(t),
    ...(t.assigned ? { requestedBy: t.assigned.by ?? t.origin?.source, requestState: t.assigned.state, deliveryDraft: t.assigned.draft, shareDir: t.assigned.shareDir } : {}),
    // The conversations it holds, for the worker to choose whom each message is for: send_message picks none itself
    // (2026-12-02). Shown here, not only in the system prompt: t462's worker found nothing about its Slack DM in
    // my_task, told the user "this task has no linked original conversation", and sent the result with another Slack tool instead
    ...((cs) =>
      cs.length
        ? {
            conversations: cs,
            conversationsNote:
              "The conversations this task holds. kind task: where the task came from or what was merged into it; waiting: where you wait for someone's answer. To write to the people in one, give send_message that one's to (to answer a particular message, its message id). Whom to write to is your call: nothing picks it for you.",
          }
        : {})(t.assigned ? [] : conversationsOf(ctx, t)),
    // id: what cancel_wait / wait_for replaces take (one wait_for's items share what and since)
    waits: open(t).map((w) => ({ id: w.id, kind: w.kind, what: w.what, since: new Date(w.since).toISOString() })),
    artifacts: t.links ?? [],
    // The ids are for the tools: the board shows questions without them (2026-11-16), and a worker that wrote
    // "it's all on card t124, t124#1" made the user decode them
    ...(humans.length ? { note: "The asks' ids are for the tools only; the task panel doesn't show them: to the user, name the question itself, never a5 / a5#1." } : {}),
    asks: humans.map((h) => ({
      id: h.id,
      title: h.title,
      status: h.status,
      handedBack: h.handBack.kind === "secret" ? (h.status === "done" ? `secret ${h.handBack.name} saved` : undefined) : h.handedBack,
      ...(h.questions ? { questions: h.questions.filter((q) => !q.dropped).map((q) => ({ id: `${h.id}#${q.id}`, title: q.title, answer: q.answer })) } : {}),
    })),
    // Let it go: what the policy in effect lets this worker do without the user (it changes by the clock, so asked here, not told once)
    ...((lg) => (lg ? { letgo: lg } : {}))(agentText(ctx, "worker", t.repo, t.letgo, t.holdReason, letgoGroup(ctx, t))),
    // Paused by the user: nothing from outside reaches it until resumed (held, then given in one message)
    ...(t.paused ? { paused: "The user paused this task: follow-ups from outside and your waits coming due are held until they resume it. Finish or stop what you are on; don't start waiting on new things." } : {}),
    // Its send_message drafts still waiting for the user: drop_reply takes back the ones gone moot
    ...((t.outbox ?? []).some((o) => o.state === "pending")
      ? { outbox: (t.outbox ?? []).filter((o) => o.state === "pending").map((o) => ({ id: o.id, to: o.where, text: o.text, at: new Date(o.at).toISOString() })) }
      : {}),
  };
}

/** The task's brief as its worker was first sent it, the user's whole request when the prompt is a part of it. */
function briefOf(t: Task) {
  const b: Record<string, unknown> = {};
  if (t.prompt?.trim()) b.prompt = t.prompt.trim();
  if (t.request?.trim() && t.request.trim() !== t.prompt?.trim()) b.request = t.request.trim();
  if (t.remark?.trim()) b.remark = t.remark.trim();
  if (t.attachments?.length) b.attachments = t.attachments.map((a) => a.path);
  if (!Object.keys(b).length) return undefined;
  b.note = "The words as the task was handed out; where the conversation changed it since, the later words win.";
  return b;
}

export async function new_task(input: { prompt: string; title?: string; repo?: string; agent?: string; model?: string; effort?: string }, ctx: Ctx) {
  setLang(ctx);
  const t = mine(load(ctx).store, ctx);
  const n = await newFrom({ ...input, id: t.id }, ctx);
  return { task: n.id, title: n.title, session: n.session, note: `${n.id} is sent out. Say in your reply which task it is; don't wait for it.` };
}

export async function hand_back(input: { event: string; reason: string }, ctx: Ctx) {
  setLang(ctx);
  const { store } = load(ctx);
  const t = mine(store, ctx);
  if (!input?.reason?.trim()) throw new Error("reason: a sentence on why it isn't this task's");
  const r = await handBack(ctx, t.id, input.event, input.reason.trim(), store.tasks);
  return { ...r, gerdrCard: eventCard(ctx, t.id, "handBack", input.reason.trim()) };
}

/**
 * Several questions in one ask_human (a `questions` array, askInput) form a new group. The chat renders them
 * together in one tool result (task-steps, ui/src/cards.tsx).
 */
function askSeveral(s: Store, t: Task, list: { title: string; options?: unknown; multi?: unknown; steps?: string; label?: string; placeholder?: string }[], ctx: Ctx, input0RedLine?: boolean) {
  const decide = taskOpens(ctx, "decide", t);
  if (decide && input0RedLine !== true && list.some((q) => optionTexts(q.options).length))
    throw new Error("ask_human not taken: the policy in effect has you decide these yourself, one at a time: call ask_human once per question (title + options) and add pick and why as its result says; for questions past a red line, ask them together with redLine: true. Nothing was put before the user this time.");
  const h = newQuestionAsk(s, t, list.map((q) => {
    const options = optionTexts(q.options);
    return options.length
      ? { title: q.title, steps: q.steps, kind: "choice", options, multi: q.multi === true || undefined, label: L("你的决定", "Your decision"), placeholder: hint(q.placeholder) }
      : { title: q.title, steps: q.steps, kind: "value", label: q.label, placeholder: hint(q.placeholder) };
  }));
  Object.assign(t, { reportedAt: Date.now(), nudges: 0, updatedAt: Date.now() });
  const cards = h.questions!.map((q) => questionCard(h, ctx, q));
  return {
    id: cards.map((c) => c.ref).join(","),
    note: `${cards.length} questions in one group (${h.id}); once all are answered you get the answers together. ${SHOWN}`,
    gerdrCard: { type: "task-steps", ref: h.id, project: ctx.workspace.project, title: cards.map((c) => c.title).join(" / "), steps: cards },
  };
}

/** Each question has its own card reference for answering and jumping from Needs you (等你). */
function questionCard(h: Ask, ctx: Ctx, q: Question) {
  return {
    type: "task-step",
    ref: `${h.id}#${q.id}`,
    project: ctx.workspace.project,
    kicker: L("等你", "Needs you"),
    title: q.title,
    body: [q.steps, q.kind === "value" && q.label ? L("要交回：", "To hand back: ") + q.label : ""].filter(Boolean).join("\n\n") || undefined,
    tone: "info",
    choose: { project: ctx.workspace.project, fn: "tasks.answerQuestion", input: { id: h.id, q: q.id }, field: "value", options: q.options ?? [], multi: q.multi, other: true, placeholder: q.placeholder },
  };
}

/**
 * The worker answers whoever asked for its task (assign.ts): said now, or (deliver) its delivery note, kept on the
 * task for the user to send with Reply and deliver (回复并交付) — only a person delivers.
 */
export async function reply_requester(input: { text: string; deliver?: boolean }, ctx: Ctx) {
  setLang(ctx);
  const t = mine(load(ctx).store, ctx);
  if (!t.assigned || !t.origin?.reply) throw new Error(`${t.id} isn't a task someone asked of the user: just write the conclusion in your reply`);
  const text = input.text?.trim();
  if (!text) throw new Error("text can't be empty");
  if (input.deliver && t.assigned.unattended) {
    // Unattended (无人值守): nobody here to look first — it goes to whoever asked, who accepts or returns it
    if (t.assigned.state !== "agreed") throw new Error(`${t.id} was delivered already: to add something, tell them with deliver false`);
    await replyOrigin({ id: t.id, text, deliver: true }, ctx);
    return `Unattended: delivered to ${t.assigned.by ?? "them"}, waiting for them to accept it; if they send it back, you get a message.`;
  }
  if (input.deliver) {
    if (t.assigned.state !== "agreed") throw new Error(t.assigned.state === "ask" ? "The user hasn't agreed to do this yet" : `${t.id} was delivered already: to add something, tell them with deliver false`);
    update(ctx, (s) => {
      const x = find(s, t.id);
      x.assigned = { ...x.assigned!, draft: text };
      x.updatedAt = Date.now();
    });
    return `The delivery note is written: it waits in the user's Reply and deliver box until they look at it and send it; if they change it or send it back, you get a message.`;
  }
  await replyOrigin({ id: t.id, text, byAgent: t.agent || "agent" }, ctx);
  return `Sent to ${t.assigned.by ?? "them"}.`;
}

/** send_message's error when the add-on delivering it said it didn't go out. */
function notDelivered(where: string, d: Delivery) {
  return `It didn't go out to ${where}: ${d.error || "no reason given"}. Unless that says part of it went out, nothing was posted: try send_message again in a while, or tell the user; don't post it with another tool. If part went out, don't send that part again.`;
}

/** What send_message tells the agent once it went (or isn't confirmed yet: not to be sent twice). */
function sentNote(where: string, d: Delivery) {
  if (d.state === "timeout" || d.state === "pending")
    return `Handed to ${where}, but it wasn't confirmed there within ${SEND_WAIT / 1000}s (the network may be slow; it may still go out). Check the conversation before sending it again: don't post it twice. `;
  return `Sent to ${where}${d.link ? ` (${d.link})` : ""}. `;
}

function sentKicker(where: string, d: Delivery) {
  return d.state === "timeout" || d.state === "pending" ? L("发给 {w} · 还没确认发出", "To {w} · not confirmed yet", { w: where }) : L("发给 {w}", "To {w}", { w: where });
}

/** Where messages are sent directly, a card needs the agent's reason (HOLD_RULE): refused before anything is touched. */
function needsWhy(mode: MessageMode, delivery?: "send" | "review", why?: string) {
  if (mode !== "send" || delivery !== "review" || why) return;
  throw new Error(
    `Nothing was sent or drafted: the user's setting here is Send directly. Call again with delivery "send". "review" is ${HOLD_RULE_AGENT}; if that is so, pass why (one sentence for the user, shown on the card).`,
  );
}

/**
 * The line on a draft card, only where waiting is the exception: with messages sent directly, so a held one never reads
 * as Let it go not working. On Review and Auto a card is the usual thing, and a line on every one of them said nothing
 * (the user, 2026-12-22). `usual`: the mode without what held this one back.
 */
function heldWhy(usual: MessageMode, kept?: string, why?: string, task?: Task) {
  if (usual !== "send") return undefined;
  if (kept) return L("这条消息需要你审核：「{c}」在仍要你过目的名单里", "This message needs your review: \"{c}\" is on the list you still review", { c: kept });
  if (task?.letgo === false)
    return task.holdReason
      ? L("这条消息需要你审核：这个任务没有放行，{r}", "This message needs your review: the task is held back from Let it go, {r}", { r: task.holdReason })
      : L("这条消息需要你审核：这个任务关了 Let it go", "This message needs your review: Let it go is off for this task");
  return L("这条消息需要你审核：{why}", "This message needs your review: {why}", { why: why ?? "" });
}

/** The other way round, on a sent card: on Auto going without the user's click is the exception; sent directly, it isn't. */
function sentWhy(usual: MessageMode, why?: string) {
  if (usual !== "auto") return undefined;
  return why ? L("这条消息自动发送，没经你审核：{why}", "Sent automatically, without your review: {why}", { why }) : L("这条消息自动发送，没经你审核", "Sent automatically, without your review");
}

/**
 * The active policy for the repository decides how to deliver a reply. Without one, the worker can send a message
 * explicitly authorized by the user, or leave a draft.
 */
export async function send_message(
  input: { text: string; to: string; files?: string[]; name?: string; via?: string; replaces?: string; delivery?: "send" | "review"; why?: string },
  ctx: Ctx,
) {
  setLang(ctx);
  // The secretary has no task: it writes for the user when they tell it to (2026-12-11: "let the secretary answer" picked on its card,
  // and send_message refused it as no task's worker, so the user had to answer Shawn themselves)
  if (isMain(ctx, ctx.caller.session) || isChat(ctx, ctx.caller.session)) return secSend(input, ctx);
  const t = mine(load(ctx).store, ctx);
  const text = input?.text?.trim();
  if (!text) throw new Error("text can't be empty");
  // No default: a task may hold two people's conversations, and which one a message is for is the worker's call, not
  // the panel's (the user, 2026-12-02: "our code shouldn't decide that, the AI can judge for itself"). It used to answer the origin
  const want = input?.to?.trim();
  if (!want) throw new Error(`to: whom it goes to. The task's conversations are in my_task's conversations (each with its to); to answer a message, its message id; anyone else, a DM id, a member id or a link`);
  if (input.delivery !== undefined && input.delivery !== "send" && input.delivery !== "review")
    throw new Error("delivery must be send or review");
  const ev = (ctx as any).events;
  if (!ev?.reply) throw new Error("This Gerdr has no events yet: it needs a Gerdr update");
  // A message the task got (its id, given with each message passed to the worker): answered through its own reply
  // address, its thread. Anything else: outsideTarget — workers wrote to colleagues with their own Slack tools before,
  // and the user saw only a shell command, not what was said (2026-12-02, t345)
  const got = knownEvent(ctx, t, want);
  if (got && !got.reply) throw new Error(`Message ${want} has nowhere to answer`);
  const to = got ? { ...got, where: placeOf({ ...got, who: input.name?.trim() || got.who } as any), followed: true, conversation: want } : outsideTarget(ctx, t, want, input.name?.trim(), input.via?.trim());
  const where = to.where;
  // The task's own conversations (where it came from, and those added to it: two people's messages made one task) are
  // the ones whose words the user looks at first. One it follows only because it waits on a colleague there (wait_for)
  // is someone else's: a nudge there is sent like any message to a colleague
  const own = (!!t.origin && to.id === t.origin.id) || threadsOf(t).some((x) => x.source === to.source && !!to.key && x.key === to.key);
  if (own && t.assigned) throw new Error(`${t.id} is a task someone asked of the user through another panel: answer them with reply_requester`);
  const msg = { id: to.id, source: to.source, kind: to.kind, key: to.key, actor: to.actor, title: to.title, url: to.url, reply: to.reply };
  const files = checkFiles(ctx, msg, input.files);
  const policy = policyFor(ctx, t.repo);
  const kept = confirmFor(policy, to as any);
  // The task let go by hand or by its group sends (the policy's people still reviewed stay reviewed: `kept`); held back (letgo false),
  // every message is a card; else the policy's mode, the same whoever it is for
  const letgo = letgoOf(ctx, t);
  const mode = letgo ? "send" : letgo === false ? "review" : messageMode(policy);
  const send = sends(mode, input.delivery);
  const why = input.why?.trim();
  if (!kept) needsWhy(mode, input.delivery, why);
  // Taken back first: whether this one goes at once or waits, the old draft must not be sent after it
  const replaced = input.replaces?.trim();
  if (replaced) withdraw(ctx, t.id, replaced, T("superagent.reason.replacedByNewer"));
  if (!kept && send) {
    // Waits until it's in the chat: a failure is this tool's error, so the worker never believes it went (2026-12-18)
    const d = deliverTo(ctx, msg, text, { agent: t.agent, session: t.session }, files);
    if (d.state === "failed") throw new Error(notDelivered(where, d));
    logDone(ctx, { kind: "sent", task: t.id, text: L("{w}：{text}", "{w}: {text}", { w: where, text }) });
    update(ctx, (s) => {
      const x = find(s, t.id);
      note(x, T("superagent.note.sentTo", { w: where, text }));
      x.updatedAt = Date.now();
    });
    return {
      note:
        sentNote(where, d) +
        "No need to paste it again in your reply: the card shows it. " +
        (!own && !to.followed ? `To wait for their answer, wait_for with a message item, conversation ${to.conversation}.` : ""),
      // Whom it was for heads the card, the words below it, then Sent (已发送) and the time (the user, 2026-12-02), as a draft card the user sent
      gerdrCard: eventCard(ctx, t.id, "reply", text, { kicker: sentKicker(where, d), body: sentWhy(mode, why), files }),
    };
  }
  const held = heldWhy(letgo ? "send" : messageMode(policy), kept, why, t);
  const o = hold(ctx, t.id, text, msg, where, held, files);
  // Earlier drafts to the same conversation still waiting: the user would see two answers to one question (t202)
  const others = pendingFor(find(load(ctx).store, t.id), msg).filter((x) => x.id !== o.id);
  return {
    note:
      (kept ? `The policy in effect still has the user look first at "${kept}", so this wasn't sent directly. ` : mode === "review" ? "Every message of yours waits for the user's click here, so this wasn't sent directly. " : "") +
      "Handed to the user to look at: they decide whether it goes, and you won't hear the outcome. Don't wait, don't ask, carry on with your work; no need to write these words again in your reply." +
      (others.length ? `\nYou have other unsent drafts in the same conversation:\n${draftLines(others)}\nAny replaced by this one or out of date, take back now with drop_reply.` : ""),
    gerdrCard: { type: "task-outgoing", ref: `${t.id}~${o.id}`, project: ctx.workspace.project, task: t.id, where, text, why: held, files },
  };
}

/**
 * The secretary's send_message: it has no task, so its drafts are kept in its own state (_secout.ts) and no policy by
 * repository applies (an all-repository one in effect, else the default, still has its say: review, confirm). As a worker's: answering a message it was given (`to` its cN, or the event's id: in that
 * message's own thread) is a draft card the user edits and sends, unless delivery send (the user told it to send these
 * words); anyone else is sent at once with a 已发送 card, unless delivery review. Either way only when the user told it
 * to write, or a Let it go policy let it decide for them.
 */
function secSend(input: { text: string; to: string; files?: string[]; name?: string; via?: string; replaces?: string; delivery?: "send" | "review"; why?: string }, ctx: Ctx) {
  const text = input?.text?.trim();
  if (!text) throw new Error("text can't be empty");
  const want = input?.to?.trim();
  if (!want) throw new Error("to: whom it goes to. To answer a message from outside, its id (c12); anyone else, a DM id, a member id or a link");
  if (input.delivery !== undefined && input.delivery !== "send" && input.delivery !== "review") throw new Error("delivery must be send or review");
  const ev = (ctx as any).events;
  if (!ev?.reply) throw new Error("This Gerdr has no events yet: it needs a Gerdr update");
  const items = mainState(ctx).items;
  const it = items.find((x) => x.id === want) ?? items.filter((x) => x.event.id === want).pop();
  if (it && !it.event.reply) throw new Error(`Message ${want} has nowhere to answer`);
  const to = it
    ? { ...it.event, where: placeOf({ ...it.event, who: input.name?.trim() || it.event.who } as any) }
    : outsideTarget(ctx, undefined, want, input.name?.trim(), input.via?.trim());
  const msg = { id: to.id, source: to.source, kind: to.kind, key: to.key, actor: to.actor, title: to.title, url: to.url, reply: to.reply };
  const files = checkFiles(ctx, msg, input.files);
  const policy = policyFor(ctx);
  const kept = confirmFor(policy, to as any);
  const mode = messageMode(policy);
  const why = input.why?.trim();
  if (!kept) needsWhy(mode, input.delivery, why);
  const replaced = input.replaces?.trim().replace(/^.*~/, "");
  if (replaced) secWithdraw(ctx, replaced, T("superagent.reason.replacedByNewer"));
  const open = it && (it.state === "pending" || it.state === "waiting" || it.state === "unavailable");
  const settle = open ? `${it!.id} isn't settled yet: if answering was all, superagent.decide it as ignore (reason: answered for the user); if there's work in it, accept / attach as usual.` : "";
  const send = sends(mode, input.delivery);
  if (send && !kept) {
    const d = deliverTo(ctx, msg, text, { session: ctx.caller.session, role: "router" }, files);
    if (d.state === "failed") throw new Error(notDelivered(to.where, d));
    logDone(ctx, { kind: "sent", text: L("{w}：{text}", "{w}: {text}", { w: to.where, text }) });
    return {
      note: sentNote(to.where, d) + "No need to paste it again in your reply: the card shows it. " + settle,
      gerdrCard: eventCard(ctx, undefined, "reply", text, { kicker: sentKicker(to.where, d), body: sentWhy(mode, why), files }),
    };
  }
  const held = heldWhy(mode, kept, why);
  const o = secHold(ctx, text, msg, to.where, ctx.caller.session, held, files);
  const others = secDrafts(ctx).filter((x) => x.state === "pending" && x.id !== o.id && x.to.source === msg.source && (x.to.key ?? "") === (msg.key ?? ""));
  return {
    note:
      (kept ? `The user still looks first at "${kept}", so this wasn't sent directly. ` : mode === "review" ? "Every message of yours waits for the user's click, so this wasn't sent directly. " : "") +
      "Handed to the user to look at: they edit it on the card and decide whether it goes; your next message tells you the outcome. Don't wait, don't ask; no need to write these words again in your reply. " +
      settle +
      (others.length ? `\nYou have other unsent drafts in the same conversation:\n${draftLines(others)}\nAny replaced by this one or out of date, take back now with drop_reply.` : ""),
    gerdrCard: { type: "task-outgoing", ref: `${SEC}~${o.id}`, project: ctx.workspace.project, where: to.where, text, why: held, files },
  };
}

/**
 * Where send_message's `to` goes. A conversation that wrote in lately answers through that message's own reply address
 * (the add-on knows its channels and threads). One nobody wrote in from yet (a colleague written to first) goes to the
 * add-on that sends, with `to` as written: the add-on reads it (slack-me: a link, event id, channel / DM / member id).
 * Which add-on: the one whose messages came with a reply address lately, `via` when there are several. The panel
 * never names a source itself (docs/dev/EVENTS.md in gerdr, "without naming them").
 */
function outsideTarget(ctx: Ctx, t: Task | undefined, c: string, name?: string, via?: string) {
  const since = Date.now() - 30 * 86_400_000;
  const keys = conversationKeys(ctx, c, since);
  // Whom the card names: the person on the other side only when the conversation has one (a DM, a thread with one
  // other person). It used to take the newest message's author, so a post to a channel read "to" whoever spoke there
  // last (2026-12-17: a precheck request to #devops-support showed a bystander's name), and a DM whose newest message
  // was the user's own showed the user's name
  const found = (e: GerdrEvent, came: GerdrEvent[] = [e]) => {
    const ce = compact(e);
    const others = new Set(came.filter((x) => x.data?.me !== true).map((x) => compact(x).who).filter(Boolean));
    const who = name || (others.size === 1 ? [...others][0] : undefined);
    const where = placeOf({ ...ce, who });
    const followed = !!t && threadsOf(t).some((x) => x.source === e.source && x.key === e.key);
    return { id: e.id, source: e.source, kind: e.kind, key: e.key, actor: e.actor, title: e.title, url: e.url, reply: e.reply, who, where, followed, conversation: c };
  };
  for (const key of keys) {
    const came = ctx.events.list({ key, since, limit: 50 }).filter((x) => x.reply && (!via || x.source === via));
    const e = came[came.length - 1];
    if (e) return found(e, came);
  }
  const recent = ctx.events.list({ since, limit: 1000 }).filter((x) => x.reply?.kind && (!via || x.source === via));
  // A channel's thread nothing came in from yet: sent by its key, which the add-on reads. Not through the message the
  // link shows, whose own reply address may be the channel's top level (2026-12-24, t904)
  const thread = keys.find((k) => /^[CG][A-Z0-9]+\/\d+\.\d+$/.test(k));
  // A page link the worker has (a Meegle work item's): the newest message that came with that link answers there
  // (a Meegle reply is a comment on the work item), whatever source it is
  const web = /^https?:\/\//.test(c) ? c.replace(/[?#].*$/, "").replace(/\/$/, "") : "";
  if (web && !thread) {
    const hit = recent.filter((x) => x.url && x.url.replace(/[?#].*$/, "").replace(/\/$/, "") === web).pop();
    if (hit) return found(hit);
  }
  const kinds = new Map<string, string>();
  for (const x of recent) {
    // A link goes only to a source whose messages link to the same site: a work item's page must not reach the chat add-on
    if (web && (!x.url || new URL(x.url).host !== new URL(web).host)) continue;
    kinds.set(x.source, x.reply!.kind);
  }
  if (via && !kinds.has(via)) throw new Error(`via "${via}"has had no message come in lately that can be answered, so it can't send: available are ${[...kinds.keys()].join(", ") || "(none)"}`);
  // Several sources can answer (a chat and a work-item tracker): only those keying their conversations the way `to`
  // is written. An id like D09…/U0… (capitals and digits) is a chat's; a tracker keys space/123. Told by the shape,
  // so the panel still names no source; via settles what this can't
  const like = (k?: string) => /^[A-Z0-9]+$/.test((k ?? "").split("/")[0]);
  const shaped = web ? [] : [...kinds.keys()].filter((src) => recent.some((x) => x.source === src && x.key && like(x.key) === like(thread ?? c)));
  const sources = via ? [via] : shaped.length ? shaped : [...kinds.keys()];
  if (!sources.length)
    throw new Error(
      web
        ? `Didn't find "${c}": no message that can be answered came from this site in the last 30 days. Use its conversation instead (a DM id, a message link), or write it to the user in your reply`
        : "No chat add-on can send messages (no message with a reply address came in in the last 30 days): this can't be sent; write it to the user in your reply",
    );
  if (sources.length > 1) throw new Error(`Several chat add-ons can send (${sources.join(", ")}): say which with via`);
  const source = sources[0];
  // Keyed as the add-on keys that conversation when it can be told from `to` (a DM / channel id, a thread), so the
  // sent message sits with the replies that come back there
  const key = keys.find((k) => /^[CDG][A-Z0-9]+(\/\d+\.\d+)?$/.test(k) && k !== c) ?? (/^[CDG][A-Z0-9]+$/.test(c) ? c : undefined);
  const where = [source, name || c].join(" · ");
  return { id: "", source, kind: "send", key, actor: undefined as string | undefined, title: undefined as string | undefined, url: undefined as string | undefined, reply: { kind: kinds.get(source)!, data: { to: thread ?? c } }, who: name, where, followed: false, conversation: c, at: 0 };
}

/** The worker takes back a draft of its own still waiting for the user (_outbox.ts withdraw). */
export function drop_reply(input: { id: string; reason: string }, ctx: Ctx) {
  setLang(ctx);
  const id = input?.id?.trim().replace(/^.*~/, "");
  const reason = input?.reason?.trim();
  if (!id) throw new Error("id can't be empty (the draft's id, like o1)");
  if (!reason) throw new Error("reason can't be empty");
  if (isMain(ctx, ctx.caller.session) || isChat(ctx, ctx.caller.session)) {
    const o = secWithdraw(ctx, id, reason);
    return `Took back draft ${id} to ${o.where}.`;
  }
  const t = mine(load(ctx).store, ctx);
  const o = withdraw(ctx, t.id, id, reason);
  return `Took back draft ${id} to ${o.where}.`;
}

/** A message the task got or came from, by its id (each message passed to the worker names it). */
function knownEvent(ctx: Ctx, t: Task, id: string): (Ev & { at?: number }) | undefined {
  const e = mainState(ctx).items.filter((x) => x.event.id === id).pop()?.event;
  if (e) return e;
  if (t.origin?.id === id) return { ...(t.origin as any), who: undefined, actor: undefined };
  return undefined;
}

/**
 * The conversations a task holds, for its worker to choose whom to write to (my_task conversations): where it came
 * from and those added to it ("task"), and those it waits on now ("waiting"). Each with the latest message that came
 * in there, whose id is the `to` that answers in that conversation.
 */
function conversationsOf(ctx: Ctx, t: Task) {
  const items = mainState(ctx).items;
  const mineConv = threadsOf(t);
  return follows(t).map((c) => {
    const came = items.filter((x) => x.event.source === c.source && x.event.key === c.key && x.event.reply).map((x) => x.event);
    let e: Ev | undefined = came[came.length - 1];
    if (!e && t.origin?.source === c.source && t.origin?.key === c.key && t.origin.reply) e = { ...(t.origin as any) };
    if (!e) {
      const l = ctx.events.list({ key: c.key, since: Date.now() - 30 * 86_400_000, limit: 50 }).filter((x) => x.source === c.source && x.reply);
      if (l.length) e = compact(l[l.length - 1]);
    }
    return {
      kind: mineConv.some((x) => x.source === c.source && x.key === c.key) ? "task" : "waiting",
      where: e ? placeOf(e as any) : `${c.source} · ${c.key}`,
      ...(e ? { to: e.id, last: `${e.who ? `${e.who}: ` : ""}${(e.text ?? e.title ?? "").replace(/\s+/g, " ").slice(0, 80)}` } : { to: undefined, note: "no message here that can be answered" }),
      url: e?.url,
    };
  });
}
