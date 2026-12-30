// What a task waits on — one record for every kind, so where a task stands follows from one place.
//
// A task has `waits`: each says what it waits for, whether that's the user, and what ends it. One kind is
// registered by the worker's own calls (wait_for: news in a conversation — a colleague's DM, an MR — a check, a time);
// the others are kept in step with what they mirror (sync): what it asks of the user (its asks)
// and the tasks it's blocked by, the sessions it handed work to. An MR is no kind of its own: a way of working (the worker's skill) plus a source of
// events (the GitLab add-on, subscribed to by the wait's follow trigger, waits.ts), waited on like any conversation. The board reads only this:
//
//   有直接等你的（问题、批准）→ 等你（等你在任务面板上做的那一项，是那一项的卡片在等你）
//   worker 在跑，或者还有等待 → 进行中
//   都没有、worker 也停了     → 还是进行中，只由用户移走（它最后说的话在行下面）
//
// Every wake-up goes one way too (_wake.ts): it ends the waits it answers, with how, and tells the worker.

import type { Ask, Store, Task } from "./_store";
import { L, T, say, type KeyText, type Text } from "./_i18n";

export type WaitKind = "reply" | "check" | "time" | "session" | "agent" | "user" | "task" | "teammate";

export type Wait = {
  id: string;
  kind: WaitKind;
  /** What it waits for, in words: the card, the chat card and the 在等 list show it. */
  what: string;
  since: number;
  /** It waits on the user (a question, a step, a helper's approval): the task goes under 等你. */
  user?: boolean;
  /** What wakes it. reply: anything new in this conversation — a person's message, an MR's review / pipeline / merge
   * (an event's source + key); where: it in words. */
  on?: { source: string; key: string };
  where?: string;
  /** time: when it's woken to look again. */
  at?: number;
  /**
   * check: a command the worker wrote to tell whether what it waits for has happened (a publish approved, a job done),
   * run by the board every `every` minutes in `cwd`: exit 0 = it has → the worker is woken with its output; any other
   * exit = not yet. last: the latest run, shown on the card. fails: runs in a row that broke (timeout, couldn't start).
   */
  check?: { command: string; cwd: string; every: number; next: number; last?: { at: number; code: number; out: string }; fails?: number };
  /** session: the session it handed work to. agent: its worker's session, and `sub` the subagent / background command
   * that worker started (its toolCallId, else the task id): SessionChat's sub shows a subagent's conversation. */
  session?: string;
  sub?: string;
  /** teammate: the member of its requirement it waits to hear from (a task id): its tell ends this. */
  /** user / task: the board item it's blocked by (the user's step, or another task); a user wait without one is a
   * question answered in the chat or on the card. */
  item?: string;
  url?: string;
  /** The last time something woke it without ending it, and what. */
  woke?: { how: Text; at: number };
  /** How it ended: what came, or why it no longer applies. */
  end?: { how: Text; at: number; replyId?: string };
  /** Still waiting after a hand-back, but the secretary must judge the next message first. */
  secretaryFirst?: boolean;
};

const KEEP_ENDED = 12;

export function open(t: Task): Wait[] {
  return (t.waits ?? []).filter((w) => !w.end);
}

export function addWait(t: Task, w: Omit<Wait, "id" | "since"> & { since?: number }): Wait {
  const n = (t.waits ?? []).reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0) + 1;
  const out: Wait = { ...w, id: `w${n}`, since: w.since ?? Date.now() };
  t.waits = [...(t.waits ?? []), out];
  return out;
}

/** Ends the open waits `pick` selects, saying how. Returns them. */
export function endWaits(t: Task, pick: (w: Wait) => boolean, how: Text): Wait[] {
  const now = Date.now();
  const ended = open(t).filter(pick);
  for (const w of ended) w.end = { how, at: now };
  if (ended.length) trim(t);
  return ended;
}

function trim(t: Task) {
  const ws = t.waits ?? [];
  const ended = ws.filter((w) => w.end);
  if (ended.length <= KEEP_ENDED) return;
  const drop = new Set(ended.slice(0, ended.length - KEEP_ENDED));
  t.waits = ws.filter((w) => !drop.has(w));
}

