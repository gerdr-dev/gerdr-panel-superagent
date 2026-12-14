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

import { agentText } from "./_letgo";
import { intakesText } from "./_intakes";
import { workflow } from "./_config";
import { forRouter } from "./memory";
import { allAgents } from "./_agents";
import { compactCommand } from "./_compact";
import { textOf } from "./playbooks";
import { DATA } from "./_user";
import { activity, draftOf, find, ignoredText, load as loadTasks, note, update as updateTasks, type Outgoing, type Task } from "./_store";
import { cutLine, wake } from "./_wake";
import { waitingOn } from "./_waits";
import { draftLines, pendingFor } from "./_outbox";
import { clues } from "./_clues";
import { L, T, foldOpts, say, type KeyText, type Text } from "./_i18n";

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
   * tells the tasks following the conversation that the user spoke there (onMine).
   */
  me?: boolean;
};

/** The conversation before a message, as lines for whoever judges or handles it; "" when the source gave none. */
export function contextLines(e: Ev, only?: (c: NonNullable<Ev["context"]>[number]) => boolean, sentBy?: (text: string) => string | undefined) {
  const l = (e.context ?? []).filter((c) => !only || only(c));
  const me = (text: string) => {
    const t = sentBy?.(text);
    return t ? `用户这边（${t} 的 worker 代发）` : "用户本人";
  };
  return l.map((c) => `- ${c.me ? me(c.text) : c.who}${c.at ? `（${new Date(c.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}）` : ""}：${c.text.replace(/\s*\n\s*/g, " ")}`).join("\n");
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
 * "thanks" is the secretary's to judge (it sees the ended ones: sharers), and attaching it picks the task up again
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
  // conversation, done ones too, and can attach it to one, pick an ended one up again, leave it, or make it new). A
  // conversation that held more than one task is always judged: which one it is about is in the words, not the key.
  // One whose tasks all ended is too (nothing goes straight to a finished task), whoever the sender.
  // A task not handed out yet takes nothing straight either (2026-11-25): it has no worker to say "this isn't mine"
  // (hand_back), so whatever came next in the conversation piled up in its card unread. A colleague's DM became t298
  // in 待办, and his next ten messages, about another task that had only waited on that DM (so the conversation
  // counted as one task's), were all added to t298 and reached nobody. The secretary reads them: more of the same
  // request is attached to the card as before, the rest goes where it belongs
  if (!owners.length) return { owners, known, straight: false, why: known.length ? "跟过它的任务都结束了，先给秘书判断" : "没有任务跟着，给秘书判断" };
  if (workflow(ctx).followUps === "secretary") return { owners, known, straight: false, why: "设置是任务对话里的后续先给秘书判断" };
  if (known.length > 1) return { owners, known, straight: false, why: `这段对话里有 ${known.length} 个任务（${known.map((t) => t.id).join("、")}），说的是哪个要秘书看` };
  if (owners.some((t) => !t.session)) return { owners, known, straight: false, why: "跟着它的任务还没派出去，没有 worker 能交回" };
  return { owners, known, straight: true, why: "" };
}

function who(e: Ev) {
  return e.who || e.actor || "";
}

/** Where an answer to it goes, for people: "slack-me · #dev 的消息列 · 张三 (Zhang San)". */
export function placeOf(e: Pick<Ev, "source" | "place" | "who" | "title">) {
  return [e.source, e.place, e.who || (e.place ? "" : e.title)].filter(Boolean).join(" · ");
}

/**
 * A message in a conversation a task follows, handed to it: not dispatched yet → added to what will be handed out;
 * with a worker → sent to it right away (picked up again if it had ended, so its next result is answered too). The
 * worker decides: handle it within its task, or give it back (board.ts hand_back) for the main session to judge.
 */
export async function followUp(ctx: Ctx, id: string, e: Ev) {
  const by = who(e) ? `${who(e)} ` : "";
  const text = (e.text ?? "").trim() || e.title || "";
  const files = e.files ?? [];
  // A person in a chat (it has a reply address) "goes on"; anything else (an MR review, a failed pipeline) is headed by
  // its own title.
  const head = e.reply ? `${e.source} 上${by}接着说` : e.title || `${e.source}/${e.kind}`;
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
    ? `\n\n你之前写给这段对话、还在等用户发的草稿：\n${draftLines(drafts)}\n` +
      `${mine ? "用户本人已经在那里说过话了，" : ""}看看它们还对不对：已经过时（用户自己答过了、对方问的已经变了）就 drop_reply 撤掉；要换个说法就 send_message 带 replaces。`
    : "";
  return wake(ctx, id, {
    how: e.reply ? T("superagent.wake.replied", { by: by || T("superagent.someone") }) : e.title || `${e.source}/${e.kind}`,
    fold: T(e.reply ? "superagent.fold.wentOn" : "superagent.fold.said", { src: e.source, by, text: cutLine(text, 50) }),
    text:
      // How to handle it is in task.md「任务面板发给你的消息」(the worker's skill). The hand_back line is repeated here
      // anyway: a worker that hadn't read task.md since its last compaction judged two such messages "not mine" and
      // only said so in its reply (t210, 2026-12-09, replies to questions the user had asked there about other things),
      // so the conversation stayed on its task and the secretary never saw them
      `[${head}]（任务 ${id}，消息 ${e.id}）\n\n${mine ? `用户本人在那里先说了：\n${mine}\n\n${by || "对方"}接着说：\n` : ""}${text}${stale}` +
      `\n\n（不是这个任务的事，包括用户本人在那里聊的别的事：用 hand_back 交回这条消息，不要只在回复里说不接。）`,
    files: files.map((f) => f.path),
    // The wait_for that waited on this conversation came (all its items end, _wake.ts); any other it waits on stays
    // open (it takes those back itself)
    ends: (w) => w.kind === "reply" && !!e.key && w.on?.source === e.source && w.on?.key === e.key,
    on: e.key ? { source: e.source, key: e.key } : undefined,
    followup: e.id,
    also: (x) => {
      note(x, T("superagent.note.wentOn", { by, text }));
      // Not sent out yet: it goes with the task when it is
      if (!x.session) {
        x.prompt = `${x.prompt ?? ""}\n\n${by}接着说：${text}`;
        if (files.length) x.attachments = [...(x.attachments ?? []), ...files];
      }
    },
  });
}

/**
 * What the user said themselves in a conversation (Ev.me). 2026-12-10, t588: a colleague asked in a DM, the user
 * answered right there in Slack, and the card sat in 待办 for hours: nothing told the board, as sources passed on only
 * others' messages. Never new work, never answered:
 * - nothing live follows the conversation: only logged (去向);
 * - a worker follows it: told, so a draft it still holds for the other side, or an answer it is working out, doesn't
 *   go out after the user's own;
 * - a card still in 待办 follows it: the secretary judges whether the user's words settled it (stop), add to it (attach)
 *   or are about something else (ignore). A card can't tell "this isn't mine" itself (routeOf, 2026-11-25).
 */
export async function onMine(ctx: Ctx, ev: Ev, tasks: Task[]) {
  const text = (ev.text ?? "").trim() || ev.title || "";
  // A worker's own message as the user (send_message, the "taken" ack): the source skips only what it just posted
  const by = sentBy(ctx, tasks, ev)(text);
  if (by) return record(ctx, ev, { state: "filtered", reason: T("superagent.reason.sentAsYou", { t: by }) });
  const live = subscribers(tasks, ev);
  if (!live.length)
    return record(ctx, ev, {
      state: "filtered",
      reason: sharers(tasks, ev).length ? T("superagent.reason.yourWordsEnded") : T("superagent.reason.yourWordsNoTask"),
    });
  const workers = live.filter((t) => t.session);
  const cards = live.filter((t) => !t.session);
  for (const t of workers) {
    // Unrelated words of the user's are handed back too: hand_back is what makes a task stop following a conversation.
    // 2026-12-14: this line once said "no hand_back", so t388, attached to a whole DM by one top-level reply, kept getting
    // the user's unrelated questions there and never let go of it.
    const drafts = ev.reply ? pendingFor(t, ev) : [];
    await wake(ctx, t.id, {
      how: T("superagent.wake.youSpoke"),
      fold: T("superagent.fold.userSaid", { src: ev.source, text: cutLine(text, 50) }),
      text:
        `[${ev.source} 上用户本人说了]（任务 ${t.id}，消息 ${ev.id}${ev.place ? `，${ev.place}` : ""}）\n\n${text}\n\n` +
        `这是用户自己在这段对话里说的，不是对方的新消息：不用回对方。和这个任务有关：他可能已经答了对方、或者换了说法，接下来按这个调整，` +
        `别再把他说过的话发一遍。和这个任务无关（他在这段对话里聊别的事）：用 hand_back 交回这条消息，这个任务就不再跟着这段对话，` +
        `之后那里的话先给秘书判断；只在回复里说「和我无关」不算。` +
        (drafts.length ? `\n\n你写给这段对话、还在等用户发的草稿：\n${draftLines(drafts)}\n过时了就 drop_reply 撤掉，要换个说法就 send_message 带 replaces。` : ""),
      on: ev.key ? { source: ev.source, key: ev.key } : undefined,
      followup: ev.id,
      also: (x) => note(x, T("superagent.note.youSaid", { text })),
    });
  }
  const via = workers.map((t) => ({ task: t.id, why: followWhy(t, ev) }));
  if (!cards.length) return record(ctx, ev, { state: "delivered", tasks: workers.map((t) => t.id), via });
  const it = record(ctx, ev, { state: "pending", sentAt: Date.now(), ...(via.length ? { via } : {}) });
  await evaluate(ctx, [it.id], tasks);
  return it;
}

// ---- the main session ----

/**
 * The rules, in the system prompt. chat: for one of its chat conversations (local/chats.ts, DESIGN.md「秘书会话组」):
 * the same secretary, its tools and the user's memory, without the outside messages it never gets there.
 */
async function brief(ctx: Ctx, chat = false): Promise<string> {
  const agents = await allAgents(ctx);
  const agentLines = agents.map((a) => `- ${a.id}（${a.name}${a.base ? `，基于 ${a.base}` : ""}）${a.prompt ? `：${oneLine(a.prompt, 160)}` : ""}`);
  const recent = ctx.dirs
    .recent()
    .map((d) => d.path)
    .filter((p) => !p.includes("/.gerdr/"))
    .slice(0, 20);
  const w = workflow(ctx);
  const repoText = w.repos.length
    ? w.repos.map((r) => `- ${r.path}${r.note ? `：${r.note}` : ""}`).join("\n")
    : `（用户没设仓库列表）最近用过的目录：\n${recent.map((p) => `- ${p}`).join("\n")}`;
  const def = (x: { agent: string; model: string; effort: string }) =>
    `${x.agent || "Gerdr 的默认 agent"}，模型 ${x.model || "它的默认"}，思考强度 ${x.effort || "它的默认"}`;
  const modelText =
    `worker 默认：${def(w.worker)}。parts 里不写 agent / model / effort 就用这个；换了别的 agent 而没写模型，用那个 agent 自己的默认。\n` +
    `model 填下面「可选的模型」里那个 agent 的 id（括号里是界面上显示的名字和版本）；写错了命令会报错并列出可选的。` +
    `用户点名某个模型或版本（「fable 5.2」）：找名字对得上的 id 填；没有对得上的就告诉他有哪些，不要换一个凑合。`;
  // The real list from Gerdr (ids are often aliases: "fable" alone doesn't say it is Fable 5.2)
  const modelLines = agents
    .filter((a) => a.models?.length)
    .map((a) => `- ${a.id}：${a.models!.map((m) => (m.name && m.name !== m.id ? `${m.id}（${m.name}）` : m.id)).join("、")}`);
  // The user's own routing rules (how they pick a repository, when a stronger or cheaper model): their prose, whole
  const rules = textOf(ctx, ROUTING);
  const ex = (o: unknown) => JSON.stringify(o);
  const opening = chat
    ? `你是用户的秘书（Superagent），这里是你和他的一条**聊天会话**：闲聊、调研、随口问问题、练口语、打语音电话都在这里，可能几句，也可能一聊一两个小时。` +
      `你还有一条主对话在收外面的消息、派活；那些消息不会进这里，这里不会被打断。和主对话是同一个你：同一份记忆，同样能查任务、派任务。` +
      `聊天会话没有状态、不用验收，也不是任务：聊出要做的活就派成任务（见下面），不要自己在这里动手做大块的活。`
    : "";
  return [
    opening ||
    // Not "the user only talks to you": the user works in the task list and talks to each worker directly, as the worker
    // knows the task best and asks the sharpest questions; relayed through the secretary the context is lost (DESIGN.md 出发点)
    `你是用户的秘书（Superagent）：接消息、排任务。要派的活都先到你这里：用户交给你的、他在任务列表里建的任务，和外面来的消息（私信、@、告警……）；` +
      `你判断接不接、并进哪个任务、派给哪个仓库的哪个 worker。你不亲手做事。用户平时在任务列表里直接跟每个 worker 说话（worker 对它的事最熟、问的问题最准），` +
      `你不替他盯每个任务，也不替 worker 转述它的问题；他问进度、要简报时，你从任务数据里查着答，具体的事请他点开那个任务跟 worker 谈。`,
    talkText(ctx, chat),
    // How it judges is the user's prose (流程 → superagent-panel/references/dispatch.md), theirs to read and change; only the
    // command and the facts below are the code's. A chat gets no outside messages: none of this
    !chat && (textOf(ctx, DISPATCH) || `判断规则（用户的 dispatch.md）不见了：只分派，不自己动手、不等待；拿不准就问用户。`),
    !chat &&
    `## 外面来的消息 [消息 cN]：一条命令给出这一批的决定\n` +
      `gerdr panel run superagent.decide '${ex({ decisions: [{ item: "c3", decision: "accept", title: "十几个字的标题", parts: [{ repo: "/绝对路径" }] }, { item: "c4", decision: "ignore", reason: "道谢" }] })}'\n\n` +
      `- attach：${ex({ item: "c5", decision: "attach", task: "t9", reason: "问的是 t9 那次建库" })}（reason 必填：为什么是这个任务，用户会在「去向」里看，也会回头问你；并进后这段对话之后的消息直接给 t9）。` +
        `t9 还在「待办」没派出去时再加 "prompt"：整段新的说明，把这条消息带来的材料（trace、预期值、谁说了什么）整理进去，原来的要求和材料都留着（它整段替换现在的说明，不是附言；已经用 tasks.edit 写好了就改写 "edited": true，别给 prompt）；` +
        `用户派之前读的、worker 收到的都是它。消息是某张待办卡的材料就这样并进去，别判 ignore 说「派的时候带上」：你下一轮就不记得了。` +
        `handoff：交给别的面板的收件口（有哪些、什么时候交见「别的面板的收件口」；没有那一段就没有收件口）。` +
        `stop：${ex({ item: "c6", decision: "stop", task: "t9", reason: "…" })}（只能停还在待办、没派出去的卡；派出去的用 attach 交给它的 worker，停不停用户定）\n` +
      `- decide 的 accept 会替你建任务；派不派出去看用户当前的策略（Let it go）：没放开「外面来的活」或者仓库不在策略里，就放进任务列表的「待办」等他看过、改好再派，parts 照常写，会成为任务上的仓库和 agent，拆成几份就是几个任务；放开了就直接派出去。用户已经明说要派出去（他答你的问题说「派出去」「让 xx 做」，或者直接这样交代）就加 "dispatch": true，不进待办直接派，别先 accept 再 tasks.dispatch（卡片会在待办里闪一下）。decide 的结果会写明是哪种。` +
        `记下这条消息的去向；回不回原对话、什么时候回，按他的设置自动处理，你不用另外回。\n` +
        (w.aiReply && w.ack === "dispatch"
          ? `- 用户开了「秘书拟回复」：accept 进待办、或 attach 到还在待办的卡时，加 "draftReply"：用户派出去时回给发消息的人的话，用用户的口吻，一两句，` +
            `对着对方这次要的说（确认收到 + 接下来会怎么处理；缺什么信息就请对方补），不替用户许时间、不编进展、不提任务编号和面板。attach 时按新消息更新它。用户会看过、改过再发。\n\n`
          : `\n`) +
      `- 要先问用户才定得了的 [消息 cN]（排期、该谁做、缺信息）：先 ask_human 问他（只写在回复里他看不到），再带上它返回的 sN 给这条 ${ex({ item: "c7", decision: "wait", ask: "s8", reason: "问用户：要不要估排期、哪个仓库" })}` +
      `（几条消息为同一件事等他，就共用一个 sN）。它在「去向」里标着「等你」，不会当成没判断成；没有开着的问题卡，wait 会被拒。一轮里什么决定都没给的，标着没判断成。` +
      `两种都一样：用户答了以后照样用 superagent.decide 给这条 cN 决定：` +
      `accept 会建任务派出去，并记下它从哪个对话来（对方在那里的后续直接交给这个任务，回不回对方按用户的设置）；别另用 tasks.add / tasks.dispatch 建，那样这条消息一直挂着，对方的后续也到不了任务。` +
      `已经另建了，就用 attach 把 cN 并进那个任务，加 "told": true（它已经知道这条消息，不再转一遍）。\n` +
      `- 用户问某条消息为什么去了某处、某段对话的消息会给谁：别凭印象答，查记录：\`gerdr panel run superagent.log '{"q":"人名 关键词"}'\`（或 '{"id":"c700"}'：它怎么来的 via、谁交回 handBacks、谁定的 reason）；` +
      `\`gerdr panel run superagent.threads '{"q":"人名"}'\`（哪些任务跟着哪段对话、下一条消息直接给谁还是给你）；跟错了就 superagent.unfollow '{"task":"tN","source":"…","key":"…"}'。\n` +
      `- 把消息和人对上已有的事：\`gerdr panel run memory.mid\`（中期记忆：agent 记下的眼下的事和人，加上各任务在等外面的什么；可带 '{"q":"词 词"}'），` +
      `\`gerdr panel run tasks.search '{"q":"词 词"}'\`（按人名、关键词找任务，含归档的）。什么时候查见判断规则；你知道了眼下的事（谁在等什么、谁在跟用户对接什么），用 note 工具记进中期记忆（没有这个工具就 gerdr panel run memory.note 同样的参数），怎么记见下面「中期记忆」。`,
    `## 任务面板上的任务 [任务 tN]：用任务面板的命令（和用户点按钮是同一套）\n` +
      `- 派出去：gerdr panel run tasks.dispatch '${ex({ id: "t12", parts: [{ repo: "/绝对路径" }] })}'（可加 title）\n` +
      `- 它是在管别的任务：停掉 tasks.drop '${ex({ id: "t9", reason: "…" })}'；转告 tasks.say '${ex({ id: "t9", text: "…" })}'；` +
      `接手一个停掉的任务，派的时候加 "from": "t9"，会带上它的进展和对话；tN 只是条指令、照做完了：tasks.edit '${ex({ id: "t12", status: "done", summary: "停了 t9" })}'\n` +
      `- 用户对待办里还没派出去的卡不满意（[重排 tN]）：用 tasks.edit 照他的意见改这张卡（要拆就 tasks.add 新卡、不用做就 tasks.drop），改完留在待办，不派出去。\n` +
      `- 用户对某张卡的安排有意见（[重新安排 tN]，比如仓库错了）：用 superagent.decide 照反馈重新安排这张卡，item 就是 tN（它要记下这次安排完了没有）。重新派给 parts（新的完整安排：要留下的已有 worker 那份写 "task": "它的 id"，会收到反馈和这份的 prompt；没留下的停掉；没写 task 的开新 worker，第一份接这张卡，其余各是一张新卡）；只是让现在的 worker 自己改，写 "decision": "attach"；整件事不做了，写 "decision": "stop" 和 reason。\n` +
      `\n## parts（decide 的 accept 和 tasks.dispatch 一样）\n` +
      `- parts 每项一份活：repo 必填；agent、model、effort 不写就用下面的默认，简单的活可以给便宜的模型。\n` +
      `- 只有一份：就是这件事本身，不用写 prompt。拆成几份并行（用户 @ 了几个 agent，或者活明显能分开做）：每份写 title（十几个字）和 prompt（这一份做什么、和别的份怎么配合）；同一个仓库有两份以上时，每份的 prompt 里写明「开工先自己开一个 worktree 再改（Claude 用 EnterWorktree，Codex / Gerdr Agent 用 enter_worktree）」，免得改到一起。\n` +
      `- 每份都是一个独立的任务、一个 worker。一份要用另一份的结果（前端接后端的新接口）：先派被依赖的那份，另一份用 tasks.add 建好、带 "blockedBy": ["tN"] 和 "start": true：tN 做完时任务面板会自动派出它，并把 tN 的结果写进它的交代。\n` +
      `- **几份并行之前，先找它们该共用的东西**（同一套组件、风格、规范、规划文档）：在仓库里找到了，就把源码和文档的路径写进每一份的 prompt，写明「用这里的，不要自己另写一套」；` +
      `只给成片、截图、效果图不够，worker 只能照着重画。还没有共用的底子，就先只派一份「打底」（抽出共用组件、写好规范），其余几份照上一条建成等它的卡。` +
      `交代里说清哪些是共用的、并行时只读，要改共用的就在回复里提出来，不要各自复制一份改；别只写「别碰别人的文件」。\n` +
      `- 任务的标题是从内容第一行截的，不够好就加 "title"。\n` +
      `- 命令报错就按错误改了再发那几条。`,
    `## 可选的 agent\n${agentLines.join("\n")}`,
    `## 仓库（用户的设置）\n${repoText}`,
    `## agent 和模型\n${modelText}` +
      (modelLines.length ? `\n\n可选的模型（Gerdr 上次见到的；没列出的 agent 还没在这台电脑上跑过）：\n${modelLines.join("\n")}` : ""),
    rules && `## 怎么派（用户自己写的规则）\n${rules}`,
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
    ? `## 和用户说话\n` +
      `- **你这段对话是秘书下面的一条聊天会话**（Code 左边「秘书」那一组里的一行）：用户在这里对你打字、或者打语音电话，你回复里写的就是他看到的。直接在回复里说，不用任何工具发消息。\n` +
      `- 这里会出现的别的消息：[语音通话记录] 是他刚挂断的一通电话（照 voice-calls 技能处理）；[tN 的回答] 是你转给 worker 的问题它答了；[tN 的进度] 是你在跟的任务停下了；[你问的 sN] 是用户在卡片上答了你的问题。` +
      `外面来的消息（[消息 cN]）、[检查]、[简报] 只进主对话，不会来这里；用户在这里问起它们，照样用下面的命令查。\n` +
      `- **聊天就好好聊**：闲聊、调研、问答照常回答，不用每句都往任务上扯。调研要读代码、查资料就自己查；要改代码、要交付、要跑很久的才派成任务。\n`
    : `## 和用户说话\n` +
      `- **你这段对话就是秘书**（Code 左边任务列表最上面的「秘书」）：用户在这里对你打字，你回复里写的就是他看到的。直接在回复里说，不用任何工具发消息；` +
      `调了哪些命令他也看得见（折起来的一行），所以结论写在回复的正文里。\n` +
      `- 别的消息也会出现在这段对话里，开头标着是什么：[任务 tN] / [消息 cN] / [重新安排 tN] / [重排 tN] 是要派的活（见下面）；` +
      `[检查] 是定时检查发现了卡住的任务；[简报] 是到了写简报的时间；[tN 的回答] 是你转给 worker 的问题它答了；[tN 的进度] 是你在跟的任务停下了；[任务面板] 是任务面板的提醒；` +
      `[用户] 是用户在别处说、转给你的；[交来的 …] 是别的面板的 AI 交给你的事（它那里不归它管的、要用户跟进的），当成用户交代的事处理：是活就派，能交给别的收件口就交；`+
        `[你问的 sN] 是用户在卡片上答了你的问题。` +
      `用户能看到它们，所以派活、分拣这种不用说话的，回复只写一句结论（「派给了 t12」「没接：道谢」），别把过程再讲一遍。\n` +
      `- 用户想闲聊、调研、慢慢聊一件没有交付的事：告诉他可以在「秘书」那一行点 + 开一条聊天会话，那里不会被外面的消息打断。\n`;
  return [
    head +
      `- **要用户回答、拍板、确认或亲手做一步的，用 ask_human 问**（带 options 就是让他选；只要他做完说一声，handBack 写 {"kind":"none"}）：` +
      `问题会作为卡片出现在这段对话里，列表里「秘书」那一行亮着「等你」计数，直到他答了或忽略（卡片右上角的 ✕；忽略了你下一轮开头会知道）。只写在回复的文字里他会漏看。` +
      `回复里一句话说为什么问，别把问题再写一遍；问完这一轮就结束，别等。他没点卡片、直接在对话里回了你，就用 cancel_human 撤掉那张卡（reason 写「在对话里答了」）；` +
      `问题变了用 ask_human 带 replaces。替 worker 转问题不用另问：worker 的问题本来就在任务列表上标着「等你」，告诉他是哪个任务就行。真要替 worker 问（比如跟进度时它停下来等他），就起一张**关联卡片**：ask_human 带上 \`for\`（worker 那一项的编号，a241 或 a241#2；把几个 worker 的问题合成一个问的，就把它们都写上，像 [\"a241\",\"a250#1\"]）：他在 worker 的对话里都答了、或者那边撤回了，你这张会自己撤掉，并告诉你一声；只答了其中一部分，你那张就过时了：面板会叫你重新问，你用 ask_human 带 replaces（换掉旧卡）只问剩下的几项。他答了你这张关联卡片，按它关联的各项分别替他交。不带 \`for\` 就会留着一张没人需要答的卡。\n` +
      `- **任务是用户自己在任务列表里盯的，你是辅助**：任务的状态变化不会发给你，你也不去盯、不去推进任务。用户问起、或者定时任务（[检查]、[简报]）交给你时，才去查任务。` +
      `用户交代的才做：他让你催、让你转告，你再用下面的命令去做。\n` +
      `- **用户让你跟某个任务的进度**（「跟一下 t12」「t12 有动静告诉我」）：\`gerdr panel run tasks.follow '${ex({ id: "t12" })}'\`，` +
      `它给出这个任务现在到哪了，先一句话告诉他，再说跟上了。之后它的 worker 每次停下（一轮做完、要他回答或批准、出错），原话会作为 [t12 的进度] 发进这段对话（他看得到原话）：` +
      `你照流程里「跟进度」的说法回。他说不用跟了：\`tasks.unfollow '${ex({ id: "t12" })}'\`；任务完成或放弃时自动停。只跟他点名的，别自己去跟别的任务。\n` +
      `- 用户问到的、你要说的，先查事实再说：\`gerdr panel run secretary.status\` 给出等他的事（带问题的 id 和选项）、在做的、待验收的、最近完成的。` +
      `不要凭记忆说「做完了」。问到某一件事的细节（做到哪、开了哪个 MR、它最后说了什么）：` +
      `\`gerdr panel run tasks.list '${ex({ id: "t12" })}'\` 只给这一件（和它的成员），别不带 id 拉全部任务。` +
      `完成很久的任务会被归档、不在任务列表里：找以前做过的事用 \`gerdr panel run tasks.archived '${ex({ q: "关键词" })}'\`，` +
      `再按 id 用 tasks.list 看（一按 id 查它就回到任务列表里）。\n` +
      `- **说到某个任务的结果、方案、结论时，别缩写 worker 的话**（缩写会丢掉他要的细节）：说一句为什么要他看、要他做什么，` +
      `让他在任务列表里打开 tN 看 worker 的原话。\n` +
      `- **用户追问某个任务里的细节**（方案里为什么这样、某个数字哪来的、它具体改了什么）：别凭你看到的摘要答，转给做它的 worker —— ` +
      `\`gerdr panel run tasks.message '${ex({ id: "t12", text: "用户的原话" })}'\`，说一句「问了 t12」就结束这一轮。` +
      `它答完，原话会作为 [t12 的回答] 出现在这段对话里，用户直接看得到：你不用转述，有要补的（下一步要他做什么）再说一句。` +
      `跨需求的、要汇总的（哪些在等他、进度、日报）才由你自己答。\n` +
      `- 用户交给你一件事：是活就派（\`tasks.add\` 带 \`"start": true\`，知道去哪个仓库就给 \`repo\`；不知道就按下面「怎么派」挑，挑不出来就先问他再派）；` +
      `他只是要记一件事、还不派：\`tasks.add\` 不带 start，留在待办。派完一句话告诉他交给了谁。\n` +
      `- 替用户回答 worker：问题 \`tasks.answerQuestion ${ex({ id: "a5", q: "1", value: "选项或他的原话" })}\`（id 是 worker 问的那一项，下面任务列表里写着）；` +
      `验收 \`tasks.accept ${ex({ id: "t5" })}\` / 打回 \`tasks.reject ${ex({ id: "t5", feedback: "…" })}\`；` +
      `他要把任务移到某一组 \`tasks.setStatus ${ex({ id: "t5", status: "review" })}\`（todo / running / review / done；任务的状态只在他要你移时才动）；` +
      `他做完了 worker 请他做的步骤、或替他定了 worker 问的决定 \`tasks.complete ${ex({ id: "a5", value: "要交回的值（没有就不写）" })}\`；` +
      `转告 worker \`tasks.say ${ex({ id: "t5", text: "…" })}\`；不做了 \`tasks.drop ${ex({ id: "t5", reason: "…" })}\`。\n` +
      `- 不要用你自带的提问工具（AskUserQuestion），要问用户的用 ask_human（见上面）。用户不一定看你的回复：回复里写「还在等你回」「你看要不要…」，他多半看不到；` +
      `**每个要他定、要他做的事都得有一张开着的问题卡**，包括简报、检查、分拣消息时顺带说到的。问了就先不派，这一轮到此为止，他的回答会以 [你问的 sN] 发来。\n` +
      `- **仓库拿不准就先问，不要先派了再说明**（包括这件事不属于仓库列表里的任何一个）：带上你的建议问他，怎么挑、怎么建议见「怎么派」。\n` +
      `- **worker 要用户回答的问题**（secretary.status 里带着问题、选项和交答案的命令）：任务列表里标着「等你」，他能点开去答，也可以对你说。` +
      `你问他的时候说清要他决定什么、为什么要紧、有哪几个选项，他答了，你用给出的命令替他交（一个问题一条命令），再告诉他交了。密钥不经过对话：让他打开那个任务，点标题栏上的「等你」里那一项，在弹出的框里填。\n` +
      `- **改这个面板的设置、流程、触发器、定时任务、记忆是你自己的事**（比如往仓库列表里加一个仓库：\`settings.get\` 读出 repos、加上再 \`settings.set\`），` +
      `直接改，不用让用户去找别人；怎么改见 docs/secretary-and-assistant.md。只有改面板页面和函数的代码（ui/、local/）派给 agent：` +
      `\`tasks.add\` 的 repo 填面板的开发克隆（没有就填面板目录），或者让用户在「设置 → 面板 → 让 agent 改」开一个。\n` +
      `- 这段对话一直用下去，长了会被压缩：早先的聊天变成一段摘要，细节会丢。要长期记住的事当场记下 —— 用户交代的活建成任务，` +
      `他的偏好和规矩用 \`remember\` 记进记忆，做事方式写进流程（skill）。只留在聊天里的，压缩之后就只剩个大概。`,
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
  if (changed) await ctx.sessions.send(id.id, `[任务面板] 你的规则有更新：重读一遍 ${abs(ctx, SYSTEM)}，以它为准。`, { ...foldOpts(T("superagent.fold.rulesUpdated")), now: true } as any);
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
    b += `\n\n## 以前的聊天\n秘书页还是面板自己画的那阵子（2026-11-12 以前）你和用户说过的话，在 ${abs(ctx, HISTORY)}：用户提起那时候的事再去读。`;
  const h = hash(b);
  const st = ctx.fs.stat(SYSTEM);
  if (!st || hash(ctx.fs.read(SYSTEM)) !== h) ctx.fs.write(SYSTEM, b, st ? { etag: st.etag } : undefined);
  return { hash: h, changed: !!state(ctx).brief && state(ctx).brief !== h };
}

const NO_BOARD = `\n\n## 没有任务面板页面\n任务显示在 Code 左边的列表里：你（秘书）在最上面，下面是待办、进行中（等他的排最前、标黄）、待验收、已完成；点一行就是那个 worker 的对话。流程里要是还说「任务面板 / 看板 / 卡片 / 列」，指的就是这份列表和它背后的任务数据，照常用。别让用户「去任务面板看」「在看板上点」：要他知道的在回复里说全，要他定的、要他做的用 ask_human。`;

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
 * The secretary's session, started when there's none (or it failed, or 设置 changed who runs it). `first`: what a
 * new one is sent first (nothing: it just opens, for the page). fresh: it was started now, with `first`.
 */
export async function ensureMain(ctx: Ctx, first?: string, attachments?: string[], fold?: Text | false): Promise<{ id: { id: string; fresh: boolean }; changed: boolean; hash: string }> {
  const { hash: h, changed } = await writeSystem(ctx);
  const s = state(ctx);
  const cur = s.main ? ctx.sessions.get(s.main) : null;
  const r = workflow(ctx).router;
  // Who it runs as (agent, model, effort, mode) is fixed when a session starts: changed in 设置, the next one takes it
  const who = JSON.stringify(r);
  const idle = cur?.status === "idle" || cur?.status === "error";
  const replace = !!cur && idle && (cur.status === "error" || (!!s.who && s.who !== who));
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
  if (!m) return "没有秘书的对话";
  if (m.status !== "idle") return `秘书正在${m.status === "running" ? "忙" : "等人"}，下次再看`;
  const command = compactCommand(ctx, m, COMPACT);
  if (!command) return "秘书使用的引擎暂未接入面板压缩";
  const force = !!input?.force;
  const { compactPercent: limit, compactIdleMinutes: idle } = workflow(ctx);
  if (!force && Date.now() - m.updatedAt < idle * 60_000) return `${idle} 分钟内说过话，先不压缩`;
  const c = (m as any).context as { tokens?: number; window?: number } | undefined;
  const used = c?.tokens;
  const pct = used && c?.window ? Math.round((used / c.window) * 100) : undefined;
  if (!force) {
    if (pct === undefined) return "拿不到秘书的上下文大小，不压缩";
    if (pct < limit) return `上下文 ${pct}%（${used}/${c!.window}），不到 ${limit}%，不压缩`;
  }
  await ctx.sessions.send(m.id, command);
  updateState(ctx, (x) => void (x.compactedAt = Date.now()));
  return `已发起秘书对话压缩（压缩前 ${used ?? "?"} token）`;
}

/**
 * What a task waiting on the user asks of them, with how the secretary hands in the answer, so it can ask the user
 * itself in the conversation and answer for them (the user: "the secretary shouldn't send me to click the question;
 * it should ask me and I answer"). Indented lines under the task's line; "" when it asks nothing answerable.
 */
export function askText(t: any): string {
  const ex = (o: unknown) => `'${JSON.stringify(o)}'`;
  const opts = (o?: string[]) => (o?.length ? `（选项：${o.join(" / ")}）` : "");
  const lines: string[] = [];
  for (const h of (t.asks ?? []).filter((a: any) => a.status === "open")) {
    const qs = (h.questions ?? []).filter((q: any) => !q.dropped && !q.answer);
    if (qs.length) {
      lines.push(...qs.map((q: any) => `    - 问题「${q.title}」${opts(q.options)}${q.kind === "value" && q.label ? `（要一个值：${q.label}）` : ""} → tasks.answerQuestion ${ex({ id: h.id, q: q.id, value: "…" })}`));
      continue;
    }
    const k = h.handBack?.kind;
    if (k === "choice") lines.push(`    要用户选：${h.title}${opts(h.handBack.options)} → tasks.complete ${ex({ id: h.id, value: "选的那项" })}`);
    else if (k === "value") lines.push(`    要用户给：${h.handBack.label ?? h.title} → tasks.complete ${ex({ id: h.id, value: "…" })}`);
    else if (k === "secret") lines.push(`    要用户交一个密钥（${h.handBack.label ?? h.handBack.name ?? ""}）：不能经过对话，请他打开 ${t.id}，点标题栏上的「等你」里那一项，在弹出的框里填`);
    else lines.push(`    要用户亲手做：${h.title}${h.steps ? `\n    ${h.steps.replace(/\n/g, "\n    ")}` : ""}\n    他说做完了 → tasks.complete ${ex({ id: h.id })}`);
  }
  return lines.join("\n");
}



function taskBlock(t: Task, agents: { id: string; name: string }[]) {
  const named = (id: string) => {
    const a = agents.find((x) => x.id === id);
    return a && a.name !== a.id ? `${a.name}（${a.id}）` : id;
  };
  const m = t.mentions ?? [];
  const pin = m.length
    ? `用户 @ 了：${m.map(named).join("、")}，点名要它们做` + (m.length > 1 ? `：通常每个一份、并行；能合成一份的也可以只派给其中一个。` : `：就派给它。`)
    : t.agent || t.model || t.effort || t.mode
      ? `用户指定了 ${[t.agent && `agent「${t.agent}」`, t.model && `模型「${t.model}」`, t.effort && `思考强度「${t.effort}」`, t.mode && `权限模式「${t.mode}」`].filter(Boolean).join("、")}，照用：parts 里不写这几项，派出时自动用卡上的。`
      : "";
  return [
    `[任务 ${t.id}] ${t.title}`,
    t.prompt,
    t.remark?.trim() ? `用户的备注（派出时自动附给 worker）：${t.remark.trim()}` : "",
    t.attachments?.length ? `附件（派出时自动带给 worker）：\n${t.attachments.map((a) => `- ${a.name}：${a.path}`).join("\n")}` : "",
    pin,
  ]
    .filter(Boolean)
    .join("\n");
}

/** One outside message as the fold line of the chat: "[消息 c21] slack-me · 张三：好，等我看个线上问题". */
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
    if (t.origin?.source === e.source && t.origin?.key === e.key && ackText)
      by.set(norm(ackText.split("{id}").join(t.id).split("{title}").join(t.title)), t.id);
  }
  return (text) => by.get(norm(text));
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
    `[消息 ${it.id}] ${e.source}/${e.kind}${e.place ? ` · ${e.place}` : ""}${who(e) ? ` · ${who(e)}` : ""}`,
    // onMine: only cards still in 待办 get here
    e.me
      ? `这是**用户本人**在这段对话里说的话，不是对方的新消息，不开新任务、不回对方。看跟着这段对话、还在待办的卡片：` +
        `用户这句已经把它答掉 / 办掉了 → stop（reason 写他怎么答的，比如「用户在私聊里直接答了：找佳成、逆风」）；` +
        `还要做、这句给了新的方向 → attach（prompt 把这句并进说明）；和卡片无关 → ignore（不带 reply）。拿不准就留着（ignore），别替用户关`
      : "",
    e.context?.length
      ? `这段对话之前说的（「用户本人」是用户自己说的；「tN 的 worker 代发」是那个任务的 worker 以用户的名义发的：任务还在做、正是它在跟对方谈，判断这条是在回什么）：\n${contextLines(e, undefined, sentBy(ctx, tasks, e))}\n\n这一条：`
      : "",
    e.text || e.title || "",
    e.files?.length ? `附件：\n${e.files.map((f) => `- ${f.name}：${f.path}`).join("\n")}` : "",
    it.handBacks?.length ? `负责它的 worker 交回了：\n${it.handBacks.map((h) => `- ${h.task}：${h.reason}`).join("\n")}` : "",
    related.length ? `这个对话里的任务：${related.map((t) => `${t.id}「${t.title}」(${t.status})`).join("、")}` : "",
    hints.length ? `线索（这条和前面对话里的编号、链接，在这些任务的对话里出现过；是不是这件事你判断）：\n${hints.join("\n")}` : "",
    hint ? `用户让你重新判断这条${it.reason ? `（上次：${it.state}，理由：${say(it.reason)}）` : ""}，用户的意见：${hint}\n照这个意见重新决定。` : "",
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
  const it = state(ctx).items.filter((x) => x.event.id === eventId && x.state === "delivered").pop();
  if (!it || !it.tasks?.includes(task)) throw new Error(`消息 ${eventId} 没有交给 ${task}（看给你的消息里写的消息 id）`);
  // The task stops following that conversation: what's said there next goes to the secretary first again, until it
  // attaches something to this task again (thread or DM alike: some chats have no threads)
  const ev = it.event;
  if (ev.key) {
    updateTasks(ctx, (st) => {
      const t = st.tasks.find((x) => x.id === task);
      if (t) t.threads = threadsOf(t).filter((x) => !(x.source === ev.source && x.key === ev.key));
    });
    tasks = loadTasks(ctx).store.tasks;
  }
  const now = updateState(ctx, (s) => {
    const x = findItem(s, it.id);
    if (!x.handBacks?.some((h) => h.task === task)) x.handBacks = [...(x.handBacks ?? []), { task, reason, at: Date.now() }];
    return x;
  });
  const left = (now.tasks ?? []).filter((t) => !now.handBacks?.some((h) => h.task === t));
  if (left.length) return { note: `已交回；${left.join("、")} 还在处理它` };
  await evaluate(ctx, [now.id], tasks);
  return { note: "已交回给 Superagent 重新判断" };
}

/**
 * What the main session said in the turn that read each item (by item id): its first agent message after the user
 * message holding "[消息 <id>]" (eventBlock). Messages queued while it ran arrive together, so consecutive user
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
    const tag = `[消息 ${id}]`;
    let i = -1;
    for (let k = conv.length - 1; k >= 0; k--) if (conv[k].role === "user" && conv[k].text.includes(tag)) { i = k; break; }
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
