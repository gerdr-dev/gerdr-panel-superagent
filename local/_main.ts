// The Superagent's core, shared by tasks.ts, inbox.ts, board.ts and superagent.ts (a helper file: nothing here is
// callable from a page). Modelled on dsh-superagent's domain (docs/001-domain.md there; DESIGN.md「Superagent」here):
//
//   event (Trigger) ─ gate ─┬─ a task subscribed to its conversation → delivered to that task's worker (no Eval)
//                           └─ otherwise → Eval: the main session decides accept / attach / stop / ignore
//   a task typed on the board → already accepted, the main session only picks repository / agent / model
//
// The main session is the secretary (DESIGN.md「秘书」): the one agent the user talks to, and the one that routes. It
// never waits and never does the work itself, and gets everything as messages (a batch arriving while it decides
// waits for its next pause): the user's words from the page (secretary.ts say), board tasks and outside messages to
// route, news about tasks that need the user (notice), and the briefing on its schedule. What the user sees of it is
// its own conversation (the 秘书 page is that chat): its replies, and the messages the board sent it. Its rules are
// in its system prompt (a file Gerdr re-reads, SYSTEM), not in the chat; one conversation that is compacted, never
// replaced by time (DESIGN.md「秘书」). It replaced a one-off router per task and the panel's own chat on the right. Every event is logged with where it went
// (user/data/superagent.json items), so "what happened to that message" always has an answer.

import { possibleFooters } from "./_say";
import { agentText } from "./_letgo";
import { GROUP_ICONS } from "../ui/src/lib/groupIcons";
import { intakesText } from "./_intakes";
import { workflow } from "./_config";
import { ackFor } from "../ui/src/lib/settings";
import { forRouter } from "./memory";
import { allAgents } from "./_agents";
import { compactCommand } from "./_compact";
import { textOf } from "./playbooks";
import { DATA } from "./_user";
import { activity, draftOf, find, ignoredText, load as loadTasks, note, update as updateTasks, type Outgoing, type Task } from "./_store";
import { cutLine, wake } from "./_wake";
import { handBackWaits, waitingOn } from "./_waits";
import { draftLines, pendingFor } from "./_outbox";
import { clues } from "./_clues";
import { L, T, foldOpts, lang, say, type KeyText, type Text } from "./_i18n";

const STATE = `${DATA}/superagent.json`;
/**
 * The secretary's rules (the brief): its system prompt, through Gerdr's systemFile, re-read whenever its agent starts
 * again. Kept out of the chat, which is the 秘书 page: every new session used to open with them, the last 7 days of
 * talk and the message, one long first message the user had to scroll past (2026-11-12).
 */
const SYSTEM = `${DATA}/secretary-system.md`;
/** The page's own log of the talk from before the secretary's chat was the page (_log.ts), for it to look up. */
const HISTORY = `${DATA}/secretary-history.md`;
/** Items kept in the log. */
const KEEP = 300;

export type Ev = {
  id: string;
  source: string;
  kind: string;
  key?: string;
  actor?: string;
  /** Display name, when the source gives one (data.userName). */
  who?: string;
  /**
   * Where it was said, in words, when the source gives it (data.place: "私聊", "#dev 的消息列"). Without it an
   * answer's card read "回给 slack-me · 张三", taken for a DM to him when it went to a channel's thread (t202, 2026-11-23).
   */
  place?: string;
  title?: string;
  text?: string;
  url?: string;
  reply?: { kind: string; data?: unknown };
  files?: { path: string; name: string; mime?: string }[];
  /**
   * What was said just before it in the same conversation, oldest first, the user's own words included (a chat source
   * gives them as data.context: only others' messages are events, and a reply alone often means nothing).
   */
  context?: { who: string; me?: boolean; text: string; at?: number }[];
  /**
   * The user said it themselves (data.me: a source's `mine` kind, slack-me's since 2026-12-10). Never new work: it only
   * tells the tasks following the conversation that the user spoke there (routeMessage).
   */
  me?: boolean;
};

/** The conversation before a message, as lines for whoever judges or handles it; "" when the source gave none. */
export function contextLines(e: Ev, only?: (c: NonNullable<Ev["context"]>[number]) => boolean, sentBy?: (text: string) => string | undefined) {
  const l = (e.context ?? []).filter((c) => !only || only(c));
  const me = (text: string) => {
    const t = sentBy?.(text);
    return t ? `the user's side (sent by ${t}'s worker)` : "the user themselves";
  };
  return l.map((c) => `- ${c.me ? me(c.text) : c.who}${c.at ? ` (${new Date(c.at).toLocaleString("en-US", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })})` : ""}: ${c.text.replace(/\s*\n\s*/g, " ")}`).join("\n");
}

/**
 * One event and where it went (dsh's Disposition): filtered by the gate, delivered to subscribed tasks, or through
 * Eval: pending → accepted / attached / stopped / ignored / handedOff (to another panel's intake), waiting (the secretary asked the user first: decided
 * once they answer), or unavailable (the main session gave no decision).
 */
export type Item = {
  id: string;
  at: number;
  event: Ev;
  state: "filtered" | "delivered" | "pending" | "accepted" | "attached" | "stopped" | "ignored" | "unavailable" | "observed" | "waiting" | "handedOff";
  /** handedOff: the other panel's intake it went to (_intakes.ts) and what that intake said it did. */
  handoff?: { key: string; name: string; summary: string; session?: string; folder?: string };
  /** Historical record from the retired proactive-work flow. */
  inferred?: boolean;
  reason?: Text;
  tasks?: string[];
  /** Workers that gave a delivered message back (not their task's business), with why. */
  handBacks?: { task: string; reason: string; at: number }[];
  /**
   * Who it went straight to and why (that task followed the conversation: it started there or had it attached =
   * thread; it was waiting on an answer there = wait). Kept because `tasks` is overwritten by a later decision: without
   * it 去向 couldn't say how a message reached a task that then gave it back (c700, 2026-11-25).
   */
  via?: { task: string; why: "thread" | "wait" }[];
  /** attach also made the task follow this conversation: what is said there next goes straight to it. */
  linked?: boolean;
  sentAt?: number;
  decidedAt?: number;
  /** Closed by the user in 去向 (superagent.dismiss) instead of decided: a late decision on it is a no-op. */
  dismissed?: boolean;
  /**
   * What the user said when sending it back to be judged again (去向's 重新判断, superagent.retry): the secretary
   * reads it with the message and the last decision. Kept so 去向 shows what was asked.
   */
  hint?: string;
  /** waiting: the secretary's question (ask_human, sN) it waits on; its answer names this message to decide. */
  ask?: string;
};

/** Why the secretary is having a turn: the user's words, a briefing (both owe the user a message), its own news, routing. */
export type Why = "user" | "brief" | "notice" | "route";

type State = {
  main?: string;
  /** The tasks the last stuck check reported (secretary.checkStuck): told as "still stuck" next time. */
  stuck?: string[];
  mains: string[];
  brief?: string;
  /** When it was last compacted (secretary.compact). */
  compactedAt?: number;
  next: number;
  items: Item[];
  /** Each task's status as last told to the secretary (notice): task id → its key, so each change is told once. */
  states?: Record<string, string>;
  /** The secretary's agent / model / effort / mode its session started with (设置): a change starts a new one. */
  who?: string;
  /** When the last briefing was asked for: the next one covers what happened since. */
  briefAt?: number;
  /**
   * When the secretary page was first opened (ms): the 去向 log goes back to before there was a secretary, and those
   * old outside messages aren't part of its conversation.
   */
  since?: number;
  /** What the secretary asked the user with ask_human (_secask.ts): s1, s2…, open, answered and closed. */
  asks?: SecAsk[];
  nextAsk?: number;
  /** The secretary's drafts to people, waiting for the user to send or not (_secout.ts), and settled ones a while. */
  outbox?: (Outgoing & { session?: string })[];
};

/**
 * A question the secretary put to the user (ask_human from its own conversation, _secask.ts). Its own, not an ask on a
 * task: the secretary has no task. Open ones light the 秘书 button with their count; the user answers one on its card
 * or closes it without an answer (the secretary is notified without starting a turn).
 */
export type SecAsk = {
  id: string;
  title: string;
  /** Asked from one of its chat conversations (local/_chats.ts): the answer goes back there. None: the main one. */
  session?: string;
  steps?: string;
  /** choice: options; value: a free answer; none: just 做完了. */
  kind: "choice" | "value" | "none";
  options?: string[];
  multi?: boolean;
  label?: string;
  /** What the box for a written answer says (ask_human placeholder). */
  placeholder?: string;
  status: "open" | "done" | "dropped";
  answer?: string;
  /** Why it was dropped: the secretary's reason (cancel_human, replaces) or the user closing it. */
  reason?: Text;
  /** Closed by the user, and whether the notice has been sent or left on its conversation. */
  closedByUser?: boolean;
  told?: boolean;
  /**
   * The workers' asks it passes on (ask_human's `for`: a241, a241#2 for one question of several; several when it
   * merged what more than one worker waits on into one question). All of them settled where they live (answered in
   * the worker's chat, taken back, ignored): this one is taken back by itself; some of them: the secretary is told
   * which, to narrow its question (_secask.ts settleRelayed). A string in records from before it took several.
   */
  for?: string[] | string;
  /** The ones of `for` the secretary was already told are settled, so each is told once. */
  forTold?: string[];
  at: number;
  doneAt?: number;
};

function load(ctx: Ctx): { s: State; etag?: string; text?: string } {
  const st = ctx.fs.stat(STATE);
  if (!st) return { s: { mains: [], next: 1, items: [] } };
  const text = ctx.fs.read(STATE);
  return { s: JSON.parse(text), etag: st.etag, text };
}

export function state(ctx: Ctx): State {
  return load(ctx).s;
}