/** The worker's own waits on outside (wait_for): news in a conversation, a check it wrote, a time, a teammate. */
export function isOutside(w: Wait) {
  return w.kind === "reply" || w.kind === "check" || w.kind === "time" || w.kind === "teammate";
}

// Allow a second line after an actual reply. A timeout, cancellation or a different item in the
// same group also sets end.at, but none of those means someone spoke in this conversation.
const FOLLOW_GRACE = 5 * 60_000;

export function waitingOn(t: Task, now = Date.now()): { source: string; key: string }[] {
  return (t.waits ?? [])
    .filter((w) => w.kind === "reply" && w.on && (!w.end || (w.end.replyId && now - w.end.at < FOLLOW_GRACE)))
    .map((w) => ({ source: w.on!.source, key: w.on!.key }));
}

/** A message wakes its wait before the worker can say it was unrelated. Undo only that wake,
 * with its original deadline. Never resurrect an expired or subsequently renewed wait. */
export function handBackWaits(t: Task, e: { source: string; key?: string; id: string }, now = Date.now()) {
  const waits = t.waits ?? [];
  const here = waits.filter((w) => w.kind === "reply" && w.on?.source === e.source && w.on.key === e.key);
  for (const w of here) {
    if (w.end?.replyId === e.id && !here.some((other) => other.since > w.since)) {
      const group = waits.filter((x) => isOutside(x) && x.since === w.since);
      if (group.some((x) => x.kind === "time" && x.at && x.at > now)) {
        for (const x of group) delete x.end;
      }
    }
    if (w.end) delete w.end.replyId;
    else w.secretaryFirst = true;
  }
}

/** One thing that wakes a worker waiting on outside: news in a conversation, a check it wrote coming true, a time. */
export type WakeOn =
  | { type: "message"; conv: { source: string; key: string; where?: string; url?: string } }
  | { type: "check"; command: string; cwd: string; every: number }
  | { type: "time"; at: number }
  | { type: "teammate"; id: string; name: string };

/**
 * The waits one wait_for made (they share `since`): what wakes it and what ends it go together. Several can be open at
 * once (a colleague's answer and a deploy): each ends when one of its own items comes, or when the worker takes it
 * back (cancel_wait, or wait_for with replaces) — never because the worker ran again (2026-11-23: the user wants the
 * agent to cancel what it no longer waits for, not the board guessing it from a new turn).
 */
export function groupOf(t: Task, w: Wait): Wait[] {
  return open(t).filter((x) => isOutside(x) && x.since === w.since);
}

/** Ends the wait_for groups that contain a wait `pick` selects. */
export function endGroups(t: Task, pick: (w: Wait) => boolean, how: Text): Wait[] {
  const since = new Set(open(t).filter((w) => isOutside(w) && pick(w)).map((w) => w.since));
  return endWaits(t, (w) => isOutside(w) && since.has(w.since), how);
}

/** The worker's open wait_for groups, one line each with the id cancel_wait takes (its first wait's). */
export function outsideGroups(t: Task): { id: string; what: string; since: number }[] {
  const seen = new Set<number>();
  const out: { id: string; what: string; since: number }[] = [];
  for (const w of open(t)) {
    if (!isOutside(w) || seen.has(w.since)) continue;
    seen.add(w.since);
    out.push({ id: w.id, what: w.what, since: w.since });
  }
  return out;
}

/**
 * The worker waits on outside (wait_for): whichever of `on` comes first wakes it — a wait each, all sharing `what` and
 * `since` (groupOf). The task follows each conversation while it waits on it (waitingOn), not for good. What it waited
 * on before stays open unless it takes it back (wait_for replaces, cancel_wait). Returns the new waits.
 */