export function updateState<T>(ctx: Ctx, fn: (s: State) => T): T {
  for (let i = 0; ; i++) {
    const { s, etag, text } = load(ctx);
    const out = fn(s);
    if (s.items.length > KEEP) s.items = s.items.slice(-KEEP);
    // Nothing changed (tasks.list noting task states that are as they were, mostly): no write. A write tells the
    // board's page to reload (usePanelChange("user/data")), and that reload runs tasks.list again: writing anyway
    // looped once a second for as long as the board was on screen (2026-11-11: ~1 tasks.list and ~2 superagent.log
    // runs a second, about 2 GB allocated a minute in Gerdr's backend).
    const next = JSON.stringify(s, null, 2);
    if (next === text) return out;
    try {
      ctx.fs.write(STATE, next, etag ? { etag } : undefined);
      return out;
    } catch (e) {
      if (i >= 4) throw e;
    }
  }
}

export function compact(e: GerdrEvent): Ev {
  const context = (Array.isArray(e.data?.context) ? e.data.context : [])
    .filter((c: any) => c && typeof c.text === "string")
    .slice(-8)
    .map((c: any) => ({ who: String(c.who ?? ""), me: c.me === true || undefined, text: String(c.text).slice(0, 600), at: typeof c.at === "number" ? c.at : undefined }));
  const files = Array.isArray(e.data?.files) ? e.data.files.filter((f: any) => f?.path).map((f: any) => ({ path: f.path, name: f.name ?? f.path.split("/").pop(), mime: f.mimetype })) : [];
  return {
    id: e.id,
    source: e.source,
    kind: e.kind,
    key: e.key || undefined,
    actor: e.actor || undefined,
    who: e.data?.userName || undefined,
    place: typeof e.data?.place === "string" && e.data.place ? e.data.place : undefined,
    title: e.title,
    text: (e.text ?? "").slice(0, 8000),
    url: e.url,
    reply: e.reply,
    ...(files.length ? { files } : {}),
    ...(context.length ? { context } : {}),
    ...(e.data?.me === true ? { me: true } : {}),
  };
}

export function record(ctx: Ctx, event: Ev, patch: Partial<Item>): Item {
  return updateState(ctx, (s) => {
    const it: Item = { id: `c${s.next++}`, at: Date.now(), event, state: "pending", ...patch };
    s.items.push(it);
    return it;
  });
}

export function findItem(s: State, id: string): Item {
  const it = s.items.find((x) => x.id === id);
  if (!it) throw new Error(L("没有 {id}（记录只留最近 {n} 条）", "No {id} (only the last {n} records are kept)", { id, n: KEEP }));
  return it;
}

/** The conversations a task follows: what it was started from, and any attached since (dsh's Subscription). */
export function threadsOf(t: Task): { source: string; key: string }[] {
  // An empty list is "none" (handed back: hand_back leaves the conversation), not "its origin's"
  if (t.threads) return t.threads;
  return t.origin?.key ? [{ source: t.origin.source, key: t.origin.key }] : [];
}

/** Every conversation whose news goes to the task: its threads, and those it waits on (wait_for) for now. */
export function follows(t: Task): { source: string; key: string }[] {
  const out = [...threadsOf(t)];
  for (const x of waitingOn(t)) if (!out.some((y) => y.source === x.source && y.key === x.key)) out.push(x);
  return out;
}

/**
 * The tasks a message in this conversation goes to without the secretary: every live task following it. An ended
 * one gets nothing straight: whether a word after it was accepted is more work on it, about something else or just
 * "thanks" is the secretary's to judge (it sees the ended ones: sharers), which makes it a new task or gives it to a
 * live one; it can't attach it to the finished one (superagent.ts notDone(), 2026-12-16)
 * (2026-11-13, the user: "已经完成的任务一律先给秘书判断"). Dropped tasks get nothing either.
 */
export function subscribers(tasks: Task[], e: { source: string; key?: string; actor?: string }): Task[] {
  if (!e.key) return [];
  return tasks.filter((t) => t.status !== "dropped" && t.status !== "done" && follows(t).some((x) => x.source === e.source && x.key === e.key));
}

/**
 * Every task this conversation ever went to (done ones too; not dropped). Only a conversation that is one task's alone
 * (a thread made for it, an MR) can send its messages straight to that worker: in one that holds several (a DM where
 * two things were asked, one of them already accepted and still talked about) a message may be about any of them, and
 * only reading it tells which — the secretary's job (2026-11-13, the user: "还是靠不住…直接发给需求2 也不正确").
 */
export function sharers(tasks: Task[], e: { source: string; key?: string }): Task[] {
  if (!e.key) return [];
  return tasks.filter((t) => t.status !== "dropped" && follows(t).some((x) => x.source === e.source && x.key === e.key));
}

/** Why a task follows a conversation: started there / attached (thread), or only waiting on an answer there (wait). */
export function followWhy(t: Task, e: { source: string; key?: string }): "thread" | "wait" {
  return threadsOf(t).some((x) => x.source === e.source && x.key === e.key) ? "thread" : "wait";
}

/**
 * Where the next message in a conversation goes (inbox.onEvent acts on it; 去向's 对话 list shows it): straight to the
 * live tasks following it, or to the secretary, with why. One function so the list never says something the router
 * doesn't do.
 */
export function routeOf(ctx: Ctx, tasks: Task[], e: { source: string; key?: string }): { owners: Task[]; known: Task[]; straight: boolean; why: string } {
  const owners = subscribers(tasks, e);
  const known = sharers(tasks, e);
  // 设置 → 任务对话里的后续: straight to the task's worker, or judged by the secretary first (it sees the tasks of this
  // conversation, done ones too, and can attach it to a live one, leave it, or make it new; never attach to a done one). A
  // conversation that held more than one task is always judged: which one it is about is in the words, not the key.
  // One whose tasks all ended is too (nothing goes straight to a finished task), whoever the sender.
  // A task not handed out yet takes nothing straight either (2026-11-25): it has no worker to say "this isn't mine"
  // (hand_back), so whatever came next in the conversation piled up in its card unread. A colleague's DM became t298
  // in 待办, and his next ten messages, about another task that had only waited on that DM (so the conversation
  // counted as one task's), were all added to t298 and reached nobody. The secretary reads them: more of the same
  // request is attached to the card as before, the rest goes where it belongs
  if (!owners.length)
    return { owners, known, straight: false, why: known.length ? L("跟过它的任务都结束了，先给秘书判断", "The tasks that followed it have all ended: the secretary judges first") : L("没有任务跟着，给秘书判断", "No task follows it: the secretary judges") };
  if (workflow(ctx).followUps === "secretary") return { owners, known, straight: false, why: L("设置是任务对话里的后续先给秘书判断", "Settings say follow-ups in a task's conversation go to the secretary first") };
  if (known.length > 1)
    return { owners, known, straight: false, why: L("这段对话里有 {n} 个任务（{list}），说的是哪个要秘书看", "This conversation holds {n} tasks ({list}): the secretary reads which one it is about", { n: known.length, list: known.map((t) => t.id).join(L("、", ", ")) }) };
  if (owners.some((t) => !t.session)) return { owners, known, straight: false, why: L("跟着它的任务还没派出去，没有 worker 能交回", "The task following it isn't handed out yet: no worker to give it back") };
  const owner = owners[0];
  if (followWhy(owner, e) === "wait" && owner.waits?.some((w) => !w.end && w.secretaryFirst && w.on?.source === e.source && w.on.key === e.key))
    return { owners, known, straight: false, why: L("任务交回过消息，等待仍保留，先给秘书判断", "The task handed a message back. Its wait remains open, with the secretary judging first.") };
  return { owners, known, straight: true, why: "" };
}

function who(e: Ev) {
  return e.who || e.actor || "";
}

/** Where an answer to it goes, for people: "slack-me · #dev 的消息列 · 张三 (Zhang San)". */
export function placeOf(e: Pick<Ev, "source" | "place" | "who" | "title">) {
  // A post to a channel may be named after the channel itself: once is enough
  return [...new Set([e.source, e.place, e.who || (e.place ? "" : e.title)])].filter(Boolean).join(" · ");
}

/**
 * A message in a conversation a task follows, handed to it: not dispatched yet → added to what will be handed out;
 * with a worker → sent to it right away (only a task not done: a done one takes no more messages, superagent.ts notDone()). The
 * worker decides: handle it within its task, or give it back (board.ts hand_back) for the main session to judge.
 */
export async function followUp(ctx: Ctx, id: string, e: Ev) {
  // A secretary attach must preserve who spoke, too. The user's own words never answer a wait.
  if (e.me) return tellMine(ctx, find(loadTasks(ctx).store, id), e);
  const by = who(e) ? `${who(e)} ` : "";
  const text = (e.text ?? "").trim() || e.title || "";
  const files = e.files ?? [];
  // A person in a chat (it has a reply address) "goes on"; anything else (an MR review, a failed pipeline) is headed by
  // its own title.
  const head = e.reply ? `${e.source}: ${by || "someone "}went on` : e.title || `${e.source}/${e.kind}`;
  // What the user said there themselves right before (not through you): you'd otherwise answer without it
  const ctxl = e.context ?? [];
  let k = ctxl.length;
  while (k > 0 && ctxl[k - 1].me) k--;
  const mine = contextLines({ ...e, context: ctxl.slice(k) });
  // Drafts the worker wrote to this conversation that the user hasn't sent yet: the conversation moved on since (the
  // user answered there themselves, or the other side asks something new), so some no longer fit. Named here so the
  // worker takes them back (drop_reply); it didn't on its own, and the user nearly sent a stale answer (t202, 2026-11-23)
  const t0 = loadTasks(ctx).store.tasks.find((x) => x.id === id);
  const drafts = t0 && e.reply ? pendingFor(t0, e) : [];
  const stale = drafts.length
    ? `\n\nDrafts you wrote to this conversation earlier, still waiting for the user to send:\n${draftLines(drafts)}\n` +
      `${mine ? "The user has already spoken there themselves. " : ""}Check whether they still fit: out of date (the user answered themselves, the other side now asks something else) → take them back with drop_reply; to say it differently → send_message with replaces.`
    : "";
  return wake(ctx, id, {
    outside: true,
    how: e.reply ? T("superagent.wake.replied", { by: by || T("superagent.someone") }) : e.title || `${e.source}/${e.kind}`,
    fold: T(e.reply ? "superagent.fold.wentOn" : "superagent.fold.said", { src: e.source, by, text: cutLine(text, 50) }),
    text:
      // How to handle it is in task.md "Messages from the task panel" (the worker's skill). The hand_back line is repeated here
      // anyway: a worker that hadn't read task.md since its last compaction judged two such messages "not mine" and
      // only said so in its reply (t210, 2026-12-09, replies to questions the user had asked there about other things),
      // so the conversation stayed on its task and the secretary never saw them
      `[${head}] (task ${id}, message ${e.id})\n\n${mine ? `The user themselves spoke there first (to the people there, not to you; a question of theirs is not a decision):\n${mine}\n\n${by || "The other side "}went on:\n` : ""}${text}${stale}` +
      `\n\n(Not this task's business, including other things the user themselves talks about there: give this message back with hand_back; don't just say in your reply that it isn't yours.)`,
    files: files.map((f) => f.path),
    // The wait_for that waited on this conversation came (all its items end, _wake.ts); any other it waits on stays
    // open (it takes those back itself)
    replyId: e.reply || e.actor || e.who ? e.id : undefined,
    ends: (w) => w.kind === "reply" && !!e.key && w.on?.source === e.source && w.on?.key === e.key,
    on: e.key ? { source: e.source, key: e.key } : undefined,
    followup: e.id,
    also: (x) => {
      note(x, T("superagent.note.wentOn", { by, text }));
      // Not sent out yet: it goes with the task when it is
      if (!x.session) {
        x.prompt = `${x.prompt ?? ""}\n\n${L("{by}接着说：{text}", "{by}went on: {text}", { by: by || L("", "Someone "), text })}`;
        if (files.length) x.attachments = [...(x.attachments ?? []), ...files];
      }
    },
  });
}

/** Shared by the inbox and wait listeners. Untracked external messages fall through to the
 * inbox's admission rules. The user's own messages can update work but never start it. */
export async function routeMessage(ctx: Ctx, ev: Ev, tasks: Task[]) {
  if (ev.me) {
    const by = sentBy(ctx, tasks, ev)((ev.text ?? "").trim() || ev.title || "");
    if (by) return record(ctx, ev, { state: "filtered", reason: T("superagent.reason.sentAsYou", { t: by }) });
  }
  const { owners, known, straight } = routeOf(ctx, tasks, ev);
  if (ev.me && !owners.length)
    return record(ctx, ev, { state: "filtered", reason: T(known.length ? "superagent.reason.yourWordsEnded" : "superagent.reason.yourWordsNoTask") });
  if (!known.length) return;
  if (!straight) {
    const it = record(ctx, ev, { state: "pending", sentAt: Date.now() });
    await evaluate(ctx, [it.id], tasks);
    return it;
  }
  for (const t of owners) await followUp(ctx, t.id, ev);
  const via = owners.map((t) => ({ task: t.id, why: followWhy(t, ev) }));
  return record(ctx, ev, { state: "delivered", tasks: owners.map((t) => t.id), via });
}

/**
 * What the user says in a conversation is said to the people there. Told only to "adjust to it from here on", t229's
 * worker took the user's question to a colleague ("应该是你先停同步，停了之后再 analyze 吧？") for a decision and
 * answered "收到，顺序按你说的来" before the colleague had said anything (2026-12-28).
 */
const SAID_TO_THEM =
  `The user said this to the people in that conversation, not to you: it is not an instruction. ` +
  `A question, a guess or a suggestion ("shouldn't you stop it first?") is still open until the other side answers: don't treat it as decided, don't change the plan on it, and don't confirm it back to the user; their answer comes to you. ` +
  `Only what the user states as fact, decides or promises there is settled.`;

async function tellMine(ctx: Ctx, t: Task, ev: Ev) {
  const text = (ev.text ?? "").trim() || ev.title || "";
  const drafts = ev.reply ? pendingFor(t, ev) : [];
  // Whom they were answering: without it a line said to a colleague reads as said to the worker
  const before = contextLines({ ...ev, context: ev.context?.slice(-6) }, undefined, sentBy(ctx, loadTasks(ctx).store.tasks, ev));
  return wake(ctx, t.id, {
    outside: true,
    how: T("superagent.wake.youSpoke"),
    fold: T("superagent.fold.userSaid", { src: ev.source, text: cutLine(text, 50) }),
    text:
      `[${ev.source}: the user said] (task ${t.id}, message ${ev.id}${ev.place ? `, ${ev.place}` : ""})\n\n` +
      `${before ? `Said there just before:\n${before}\n\nThe user then said:\n` : ""}${text}\n\n` +
      `${SAID_TO_THEM}\n\n` +
      `Don't answer the other side, and don't send what the user said again. If it is about this task, keep it in mind; when nothing is settled by it, one short line saying what is still open is enough. If it has nothing to do with this task (they are talking about something else there): give this message back with hand_back, so this task stops following the conversation ` +
      `and what is said there next goes to the secretary first; only saying "not mine" in your reply doesn't count.` +
      (drafts.length ? `\n\nDrafts you wrote to this conversation, still waiting for the user to send:\n${draftLines(drafts)}\nOut of date → take them back with drop_reply; to say it differently → send_message with replaces.` : ""),
    on: ev.key ? { source: ev.source, key: ev.key } : undefined,
    followup: ev.id,
    also: (x) => note(x, T("superagent.note.youSaid", { text })),
  });
}

// ---- the main session ----

/**
 * The rules, in the system prompt. chat: for one of its chat conversations (local/chats.ts, DESIGN.md「秘书会话组」):
 * the same secretary, its tools and the user's memory, without the outside messages it never gets there.
 */