export function waitOn(t: Task, what: string, on: WakeOn[]): Wait[] {
  const now = Date.now();
  return on.map((c) => {
    if (c.type === "message") {
      return addWait(t, { kind: "reply", what, since: now, on: { source: c.conv.source, key: c.conv.key }, where: c.conv.where, url: c.conv.url });
    }
    if (c.type === "teammate") return addWait(t, { kind: "teammate", what, since: now, item: c.id, where: c.name });
    if (c.type === "check") return addWait(t, { kind: "check", what, since: now, check: { command: c.command, cwd: c.cwd, every: c.every, next: now } });
    return addWait(t, { kind: "time", what, since: now, at: c.at });
  });
}

/**
 * The conversation an MR is, as the GitLab add-on emits its events: gitlab, <host>/group/repo!34. The host is in the
 * key so one add-on serves every GitLab (projects on different ones) and two GitLabs' group/repo!34 never mix.
 */
export function mrConversation(url: string): { source: string; key: string; where: string; url: string } | null {
  const m = /^https?:\/\/([^/]+)\/(.+?)\/-\/merge_requests\/(\d+)/.exec(url.trim());
  return m ? { source: "gitlab", key: `${m[1]}/${m[2]}!${m[3]}`, where: `MR !${m[3]}`, url: m[0] } : null;
}

// ---- kept in step with what they mirror ----

const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const short = (cmd: string) => {
  const one = cmd.replace(/\s+/g, " ").trim();
  return [...one].length > 60 ? [...one].slice(0, 60).join("") + "…" : one;
};

/**
 * Brings the mirrored waits in step, on every write (_store.ts update): what it asks of the user (its open asks) and
 * the tasks it's blocked by; a finished task ends everything. Sessions it handed work to need Gerdr's session list:
 * syncSessions.
 */
export function sync(s: Store) {
  for (const t of s.tasks) {
    if (t.status === "done" || t.status === "dropped") {
      endWaits(t, () => true, t.status === "done" ? T("superagent.wait.end.taskDone") : T("superagent.wait.end.taskDropped"));
      continue;
    }
    // Open while the ask / the task blocking it is
    for (const a of t.asks ?? [])
      if (a.status === "open" && !open(t).some((w) => w.item === a.id)) addWait(t, { kind: "user", item: a.id, what: a.title, user: true, since: a.createdAt });
    for (const id of t.blockedBy ?? []) {
      const h = s.tasks.find((x) => x.id === id);
      if (!h || h.status === "done" || h.status === "dropped") continue;
      if (!open(t).some((w) => w.item === id)) addWait(t, { kind: "task", item: id, what: L("{id} {t} 先做完", "{id} {t} done first", { id: h.id, t: h.title }), since: h.createdAt });
    }
    for (const w of open(t)) {
      if (!w.item) continue;
      if (w.kind === "user") {
        const a = t.asks?.find((x) => x.id === w.item);
        if (a?.status !== "open") w.end = { how: askEnd(a), at: Date.now() };
      } else if (w.kind === "task") {
        const h = s.tasks.find((x) => x.id === w.item);
        if (h && h.status !== "done" && h.status !== "dropped" && t.blockedBy?.includes(h.id)) continue;
        w.end = { how: !h ? T("superagent.wait.end.gone") : h.status === "dropped" ? T("superagent.wait.end.notNeeded") : h.status === "done" ? T("superagent.wait.end.idDone", { id: h.id }) : T("superagent.wait.end.unblocked"), at: Date.now() };
      }
    }
  }
}

function askEnd(a?: Ask) {
  if (!a) return T("superagent.wait.end.gone");
  if (a.status === "dropped") return T("superagent.wait.end.notNeeded");
  const answered = a.handBack.kind === "choice" || a.handBack.kind === "questions";
  const v = a.handBack.kind === "secret" ? "" : a.handedBack ?? "";
  if (!v) return answered ? T("superagent.wait.end.answered") : T("superagent.wait.end.didIt");
  return answered ? T("superagent.wait.end.answeredV", { v }) : T("superagent.wait.end.didItV", { v });
}

type Kid = { id: string; title?: string; status: string; waiting?: string; waitingKind?: string; user?: boolean };

/**
 * The sessions its workers handed work to (tasks.ts helpers), as waits: open while they run or wait. → the sessions
 * it just started waiting on (new, or going again after they reported): the caller puts that in the feed.
 */