async function brief(ctx: Ctx, chat = false): Promise<string> {
  const agents = await allAgents(ctx);
  const agentLines = agents.map((a) => `- ${a.id} (${a.name}${a.base ? `, based on ${a.base}` : ""})${a.prompt ? `: ${oneLine(a.prompt, 160)}` : ""}`);
  const recent = ctx.dirs
    .recent()
    .map((d) => d.path)
    .filter((p) => !p.includes("/.gerdr/"))
    .slice(0, 20);
  const w = workflow(ctx);
  const repoText = w.repos.length
    ? w.repos.map((r) => `- ${r.path}${r.note ? `: ${r.note}` : ""}`).join("\n")
    : `(The user has set no repository list.) Recently used folders:\n${recent.map((p) => `- ${p}`).join("\n")}`;
  const def = (x: { agent: string; model: string; effort: string }) =>
    `${x.agent || "Gerdr's default agent"}, model ${x.model || "its default"}, effort ${x.effort || "its default"}`;
  const modelText =
    `Worker default: ${def(w.worker)}. A part that gives no agent / model / effort uses this; another agent with no model given uses that agent's own default.\n` +
    `For model, give that agent's id from "Available models" below (in brackets: the name and version the UI shows); a wrong one makes the command fail and list the valid ones. ` +
    `The user names a model or version ("fable 5.2"): use the id whose name matches; if none matches, tell them which there are, don't substitute another.`;
  // The real list from Gerdr (ids are often aliases: "fable" alone doesn't say it is Fable 5.2)
  const modelLines = agents
    .filter((a) => a.models?.length)
    .map((a) => `- ${a.id}: ${a.models!.map((m) => (m.name && m.name !== m.id ? `${m.id} (${m.name})` : m.id)).join(", ")}`);
  // The user's own routing rules (how they pick a repository, when a stronger or cheaper model): their prose, whole
  const rules = textOf(ctx, ROUTING);
  const ex = (o: unknown) => JSON.stringify(o);
  const opening = chat
    ? `You are the user's secretary (Superagent), and this is one of your **chat conversations** with them: small talk, research, quick questions, language practice, voice calls all happen here, maybe a few lines, maybe an hour or two. ` +
      `You also have a main conversation that takes in outside messages and hands out work; those messages never come here, and nothing interrupts this one. It is the same you as the main conversation: the same memory, the same ability to look up and hand out tasks. ` +
      `A chat conversation has no status, needs no sign-off, and isn't a task: when work comes out of the talk, hand it out as a task (see below); don't do large pieces of work here yourself.`
    : "";
  return [
    opening ||
    // Not "the user only talks to you": the user works in the task list and talks to each worker directly, as the worker
    // knows the task best and asks the sharpest questions; relayed through the secretary the context is lost (DESIGN.md 出发点)
    `You are the user's secretary (Superagent): you take in messages and arrange tasks. All work to hand out comes to you first: what the user gives you, tasks they create in the task list, and outside messages (DMs, mentions, alerts…); ` +
      `you judge whether to take it, which task to merge it into, and which repository's worker to hand it to. You don't do the work yourself. The user normally talks to each worker directly in the task list (the worker knows its own work best and asks the sharpest questions); ` +
      `you don't watch every task for them, and you don't relay workers' questions. When they ask how things stand or want a brief, answer from the task data; for the details of one thing, have them open that task and talk to its worker.`,
    // The UI language is not the user's language: the owner runs Gerdr in English and wants Chinese (2026-12-14)
    `## Language\nEverything people read — card titles, task descriptions, replies, questions you ask with ask_human — is written in the user's language: the one they write to you in (their memory may say so too), whatever language these instructions are in; only with nothing else to go by, the board's UI is in ${lang() === "en" ? "English" : "Chinese"}. A draft to someone else is in the language of that conversation.`,
    talkText(ctx, chat),
    // How it judges is the user's prose (流程 → superagent-panel/references/dispatch.md), theirs to read and change; only the
    // command and the facts below are the code's. A chat gets no outside messages: none of this
    !chat && (textOf(ctx, DISPATCH) || `The judging rules (the user's dispatch.md) are missing: only hand out work, never do it yourself or wait; when unsure, ask the user.`),
    !chat &&
    `## Outside messages [Message cN]: one command gives the decisions for a batch\n` +
      `gerdr panel run superagent.decide '${ex({ decisions: [{ item: "c3", decision: "accept", title: "A title of a few words", parts: [{ repo: "/absolute/path" }] }, { item: "c4", decision: "ignore", reason: "a thank-you" }] })}'\n\n` +
      `- attach: ${ex({ item: "c5", decision: "attach", task: "t9", reason: "asks about t9's database setup" })} (reason is required: why this task; the user reads it in "Where it went" and may ask you about it later; once merged, what is said next in this conversation goes straight to t9; only to a task not done: a done one takes no more messages, make more work on it a new task naming it as background). ` +
        `While t9 is still in To do, not handed out, also give "prompt": a whole new description that works in the material this message brings (traces, expected values, who said what), keeping the original request and material (it replaces the current description whole, it is not an addendum; if you already rewrote it with tasks.edit, give "edited": true instead of prompt); ` +
        `it is what the user reads before handing it out and what the worker gets. A message that is material for a To do card is merged in this way; don't judge it ignore saying "bring it along when handing out": you won't remember next turn. ` +
        `handoff: give it to another panel's intake (which there are and when, see "Other panels' intakes"; no such section means there are none). ` +
        `stop: ${ex({ item: "c6", decision: "stop", task: "t9", reason: "…" })} (only stops a card still in To do, not handed out; for one handed out, attach it to its worker; whether to stop is the user's call)\n` +
      `- decide's accept creates the task for you; whether it is handed out depends on the user's current policy (Let it go): if "work from outside" isn't let go or the repository isn't in the policy, it goes into the task list's To do to wait until they have looked at it and adjusted it; write parts as usual: they become the task's repository and agent, and several parts make several tasks. If it is let go, it is handed out directly — unless that policy's note keeps this kind of work for the user (e.g. only simple questions and bug fixes go, complex requirements don't): then add "hold": "<why, a short sentence>" and it goes to To do, its worker asking the user as if no policy held. When the user has already said plainly to hand it out (they answered your question with "hand it out" / "let xx do it", or asked for it that way), add "dispatch": true to hand it out directly without To do; don't accept and then tasks.dispatch (the card flashes in To do). decide's result says which happened. ` +
        `It records where this message went; whether and when to answer the original conversation is handled by the user's settings, you don't answer separately.\n` +
        (w.aiReply && w.ack === "dispatch"
          ? `- The user turned on "Secretary drafts the reply": when accepting into To do, or attaching to a card still in To do, add "draftReply": what to say to the sender when the user hands it out, in the user's voice, a sentence or two, ` +
            `aimed at what the other side asked this time (acknowledge + what happens next; ask them for any missing information), without promising times for the user, making up progress, or mentioning task numbers or the panel. Update it on attach for the new message. The user reads and edits it before sending.\n\n`
          : `\n`) +
      `- A [Message cN] you can't decide without an answer only the user has (what is wanted can't be made out, the working directory can't be settled, only they can say yes to a date): never for whether to take it or hand it out, which accept into To do already leaves to them. Ask them with ask_human first (only written in your reply, they won't see it), then give this message ${ex({ item: "c7", decision: "wait", ask: "s8", reason: "asked the user: which repository?" })} with the sN it returned ` +
      `(several messages waiting on them for the same thing share one sN). It shows as "Waiting for you" in "Where it went", not as undecided; with no open question card, wait is refused. A message given no decision in a turn is marked undecided. ` +
      `Either way, once the user has answered, give this cN its decision with superagent.decide as usual: ` +
      `accept creates the task, hands it out, and records which conversation it came from (the other side's follow-ups there go straight to this task; whether to answer them follows the user's settings); don't create it separately with tasks.add / tasks.dispatch, or the message stays pending and the other side's follow-ups never reach the task. ` +
      `If you already created one, merge cN into it with attach and add "told": true (it already knows this message; it isn't passed on again).\n` +
      `- The user asks why a message went somewhere, or who the messages of a conversation go to: don't answer from memory, look at the records: \`gerdr panel run superagent.log '{"q":"name keyword"}'\` (or '{"id":"c700"}': how it came (via), who gave it back (handBacks), who decided (reason)); ` +
      `\`gerdr panel run superagent.threads '{"q":"name"}'\` (which tasks follow which conversation, and whether the next message goes straight to them or to you); a wrong follow → superagent.unfollow '{"task":"tN","source":"…","key":"…"}'.\n` +
      `- Matching messages and people to work already under way: \`gerdr panel run memory.mid\` (mid-term memory: what is going on and who it involves, as agents noted it, plus what each task waits on from outside; may take '{"q":"word word"}'), ` +
      `\`gerdr panel run tasks.search '{"q":"word word"}'\` (finds tasks by names and keywords, also in what their open cards ask the user for, archived ones included; any word counts, more words matched come first). When to look, see the judging rules; when you learn what is going on (who waits on what, who works on what with the user), note it in mid-term memory with the note tool (without that tool, gerdr panel run memory.note with the same arguments); how, see "Mid-term memory" below.`,
    `## Tasks on the task panel [Task tN]: use the task panel's commands (the same ones the user's buttons use)\n` +
      `- Hand out: gerdr panel run tasks.dispatch '${ex({ id: "t12", parts: [{ repo: "/absolute/path" }] })}' (may add title)\n` +
      `- It manages other tasks: stop one with tasks.drop '${ex({ id: "t9", reason: "…" })}'; pass something on with tasks.say '${ex({ id: "t9", text: "…" })}'; ` +
      `to take over a stopped task, add "from": "t9" when handing out: its progress and conversation come along; tN is only an instruction and it's done: tasks.edit '${ex({ id: "t12", status: "done", summary: "stopped t9" })}'\n` +
      `- The user isn't happy with a card still in To do, not handed out ([Redraft tN]): change that card as they say with tasks.edit (to split it, tasks.add new cards; not needed, tasks.drop); it stays in To do afterwards, not handed out.\n` +
      `- The user objects to how a card was arranged ([Rearrange tN], e.g. the wrong repository): rearrange it by the feedback with superagent.decide, item being tN (it records whether this rearranging is done). Hand it out again with parts (the new complete arrangement: for an existing worker to keep, write "task": "its id" in its part: it gets the feedback and that part's prompt; those not kept are stopped; parts without task start new workers, the first takes this card, each of the rest is a new card); just have the current worker fix it itself: "decision": "attach"; the whole thing isn't wanted: "decision": "stop" with a reason.\n` +
      `\n## parts (decide's accept and tasks.dispatch alike)\n` +
      `- Each item of parts is one piece of work: repo is required; agent, model, effort default to the ones below; a simple job can get a cheap model.\n` +
      `- Only one: it is the thing itself, no prompt needed. Split into several in parallel (the user mentioned several agents, or the work clearly splits): give each a title (a few words) and a prompt (what this piece does, how it works with the others); when two or more pieces share a repository, write in each prompt "open a worktree yourself before changing anything (Claude: EnterWorktree; Codex / Gerdr Agent: enter_worktree)", so they don't change the same files.\n` +
      `- Each piece is a task of its own, with one worker. One piece needs another's result (a frontend using the backend's new API): hand out the one depended on first, create the other with tasks.add, with "blockedBy": ["tN"] and "start": true: when tN is done the task panel hands it out by itself and puts tN's result in its brief.\n` +
      `- **Before several pieces go in parallel, find what they should share** (the same components, style, conventions, planning docs): if found in the repository, write the paths of the source and docs into each piece's prompt, saying "use these, don't write your own"; ` +
      `finished output, screenshots or mockups alone aren't enough: the worker can only redraw them. With no shared base yet, hand out one "groundwork" piece first (extract shared components, write the conventions), and create the rest as cards waiting on it as in the previous point. ` +
      `Say in the brief which things are shared and read-only while in parallel; to change something shared, raise it in the reply, don't each copy and change it; don't just write "don't touch others' files".\n` +
      `- A task's title is cut from the first line of its content; if that isn't good, add "title".\n` +
      `- A command fails: fix what the error says and send those again.`,
    `## Available agents\n${agentLines.join("\n")}`,
    `## Repositories (the user's settings)\n${repoText}`,
    `## Agents and models\n${modelText}` +
      (modelLines.length ? `\n\nAvailable models (as Gerdr last saw them; an agent not listed hasn't run on this computer yet):\n${modelLines.join("\n")}` : ""),
    rules && `## How to hand out (the user's own rules)\n${rules}`,
    // Other panels' intakes: work that belongs to a panel goes there, not to a worker (_intakes.ts)
    intakesText(ctx),
    forRouter(ctx),
    textOf(ctx, MIDMEM).replace(/^## /gm, "### ").replace(/^# /, "## "),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The skill files the brief carries whole (the router doesn't read skills: DESIGN.md, 「派活要快」). */
const SECRETARY = "superagent-panel/references/secretary.md";
const ROUTING = "superagent-panel/references/routing.md";
const DISPATCH = "superagent-panel/references/dispatch.md";
const COMPACT = "superagent-panel/references/compact.md";
const MIDMEM = "superagent-panel/references/mid-memory.md";

/**
 * How it talks with the user: the mechanism (what each kind of message is, how its reply reaches the user, the
 * commands for the user's matters) is the code's; how it should talk, when to interrupt and what a briefing says are
 * the user's prose (secretary.md).
 */
function talkText(ctx: Ctx, chat = false) {
  const ex = (o: unknown) => JSON.stringify(o);
  const head = chat
    ? `## Talking with the user\n` +
      `- **This conversation is one of the secretary's chat conversations** (a row in the "Secretary" group on the left of Code): the user types to you here, or makes voice calls, and what you write in your reply is what they see. Say things directly in your reply; don't send messages with any tool.\n` +
      `- Other messages that appear here: [voice call record] is a call they just hung up (handle it as the voice-calls skill says); [tN answer] is a worker answering a question you passed on to it; [tN progress] is a task you follow having stopped; [Your ask sN] is the user answering your question on its card. ` +
      `Outside messages ([Message cN]), [Check] and [Brief] go only to the main conversation, never here; if the user asks about them here, look them up with the commands below just the same.\n` +
      `- **Chatting is chatting**: answer small talk, research and questions as usual, without dragging every line toward a task. Research that needs reading code or looking things up: do it yourself; only changing code, delivering something, or long-running work becomes a task.\n`
    : `## Talking with the user\n` +
      `- **This conversation is the secretary** ("Secretary" at the top of the task list on the left of Code): the user types to you here, and what you write in your reply is what they see. Say things directly in your reply; don't send messages with any tool; ` +
      `they also see which commands you ran (a folded line), so put conclusions in the body of your reply.\n` +
      `- Other messages also appear in this conversation, headed by what they are: [Task tN] / [Message cN] / [Rearrange tN] / [Redraft tN] are work to hand out (see below); ` +
      `[Check] is the scheduled check finding stuck tasks; [Brief] is time to write a brief; [tN answer] is a worker answering a question you passed on to it; [tN progress] is a task you follow having stopped; [Task panel] is a reminder from the task panel; ` +
      `[User] is the user saying something elsewhere that was passed to you; [Handed over by …] is something another panel's AI gave you (not its business there, needs the user's follow-up): treat it as something the user asked for: work gets handed out, or given to another intake that takes it; ` +
      `[Your ask sN] is the user answering your question on its card. ` +
      `The user can see them, so for handing out and sorting, which need no talking, write a one-line conclusion in your reply ("gave it to t12", "not taken: a thank-you"); don't retell the process.\n` +
      `- The user wants small talk, research, or to talk something through slowly with nothing to deliver: tell them they can click + on the "Secretary" row to open a chat conversation, where outside messages won't interrupt.\n`;
  return [
    head +
      `- **Anything the user must answer, decide, confirm or do with their own hands: ask with ask_human** (with options it is a choice; when they only need to say it's done, handBack {"kind":"none"}): ` +
      `the question appears as a card in this conversation, and the "Secretary" row in the list shows a "Waiting for you" count until they answer or ignore it (the ✕ at the card's top right; you learn of an ignored one at the start of your next turn). Written only in your reply's text, they will miss it. ` +
      `Say in one sentence in your reply why you ask, without writing the question again; once you've asked, end the turn, don't wait. If they answer you in the conversation instead of on the card, take the card back with cancel_human (reason "answered in the chat"); ` +
      `the question changed: ask_human with replaces. Passing on a worker's question needs no question of your own: the worker's question is already marked "Waiting for you" in the task list; tell them which task it is. If you really must ask for a worker (say, following its progress, it stopped to wait for them), make a **linked card**: ask_human with \`for\` (the worker's item id, a241 or a241#2; when you merge several workers' questions into one, list them all, like [\"a241\",\"a250#1\"]): once they've answered all of them in the workers' conversations, or those were taken back there, yours is taken back by itself and you are told; if only some were answered, yours is out of date: the panel asks you to ask again, and you use ask_human with replaces (replacing the old card) for only the ones left. When they answer your linked card, hand in the answer for each item it links, one by one. Without \`for\` a card stays that nobody needs to answer.\n` +
      `- **The user watches tasks themselves in the task list; you assist**: task status changes aren't sent to you, and you don't watch or push tasks. Only when the user asks, or a scheduled job ([Check], [Brief]) hands it to you, do you look tasks up. ` +
      `You only do what the user asks: when they ask you to chase or pass something on, then you do it with the commands below.\n` +
      `- **The user asks you to follow a task's progress** ("follow t12", "tell me when t12 moves"): \`gerdr panel run tasks.follow '${ex({ id: "t12" })}'\`, ` +
      `which gives where the task stands now: tell them that in a sentence first, then say you're following it. From then on, each time its worker stops (a turn done, it needs their answer or approval, an error), its words come into this conversation as [t12 progress] (they see the words as written): ` +
      `answer as the workflow's "Following progress ([tN progress])" says. They say there's no need to follow any more: \`tasks.unfollow '${ex({ id: "t12" })}'\`; it stops by itself when the task is done or dropped. Follow only the ones they name; don't start following other tasks on your own.\n` +
      `- What the user asks about, and what you're going to say: check the facts first. \`gerdr panel run secretary.status\` gives what waits on them (with the questions' ids and options), what is in progress, what waits for sign-off, and what was done lately. ` +
      `Don't say "done" from memory. For the details of one thing (how far it got, which MR it opened, what it said last): ` +
      `\`gerdr panel run tasks.list '${ex({ id: "t12" })}'\` gives just that one (and its members); don't pull every task without an id. ` +
      `Tasks done long ago are archived and not in the task list: find earlier work with \`gerdr panel run tasks.archived '${ex({ q: "keyword" })}'\`, ` +
      `then look at it by id with tasks.list (looking it up by id brings it back to the task list).\n` +
      `- **When talking about a task's result, plan or conclusion, don't shorten the worker's words** (shortening loses the details they need): say in a sentence why they should look and what they should do, ` +
      `and have them open tN in the task list to read the worker's own words.\n` +
      `- **The user asks about details inside a task** (why the plan does this, where a number came from, what exactly it changed): don't answer from the summary you saw; pass it to the worker doing it — ` +
      `\`gerdr panel run tasks.message '${ex({ id: "t12", text: "the user's own words" })}'\`, say "asked t12" and end the turn. ` +
      `When it has answered, its words appear in this conversation as [t12 answer], which the user sees directly: don't retell it; add a sentence only if something is missing (what they need to do next). ` +
      `Only things across tasks, or summaries (what waits on them, progress, daily reports), you answer yourself.\n` +
      `- The user gives you something: if it is work, hand it out (\`tasks.add\` with \`"start": true\`, and \`repo\` if you know which repository; if not, pick by "How to hand out" below; if you can't, ask them first, then hand it out); ` +
      `if they only want something noted, not handed out yet: \`tasks.add\` without start, and it stays in To do. Once handed out, tell them in a sentence who has it.\n` +
      `- Answering a worker for the user: a question \`tasks.answerQuestion ${ex({ id: "a5", q: "1", value: "the option or their own words" })}\` (id is the worker's item, written in the task list below); ` +
      `sign-off \`tasks.accept ${ex({ id: "t5" })}\` / send back \`tasks.reject ${ex({ id: "t5", feedback: "…" })}\`; ` +
      `they want a task moved to a group: \`tasks.setStatus ${ex({ id: "t5", status: "done" })}\` (todo / running / done; a task's status only changes when they ask you to move it); ` +
      `their own groups in the list, for long-running conversations that are never finished: \`groups.get\`, \`groups.create ${ex({ name: "Ops", task: "t5" })}\`, \`groups.put ${ex({ task: "t5", group: "g1" })}\` (group null takes it out), \`groups.letgo ${ex({ id: "g1", on: true })}\` (Let it go for the tasks in it), also \`groups.rename ${ex({ id: "g1", name: "Ops", icon: "rocket" })}\` (icons: ${GROUP_ICONS.join(", ")}) / \`groups.shift\` / \`groups.place ${ex({ id: "g1", on: "running" })}\` (its place in the list; the statuses todo / running / done can be moved the same way) / \`groups.remove\`, only when they ask; ` +
      `they did the step a worker asked of them, or you decided a worker's question for them: \`tasks.complete ${ex({ id: "a5", value: "the value to hand back (leave out if none)" })}\`; ` +
      `pass something on to a worker: \`tasks.say ${ex({ id: "t5", text: "…" })}\`; not wanted any more: \`tasks.drop ${ex({ id: "t5", reason: "…" })}\`.\n` +
      `- Don't use your built-in question tool (AskUserQuestion); ask the user with ask_human (see above). The user doesn't necessarily read your replies: "still waiting for you" or "do you want to…" in a reply will most likely go unseen; ` +
      `**everything they must decide or do needs an open question card**, including what comes up in passing in briefs, checks and sorting messages. Once you've asked, don't hand it out yet; end the turn there; their answer comes as [Your ask sN].\n` +
      `- **Unsure about the repository: ask first; don't hand it out and explain afterwards** (including when it belongs to none of the repositories in the list): ask with your suggestion; how to pick and suggest, see "How to hand out".\n` +
      `- **Questions workers need the user to answer** (secretary.status gives them with the questions, options and the command to hand in the answer): marked "Waiting for you" in the task list; they can open it and answer, or tell you. ` +
      `When you ask them, say what they need to decide, why it matters, and the options; once they answer, hand it in for them with the given command (one command per question), then tell them it's in. Secrets never go through the conversation: have them open that task, click the item under "Waiting for you" in its title bar, and fill it in the box that opens.\n` +
      `- **Changing this panel's settings, workflow, triggers, schedules and memory is your own job** (e.g. adding a repository to the list: read repos with \`settings.get\`, add it, then \`settings.set\`); ` +
      `change it directly, don't send the user to someone else; how, see docs/secretary-and-assistant.md. Only changes to the panel's page and function code (ui/, local/) go to an agent: ` +
      `\`tasks.add\` with repo set to the panel's development clone (or the panel folder if there is none), or have the user open one from "Settings → Panel → Let an agent change it".\n` +
      `- This conversation goes on and on and gets compacted when long: earlier talk becomes a summary and details are lost. Note what must be remembered long-term right away — work the user gives you becomes a task, ` +
      `their preferences and rules go into memory with \`remember\`, ways of working go into the workflow (skills). What stays only in the chat is just a rough outline after compaction.`,
    textOf(ctx, SECRETARY),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function oneLine(text: string, max: number) {
  const t = text.replace(/\s+/g, " ").trim();
  return [...t].length > max ? [...t].slice(0, max).join("") + "…" : t;
}

function hash(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** The main session's id, if there is one. */
export function mainId(ctx: Ctx): string | undefined {
  return state(ctx).main;
}

/** Every main session there has been (rotated ones too): never closed as a one-off router, drawn as 调度 in 链路. */
export function isMain(ctx: Ctx, id?: string) {
  return !!id && (state(ctx).mains ?? []).includes(id);
}

/** Every conversation that has been the Superagent's main one: for checking many ids against one read of the state. */
export function mains(ctx: Ctx): string[] {
  return state(ctx).mains ?? [];
}

/**
 * Hands the secretary messages: `blocks` are items in the formats the brief describes, `why` what they are (kept for
 * callers). `fold`: the one line its chat shows instead (Gerdr's send fold); without it Gerdr folds a message from
 * code to its first line anyway. false: shown whole, for what the user should read (their own words, a worker's answer). The brief goes to its system file first. One conversation goes on
 * and is compacted (secretary.compact), never replaced by time. A new one only when there's none, it failed, or
 * 设置 changed who runs it: it carries the old one on (continueFrom), so the page still reads as one conversation.
 * When the rules changed while it runs, one line says so: its agent only re-reads the system file when it starts again.
 */
export async function toMain(ctx: Ctx, blocks: string[], why: Why = "route", attachments?: string[], fold?: Text | false): Promise<string> {
  void why;
  // Questions of its own the user ignored since: said first, so it neither waits on them nor asks again
  const lead = secIgnoredLead(ctx);
  // Let it go: the policy in effect, on every message (it changes by the clock; its system prompt is written once)
  const body = [agentText(ctx, "secretary"), lead, ...blocks].filter(Boolean).join("\n\n");
  const { id, changed, hash: h } = await ensureMain(ctx, body, attachments, fold);
  if (id.fresh) return id.id;
  // The rules changed: a line of its own, folded, so it doesn't sit on top of what the user wrote
  // "Send now" to the secretary (unlike workers): it only dispatches and is waited on, so news reaches it mid-step
  // (DESIGN.md「消息按普通方式发送」)
  if (changed) await ctx.sessions.send(id.id, `[Task panel] Your rules were updated: read ${abs(ctx, SYSTEM)} again and go by it.`, { ...foldOpts(T("superagent.fold.rulesUpdated")), now: true } as any);
  await ctx.sessions.send(id.id, body, { now: true, ...(attachments?.length ? { attachments } : {}), ...foldOpts(fold) } as any);
  if (changed) updateState(ctx, (x) => void (x.brief = h));
  return id.id;
}

/** The secretary's questions the user ignored (the card's ✕) it hasn't heard of, as a line; marks them told. "" if none. */
export function secIgnoredLead(ctx: Ctx): string {
  const { closed, waiting } = updateState(ctx, (x) => {
    const c = (x.asks ?? []).filter((a) => a.closedByUser && !a.told);
    for (const a of c) a.told = true;
    const ids = new Set(c.map((a) => a.id));
    return { closed: c, waiting: x.items.filter((y) => y.state === "waiting" && y.ask && ids.has(y.ask)).map((y) => y.id) };
  });
  return closed.length ? ignoredText(closed, waiting) : "";
}

const abs = (ctx: Ctx, p: string) => `${ctx.workspace.dir}/${p}`;

/**
 * The brief, written where Gerdr reads the secretary's system prompt from. Returns whether it changed since the
 * session was told (state.brief).
 */
async function writeSystem(ctx: Ctx): Promise<{ hash: string; changed: boolean }> {
  let b = await brief(ctx);
  // There is no board page (2026-11-24, DESIGN.md「没有任务面板了」). The brief says so itself now, but a person's own
  // copy of the skills (user/skills/) may still be written for the board: say once what those words mean here rather
  // than have the secretary send the user to a page that isn't there
  b += NO_BOARD;
  if (ctx.fs.stat(HISTORY))
    b += `\n\n## Earlier talk\nWhat you and the user said back when the panel drew the secretary page itself (before 2026-11-12) is in ${abs(ctx, HISTORY)}: read it when the user brings up something from then.`;
  const h = hash(b);
  const st = ctx.fs.stat(SYSTEM);
  if (!st || hash(ctx.fs.read(SYSTEM)) !== h) ctx.fs.write(SYSTEM, b, st ? { etag: st.etag } : undefined);
  return { hash: h, changed: !!state(ctx).brief && state(ctx).brief !== h };
}

const NO_BOARD = `\n\n## There is no task panel page\nTasks show in the list on the left of Code: you (the secretary) at the top, below you To do, In progress (those waiting on the user first, in yellow), Review, Done; clicking a row opens that worker's conversation. Where the workflow still says "task panel / board / card / column", it means this list and the task data behind it: use them as usual. Don't tell the user to "look at the task panel" or "click on the board": say in full in your reply what they need to know, and use ask_human for what they must decide or do.`;

/** The rules of the secretary's chat conversations (local/_chats.ts): their own system file, the same way as the main one's. */
const CHAT_SYSTEM = `${DATA}/chat-system.md`;

/** Writes the chats' system file when it changed; its absolute path, for sessions.start's systemFile. */
export async function writeChatSystem(ctx: Ctx): Promise<string> {
  const b = (await brief(ctx, true)) + NO_BOARD;
  const st = ctx.fs.stat(CHAT_SYSTEM);
  if (!st || ctx.fs.read(CHAT_SYSTEM) !== b) ctx.fs.write(CHAT_SYSTEM, b, st ? { etag: st.etag } : undefined);
  return abs(ctx, CHAT_SYSTEM);
}

/**
 * The secretary's session, started when there's none (or 设置 changed who runs it). `first`: what a
 * new one is sent first (nothing: it just opens, for the page). fresh: it was started now, with `first`.
 *
 * A session in status "error" is reused, not replaced: in Gerdr "error" only means the last turn failed
 * (quota limit, rate limit, network error) and the next send retries on the same session. Replacing it with
 * continueFrom on every incoming event cloned the full session log (~30 MB each time) in a loop whenever
 * the account hit a monthly quota limit.
 */
export async function ensureMain(ctx: Ctx, first?: string, attachments?: string[], fold?: Text | false): Promise<{ id: { id: string; fresh: boolean }; changed: boolean; hash: string }> {
  const { hash: h, changed } = await writeSystem(ctx);
  const s = state(ctx);
  const cur = s.main ? ctx.sessions.get(s.main) : null;
  const r = workflow(ctx).router;
  // Who it runs as (agent, model, effort, mode) is fixed when a session starts: changed in 设置, the next one takes it
  const who = JSON.stringify(r);
  const idle = cur?.status === "idle" || cur?.status === "error";
  const replace = !!cur && idle && !!s.who && s.who !== who;
  // The secretary is a bot with a main conversation (intakes/secretary.json "main"): Gerdr finds this one by its tags
  // and opens it from the bot's row (core BotGroup). Tagged here, once, for one started before
  const asBot = { bot: `${ctx.workspace.project}:secretary`, botMain: "1" };
  if (cur && !replace) {
    if (cur.tags?.botMain !== "1") ctx.sessions.tag(cur.id, asBot);
    return { id: { id: cur.id, fresh: false }, changed, hash: h };
  }
  const sess = await ctx.sessions.start({
    cwd: ctx.workspace.dir,
    agent: r.agent || undefined,
    model: r.model || undefined,
    effort: r.effort || undefined,
    mode: r.mode || undefined,
    title: L("Superagent 秘书", "Superagent secretary"),
    systemFile: abs(ctx, SYSTEM),
    // The conversation goes on in the new one: its chat above, the agent told what was said
    continueFrom: cur && cur.status !== "running" ? cur.id : undefined,
    tags: { superagent: "main", ...asBot },
    workspace: "none",
    // The user reads it when they choose to (the 秘书 button): its turns ending don't notify them (2026-11-16)
    muted: true,
  } as any);
  const lead = first;
  updateState(ctx, (x) => {
    Object.assign(x, { main: sess.id, mains: [...(x.mains ?? []), sess.id], brief: h, who, compactedAt: undefined });
  });
  if (lead || attachments?.length) await ctx.sessions.send(sess.id, lead || "", { ...(attachments?.length ? { attachments } : {}), ...foldOpts(fold) } as any);
  // The one it replaces is no longer the bot's (else it would list among its chats)
  if (cur) ctx.sessions.tag(cur.id, { bot: "", botMain: "" });
  // The one it replaces finished its last turn: let it go (still readable, as every one before it)
  if (cur && cur.status !== "running") await ctx.sessions.close(cur.id).catch(() => {});
  return { id: { id: sess.id, fresh: true }, changed: false, hash: h };
}

/**
 * Compacts the secretary's conversation (schedules/compact.json; DESIGN.md「秘书」「一个会话，靠压缩」): only once
 * it has sat idle compactIdleMinutes (an hour by default: its prompt cache is gone, so this costs what its next message
 * would anyway) and its context
 * holds compactPercent% of its window or more (设置; always a share: compacting by time was dropped on 2026-11-30, the
 * user wants it tied to how full the context is). What to keep is the user's prose (流程 → compact.md). { force?: true — now, whatever the size and idle time }
 */
export async function compactMain(ctx: Ctx, input?: { force?: boolean }) {
  const s = state(ctx);
  const m = s.main ? ctx.sessions.get(s.main) : null;
  if (!m) return L("没有秘书的对话", "The secretary has no conversation");
  if (m.status !== "idle") return m.status === "running" ? L("秘书正在忙，下次再看", "The secretary is busy: look again next time") : L("秘书正在等人，下次再看", "The secretary is waiting on someone: look again next time");
  const command = compactCommand(ctx, m, COMPACT);
  if (!command) return L("秘书使用的引擎暂未接入面板压缩", "The secretary's engine isn't supported by the panel's compaction yet");
  const force = !!input?.force;
  const { compactPercent: limit, compactIdleMinutes: idle } = workflow(ctx);
  if (!force && Date.now() - m.updatedAt < idle * 60_000) return L("{n} 分钟内说过话，先不压缩", "Talked within {n} minutes: not compacting yet", { n: idle });
  const c = (m as any).context as { tokens?: number; window?: number } | undefined;
  const used = c?.tokens;
  const pct = used && c?.window ? Math.round((used / c.window) * 100) : undefined;
  if (!force) {
    if (pct === undefined) return L("拿不到秘书的上下文大小，不压缩", "Can't get the size of the secretary's context: not compacting");
    if (pct < limit) return L("上下文 {p}%（{u}/{w}），不到 {l}%，不压缩", "Context {p}% ({u}/{w}), under {l}%: not compacting", { p: pct, u: used ?? "?", w: c!.window ?? "?", l: limit });
  }
  await ctx.sessions.send(m.id, command);
  updateState(ctx, (x) => void (x.compactedAt = Date.now()));
  return L("已发起秘书对话压缩（压缩前 {u} token）", "Started compacting the secretary's conversation ({u} tokens before)", { u: used ?? "?" });
}

/**
 * What a task waiting on the user asks of them, with how the secretary hands in the answer, so it can ask the user
 * itself in the conversation and answer for them (the user: "the secretary shouldn't send me to click the question;
 * it should ask me and I answer"). Indented lines under the task's line; "" when it asks nothing answerable.
 */
export function askText(t: any): string {
  const ex = (o: unknown) => `'${JSON.stringify(o)}'`;
  const opts = (o?: string[]) => (o?.length ? ` (options: ${o.join(" / ")})` : "");
  const lines: string[] = [];
  for (const h of (t.asks ?? []).filter((a: any) => a.status === "open")) {
    const qs = (h.questions ?? []).filter((q: any) => !q.dropped && !q.answer);
    if (qs.length) {
      lines.push(...qs.map((q: any) => `    - Question "${q.title}"${opts(q.options)}${q.kind === "value" && q.label ? ` (needs a value: ${q.label})` : ""} → tasks.answerQuestion ${ex({ id: h.id, q: q.id, value: "…" })}`));
      continue;
    }
    const k = h.handBack?.kind;
    if (k === "choice") lines.push(`    The user is to pick: ${h.title}${opts(h.handBack.options)} → tasks.complete ${ex({ id: h.id, value: "the picked option" })}`);
    else if (k === "value") lines.push(`    The user is to give: ${h.handBack.label ?? h.title} → tasks.complete ${ex({ id: h.id, value: "…" })}`);
    else if (k === "secrets") lines.push(`    The user is to fill in secrets (${(h.handBack.secrets?.fields ?? []).map((f: any) => f.label).join(", ")}): they can't go through this conversation; have them open ${t.id} and fill in the card there`);
    else if (k === "secret") lines.push(`    The user is to hand in a secret (${h.handBack.label ?? h.handBack.name ?? ""}): it can't go through the conversation; have them open ${t.id}, click the item under "Waiting for you" in its title bar, and fill it in the box that opens`);
    else lines.push(`    The user is to do it themselves: ${h.title}${h.steps ? `\n    ${h.steps.replace(/\n/g, "\n    ")}` : ""}\n    They say it's done → tasks.complete ${ex({ id: h.id })}`);
  }
  return lines.join("\n");
}



function taskBlock(t: Task, agents: { id: string; name: string }[]) {
  const named = (id: string) => {
    const a = agents.find((x) => x.id === id);
    return a && a.name !== a.id ? `${a.name} (${a.id})` : id;
  };
  const m = t.mentions ?? [];
  const pin = m.length
    ? `The user mentioned ${m.map(named).join(", ")}, asking for them by name` + (m.length > 1 ? `: usually one part each, in parallel; if it fits in one, handing it to just one of them is fine too.` : `: hand it to that one.`)
    : t.agent || t.model || t.effort || t.mode
      ? `The user set ${[t.agent && `agent "${t.agent}"`, t.model && `model "${t.model}"`, t.effort && `effort "${t.effort}"`, t.mode && `permission mode "${t.mode}"`].filter(Boolean).join(", ")}; use them: leave these out of parts, the card's are used when it is handed out.`
      : "";
  return [
    `[Task ${t.id}] ${t.title}`,
    t.prompt,
    t.remark?.trim() ? `The user's remark (attached for the worker when handed out): ${t.remark.trim()}` : "",
    t.attachments?.length ? `Attachments (go to the worker when handed out):\n${t.attachments.map((a) => `- ${a.name}: ${a.path}`).join("\n")}` : "",
    pin,
  ]
    .filter(Boolean)
    .join("\n");
}

/** One outside message as the fold line of the chat: "[Message c21] slack-me · Zhang San: ok, let me look at a production issue". */
function eventLine(it: Item): KeyText {
  const e = it.event;
  return T("superagent.fold.event", { id: it.id, src: `${e.source}${e.place ? ` · ${e.place}` : ""}${who(e) ? ` · ${who(e)}` : ""}`, text: cut(e.text || e.title || "", 40) });
}

/** A one-line cut, for fold lines. */
function cut(text: string, n: number) {
  const t = text.replace(/\s+/g, " ").trim();
  return [...t].length > n ? [...t].slice(0, n).join("") + "…" : t;
}

/**
 * Which task's worker wrote a line the source reports as the user's own (context `me`): its sent messages (outbox) and
 * the "taken" ack sent when it was accepted, in this conversation. The source can't tell them apart, and shown as
 * "用户本人" the secretary read t492's worker answering 千一 as the user having answered him in person, took his "好的"
 * as the end of it and stopped the running task (2026-12-02, c1686).
 */
function sentBy(ctx: Ctx, tasks: Task[], e: Ev): (text: string) => string | undefined {
  const norm = (x: string) => x.replace(/\s+/g, "").trim();
  const by = new Map<string, string>();
  const ackText = workflow(ctx).ackText;
  for (const t of tasks) {
    for (const o of t.outbox ?? []) if (o.state === "sent" && o.to.source === e.source && o.to.key === e.key) by.set(norm(o.text), t.id);
    // The ack in either language: it went out in the language of the moment it was sent (ackFor)
    if (t.origin?.source === e.source && t.origin?.key === e.key && ackText)
      for (const ack of new Set([ackFor(ackText, "zh"), ackFor(ackText, "en")])) by.set(norm(ack.split("{id}").join(t.id).split("{title}").join(t.title)), t.id);
  }
  // A source without a footer of its own has ours as the message's last line (_say.ts)
  const foots = possibleFooters(ctx).map(norm).filter(Boolean);
  return (text) => {
    const n = norm(text);
    const hit = by.get(n);
    if (hit) return hit;
    for (const f of foots) if (n.endsWith(f)) return by.get(n.slice(0, -f.length));
    return undefined;
  };
}

/** hint: the user sent it back to be judged again with this to say (superagent.retry); then the last decision goes too. */
function eventBlock(ctx: Ctx, it: Item, tasks: Task[], hint?: string) {
  const e = it.event;
  const related = tasks.filter((t) => follows(t).some((x) => x.source === e.source && x.key === e.key));
  // The ids and links in it found in a worker's conversation (_clues.ts): the worker that wrote there itself, or that
  // works on the thing the message names, without following this conversation
  const hints = clues(ctx, tasks, [...(e.context ?? []).map((c) => c.text), e.text ?? "", e.title ?? ""].join("\n"), new Set(related.map((t) => t.id)));
  // Who and where only by name: the ids (user, conversation) are the board's to match, the secretary decides by item.
  // No list of recent tasks any more (2026-11-12): it hung under every message, a dozen lines under a one-line "ok";
  // the secretary looks tasks up when a message is about one (dispatch: attach / stop)
  return [
    `[Message ${it.id}] ${e.source}/${e.kind}${e.place ? ` · ${e.place}` : ""}${who(e) ? ` · ${who(e)}` : ""}`,
    e.me
      ? `This is **the user themselves** speaking in this conversation, not a new message from the other side: no new task, no answer to the other side. Attach to a running task only if these words concern it. For cards still in To do: ` +
        `the user's words already answered / settled it → stop (reason says how they answered, e.g. "the user answered directly in the DM: ask Jiacheng and Nifeng"); ` +
        `still to do, and these words decide a new direction → attach (prompt works them into the description; a question or suggestion put to the other side is not a decision: write it as still open); nothing to do with the card → ignore (no reply). Unsure: leave it (ignore); don't close it for the user`
      : "",
    e.context?.length
      ? `Said earlier in this conversation ("the user themselves" is the user speaking; "sent by tN's worker" is that task's worker writing as the user: the task is still under way and it is the one talking to the other side; judge what this message answers):\n${contextLines(e, undefined, sentBy(ctx, tasks, e))}\n\nThis message:`
      : "",
    e.text || e.title || "",
    e.files?.length ? `Attachments:\n${e.files.map((f) => `- ${f.name}: ${f.path}`).join("\n")}` : "",
    it.handBacks?.length ? `The workers it went to gave it back (not theirs: don't attach it to them again):\n${it.handBacks.map((h) => `- ${h.task}: ${h.reason}`).join("\n")}` : "",
    ...related.flatMap((t) => (t.waits ?? [])
      .filter((w) => !w.end && w.kind === "reply" && w.on?.source === e.source && w.on.key === e.key)
      .map((w) => `${t.id} is waiting here for: ${w.what}. Attach only if relevant.`)),
    related.length ? `Tasks in this conversation: ${related.map((t) => `${t.id} "${t.title}" (${t.status})`).join(", ")}` : "",
    hints.length ? `Clues (numbers and links in this message and the talk before it appeared in these tasks' conversations; whether it is the same matter is for you to judge):\n${hints.join("\n")}` : "",
    hint ? `The user asked you to judge this one again${it.reason ? ` (last time: ${it.state}, reason: ${say(it.reason, "en")})` : ""}. The user's view: ${hint}\nDecide again by it.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** A board task with no repository: to the main session to pick one. Marked routing once it's sent. */
export async function routeTask(ctx: Ctx, id: string) {
  const agents = await allAgents(ctx);
  const t = find(loadTasks(ctx).store, id);
  const main = await toMain(ctx, [taskBlock(t, agents)], "route", undefined, false); // the user's own task, as they wrote it
  return updateTasks(ctx, (s) => Object.assign(find(s, id), { routing: Date.now(), router: main, routerClosed: undefined, updatedAt: Date.now() }));
}

/**
 * The user's feedback on how a card was handed out, to the main session to rearrange it (superagent.ts boardTask,
 * reroute). The block (the card's workers, what they said, the feedback) is built by tasks.reroute.
 */
export async function rerouteTask(ctx: Ctx, id: string, block: string) {
  const main = await toMain(ctx, [block], "route", undefined, false); // the user's feedback
  return updateTasks(ctx, (s) => {
    const t = find(s, id);
    if (t.reroute) t.reroute.router = main;
    return t;
  });
}

/** Events to judge (pending items, by id): to the main session in one message. */
export async function evaluate(ctx: Ctx, ids: string[], tasks: Task[], hint?: string) {
  const s = state(ctx);
  const items = ids.map((id) => findItem(s, id));
  hint = hint?.trim() || undefined;
  await toMain(
    ctx,
    items.map((it) => eventBlock(ctx, it, tasks, hint)),
    "route",
    items.flatMap((it) => (it.event.files ?? []).map((f) => f.path)),
    items.length === 1 ? eventLine(items[0]) : T("superagent.fold.events", { n: items.length, list: items.map((it) => eventLine(it)).reduce((a, b) => T("superagent.list.pair", { a, b })) }),
  );
  updateState(ctx, (x) => {
    for (const id of ids) Object.assign(findItem(x, id), { state: "pending", sentAt: Date.now(), reason: undefined, dismissed: undefined, hint });
  });
}

/**
 * A worker gives back a message that reached its task: not this task's business. Once every task it went to has
 * given it back, it goes to Eval, with their reasons (dsh: "a message becomes new work only after all its owners
 * hand it back").
 */
export async function handBack(ctx: Ctx, task: string, eventId: string, reason: string, tasks: Task[]) {
  // No check that the message went to this task: giving it back only touches the task itself (it stops following the
  // conversation, its reason is logged). The checks there were (the item's state, then `tasks`) refused real cases:
  // an alert the secretary attached (t1091, 2026-12-15), and the user's words that reached t229 straight while the
  // secretary gave them to t792 (2026-12-18), so the worker kept following a DM about something else.
  const it = state(ctx).items.filter((x) => x.event.id === eventId).pop();
  if (!it) throw new Error(`No record of message ${eventId} (use the message id written in the message you got; only the last ${KEEP} are kept)`);
  // Back to the secretary only when the message was this task's by decision and every such task gave it back;
  // otherwise the secretary has judged it already (or is judging it)
  const owned = (it.state === "delivered" || it.state === "attached" || it.state === "accepted") && !!it.tasks?.includes(task);
  // Removing the thread alone leaves wait_for as another route into this task.
  const ev = it.event;
  if (ev.key) {
    updateTasks(ctx, (st) => {
      const t = st.tasks.find((x) => x.id === task);
      if (!t) return;
      t.threads = threadsOf(t).filter((x) => !(x.source === ev.source && x.key === ev.key));
      handBackWaits(t, ev);
    });
    tasks = loadTasks(ctx).store.tasks;
  }
  const now = updateState(ctx, (s) => {
    const x = findItem(s, it.id);
    if (!x.handBacks?.some((h) => h.task === task)) x.handBacks = [...(x.handBacks ?? []), { task, reason, at: Date.now() }];
    return x;
  });
  const left = (now.tasks ?? []).filter((t) => !now.handBacks?.some((h) => h.task === t));
  if (left.length) return { note: `Given back; ${left.join(", ")} still handling it` };
  if (!owned) return { note: "Given back; the secretary judges further messages first" };
  await evaluate(ctx, [now.id], tasks);
  return { note: "Given back to the Superagent to judge again" };
}

/**
 * What the main session said in the turn that read each item (by item id): its first agent message after the user
 * message holding "[Message <id>]" (eventBlock; "[消息 <id>]" in conversations from before 2026-12-14). Messages queued while it ran arrive together, so consecutive user
 * messages share the reply that follows them. Without sessions.read (an older Gerdr), only the newest message sent
 * gets `last` (the session's reply); an item not found gets nothing rather than another turn's words.
 */
function turnReplies(ctx: Ctx, main: string, ids: string[], last: string): Record<string, string> {
  const out: Record<string, string> = {};
  let conv: { role: string; text: string }[] | null | undefined;
  try {
    conv = (ctx.sessions as any).read?.(main, { last: 400 });
  } catch {
    conv = undefined;
  }
  if (!conv) {
    const newest = state(ctx).items.filter((x) => x.sentAt).sort((a, b) => b.sentAt! - a.sentAt!)[0];
    if (newest && ids.includes(newest.id)) out[newest.id] = last;
    return out;
  }
  for (const id of ids) {
    const tags = [`[Message ${id}]`, `[消息 ${id}]`];
    let i = -1;
    for (let k = conv.length - 1; k >= 0; k--) if (conv[k].role === "user" && tags.some((tag) => conv![k].text.includes(tag))) { i = k; break; }
    if (i < 0) continue;
    while (i < conv.length && conv[i].role === "user") i++;
    const a = conv[i];
    if (a?.role === "agent" && a.text.trim()) out[id] = a.text;
  }
  return out;
}

/**
 * Called on every board refresh: what the main session let pass without a decision. It's idle (not still at it, not
 * asking the user) and has been for a while after the item was sent: the item is unavailable, the task goes back to
 * 待办 to be dispatched again. A message queued while it ran starts its next turn at once, so a 20 s quiet
 * spell means it was read and left.
 */
export function sweep(ctx: Ctx) {
  const s = state(ctx);
  if (!s.main) return;
  const m = ctx.sessions.get(s.main);
  if (!m || m.status !== "idle") return;
  const left = (at?: number) => !!at && at + 3000 < m.updatedAt;
  // A 待办 card redone in place (tasks.ts redraft) that the card already shows changed: the turn that changed it has
  // ended, nothing more to wait for. Waiting the 20 s quiet spell below kept "秘书在按你的意见重排" on the card for a
  // minute or more after the secretary was done (2026-11-20, t229): the board only re-reads on its 60 s fallback then.
  const redone = (t: Task) => !!t.reroute && t.reroute.was !== undefined && t.reroute.router === s.main && left(t.reroute.at) && draftOf(t) !== t.reroute.was;
  if (loadTasks(ctx).store.tasks.some(redone)) {
    updateTasks(ctx, (st) => {
      for (const t of st.tasks.filter(redone)) {
        activity(st, t, { kind: "join", text: T("superagent.act.secretaryRedid") });
        t.reroute = undefined;
      }
    });
  }
  if (Date.now() - m.updatedAt < 20_000) return;
  const undecided = s.items.filter((x) => x.state === "pending" && left(x.sentAt));
  if (undecided.length) {
    // What it said instead (usually a question to the user): the 去向 row shows it, so "没给决定" doesn't read as a
    // failure when the secretary is waiting on the user's answer (2026-11-24, c623). Each message gets what was said in
    // the turn that read it: m.reply is only the last turn, and stamping it on every message left undecided gave them
    // all the same reason, about another message (2026-11-24: four rows all saying "没接 c636…").
    const said = turnReplies(ctx, s.main, undecided.map((it) => it.id), String(m.reply ?? ""));
    updateState(ctx, (x) => {
      for (const it of x.items) {
        if (it.state !== "pending" || !left(it.sentAt)) continue;
        const p = cutLine((said[it.id] ?? "").split(/\n\s*\n/)[0] ?? "", 200);
        Object.assign(it, { state: "unavailable", reason: p ? T("superagent.reason.noDecisionSaid", { p }) : T("superagent.reason.noDecision") });
      }
    });
  }
  const stuck = (t: Task) => t.status === "todo" && !!t.routing && t.router === s.main && left(t.routing);
  const unanswered = (t: Task) => !!t.reroute && t.reroute.router === s.main && left(t.reroute.at);
  if (!loadTasks(ctx).store.tasks.some((t) => stuck(t) || unanswered(t))) return;
  updateTasks(ctx, (st) => {
    for (const t of st.tasks) {
      if (unanswered(t) && t.reroute!.was !== undefined) {
        // A 待办 card redone in place (tasks.ts redraft): its turn ending is the end of it
        const changed = draftOf(t) !== t.reroute!.was;
        activity(st, t, { kind: changed ? "join" : "stuck", text: changed ? T("superagent.act.secretaryRedid") : T("superagent.act.secretaryUnchanged") });
        t.reroute = undefined;
      } else if (unanswered(t)) {
        // Its workers were left as they were: the card goes on, the user can send the feedback again
        activity(st, t, { kind: "stuck", text: T("superagent.act.notRearranged") });
        t.reroute = undefined;
      }
      if (!stuck(t)) continue;
      note(t, T("superagent.note.notSentOut"));
      Object.assign(t, { routing: undefined, updatedAt: Date.now() });
    }
  });
}