export function syncSessions(t: Task, kids: Kid[]): Kid[] {
  if (t.status === "done" || t.status === "dropped") return [];
  const live = new Map(kids.map((k) => [k.id, k]));
  endWaits(t, (w) => w.kind === "session" && !live.has(w.session!), T("superagent.wait.end.reported"));
  const started: Kid[] = [];
  for (const k of kids) {
    // Matched by sessionWakes and tasks.ts (/^它派出的/, /^Its "/): keep the openings
    const name = k.title || k.id;
    const what =
      k.status === "waiting"
        ? L("它派出的「{n}」在等：{w}", 'Its "{n}" is waiting: {w}', { n: name, w: k.waiting ?? L("批准或回答", "approval or an answer") })
        : L("它派出的「{n}」在跑", 'Its "{n}" is running', { n: name });
    let w = open(t).find((x) => x.kind === "session" && x.session === k.id);
    if (!w) (w = addWait(t, { kind: "session", session: k.id, what })), started.push(k);
    Object.assign(w, { what, user: k.user || undefined });
  }
  return started;
}

type Bg = { id: string; type: string; description: string; subagent?: string; toolCallId?: string; parent?: string; status: string };

/**
 * What the worker itself started that runs on (Claude Code's subagents and background commands: ctx.sessions'
 * tasks), as waits: its own work going on, not something outside — Claude Code wakes it when they finish, so no
 * wait_for. Open while running; only the top-level ones (a subagent's own tasks are under it).
 */
export function syncAgents(t: Task, worker: string | undefined, bg: Bg[]) {
  if (t.status === "done" || t.status === "dropped") return;
  const running = new Map(bg.filter((x) => x.status === "running" && !x.parent).map((x) => [x.toolCallId || x.id, x]));
  endWaits(t, (w) => w.kind === "agent" && (w.session !== worker || !running.has(w.sub!)), T("superagent.wait.end.done"));
  for (const [sub, x] of running) {
    const who = x.type === "local_agent" ? `subagent${x.subagent ? L("（{s}）", " ({s})", { s: x.subagent }) : ""}` : L("后台命令", "background command");
    const what = L("它开的{who}：", "Its {who}: ", { who }) + (x.description || sub);
    const w = open(t).find((y) => y.kind === "agent" && y.sub === sub) ?? addWait(t, { kind: "agent", session: worker, sub, what });
    w.what = what;
  }
}

// ---- for people ----

/** What will wake it, in words (the 在等 list, the chat card). */
/**
 * The same as wakeText, in parts for a list (the chat's wait card, ui/src/cards.tsx): kind picks the icon, text is one
 * short line, code the check's command in full (the card shortens it). "…就叫醒它" is left off: the list's heading says it.
 */
export type WakeItem = { kind: Wait["kind"]; text: string; code?: string };
/**
 * The sessions t handed work to and hasn't heard back from, as rows of a wait card. They wake the worker too (their
 * report), but are their own waits, not the wait_for's: without them a card waiting on a Codex session showed only its
 * timeout, and the user couldn't tell it waited on anyone (t402, 2026-12-04).
 */
export function sessionWakes(t: Task): WakeItem[] {
  return open(t)
    .filter((w) => w.kind === "session")
    .map((w) => ({ kind: "session", text: L("{w} 回报", "{w} reports back", { w: w.what.replace(/^它派出的「(.*?)」.*$/, "「$1」").replace(/^Its "(.*?)".*$/, '"$1"') }) }));
}

export function wakeItem(w: Wait): WakeItem {
  switch (w.kind) {
    case "reply":
      return { kind: w.kind, text: L("{w} 有新消息", "A new message on {w}", { w: w.where ?? (w.on ? `${w.on.source} ${w.on.key}` : L("那个对话", "that conversation")) }) };
    case "check":
      return { kind: w.kind, text: L("每 {n} 分钟跑一次检查，等到了", "A check every {n} min, until it passes", { n: w.check?.every ?? 1 }), code: (w.check?.command ?? "").replace(/\s+/g, " ").trim() };
    case "time":
      return { kind: w.kind, text: w.at ? L("{m} 分钟后（{at}）回来看", "Back in {m} min ({at})", { m: Math.round((w.at - w.since) / 60000), at: hhmm(w.at) }) : L("到点回来看", "Back at the set time") };
    default:
      // The list's heading says "wakes it": the line leaves it off
      return { kind: w.kind, text: wakeText(w).replace(/，?就?叫醒它$/, "").replace(/^Wakes it when (\w)/, (_, c: string) => c.toUpperCase()) };
  }
}

/** What will wake it, in words (the 在等 list, the chat card), in the current language. */
export function wakeText(w: Wait): string {
  return say(wakeKey(w));
}

/** wakeText as a stored text (a note keeps it). */
export function wakeKey(w: Wait): KeyText {
  switch (w.kind) {
    case "reply":
      return T("superagent.wake.reply", { w: w.where ?? (w.on ? `${w.on.source} ${w.on.key}` : T("superagent.wake.thatConversation")) });
    case "check":
      return T("superagent.wake.check", { n: w.check?.every ?? 1, c: short(w.check?.command ?? "") });
    case "time":
      // The worker picked the interval (wait_for recheck): say it, not only the clock time it comes to
      return w.at ? T("superagent.wake.time", { m: Math.round((w.at - w.since) / 60000), at: hhmm(w.at) }) : T("superagent.wake.timeAt");
    case "agent":
      return T("superagent.wake.agent");
    case "session":
      return T("superagent.wake.session");
    case "user":
      return w.item ? T("superagent.wake.userItem", { i: w.item }) : T("superagent.wake.user");
    case "task":
      return T("superagent.wake.task", { i: w.item ?? "" });
    case "teammate":
      return T("superagent.wake.teammate", { w: w.where ?? w.item ?? "" });
  }
}

/**
 * The event keys a conversation a worker names may go by, most specific first: a Slack message link, an event id
 * (slack-me:C0…:<ts>, a thread), a key or a DM / channel id as it is. Slack (slack-me) keys a DM, group DM or small
 * channel by its id and its threads as <channel>/<thread ts>; a big channel by thread, its top level by its id only for a
 * while after the user spoke there — so a bare C… id rarely matches, and a link or event id names the thread itself
 * (2026-11-23). Used by wait_for (waits.ts resolve) and send_message (board.ts), which take the same names.
 *
 * A link to a channel's message is its thread and never the channel around it, even when nothing came in from the
 * thread yet (one the worker just started). It used to fall back to the channel: a follow-up meant for the thread was
 * posted as a new message in the channel, and the wait listened to whatever anyone said there instead of the answers,
 * under the name of whoever spoke last (2026-12-24, t904). Only a DM's or group DM's message (group DMs have C… ids
 * too, told by channelType) stands for the whole conversation.
 */
export function conversationKeys(ctx: Ctx, c: string, since: number): string[] {
  const link = /\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})/.exec(c);
  const evId = /^[\w-]+:([A-Z0-9]+):(\d+\.\d+)$/.exec(c);
  if (!link && !evId) return /\/archives\/([A-Z0-9]+)/.test(c) ? [c, /\/archives\/([A-Z0-9]+)/.exec(c)![1]] : [c];
  const chan = (link ?? evId)![1];
  const ts = link ? `${link[2]}.${link[3]}` : evId![2];
  const near = ctx.events.list({ key: `${chan}*`, since, limit: 1000 });
  const hit = near.find((e) => (evId ? e.id === c : e.id.endsWith(`:${chan}:${ts}`)));
  const whole = /^[DG]/.test(chan) || near.some((e) => e.data?.channelType === "im" || e.data?.channelType === "mpim");
  const keys = [c];
  // The link of a reply may not say which thread it is in; the message, when it came in, does
  const thread = link && /[?&]thread_ts=(\d+\.\d+)/.exec(c)?.[1];
  if (thread) keys.push(`${chan}/${thread}`);
  else if (hit?.key && (evId || hit.key.includes("/"))) keys.push(hit.key);
  if (whole || keys.length === 1) keys.push(`${chan}/${ts}`);
  if (whole) keys.push(chan);
  return [...new Set(keys)];
}
