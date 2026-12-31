import { footerOf, sayTo, SEND_WAIT, toDelivery } from "./_say";
import { tellInbox } from "./_inbox";
import { inGroupNote, letgoGroup, letgoOf, modeFor } from "./_letgo";
import { tellBadge } from "./_badge";
import { DIR as PARTS, pathOf, type PartFile } from "./_parts";
import { DATA, skillFile } from "./_user";
import { makeGeneral, workflow } from "./_config";
import { ackFor } from "../ui/src/lib/settings";
import { forWorker } from "./memory";
import { activity, blockersDone, going, draftOf, find, findAsk, ignoredLead, load, noteIgnored, noticeAgent, members, newTask, note, reqOf, update, type Ask, type Question, type Store, type Task } from "./_store";
import { open, syncAgents, syncSessions, wakeText } from "./_waits";
import { cutLine, wake } from "./_wake";
import { askState, cardStates, decidedState } from "./_cardstate";
import { closeSec, isSecAsk, secStatus, settleRelayed } from "./_secask";
import { allAgents, defaultAgent, mentionsIn } from "./_agents";
import { archived as archivedGroups, archivedCount, archiveOld, latest, revive, unarchive as bringBack } from "./_archive";
import { isMain, mains, rerouteTask, routeTask, sweep, toMain } from "./_main";
import { isChat } from "./_chats";
import { compactCommand } from "./_compact";
import { liveTasks, said } from "./_clues";
import { L, T, foldOpts, lang, say as sayT, sayAll, setLang, type Text } from "./_i18n";

/** The title of a task the person opened themselves (local/blank.ts) until its first message names it. */
export const BLANK_TITLE = "新任务";
/** What a blank task is called until its first message names it, in the computer's language (both are recognised) */
export const blankTitle = () => L(BLANK_TITLE, "New task");

export type { Task };

// Task board data: user/data/reqs/, a file per part (read and written through _store.ts, _parts.ts). Every task is
// handed to a coding-agent session (its worker); what only the user can do (UI clicks, accounts, approvals) is an ask
// on the task whose worker needs it (_store.ts Ask). Everything here is deterministic: the page, the
// panel agent (`gerdr panel run tasks.<fn> '<json>'`) and worker replies all go through these functions.
//
// Workers don't report (2026-11-12): the task panel follows their sessions, and a turn that ends waiting on nothing
// puts the task before the user. What they still tell it goes through the panel tools (board.ts: wait_for,
// cancel_wait, ask_human, cancel_human), which Gerdr gives them over MCP.

// What a worker is told besides its task: short, since it shows in the chat as part of the first message. How to
// use each tool is in the tools' own descriptions (board.ts), the user's way of working in the panel's skills — named
// by absolute path (skillFile): "the skill, references/task.md" had the worker search the disk for it.
// Not exported: an exported function here is one a page or an agent can call (tasks.<name>).
function workerProtocol(ctx: Ctx, id: string) {
  return `

---
This is task ${id} on the user's Superagent task panel: opening it there opens this chat. Nothing to report: say it
in your replies, conclusion first. How to work on it (waiting on others, asking them, sessions you start) is their
superagent-panel skill: read ${skillFile(ctx, "superagent-panel/references/task.md")} first.
Everything people read (your summary, ask_human titles / steps / options, card text) is in the user's language: the one
they write to you in (their memory may say so too); only with nothing else to go by, the board's UI is in ${lang() === "en" ? "English" : "Chinese"}. A send_message draft is in
the language of that conversation.
`;
}

/** A worker's system file (relative to the panel): its task's rules and the user's memory, see start. */
const workerSystemPath = (id: string) => `${DATA}/workers/${id}.md`;

/** Writes task `id`'s worker system file when what it says changed (memory learned since). Returns its path. */
function writeWorkerSystem(ctx: Ctx, id: string, repo: string) {
  const p = workerSystemPath(id);
  const text = (workerProtocol(ctx, id) + forWorker(ctx, repo)).replace(/^\s*-{3,}\s*/, "").trim() + "\n";
  const st = ctx.fs.stat(p);
  if (!st || ctx.fs.read(p) !== text) ctx.fs.write(p, text, st ? { etag: st.etag } : undefined);
  return p;
}

// ---- called by the page and the panel's agent ----

/**
 * Every task with its worker's live state, after applying worker replies not seen yet.
 * `column` is where the board shows it: you (needs the user), active, done.
 * `{ id: "t12" }`: only that task and what belongs to it (its members, the user's steps they asked for), for an agent
 * asking about one task: the whole board is tens of thousands of characters. Syncing still covers every task.
 */
/** list, its stored texts as sentences in the caller's language (_i18n.ts). */
export async function list(input: unknown, ctx: Ctx) {
  return sayAll(await listRaw(input, ctx));
}

const REVIEW_KEPT = 7 * 24 * 3600_000;

/**
 * 待验收 is gone (2026-12-30, DESIGN.md): what was left there goes back to 进行中 when something happened in it within a
 * week, its worker is on it, or it still waits on something; the rest is done, since when it last moved, so 已完成 keeps
 * its order and old ones go to the archive. Nothing to do once it has run.
 */
export function retireReview(ctx: Ctx) {
  const old = (t: Task) => (t.status as string) === "review";
  const left = load(ctx).store.tasks.filter(old);
  if (!left.length) return;
  const sess = new Map(left.filter((t) => t.session).map((t) => [t.id, ctx.sessions.get(t.session!) as any]));
  update(ctx, (s) => {
    for (const t of s.tasks) {
      if (!old(t)) continue;
      const x = sess.get(t.id);
      const last = Math.max(t.updatedAt, x?.turnStartedAt ?? 0, x?.personSaid?.at ?? 0);
      const going = x?.status === "running" || x?.status === "waiting" || (t.asks ?? []).some((a) => a.status === "open") || open(t).length > 0;
      if (going || Date.now() - last < REVIEW_KEPT) t.status = "running";
      else Object.assign(t, { status: "done", doneAt: last });
    }
  });
}

async function listRaw(input: unknown, ctx: Ctx) {
  setLang(ctx);
  // Archived ones asked for by id, or whose worker is running again (the user wrote to it): back on the board first
  const want = (input as { id?: string } | null)?.id;
  if (want) bringBack(ctx, want);
  const all = ctx.sessions.list() as (Session & { parent?: string; reportTo?: string })[];
  revive(ctx, all);
  await startUnblocked(ctx);
  const live: Record<string, any> = {};
  retireReview(ctx);
  const { store } = load(ctx);
  // Read sessions outside the write: ctx.sessions.get is cheap, but keep the locked part small
  // Done ones too: the user may give a finished worker more to do in its chat (below)
  for (const t of store.tasks) if (t.session && t.status !== "dropped") live[t.session] = ctx.sessions.get(t.session);
  // The conversation's name changed: the task takes it, so the row, the card, the folder and what notifications and
  // the secretary call the task stay one name. Gerdr named an auto-titled task's conversation (or renamed it as the
  // talk went on), or the user renamed the conversation (Code's 重命名会话, the chat's title). Only a change from the
  // name last seen counts (sessionTitle): a task renamed without its conversation (tasks.edit from an agent) is not
  // put back to the conversation's old name.
  const seen: { id: string; session: string; title: string }[] = [];
  for (const t of store.tasks) {
    if (!t.session || t.status === "dropped") continue;
    const name = String(live[t.session]?.title ?? "").trim();
    if (!name) continue; // no name yet, or /clear dropped it: keep the last one seen
    const last = t.sessionTitle?.session === t.session ? t.sessionTitle.title : undefined;
    const sessionTitle = { session: t.session, title: name };
    if (name !== t.title && (t.autoTitle || (last !== undefined && name !== last)))
      edit({ id: t.id, title: name, sessionTitle, ...(t.autoTitle ? { autoTitle: true } : {}) }, ctx);
    else if (last !== name) seen.push({ id: t.id, ...sessionTitle });
  }
  if (seen.length)
    update(ctx, (s) => {
      for (const x of seen) {
        const t = s.tasks.find((t) => t.id === x.id);
        if (t) t.sessionTitle = { session: x.session, title: x.title };
      }
    });
  // Sessions the workers handed work to (reportTo / parent / a task tag), here or on another computer: waits of their
  // task (_waits.ts syncSessions)
  const kids: Record<string, ReturnType<typeof liveHelpers>> = {};
  for (const t of store.tasks) if (t.status !== "done" && t.status !== "dropped") kids[t.id] = liveHelpers(t, all, t.session ? live[t.session] : null);
  const nudge: { session: string; id: string; out: string[] }[] = [];
  // Answers to questions the secretary passed on (tasks.message): into its chat, where the user asked
  const answered: { id: string; asked: string; text: string; back?: string }[] = [];
  // Progress of the tasks the user had the secretary follow (tasks.follow): into the chat that asked
  const progress: { id: string; title: string; state: string; text: string; back?: string }[] = [];
  const s = update(ctx, (s) => {
    nudge.length = 0; // update retries this function on a write race: decide afresh each time
    answered.length = 0;
    progress.length = 0;
    for (const t of s.tasks) {
      const sess = t.session && live[t.session];
      // Following ends with the task: the user moved it to done / dropped it, they know
      if (t.follow && (t.status === "done" || t.status === "dropped")) t.follow = undefined;
      // Stopped on an approval only a person gives (Gerdr's permission prompt): no turn end comes until they answer
      if (t.follow && sess?.status === "waiting" && sess.waitingSince && t.follow.waitTold !== sess.waitingSince) {
        t.follow.waitTold = sess.waitingSince;
        progress.push({ id: t.id, title: t.title, state: `stopped, waiting for the user's approval: ${sess.waiting ?? ""}`.trim(), text: "", back: t.follow.back });
      }
      // What the user typed in its chat (Gerdr's personSaid): the feed shows it, or the lines after it make no sense
      // (t52: "等扶摇审批" with nothing saying the user asked for 扶摇)
      const ps = (sess as any)?.personSaid as { text: string; at: number } | undefined;
      // A turn after the /compact compactWorkers sent: its upkeep turn is over (upkeep)
      if (t.compactAt && ((sess?.status === "running" && (sess.turnStartedAt ?? 0) >= t.compactAt + UPKEEP_START) || (ps?.at ?? 0) >= t.compactAt + UPKEEP_START))
        t.compactAt = undefined;
      if (ps?.at && ps.at > (t.heard ?? t.createdAt) && ps.text.trim()) {
        t.heard = ps.at;
        // A slash command (/compact) is upkeep of the conversation, nothing the feed needs
        if (!/^\/\S/.test(ps.text.trim()))
          activity(s, t, { kind: "user", by: t.id, text: T("superagent.act.saidInChat", { text: ps.text.trim() }), at: ps.at } as any);
      }
      syncSessions(t, kids[t.id] ?? []);
      syncAgents(t, t.session, (sess?.tasks ?? []) as any[]);
      // Stopped by the user (or Gerdr restarting): theirs, not a worker that went quiet. No reminder — it would start
      // it again against their stop
      const cancelled = (sess as any)?.stopReason === "cancelled";
      if (!sess || (sess.status !== "idle" && sess.status !== "error")) continue;
      if (t.synced === sess.updatedAt) continue;
      t.synced = sess.updatedAt;
      // A question the secretary passed on (tasks.message): whatever it answered in its reply goes to the secretary's
      // chat as written
      let relayed = false;
      if (t.asked?.relay && sess.status === "idle" && sess.updatedAt > t.asked.at + 1000) {
        if (!cancelled) answered.push({ id: t.id, asked: t.asked.relay, text: String(sess.reply ?? "").trim(), back: t.asked.back });
        relayed = !cancelled && (t.asked.back ?? "") === (t.follow?.back ?? "");
        t.asked = undefined;
      }
      // A followed task stopped: what it said, as written, and where it stands now. Not a turn the user stopped
      // (theirs), nor upkeep (/compact said nothing about the work), nor one already passed on as an answer there
      if (t.follow && sess.updatedAt > t.follow.at + 1000 && !cancelled && !upkeep(t, sess) && !relayed)
        // Its conclusion (Gerdr's finalReply: after its last tool call), not the notes it wrote before each one — the
        // first [t240 progress] carried a dozen of them. A Gerdr without it: the whole turn
        progress.push({ id: t.id, title: t.title, state: followState(t, sess), text: String((sess as any).finalReply || sess.reply || "").trim(), back: t.follow.back });
      if (going(t) && sess.status === "idle" && !settled(t) && !cancelled && !busyBehind(sess) && t.assigned?.state !== "delivered") {
        // Its turn ended and it waits on nothing: what it said last becomes the card's line; the task stays in its
        // column until the user moves it. The one thing it is still reminded of: work it handed to another session
        // with nobody waiting on it (wait_for), which nothing would wake it for.
        const out = open(t).filter((w) => w.kind === "session");
        // Paused: the panel doesn't start it either
        if (out.length && (t.nudges ?? 0) < 1 && !t.paused) {
          t.nudges = (t.nudges ?? 0) + 1;
          nudge.push({ session: sess.id, id: t.id, out: out.map((w) => w.what.replace(/^(它派出的|Its )/, "")) });
        } else if (!upkeep(t, sess)) {
          // The card's line follows what it said last; the column doesn't (DESIGN.md「状态只由用户改」). A turn the user
          // started with a command (/compact) said nothing about the work.
          const said = firstWords(String(sess.reply ?? ""));
          if (said) t.summary = said;
        }
      }
      t.updatedAt = Date.now();
    }
    return s;
  });
  for (const n of nudge) {
    await ctx.sessions
      .send(n.session, `[Task panel] You handed work out but aren't waiting on it (task ${n.id}): ${n.out.join("; ")}. Per task.md "Waiting on others", wait for it with wait_for (with a timeout), then end this turn.`, foldOpts(T("superagent.fold.remindWait")) as any)
      .catch(() => {});
  }
  // Workers' system files follow the user's memory (a worker restarted later reads what was learned since)
  for (const t of s.tasks) if (t.session && t.repo && t.status !== "done" && t.status !== "dropped" && ctx.fs.stat(workerSystemPath(t.id))) writeWorkerSystem(ctx, t.id, t.repo);
  // A reminded worker is running again: its card is back in 进行中 now, not on the next refresh
  for (const n of nudge) live[n.session] = ctx.sessions.get(n.session) ?? live[n.session];
  await closeRouters(ctx, live);
  sweep(ctx);
  // Requirements finished long ago leave the board's files (_archive.ts, at most hourly): out of s too, so they leave
  // the page with this very answer
  if (archiveOld(ctx, () => load(ctx), workflow(ctx).archiveDays, reqOf)) {
    const kept = new Set(load(ctx).store.tasks.map((t) => t.id));
    s.tasks = s.tasks.filter((t) => kept.has(t.id));
  }
  const replyPolicy = needReplyPolicy(ctx, s.tasks);
  // Each row's newest line from the conversations' summaries, as viewRaw takes it: this runs whenever any worker's
  // status changes (triggers/sessions.json), and reading ~100 conversations' logs for it was most of its second or
  // more, in the way of whatever else runs meanwhile, such as starting a task (2026-12-31)
  const lastText = new Map((all as any[]).map((x) => [x.id, x.lastText as string | undefined]));
  const light = (all as any[]).some((x) => x.lastText !== undefined);
  const withText = (id: string) => (light && live[id] ? { ...live[id], lastText: lastText.get(id) } : live[id]);
  const tasks = s.tasks.map((t) => ({
    ...taskRow(ctx, t, t.session ? withText(t.session) : null, kids[t.id] ?? [], replyPolicy, s, light),
    ready: blockersDone(s, t),
  }));
  // What waits on the user, in Gerdr's inbox too (_inbox.ts): each member and step on its own, as before
  tellInbox(ctx, tasks as any);
  // Cards that moved (or came) since the last sync: a number on the panel's rail button (_badge.ts)
  tellBadge(ctx, tasks);
  // The secretary's side (_main.ts): its finished reply into the conversation, and news of what newly needs the user.
  // Here because the board's sync runs every minute with or without the page open; a failure mustn't break the board.
  // Task changes aren't sent to the secretary any more (2026-11-11, the user: the board is where they work, the secretary
  // helps; it looks at tasks when a schedule asks it to, secretary.checkStuck)
  for (const a of answered) {
    const text = `[${a.id} answer] (the user asked: ${a.asked.length > 80 ? a.asked.slice(0, 80) + "…" : a.asked})\n\n${a.text || "(it said nothing this turn)"}`;
    // Asked from one of the secretary's chats: the answer goes back there, where the user asked
    await (a.back ? ctx.sessions.send(a.back, text, { show: true, now: true } as any) : toMain(ctx, [text], "notice", undefined, false)).catch((err: any) =>
      ctx.log(`${a.id}'s answer wasn't passed to the secretary: ${err?.message ?? err}`),
    );
  }
  // The secretary's questions passing on a worker's ask the user settled in that worker's chat: taken back (_secask.ts)
  try {
    await settleRelayed(ctx, s);
  } catch (err: any) {
    ctx.log(`couldn't take back the secretary's question asked for a worker: ${err?.message ?? err}`);
  }
  for (const p of progress) {
    const text = `[${p.id} progress] (you are following "${p.title}": ${p.state})` + (p.text ? `\n\n${p.text}` : "");
    // The chat that asked may be gone since (closed): the main conversation then, rather than nowhere
    const toMainNow = () => toMain(ctx, [text], "notice", undefined, false);
    await (p.back ? ctx.sessions.send(p.back, text, { show: true, now: true } as any).catch(toMainNow) : toMainNow()).catch((err: any) =>
      ctx.log(`${p.id}'s progress wasn't passed to the secretary: ${err?.message ?? err}`),
    );
  }
  const board = teams(s, tasks);
  const id = want;
  // project: the key the chat cards carry (ctx.workspace.project), for the page to file the tasks' card states under
  if (!id) return { tasks: board.map(slim), at: Date.now(), archived: archivedCount(ctx), project: ctx.workspace.project };
  if (!board.some((t) => t.id === id)) throw new Error(L("没有 {id}", "No {id}", { id }));
  // The task, the requirement it is in, and everything in that requirement
  const root = (board.find((t) => t.id === id) as any)?.in ?? id;
  return { tasks: board.filter((t: any) => t.id === root || t.in === root || t.id === id), at: Date.now(), project: ctx.workspace.project };
}

type LiveSession = Session & { parent?: string; reportTo?: string };

function liveHelpers(t: Task, all: LiveSession[], sess: any) {
  return helpers(t, all).map((k) => ({
    id: k.id,
    title: k.title,
    status: k.status,
    waiting: k.waiting,
    waitingKind: k.waitingKind,
    user: k.status === "waiting" && (k.waitingKind !== "ask" || askLeft(k, sess)),
  }));
}

function awaitsDispatch(t: Task) {
  return t.status === "todo" && t.origin?.reply && !t.assigned;
}

function needReplyPolicy(ctx: Ctx, tasks: Task[]) {
  return tasks.some(awaitsDispatch) ? workflow(ctx) : undefined;
}

function taskRow(ctx: Ctx, t: Task, sess: any, kids: ReturnType<typeof liveHelpers>, ack?: ReturnType<typeof workflow>, store?: Store, light = false) {
  const halted = stopped(t, sess);
  const idle = sess && (sess.status === "idle" || sess.status === "error");
  return {
    ...t,
    waits: open(t).length ? open(t).map((w) => ({ ...w, wake: wakeText(w) })) : undefined,
    helpers: kids.length ? kids.map(({ user, ...k }) => ({ ...k, left: user })) : undefined,
    // The settings are read only for a task with a draft waiting: this runs for every row of the list
    cards: cardStates(t, t.outbox?.some((o) => o.state === "pending") ? footerOf(ctx, { agent: t.agent, session: t.session }) : ""),
    live: sess ? { status: sess.status, waiting: sess.waiting, waitingSince: sess.waitingSince, turnStartedAt: sess.turnStartedAt, updatedAt: sess.updatedAt, error: sess.error, title: sess.title } : null,
    column: column(t, sess),
    stopped: halted || undefined,
    stopWhy: halted ? stopWhy(t, sess, store) : undefined,
    said: idle && halted ? lastWords(String(sess.reply ?? sess.lastText ?? "")) || undefined : undefined,
    latest: t.status !== "done" && t.status !== "dropped" && t.session
      ? (light ? lastWords(String(sess?.lastText ?? "")) : newest(ctx, t.session)) || undefined
      : undefined,
    ...(awaitsDispatch(t) && ack?.ack === "dispatch"
      ? {
          canReply: true,
          replyDraft: t.replyOnStart ?? ((ack.aiReply && t.replySuggest) || ackFor(ack.ackText, lang()).split("{id}").join(t.id).split("{title}").join(t.title)),
          replyByAi: t.replyOnStart === undefined && ack.aiReply && !!t.replySuggest ? true : undefined,
        }
      : {}),
    // A 待办 from a conversation can be answered there at once, without sending it out (tasks.reply)
    ...(t.status === "todo" && t.origin?.reply ? { canMessage: true } : {}),
  };
}

/** One task as `view` gives it, by its file: for a function that made it to answer with, sparing the page a second trip. */
export const viewOf = (id: string, ctx: Ctx): Record<string, unknown[]> => view({ parts: [`${PARTS}/${id}.json`] }, ctx).parts;

function isPart(file: string) {
  return typeof file === "string" && file.startsWith(PARTS + "/") && /^[\w.-]+\.json$/.test(file.slice(PARTS.length + 1));
}

function readPart(ctx: Ctx, file: string): PartFile | null {
  if (!ctx.fs.stat(file)) return null;
  try {
    return JSON.parse(ctx.fs.read(file));
  } catch (err) {
    // An archive/unarchive can move the file between stat and read. The watcher will also see that move.
    if (!ctx.fs.stat(file)) return null;
    throw err;
  }
}

/** View for Code's sidebar. A snapshot carries all parts (or only active / only done parts); live changes ask for only the parts that moved. */
/** view, its stored texts as sentences in the caller's language (_i18n.ts). */
export function view(input: { parts?: string[]; helpers?: LiveSession[]; includeDone?: boolean; onlyDone?: boolean } | null, ctx: Ctx) {
  return sayAll(viewRaw(input, ctx));
}

function isDoneOnlyPart(p: PartFile | null) {
  const tasks = p?.tasks ?? [];
  return tasks.length > 0 && tasks.every((t) => t.status === "done" || t.status === "dropped");
}

function viewRaw(input: { parts?: string[]; helpers?: LiveSession[]; includeDone?: boolean; onlyDone?: boolean } | null, ctx: Ctx) {
  setLang(ctx);
  // A page just opened, before the first sync after the update: those tasks would be in no group. A no-op ever after
  if (!input?.parts) retireReview(ctx);
  const files = input?.parts ?? ctx.fs.list(PARTS).filter((f) => !f.dir).map((f) => f.path);
  const allParts = [...new Set(files)].filter(isPart)
    .map((f) => [f, readPart(ctx, f)] as const);
  let doneCount: number | undefined;
  let parts = allParts;
  if (!input?.parts && (input?.includeDone === false || input?.onlyDone)) {
    doneCount = 0;
    for (const [, p] of allParts) {
      for (const t of p?.tasks ?? []) {
        if (t.status === "done" && !t.team) doneCount++;
      }
    }
    parts = input?.onlyDone
      ? allParts.filter(([, p]) => isDoneOnlyPart(p))
      : allParts.filter(([, p]) => !isDoneOnlyPart(p));
  }
  const ack = needReplyPolicy(ctx, parts.flatMap(([, p]) => p?.tasks ?? []));
  const candidates = input?.parts ? input.helpers ?? [] : ctx.sessions.list() as LiveSession[];
  const summary = input?.parts ? undefined : new Map(candidates.map((s) => [s.id, s]));
  // Newer Gerdr exposes stopReason / stopError / lastText directly on sessions.list() summaries so we don't have to
  // call sessions.get() + sessions.read() for every active task (which loaded 160+ MB of .jsonl logs on every reload).
  const light = !!summary && candidates.some((s: any) => s.lastText !== undefined || s.stopReason !== undefined);
  const rows = Object.fromEntries(parts.map(([file, p]) => [file, (p?.tasks ?? []).map((t) => {
    const sess: any = t.session && t.status !== "dropped"
      ? (light || t.status === "done") && summary ? summary.get(t.session) : ctx.sessions.get(t.session)
      : null;
    const kids = t.status !== "done" && t.status !== "dropped" ? liveHelpers(t, candidates, sess) : [];
    const newName = String(sess?.title ?? "").trim();
    const previousName = t.sessionTitle?.session === t.session ? t.sessionTitle?.title : undefined;
    const shown = newName && (t.autoTitle || (previousName !== undefined && previousName !== newName)) ? { ...t, title: newName } : t;
    const row = taskRow(ctx, shown, sess, kids, ack, undefined, light);
    let activityAt = 0;
    let userActivityAt = 0;
    let answeredAt = 0;
    for (const line of p?.activity ?? []) {
      if (line.by !== t.id && (line.by || p?.id !== t.id)) continue;
      if (line.kind === "user") userActivityAt = Math.max(userActivityAt, line.at);
      if (line.at < activityAt) continue;
      activityAt = line.at;
      answeredAt = line.kind === "message" && line.by === t.id ? line.at : 0;
    }
    return { ...slim(row), activityAt, userActivityAt, answeredAt };
  })]));
  return { parts: rows, project: ctx.workspace.project, ...(doneCount !== undefined ? { doneCount } : {}) };
}

/**
 * A task as the sidebar gets it: what the cards, the 等你 lines and the search read, without the parts only a
 * task's own view needs. The old board fetched the list on every change, and it came to over 1 MB for 53 tasks
 * (2026-11-24): notes, asks' answers and the activity feed, mostly on cards long done. Kept in Gerdr's memory until
 * delivered and parsed by the page each time, it held hundreds of MB and stalled the page. A finished card's notes
 * and full brief come from tasks.get when it's opened; tasks.list { id } (an agent asking about one) stays whole.
 */
function slim<T extends Task>(t: T) {
  // activity: the page doesn't show it (teams() has already taken its newest time); notes: only a finished card's view
  const { activity, notes, ...card } = t;
  // Only replies still waiting are shown (待发送); a sent / skipped one's card asks outbox.status. The person's own
  // replies from the to-do page (tasks.reply, mine) stay: the page lists them (they were cut here, so a sent reply
  // showed nowhere, 2026-12-14)
  const pending = t.outbox?.filter((o) => o.state === "pending" || o.mine);
  const rest = { ...card, outbox: pending?.length ? pending : undefined };
  if (t.status !== "done" && t.status !== "dropped") return rest;
  return {
    ...rest,
    // The search matches the start of the brief; the whole of it is in tasks.get
    prompt: t.prompt && t.prompt.length > 300 ? t.prompt.slice(0, 300) : t.prompt,
    // Its closed asks: their titles for the search and their state, not every question's answer. An open one keeps its
    // questions: a task moved to 已完成 can still ask something (its 等你), and each question's ref (a372#1) is how the
    // 等你 menu finds the card in the chat; without them it pointed at "a372", matched no card, and the tap did nothing
    // (the person couldn't reach the question to close it, 2026-12-02)
    asks: t.asks?.map(({ questions, ...a }) => (a.status === "open" ? { ...a, questions } : a)),
  };
}

/**
 * The cards' lines alone: { ids } → { [task id]: its worker's newest paragraph }. While a worker runs the board reads
 * these every 10 s; it used to rerun the whole of tasks.list for that, the board's biggest answer, several times a
 * minute with a few workers going (2026-11-24).
 */
export function lines(input: { ids?: string[]; parts?: Record<string, string> }, ctx: Ctx) {
  setLang(ctx);
  const want = new Set(input?.ids ?? []);
  const out: Record<string, string> = {};
  let legacy: Store | undefined;
  for (const id of want) {
    const file = input.parts?.[id] ?? pathOf(id);
    const t = isPart(file) ? readPart(ctx, file)?.tasks.find((x) => x.id === id) : undefined;
    const task = t ?? (input.parts ? undefined : (legacy ??= load(ctx).store).tasks.find((x) => x.id === id));
    if (task?.session && task.status !== "done" && task.status !== "dropped") out[task.id] = newest(ctx, task.session);
  }
  return out;
}

/** One task as stored, whole (notes, the full brief, asks with their answers): a finished card's view. */
/** get, its stored texts as sentences in the caller's language (_i18n.ts). */
export function get(input: { id: string }, ctx: Ctx) {
  return sayAll(getRaw(input, ctx));
}

function getRaw(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const t = load(ctx).store.tasks.find((x) => x.id === input?.id);
  if (!t) throw new Error(L("没有 {id}", "No {id}", { id: input?.id ?? "" }));
  return t;
}

/**
 * Every task is a requirement card (DESIGN.md「需求和队友」), alone or with members: its members carry `in` (the
 * requirement's id) and the page folds them into its card; the requirement's `teamColumn` is its own, marked 等你 when
 * any of them waits on the user.
 */
function teams<T extends Task & { column: string }>(s: Store, tasks: T[]) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out = tasks.map((t) => {
    const root = reqOf(s, t);
    return root && root.id !== t.id ? { ...t, in: root.id } : t;
  });
  return out.map((t: any) => {
    if (t.in) return t;
    const mine = out.filter((x: any) => x.in === t.id);
    // Its column is its own status (the user's to change); a member waiting on the user only makes it yellow
    let col = t.column;
    if (col === "active" && mine.some((x: any) => x.column === "you")) col = "you";
    // Its last change: its own, a member's, or its feed's latest line (kept in the members' parts, not on it)
    t.updatedAt = Math.max(t.updatedAt, ...mine.map((x: any) => x.updatedAt ?? 0), ...(t.activity ?? []).map((a: any) => a.at));
    return { ...t, teamColumn: col, members: members(s, byId.get(t.id)!).map((m) => m.id) };
  });
}

/** Gerdr's note at the end of a reply on how the turn ended (lastReply in its workhost.go): not the worker's words. */
const ENDING = /^(这一轮结束：|Turn ended: |出错：|Error: )/;

/**
 * A reply's first paragraph, whitespace folded, cut to 200 characters: the card's line for a worker whose turn ended
 * (its conclusion usually leads; Gerdr's note on how the turn ended is skipped).
 */
export function firstWords(reply: string) {
  const p = reply.split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim()).find((x) => x && !ENDING.test(x)) ?? "";
  return [...p].length > 200 ? [...p].slice(0, 200).join("") + "…" : p;
}

/** The worker's last paragraph, whitespace folded, its end kept when long (the card shows two lines). */
export function lastWords(reply: string) {
  const ps = reply.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => p && !ENDING.test(p));
  const p = ps[ps.length - 1] ?? "";
  return [...p].length > 240 ? "…" + [...p].slice(-240).join("") : p;
}

/** The newest agent paragraph in a conversation (ctx.sessions.read: the turn going on too), "" when none or on a
 *  Gerdr without read. */
function newest(ctx: Ctx, id: string) {
  try {
    const said = (ctx.sessions as any).read?.(id, { last: 8 }) as { role: string; text: string }[] | null | undefined;
    const a = said?.filter((x) => x.role === "agent" && x.text.trim()).pop();
    return a ? lastWords(a.text) : "";
  } catch {
    return "";
  }
}

/** Why a worker stopped with nothing going on, for the card: the user's stop, a restart, an error, or nothing said. */
/**
 * Its last word in the feed is a message to the user, after the user last spoke: it answered and waits for them. Not
 * "stopped without a report" (no reminder); under 等你 as having answered.
 */
function repliedLast(s: Store, t: Task) {
  const feed = reqOf(s, t)?.activity ?? [];
  const mine = feed.filter((a) => a.by === t.id).pop();
  const user = Math.max(0, ...feed.filter((a) => a.kind === "user").map((a) => a.at));
  return mine?.kind === "message" && mine.at >= user;
}

function stopWhy(t: Task, sess: any, s?: Store): Text {
  if (sess?.status === "error") return sess.error ? T("superagent.stop.errorSaid", { e: String(sess.error) }) : T("superagent.stop.error");
  if (sess?.stopReason === "cancelled") {
    if (sess.stopError) return String(sess.stopError);
    const err = String(sess.reply ?? "").split(/\n\s*\n/).reverse().find((p) => /^(出错：|Error: )/.test(p.trim()));
    return err ? err.trim().replace(/^(出错：|Error: )/, "") : T("superagent.stop.youStopped");
  }
  if (sess?.stopReason && sess.stopReason !== "end_turn") return T("superagent.stop.abnormal", { r: sess.stopReason });
  // Its worker is only being started (a branch: local/blank.ts): there is no conversation to have been closed. For a
  // minute: one still without after that never got one
  if (!sess) return T(!t.session && Date.now() - t.updatedAt < 60_000 ? "superagent.stop.starting" : "superagent.stop.closed");
  // Never had a turn: a conversation the person opened themselves (local/blank.ts, a fork) starts quiet and waits for
  // their first message; it hasn't stopped anything (the row said 停下了 the moment it was opened, 2026-11-25)
  if (!sess.stopReason && !String(sess.reply ?? sess.lastText ?? "").trim() && !sess.personSaid)
    // begun: said already, and on its way here (a picture takes a phone seconds to send)
    return T(t.begun && Date.now() - t.createdAt < 60_000 ? "superagent.stop.starting" : "superagent.stop.notStarted");
  if (s && repliedLast(s, t)) return T("superagent.stop.replied");
  // ui/src/lib/tasks.ts compares this one ("停下了" / "Stopped"): keep both exact
  return T("superagent.stop.stopped");
}

/**
 * Brings the board up to date and tells Gerdr's inbox what waits on the user (list does both; _inbox.ts). On a
 * schedule (schedules/inbox.json), so a task that starts waiting on the user reaches the inbox and the phone without
 * the board being open.
 */
export async function sync(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const r = await list(input, ctx);
  return { you: r.tasks.filter((t) => t.column === "you").map((t) => t.id) };
}

/**
 * A worker that reports through the tools stopped, its task still running, with nothing to wait on: whether it reported
 * "working" on the way doesn't matter (t30). A turn the user started in its chat counts too: they say a few words, close
 * the chat and don't come back to it — what the answer left open must be on the board as well.
 */
/**
 * The states a worker may stop in (2026-11-06, the user: an agent that stops is either waiting or done — nothing in
 * between). Done is its status; while running, one of:
 * - waiting on the user: a question, a step it asked for, an approval its helper needs (a wait with user);
 * - waiting on something outside with a deadline: wait_for, which always has a time item (waits.ts);
 * - its own subagents / background commands still going: Claude Code wakes it when they finish;
 * - another board task it's blocked by: that one finishing wakes it.
 * Work handed to a session it started is none of these by itself: the session reporting back is all that would wake
 * it, and one stuck or on a computer gone offline never does — the hander waits for it with wait_for, timeout and all.
 */
function settled(t: Task) {
  return open(t).some((w) => w.user || w.kind === "time" || w.kind === "agent" || w.kind === "task");
}

/**
 * Where the board shows a task. The column is the task's status, which only the user changes (setStatus, drag,
 * 标为完成 / 通过 / 打回 / 放弃: DESIGN.md「状态只由用户改」). "you" is no column of its own: a task in 进行中 that
 * waits on the user right now (an approval in its chat, an error, a question) — the page shows it first and yellow.
 * A worker that stopped with nothing going on just says so on its card.
 */
function column(t: Task, sess: any): "you" | "active" | "done" {
  if (t.status === "done" || t.status === "dropped") return "done";
  // Asked of the user by someone: theirs to agree to. Delivered: whoever asked has it now
  if (t.assigned?.state === "ask") return "you";
  if (t.assigned?.state === "delivered") return "active";
  if (sess?.status === "waiting" || sess?.status === "error") return "you";
  // Waiting on the user right here: a question, a step or decision it asked for (its asks), a helper's approval
  if (open(t).some((w) => w.user)) return "you";
  return "active";
}

/**
 * A command its worker left running in the background (a render, a long build): when it ends the agent is woken with
 * its result, so the worker is waiting on it, not stopped (t47, 2026-11-10: "两条成片正在后台渲染" was put under
 * 等你 as stopped without a report). Once it ends and the worker still says nothing, the usual checks apply.
 */
function busyBehind(sess: any) {
  return !!sess?.tasks?.some((k: any) => k.background && k.status === "running");
}

/**
 * Its current (or last) turn is one the user started with a slash command (/compact, /clear, /model…): upkeep of
 * the conversation, not work. Gerdr sets personSaid when a person's message starts a turn (hub/send.go), and byPerson
 * says the turn is theirs.
 */
function command(sess: any) {
  const ps = sess?.personSaid as { text: string; at: number } | undefined;
  return !!sess?.byPerson && !!ps && /^\/\S/.test(ps.text.trim()) && ps.at >= (sess.turnStartedAt ?? 0);
}

/** How long after compactWorkers sends /compact its turn may start: a turn starting later is someone else's. */
const UPKEEP_START = 30_000;

/**
 * Its worker's current (or last) turn is upkeep of the conversation: a slash command the user typed (command), or
 * the /compact compactWorkers sent (t.compactAt, cleared in list() once a later turn starts). Such a turn answers
 * nothing and says nothing about the work: waits stay open, the card's line stays.
 */
function upkeep(t: Task, sess: any) {
  if (command(sess)) return true;
  if (!t.compactAt) return false;
  if (sess?.status !== "running") return true;
  const turn = sess.turnStartedAt ?? 0;
  return turn >= t.compactAt - 2000 && turn < t.compactAt + UPKEEP_START;
}

const WORKER_COMPACT = "superagent-panel/references/worker-compact.md";

/**
 * Compacts workers' conversations (schedules/worker-compact.json; 设置 → 干活 → 自动压缩 workerCompact): the worker of
 * a task not ended, idle, quiet for idleMinutes, whose context holds percent% of its window or more. Quiet that long,
 * its prompt cache is cold, so the compaction costs about what its next message would, and the next one is smaller.
 * What the summary keeps is the user's prose (流程 → worker-compact.md). { dry?: true — only say which would be }
 */
export async function compactWorkers(input: { dry?: boolean } | null, ctx: Ctx) {
  setLang(ctx);
  const { percent, idleMinutes } = workflow(ctx).workerCompact;
  if (!percent) return L("设置里关掉了 worker 自动压缩", "Worker auto-compaction is off in Settings");
  const { store } = load(ctx);
  const picked: { id: string; session: string; command: string; line: string }[] = [];
  for (const t of store.tasks) {
    if (!t.session || t.status === "done" || t.status === "dropped") continue;
    const sess = ctx.sessions.get(t.session);
    const c = sess?.context;
    if (!sess || sess.status !== "idle" || !c?.window) continue;
    if (Date.now() - sess.updatedAt < idleMinutes * 60_000) continue;
    const used = Math.round((c.tokens / c.window) * 100);
    if (used < percent) continue;
    const command = compactCommand(ctx, sess, WORKER_COMPACT);
    if (!command) continue;
    picked.push({ id: t.id, session: sess.id, command, line: L("{id}「{title}」上下文 {used}%（{tokens}/{window}）", "{id} \"{title}\" context {used}% ({tokens}/{window})", { id: t.id, title: t.title, used, tokens: c.tokens, window: c.window }) });
  }
  if (!picked.length) return L("没有要压缩的 worker（上下文 ≥ {percent}%、闲了 {idle} 分钟以上）", "No worker to compact (context ≥ {percent}%, idle {idle} min or more)", { percent, idle: idleMinutes });
  if (input?.dry) return picked.map((p) => p.line);
  const results: string[] = [];
  for (const p of picked) {
    // Marked first: the turn starts as soon as it's sent, and list() runs on that event
    update(ctx, (s) => {
      const t = s.tasks.find((x) => x.id === p.id);
      if (t) t.compactAt = Date.now();
      return s;
    });
    try {
      await ctx.sessions.send(p.session, p.command);
      results.push(p.line + L("：已发起压缩", ": compaction started"));
    } catch (e: any) {
      results.push(p.line + L("：发起压缩失败，", ": couldn't start compaction, ") + (e?.message ?? e));
    }
  }
  return results.join("\n");
}

/** Its worker isn't running and the task waits on nothing. */
function stopped(t: Task, sess: any) {
  if (t.status !== "running") return false;
  if (sess && (sess.status === "running" || sess.status === "starting")) return false;
  if (busyBehind(sess)) return false;
  return !open(t).length;
}

/** A helper's question its worker didn't take: it has stopped since the question came, or two minutes went by. */
function askLeft(k: any, sess: any) {
  const since = k.waitingSince ?? 0;
  const workerBusy = sess && (sess.status === "running" || sess.status === "starting");
  if (workerBusy) return false;
  return (sess?.updatedAt ?? 0) > since + 2000 || Date.now() - since > 120_000;
}

/**
 * Sessions a task's workers handed work to that are still going (running, starting, or waiting for the user): the
 * ones reporting back to a worker, started by one, or carrying the task's tag — here or on another computer.
 */
/**
 * Another task's worker: a task a worker started with new_task gets that worker's session as its Gerdr `parent` (the
 * default when a tool call starts a session, kept so who-started-whom stays traceable), but it is a task of its own —
 * its own row and status, not a helper: not waited on, not listed under the starter, not closed with it (t589 → t598,
 * 2026-12-07: the starter was told to wait_for it, and closing t589 would have closed t598).
 */
const otherTask = (t: Task, x: { tags?: Record<string, string> }) => !!x.tags?.task && x.tags.task !== t.id;

function helpers(t: Task, all: (Session & { parent?: string; reportTo?: string })[]) {
  const mine = new Set([t.session, ...(t.sessions ?? [])].filter(Boolean) as string[]);
  return all.filter(
    (x) =>
      !mine.has(x.id) &&
      !otherTask(t, x) &&
      (x.status === "running" || x.status === "starting" || x.status === "waiting") &&
      ((x.reportTo && mine.has(x.reportTo)) || (x.parent && mine.has(x.parent)) || x.tags?.task === t.id),
  );
}

/**
 * Every session handed work under a task's workers, down to helpers of helpers (reportTo / parent, here or on another
 * computer): closed with the task, the way a subagent ends with its agent (gerdr session new --report-to self).
 */
function helperSessions(ctx: Ctx, t: Task): string[] {
  const all = ctx.sessions.list() as (Session & { parent?: string; reportTo?: string })[];
  const mine = new Set([t.session, ...(t.sessions ?? [])].filter(Boolean) as string[]);
  const out: string[] = [];
  for (let depth = 0, grew = true; grew && depth < 4; depth++) {
    grew = false;
    for (const x of all)
      if (!mine.has(x.id) && !otherTask(t, x) && ((x.reportTo && mine.has(x.reportTo)) || (x.parent && mine.has(x.parent)))) {
        mine.add(x.id);
        out.push(x.id);
        grew = true;
      }
  }
  return out;
}

function firstLine(text?: string) {
  const line = (text ?? "").trim().split("\n")[0].trim();
  return [...line].length > 40 ? [...line].slice(0, 40).join("") + "…" : line;
}

/**
 * A new task, for an agent: { title?, prompt, repo?, agent?, model?, effort?, blockedBy?, start? }. Without start it
 * waits in 待办 (the user's own to-do too: there are no tasks for people, 2026-11-19 — what a worker needs from the
 * user is an ask on its task, board.ts ask_human).
 */
export async function add(input: Partial<Task> & { title?: string; start?: boolean }, ctx: Ctx) {
  setLang(ctx);
  // No title given (the board only asks what to do): the first line of the prompt / steps, cut short.
  if ((input as any)?.owner === "human") throw new Error(L("没有人工任务了：要自己记一件事，就建一个任务不派出去（不加 start），它留在待办", "There are no tasks for people: to note something yourself, add a task without sending it out (no start); it stays in To do"));
  const title = (input?.title || firstLine(input?.prompt) || (input?.attachments?.length ? L("看附件：", "See the attachment: ") + input.attachments[0].name : "")).trim();
  if (!title) throw new Error(L("任务要写清楚做什么", "Say what the task is"));
  const { start: go, ...rest } = input;
  // @-mentions in the text (the board's input box, the panel's agent writing "@design …"): who the router hands it to.
  // One mention and no agent given is simply the agent.
  if (!rest.mentions && rest.prompt?.includes("@")) {
    const m = mentionsIn(rest.prompt, await allAgents(ctx));
    if (m.length) rest.mentions = m;
  }
  if (rest.mentions?.length === 1 && !rest.agent) rest.agent = rest.mentions[0];
  const auto = !input?.title ? { autoTitle: true } : {};
  const t = update(ctx, (s) => newTask(s, { ...rest, ...auto, title, id: undefined } as any));
  if (go) {
    // Blocked by something still going: started by the board once it's done (startUnblocked), not now
    if (!blockersDone(load(ctx).store, t)) return edit({ id: t.id, startWhenFree: true }, ctx);
    return start({ id: t.id }, ctx);
  }
  return t;
}

/**
 * Tasks added to start once what they're blocked by is done (startWhenFree): started now that it is, with what those
 * came to in the prompt (their summaries and links), so a split's later part picks up from the earlier one.
 */
async function startUnblocked(ctx: Ctx) {
  const { store } = load(ctx);
  for (const t of store.tasks) {
    if (!t.startWhenFree || t.status !== "todo" || t.session || !blockersDone(store, t)) continue;
    const before = (t.blockedBy ?? [])
      .map((id) => store.tasks.find((x) => x.id === id))
      .filter((x): x is Task => !!x)
      .map((x) => [`- ${x.id} "${x.title}" ${x.status === "dropped" ? "dropped" : "done"}${x.summary ? `: ${x.summary}` : ""}`, ...(x.links ?? []).map((l) => `  - ${l.label ?? "link"}: ${l.url}`), x.session ? `  - its conversation: gerdr session read ${x.session}` : ""].filter(Boolean).join("\n"));
    edit({ id: t.id, startWhenFree: undefined }, ctx);
    const prompt = before.length ? `${t.prompt ?? t.title}\n\n## The tasks you waited for\n${before.join("\n")}` : undefined;
    await start({ id: t.id, prompt }, ctx).catch((e: any) => {
      ctx.log(`what ${t.id} waited for is done, but it wasn't sent out: ${e?.message ?? e}`);
      update(ctx, (s) => note(find(s, t.id), T("superagent.note.autoStartFailed", { e: String(e?.message ?? e) })));
    });
  }
}

/**
 * The task's artifacts folder (Gerdr's docs/dev/ARTIFACTS.md): where its work leaves what isn't committed — drafts,
 * images, videos, reports, copy to publish — and its records (a PR, a folder made elsewhere, a short text), under
 * ~/Gerdr/<project>/tasks/<title>/ where the user finds it in Finder. Created the first time something goes in; the
 * worker gets it as its artifactsDir, the drawer shows it (文件). null on a Gerdr without ctx.artifacts. { id }
 */
export function folder(input: { id: string }, ctx: Ctx): { path: string; exists: boolean } | null {
  const a = (ctx as any).artifacts;
  if (!a) return null;
  return folderOf(find(load(ctx).store, input.id), ctx);
}

/** folder, for a caller that has the task: finding it reads every task. */
function folderOf(t: Task, ctx: Ctx): { path: string; exists: boolean } | null {
  const a = (ctx as any).artifacts;
  if (!a) return null;
  // A conversation the person opened (local/blank.ts) is BLANK_TITLE until its first message names it: its folder waits
  // under a hidden name meanwhile and takes the title when it comes (edit → rename), never a visible 新任务_3.
  // 新会话 is what such tasks were called before 2026-11-27
  const untitled = !!(t as any).blank && !!t.autoTitle && (t.title === BLANK_TITLE || t.title === "New task" || t.title === "新会话");
  return a.folder({ key: t.id, name: t.title || t.id, under: "tasks", untitled });
}

/** Changes fields of a task: { id, ...fields }. */
export function edit(input: Partial<Task> & { id: string }, ctx: Ctx) {
  setLang(ctx);
  // Renamed: its folder follows (when it has one and the new name is free), as the user's Annulo content folders do
  if (input.title && (ctx as any).artifacts) {
    const before = find(load(ctx).store, input.id).title;
    if (before !== input.title) {
      try {
        (ctx as any).artifacts.rename(input.id, input.title);
      } catch (err: any) {
        ctx.log(`renaming the task folder failed: ${err?.message ?? err}`);
      }
    }
  }
  const flips: { k: "letgo" | "paused"; on: boolean | undefined }[] = [];
  let held: NonNullable<Task["held"]> = [];
  const out = update(ctx, (s) => {
    const t = find(s, input.id);
    const { id, createdAt, ...rest } = input as any;
    // Named by someone (the user in the drawer, an agent): no longer follows its conversation's auto title
    if (rest.title && !("autoTitle" in rest)) rest.autoTitle = undefined;
    // Marked done here (a board task that was only an instruction, carried out): when, as every other way to done does
    if ((rest.status === "done" || rest.status === "dropped") && !t.doneAt) rest.doneAt = Date.now();
    // Its two settings, independent (paused is what comes in, let go what goes out: both may hold). paused: only true is
    // kept. letgo: true let go, false ask everything (held back from the policies too), null back to following them
    flips.length = 0; // update may run this again on a write race
    for (const k of ["letgo", "paused"] as const)
      if (k in rest) {
        const v = rest[k];
        const on = v === true || v === "true";
        rest[k] = on ? true : k === "letgo" && v !== null ? false : undefined;
        if (rest[k] !== (k === "paused" ? t.paused || undefined : t.letgo)) flips.push({ k, on: rest[k] });
      }
    // Switched by hand: the secretary's reason for holding it back no longer says why
    if ("letgo" in rest && !("holdReason" in rest)) rest.holdReason = undefined;
    const wasPaused = !!t.paused;
    Object.assign(t, rest, { updatedAt: Date.now() });
    held = [];
    // Resumed: what came meanwhile goes to the worker now
    if (wasPaused && !t.paused && t.held?.length) {
      held = t.held;
      t.held = undefined;
    }
    return t;
  });
  if (out.session) {
    if (held.length) {
      const files = held.flatMap((h) => h.files ?? []);
      const text =
        `[Task panel] The user resumed this task. While it was paused, ${held.length} message(s) came from outside and were held for you; each was already recorded as handled. Handle them now, in order:\n\n` +
        held.map((h, i) => `--- ${i + 1}. ${new Date(h.at).toLocaleString()} ---\n${h.text}`).join("\n\n") +
        (letgoOf(ctx, out) ? `\n\nThe task is let go: see my_task's letgo.` : "");
      // Not awaited: edit stays synchronous for its many callers; a failure is only logged
      void ctx.sessions.send(out.session, text, { ...(files.length ? { attachments: files } : {}), ...foldOpts(L("你恢复了接收消息，暂停期间攒下的 {n} 条给了它", "You resumed its message receiving: the {n} held while paused went to it", { n: held.length })) } as any).catch((e: any) => ctx.log(`resuming ${out.id}: ${e?.message ?? e}`));
    }
    for (const f of flips) {
      if (f.k === "paused" && !f.on && held.length) continue;
      const i = f.on ? 1 : f.k === "letgo" && f.on === undefined ? 2 : 0;
      // Back to following: a let-go group it is in comes before the policies
      const group = i === 2 ? letgoGroup(ctx, out) : undefined;
      noticeAgent(ctx, out.session, `mode:${f.k}`, group !== undefined ? inGroupNote(group) : MODE_NOTE[f.k][i], group !== undefined ? L("你让它跟随分组「{g}」（放行）", "You set it to follow its group \"{g}\" (let go)", { g: group }) : MODE_FOLD[f.k][i]());
    }
  }
  return out;
}

// Told to the worker when a setting changes (with its next message: a turn running isn't cut into): [off, on, and for
// let go: following the policies again]
const MODE_NOTE: Record<"letgo" | "paused", string[]> = {
  letgo: [
    "[Task panel] The user set this task to ask them everything: ask them about decisions, and every message you write goes to them as a card to send.",
    "[Task panel] The user let this task go: carry it through without waiting for them to look. Decisions you'd ask them about (ask_human with options) you make yourself, recorded for them; your messages are sent directly. See my_task's letgo.",
    "[Task panel] The user set this task back to following their policies: go by my_task's letgo (none: ask as usual).",
  ],
  paused: [
    "[Task panel] The user resumed this task: messages from outside and your waits reach you again.",
    "[Task panel] The user paused this task: nothing from outside reaches you until they resume it (follow-ups in its conversations, your waits coming due); those are held and come to you then. Finish or stop what you are on; don't start waiting on new things.",
  ],
};
const MODE_FOLD: Record<"letgo" | "paused", (() => string)[]> = {
  letgo: [() => L("你让它什么都问你", "You set it to ask you everything"), () => L("你放行了这个任务", "You let this task go"), () => L("你让它跟随策略", "You set it to follow the policy")],
  // Named by what stopped: 「你恢复了它」 left the person asking what was resumed (2026-12-19)
  paused: [() => L("你恢复了接收消息", "You resumed its message receiving"), () => L("你暂停了接收消息", "You paused its message receiving")],
};

/**
 * Hands an agent task to a new worker session: in its repository, told the task and the reply protocol, reporting to
 * the panel's agent. { id, prompt?, repo?, agent?, model?, effort?, mode? } No worktree of the panel's own: a worker
 * opens one itself (EnterWorktree / enter_worktree) when the user's memory or its prompt says so. The panel made one
 * (<repo>.worktrees/<id>) until 2026-12-04, and a worker told to open its own nested a second inside it.
 * Agent / model / effort not given: the task's, else the user's worker defaults (设置), else Gerdr's.
 */
/** The user's note (备注) on a card from outside, after its prompt (the message as it came) in what a worker is sent. */
export function remarkOf(t: Task) {
  return t.remark?.trim() ? `\n\n${L("## 我的备注", "## My note")}\n${t.remark.trim()}` : "";
}

export async function start(
  input: { id: string; agentPlugins?: string; prompt?: string; repo?: string; agent?: string; model?: string; effort?: string; mode?: string; reply?: string; /** A conversation its worker carries on (local/import.ts): its chat comes along, and nothing is sent to it now */ continueFrom?: string; /** With continueFrom: a fork the person asked for (local/blank.ts): the same engine copies the agent's session, and the original may still be running */ fork?: boolean; forkText?: boolean; /** With fork: forked from a reply, the fork ends right before this user message (the one after that reply) */ forkBefore?: string; /** Nothing sent: the person types the first message themselves (local/blank.ts) */ quiet?: boolean },
  ctx: Ctx,
) {
  setLang(ctx);
  // reply: the card's 回复对方 box, kept on the task until it's out (it may go to the secretary for a repository first);
  // it takes the place of the 回复对方 words
  if (typeof input.reply === "string")
    update(ctx, (s) => {
      const x = find(s, input.id);
      Object.assign(x, { replyOnStart: input.reply!.trim(), ackOnStart: undefined });
    });
  const { store } = load(ctx);
  const t = find(store, input.id);
  const prompt = (input.prompt ?? t.prompt ?? "").trim();
  let repo = (input.repo ?? t.repo ?? "").trim();
  if (!prompt && !t.attachments?.length) throw new Error(L("{id} 还没写要 agent 做什么（prompt）", "{id} doesn't say what the agent should do yet (prompt)", { id: t.id }));
  if (!repo) {
    // The user doesn't pick repositories: the panel's agent knows the projects and decides. A second start without a repo
    // (the panel's agent itself forgetting it) is an error instead of another round trip.
    if (t.routing) throw new Error(`${t.id} needs a repo (the repository's absolute path): tasks.start {"id":"${t.id}","repo":"…"}`);
    return route(t.id, prompt, ctx);
  }
  await makeGeneral(ctx, repo);
  const st = ctx.dirs.stat(repo);
  if (!st?.dir) throw new Error(L("仓库目录不存在：", "No such repository folder: ") + repo);
  repo = st.path;
  const who = workerOf(ctx, t, input, repo, input.agent || t.agent || workflow(ctx).worker.agent ? undefined : await defaultAgent(ctx));
  // Its rules and the user's memory go to its system prompt (a file Gerdr re-reads when the agent starts again), not
  // its first message: that one is the user's own words, shown whole in the chat they read (2026-11-12, the user: "我肯定
  // 是想要看到我发的消息的，下半段才是我不关心的"). Started empty, so we know whether this Gerdr took the file.
  const sys = writeWorkerSystem(ctx, t.id, repo);
  const sess = await ctx.sessions.start({
    cwd: repo,
    ...who,
    ...(t.blank && input.quiet && !input.continueFrom ? { prepareInBackground: true } : {}),
    // Fixed to the task's name, unless the task waits for Gerdr's auto title (autoTitle)
    ...(t.autoTitle ? {} : { title: t.title }),
    systemFile: `${ctx.workspace.dir}/${sys}`,
    // What it makes that isn't committed goes in the task's folder (Gerdr names it in the worker's prompt and lets its
    // sandbox write there)
    artifactsDir: folderOf(t, ctx)?.path,
    tags: { task: t.id, ...(input.agentPlugins ? { agentPlugins: input.agentPlugins } : {}) },
    ...(input.continueFrom ? { continueFrom: input.continueFrom, ...(input.fork ? { fork: true, forkText: !!input.forkText, ...(input.forkBefore ? { forkBefore: input.forkBefore } : {}) } : {}) } : {}),
    // Followed on the board (its drawer shows the chat), not in Code: no tab of it appears there
    workspace: "none",
    // No reportTo: the user follows the board, not the panel's agent, and the worker updates the board itself (panel
    // tools). A report would only have the panel's agent repeat the worker's reply to nobody, a turn each time.
  } as any);
  // Carried on from a conversation the person had (import): it has said nothing new yet, and they speak next
  if (!input.continueFrom && !input.quiet)
    await ctx.sessions.send(sess.id, (prompt || L("看附件，照里面的做。", "See the attachments and do what they say.")) + remarkOf(t), {
      attachments: (t.attachments ?? []).map((a) => a.path),
      show: true,
    } as any);
  const out = update(ctx, (s) => {
    const x = find(s, t.id);
    Object.assign(x, { status: "running", routing: undefined, prompt, repo, session: sess.id, sessions: [...(x.sessions ?? []), sess.id], updatedAt: Date.now() });
    if (input.agent) x.agent = input.agent;
    if (input.model) x.model = input.model;
    if (input.effort) x.effort = input.effort;
    if (input.mode) x.mode = input.mode;
    return x;
  });
  // Work someone asked of the user (assign.ts): whoever asked hears which conversation does it, for following it there
  // when the user shared it (share) and for their words to it
  if (out.assigned && out.origin?.reply) {
    try {
      (ctx as any).events.reply(out.origin, "", { step: "session", panel: ctx.workspace.project, session: sess.id, ...(out.assigned.share !== undefined ? { share: out.assigned.share } : {}) });
    } catch (err: any) {
      ctx.log(`telling ${out.origin.source} the conversation id failed: ${err?.message ?? err}`);
    }
  }
  // What the user wrote in the card's 回复对方 box goes now that it's out (empty: nothing)
  if (typeof out.replyOnStart === "string") {
    if (out.replyOnStart && out.origin?.reply)
      try {
        sayTo(ctx, { ...out.origin, at: 0 }, out.replyOnStart, 0, { agent: out.agent, session: out.session });
      } catch (err: any) {
        ctx.log(`replying on ${out.origin.source}/${out.origin.kind} failed: ${err?.message ?? err}`);
      }
    return update(ctx, (s) => {
      const x = find(s, out.id);
      if (x.replyOnStart) note(x, T("superagent.note.repliedOnStart", { text: x.replyOnStart }));
      x.replyOnStart = undefined;
      return x;
    });
  }
  // Its message's sender hears back now that it's out (设置: 回复对方 → 派出去时)
  if (out.ackOnStart) {
    ackOrigin(ctx, out);
    return edit({ id: out.id, ackOnStart: undefined }, ctx);
  }
  return out;
}

/**
 * The person answers whoever a 待办 came from, there and then, without sending it out: { id, text }. Seen and no task
 * needed, but a word owed (the person, 2026-12-14). Kept in the task's outbox as sent, the page lists it; the reply on
 * assigning is then off (replyOnStart ""), so sending it out later doesn't say 收到 after the real answer.
 */
export function reply(input: { id: string; text: string }, ctx: Ctx) {
  setLang(ctx);
  const text = String(input?.text ?? "").trim();
  if (!text) throw new Error(L("内容是空的", "It's empty"));
  const t = find(load(ctx).store, input.id);
  if (!t.origin?.reply) throw new Error(L("{id} 不是从能回复的对话来的", "{id} didn't come from a conversation that can be answered", { id: t.id }));
  const ev = (ctx as any).events;
  if (!ev?.reply) throw new Error(L("这个 Gerdr 还没有事件功能：升级 Gerdr 后再用", "This Gerdr has no events yet: update Gerdr first"));
  // Waits until it's in the chat, as the 发送 button of a draft does (outbox.ts): a failure is the button's error
  const r = ev.reply({ ...t.origin, at: 0 }, text, {}, { wait: SEND_WAIT });
  const d = toDelivery(r?.receipt, r?.event?.id);
  if (d.state === "failed") throw new Error(L("没发出去：{why}", "Didn't go out: {why}", { why: d.error || L("没说原因", "no reason given") }));
  const where = t.origin.who || t.origin.title?.split(/[:：]/)[0].slice(0, 40) || t.origin.source;
  return update(ctx, (s) => {
    const x = find(s, t.id);
    const n = (x.outbox ?? []).reduce((m, o) => Math.max(m, Number(o.id.slice(1)) || 0), 0) + 1;
    const now = Date.now();
    const unconfirmed = (d.state === "timeout" || d.state === "pending") && d.event ? d.event : undefined;
    x.outbox = [...(x.outbox ?? []), { id: `o${n}`, text, to: x.origin as any, where, at: now, state: "sent", doneAt: now, mine: true, ...(d.link ? { link: d.link } : {}), ...(unconfirmed ? { unconfirmed } : {}) }];
    x.replyOnStart = "";
    x.ackOnStart = undefined;
    note(x, T("superagent.note.repliedNow", { where, text }));
    x.updatedAt = now;
    return x;
  });
}

/** Tells the person whose message a task came from that it's taken, in the words of 设置 → 回复对方. */
export function ackOrigin(ctx: Ctx, t: Task) {
  setLang(ctx);
  const ackText = ackFor(workflow(ctx).ackText, lang());
  if (!t.origin?.reply || !ackText) return; // the reply text emptied: nothing to send
  const text = ackText.split("{id}").join(t.id).split("{title}").join(t.title);
  try {
    sayTo(ctx, { ...t.origin, at: 0 }, text, 0, { agent: t.agent, session: t.session });
  } catch (err: any) {
    ctx.log(`replying on ${t.origin.source}/${t.origin.kind} failed: ${err?.message ?? err}`);
  }
}

/** Hand the same task and its conversation to another agent, keeping its place on the board. */
export async function switchAgent(input: { id: string; session: string; agent: string }, ctx: Ctx) {
  setLang(ctx);
  const t = find(load(ctx).store, input.id);
  if (!t.session || t.session !== input.session || t.status === "dropped") throw new Error(L("任务会话已变更，请重新打开菜单", "The task's conversation changed: open the menu again"));
  const from = ctx.sessions.get(t.session);
  if (!from) throw new Error(L("找不到原任务会话", "The task's conversation isn't there"));
  if (!input.agent || input.agent === from.agent) throw new Error(L("请选择另一个 agent", "Pick another agent"));
  if (from.status === "running" || from.status === "waiting") throw new Error(L("请先结束当前轮次，再更换 agent", "End the current turn before switching agents"));

  const sess = await ctx.sessions.start({
    cwd: from.cwd,
    agent: input.agent,
    ...(t.autoTitle ? {} : { title: t.title }),
    systemFile: `${ctx.workspace.dir}/${writeWorkerSystem(ctx, t.id, t.repo || from.cwd)}`,
    artifactsDir: folder({ id: t.id }, ctx)?.path,
    tags: { task: t.id },
    continueFrom: from.id,
    workspace: "none",
  });

  try {
    return update(ctx, (s) => {
      const current = find(s, t.id);
      if (current.session !== from.id || current.status === "dropped") throw new Error(L("任务会话已变更，请重新打开菜单", "The task's conversation changed: open the menu again"));
      current.session = sess.id;
      current.sessions = [...new Set([...(current.sessions ?? []), from.id, sess.id])];
      current.agent = input.agent;
      delete current.model;
      delete current.effort;
      current.updatedAt = Date.now();
      return current;
    });
  } catch (error) {
    await ctx.sessions.close(sess.id).catch(() => {});
    throw error;
  }
}

/**
 * Closes the conversations a task was switched away from (switchAgent), on every device: { id }. Its own step, called
 * by the page once the new conversation has taken the old one's pane: closing takes the pane away, and done inside
 * switchAgent it would be gone before the page could put the new one there. Without it only the device that switched
 * let the old one go, and only when it found its pane: the old agent's tab stayed under the same title, open to be
 * typed into, a second worker on the task (t706, 2026-12-22). The conversations are kept, 链路 still opens them.
 */
export async function closeReplaced(input: { id: string }, ctx: Ctx) {
  const t = find(load(ctx).store, input.id);
  const closed: string[] = [];
  for (const id of t.sessions ?? []) {
    if (id === t.session) continue;
    const s = ctx.sessions.get(id);
    // Someone went on in it after all: not cut off
    if (!s || (s.status !== "idle" && s.status !== "error")) continue;
    await ctx.sessions.close(id).then(() => closed.push(id), (e: any) => ctx.log(`closing ${id}, replaced on ${t.id}: ${e?.message ?? e}`));
  }
  return { closed };
}

/**
 * Which agent / model / effort a worker runs on. The defaults (设置 → worker) go with their agent: a model named there is
 * that agent's (a claude model means nothing to codex), so a task on another agent only gets a model it names itself.
 */
function workerOf(ctx: Ctx, t: Task, input: { agent?: string; model?: string; effort?: string; mode?: string }, repo?: string, defAgent?: string) {
  const w = workflow(ctx).worker;
  const agent = input.agent || t.agent || w.agent;
  const same = agent === w.agent;
  // Chosen on the card (the drawer's mode menu, components/WhoBar.tsx): the user's own pick, as one given to start
  const chosen = input.mode || t.mode;
  // Let it go: the policy in effect may give workers in its repositories their own permission mode. Only at the start:
  // a session's mode isn't changed under it, so one started before keeps its own
  // Held back from the policies (letgo false): settings' mode, as with no policy
  if (!chosen && t.letgo !== false) {
    // No agent named: Gerdr's default agent (defAgent, looked up by start). A role falls back to its engine's entry
    const id = agent || defAgent || "claude";
    const info = ctx.sessions.agents().find((a) => a.id === id);
    const m = modeFor(ctx, id, info?.base, repo ?? t.repo);
    if (m)
      return {
        agent: agent || undefined,
        model: input.model || t.model || (same ? w.model : "") || undefined,
        effort: input.effort || t.effort || (same ? w.effort : "") || undefined,
        mode: m,
      };
  }
  return {
    agent: agent || undefined,
    model: input.model || t.model || (same ? w.model : "") || undefined,
    effort: input.effort || t.effort || (same ? w.effort : "") || undefined,
    // Modes are an agent's own words (claude's acceptEdits means nothing to codex): the setting only goes with its agent
    mode: chosen || (same ? w.mode : "") || undefined,
  };
}

async function tell(ctx: Ctx, t: Task, text: string) {
  if (!t.session) throw new Error(L("{id} 没有在跑的 agent 会话：先派出去（start）", "{id} has no agent conversation running: send it out first (start)", { id: t.id }));
  // A plain send: a busy worker reads it when its current step ends, not cut into (DESIGN.md「消息按普通方式发送」).
  // The user's words passed on: shown whole in the worker's chat (code's messages fold by default). What the user
  // ignored since it last heard goes first
  const lead = update(ctx, (s) => ignoredLead(find(s, t.id)));
  await ctx.sessions.send(t.session, lead ? `${lead}\n\n${text}` : text, { show: true } as any);
}

/** The user accepts the result: done, and the worker is parked (its context kept, a later send wakes it). */
export async function accept(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  let closing: string[] = [];
  const t = update(ctx, (s) => {
    const t = find(s, input.id);
    Object.assign(t, { status: "done", doneAt: Date.now(), updatedAt: Date.now() });
    // The requirement accepted: every member's part with it. A member marked done alone: only that part.
    closing = members(s, t).filter((m) => m.id !== t.id && m.team === t.id && m.status !== "done" && m.status !== "dropped").map((m) => {
      note(m, T("superagent.note.reqDone"));
      Object.assign(m, { status: "done", doneAt: Date.now(), updatedAt: Date.now() });
      return m.session;
    }).filter((x): x is string => !!x);
    activity(s, t, { kind: "user", by: t.id, text: t.team ? T("superagent.act.partDone") : T("superagent.act.markedDone") });
    return t;
  });
  // Helpers its worker started go with it
  for (const id of [t.session, ...closing, ...helperSessions(ctx, t)]) if (id && (ctx.sessions as any).close) await (ctx.sessions as any).close(id).catch(() => {});
  return t;
}


/**
 * The user moves an agent task to a column (a drag on the board, 移到… in its menu): { id, status: todo | running |
 * done }. The only way a task changes column besides the user's other buttons (派出去 / 通过 / 打回 / 放弃):
 * neither its worker nor its conversation's state moves it (DESIGN.md「状态只由用户改」). Into 进行中 from 待办 is
 * 派出去; to 已完成 is 标为完成; back to 待办 only before it was sent out. The worker isn't told: the user says what
 * they want in its chat.
 */
export async function setStatus(input: { id: string; status: string }, ctx: Ctx) {
  setLang(ctx);
  const t = find(load(ctx).store, input.id);
  const to = input.status;
  if (to === t.status) return t;
  if (to === "done") return accept({ id: t.id }, ctx);
  if (t.status === "dropped") throw new Error(L("{id} 已经放弃了：先恢复它", "{id} was dropped: restore it first", { id: t.id }));
  if (to === "running" && t.status === "todo" && !t.session) return start({ id: t.id }, ctx);
  if (to === "todo") {
    if (t.session) throw new Error(L("{id} 已经派出去了，回不到待办", "{id} was sent out already: it can't go back to To do", { id: t.id }));
    return t;
  }
  if (to !== "running") throw new Error(L("没有这个状态：{s}（todo / running / done）", "No such status: {s} (todo / running / done)", { s: to }));
  if (!t.session) throw new Error(L("{id} 还没派出去：先派出去", "{id} isn't sent out yet: send it out first", { id: t.id }));
  return update(ctx, (s) => {
    const x = find(s, t.id);
    Object.assign(x, { status: to, doneAt: undefined, updatedAt: Date.now() });
    activity(s, x, { kind: "user", by: x.id, text: T("superagent.act.moved", { l: T("superagent.col.running") }) });
    return x;
  });
}

/** Sends it back with what's wrong. { id, feedback } */
export async function reject(input: { id: string; feedback: string }, ctx: Ctx) {
  setLang(ctx);
  if (!input.feedback?.trim()) throw new Error(L("写一句哪里不对", "Say in a sentence what's wrong"));
  const t = update(ctx, (s) => {
    const t = find(s, input.id);
    note(t, T("superagent.note.sentBack", { text: input.feedback.trim() }));
    activity(s, t, { kind: "user", by: t.id, text: T("superagent.act.sentBack", { text: input.feedback.trim() }) });
    Object.assign(t, { status: "running", updatedAt: Date.now() });
    return t;
  });
  // Folded to what the user said (like an answer, deliver): shown whole, the panel's wrapping read as typed by the user
  await wake(ctx, t.id, { how: T("superagent.act.sentBack", { text: input.feedback.trim() }), text: `Didn't pass review: ${input.feedback.trim()}\nOnce fixed, say in your reply what you changed.` });
  return t;
}

/**
 * The user did what a worker asked (an ask: a step, a decision, a value): { id, value? }. Its worker is told and
 * woken, with what was handed back; a secret is named, never sent.
 */
export async function complete(input: { id: string; value?: string }, ctx: Ctx) {
  setLang(ctx);
  const { t, h } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, input.id);
    // Answered already (the chat card and the board both can, and a reloaded card no longer knows): never tell the
    // worker twice
    if (h.status === "done") throw new Error((h.handBack.kind === "choice" ? L("已经决定了", "Decided already") : L("已经做完了", "Done already")) + (h.handedBack ? L("：", ": ") + h.handedBack : ""));
    if (h.status === "dropped") throw new Error(L("「{t}」已经不需要了", "\"{t}\" isn't needed any more", { t: h.title }));
    if (h.handBack.kind === "questions") throw new Error(L("「{t}」是几个问题：一个一个答（tasks.answerQuestion）", "\"{t}\" is several questions: answer them one by one (tasks.answerQuestion)", { t: h.title }));
    // Only the card completes these, after Gerdr kept them: done from elsewhere, the worker would look for secrets that aren't there
    if (h.handBack.kind === "secrets" && !input.value?.trim()) throw new Error(L("在对话里的卡片上填", "Fill them in on the card in the chat"));
    if ((h.handBack.kind === "value" || h.handBack.kind === "choice") && !input.value?.trim()) throw new Error(h.handBack.kind === "choice" ? L("选一个，或者写下你的决定", "Pick one, or write your decision") : L("要交回：", "To hand back: ") + (h.handBack.label || L("一个值", "a value")));
    Object.assign(h, { status: "done", handedBack: input.value?.trim() || undefined, doneAt: Date.now(), updatedAt: Date.now() });
    activity(s, t, { kind: "user", by: t.id, of: h.id, text: h.handBack.kind === "secret" || !h.handedBack ? T(h.handBack.kind === "choice" ? "superagent.act.answeredT" : "superagent.act.didT", { t: h.title }) : T(h.handBack.kind === "choice" ? "superagent.act.answeredTV" : "superagent.act.didTV", { t: h.title, v: h.handedBack }) });
    return { t, h };
  });
  let back = "";
  if (h.handBack.kind === "value") back = `\nThe ${h.handBack.label || "value"} handed back: ${h.handedBack}`;
  if (h.handBack.kind === "secret") back = `\nThe secret is stored as the panel secret "${h.handBack.name}" (only the panel's local functions can read it; you can't see the value).`;
  const held = h.handBack.secrets?.fields.every((f) => f.held);
  if (h.handBack.kind === "secrets" && held) back = `\nThe user agreed: ${h.handBack.secrets!.fields.map((f) => f.name).join(", ")} may now also go to ${h.handBack.secrets!.for.join(", ")}, besides where they could before.`;
  else if (h.handBack.kind === "secrets") back = `\n${h.handedBack}\nThey are kept under the names you gave (${h.handBack.secrets?.fields.map((f) => `${f.name}: ${f.label}`).join("; ")}); you can't see the values. Use them by name: gerdr secret run, or {{secret:name}} in gerdr browser fill (gerdr secret list shows what is there).`;
  const text =
    h.handBack.kind === "choice"
      ? `You asked "${h.title}" (${h.id}); the user's decision: ${h.handedBack}\nCarry on with that.`
      : `The user did "${h.title}" (${h.id}), which you asked of them.${back}\nFirst verify it the way you said${h.verify ? ` (${h.verify})` : ""}, then carry on; if it doesn't check out, ask again with ask_human and say what's wrong.`;
  // Its wait on h ended in the write above (_waits.ts sync); this only tells the worker, the one way every wake goes
  const woke = t.session && t.status !== "dropped";
  if (woke) await wake(ctx, t.id, { how: h.handBack.kind === "choice" ? T("superagent.wait.end.answeredV", { v: h.handedBack ?? "" }) : T("superagent.act.didT", { t: h.title }), text });
  return { ask: h, task: t.id, woke: woke ? [t.id] : [] };
}

/**
 * A step whose link / code expired: { id } — drop it and ask the worker that needed it for a fresh one (it answers
 * with a new ask_human, which shows up as a new card).
 */
export async function redo(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const { t, a: h } = findAsk(load(ctx).store, input.id);
  if (!t.session) throw new Error(L("{id} 没有 worker 对话", "{id} has no worker conversation", { id: t.id }));
  update(ctx, (s) => {
    const { t: x, a } = findAsk(s, h.id);
    note(x, T("superagent.note.expired", { t: a.title }));
    Object.assign(a, { status: "dropped", dropReason: T("superagent.reason.expired"), doneAt: Date.now(), updatedAt: Date.now() });
  });
  // Folded (like an answer, deliver): shown whole, the panel's instructions read as a message the user typed
  await wake(ctx, t.id, {
    how: T("superagent.wake.redo", { t: h.title }),
    text: `"${h.title}" (${h.id}), which you asked the user to do, expired before they got to it. Make a fresh one (a new link / code) and ask again with ask_human.`,
  });
  return { asked: t.id };
}

/**
 * The user says an ask isn't needed (不用做了 on its card): { id, reason? }. It leaves 等你 and its worker is told, so it
 * finds another way or asks again. Until 2026-11-19 this was 放弃 on a human task, which only dropped the task.
 */
export async function dropAsk(input: { id: string; reason?: string }, ctx: Ctx) {
  setLang(ctx);
  const why = input?.reason?.trim();
  const { t, h } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, input.id);
    if (h.status !== "open") throw new Error(L("「{t}」已经不在等你了", "\"{t}\" no longer waits for you", { t: h.title }));
    Object.assign(h, { status: "dropped", dropReason: why ? T("superagent.reason.notNeededWhy", { why }) : T("superagent.reason.notNeeded"), doneAt: Date.now(), updatedAt: Date.now() });
    activity(s, t, { kind: "user", by: t.id, of: h.id, text: why ? T("superagent.act.notNeededWhy", { t: h.title, why }) : T("superagent.act.notNeeded", { t: h.title }) });
    return { t, h };
  });
  if (worker(t)) await wake(ctx, t.id, { how: T("superagent.act.notNeeded", { t: h.title }), text: `The user says "${h.title}" (${h.id}), which you asked them to do / answer, isn't needed${why ? `: ${why}` : ""}. Stop waiting on it: carry on another way; if it really can't be done without, ask again with ask_human and say why.` }).catch(() => {});
  return { ask: h, task: t.id };
}

/** Sends a task's worker a message (it wakes if parked): { id, text }. For the user or the panel's agent steering it. */
export async function say(input: { id: string; text: string }, ctx: Ctx) {
  setLang(ctx);
  if (!input.text?.trim()) throw new Error(L("消息是空的", "The message is empty"));
  const t = find(load(ctx).store, input.id);
  await tell(ctx, t, input.text.trim());
  return { sent: t.id, session: t.session };
}

/**
 * 按最新情况更新: a question the user is asked was put before they and its worker talked on, and may be moot or
 * different now. { id: the ask (a5) }. Its worker is woken to ask it again as things stand (ask_human with replaces: it
 * then shows at the bottom of the feed) or take it back; the user doesn't scroll up to answer an old version of it.
 */
export async function refreshAsk(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const { t: w, a: h } = findAsk(load(ctx).store, input.id);
  if (h.status !== "open") throw new Error(L("「{t}」已经不在等你了", "\"{t}\" no longer waits for you", { t: h.title }));
  if (!w.session) throw new Error(L("{id} 没有 worker 对话", "{id} has no worker conversation", { id: w.id }));
  const qs = (h.questions ?? []).filter((q) => !q.dropped && q.answer == null);
  const ids = qs.length ? qs.map((q) => `${h.id}#${q.id} "${q.title}"`).join(", ") : `${h.id} "${h.title}"`;
  update(ctx, (s) => Object.assign(findAsk(s, h.id).a, { refreshing: Date.now() }));
  await wake(ctx, w.id, {
    how: T("superagent.wake.refresh", { t: h.title }),
    text:
      `[Task panel] The user asks you to bring ${ids}, which you are still asking them, up to date: these were asked before what you talked about since.\n` +
      `- Still to ask, but the question changed: ask again with ask_human with replaces (the old id), saying how things stand now and the options;\n` +
      `- No longer needed: cancel_human, with the reason;\n` +
      `- Still to ask as it is: change nothing, and say in your reply that this one is still for them to decide.\nThen end this turn.`,
    feed: T("superagent.act.refresh", { w: w.repo?.split("/").pop() || w.id, t: h.title }),
  });
  return { sent: w.id };
}

/**
 * The user writes to members of a requirement from its drawer, as in a chat: { id (any task of the card), to: [member
 * ids], text, attachments?: [{ path, name }] }. Each one gets it (after its current step, if busy) and picks the task up
 * again if it had ended; the feed has one line for it. Several at once are each told who else got it, so they don't
 * both act on it. With one member, `to` may be left out.
 */
export async function message(input: { id: string; to?: string[]; text: string; attachments?: { path: string; name?: string }[] }, ctx: Ctx) {
  setLang(ctx);
  const text = input.text?.trim() ?? "";
  const files = (input.attachments ?? []).filter((a) => a?.path);
  if (!text && !files.length) throw new Error(L("消息是空的", "The message is empty"));
  const { store } = load(ctx);
  const root = reqOf(store, find(store, input.id));
  if (!root) throw new Error(L("{id} 不是 agent 的任务", "{id} isn't an agent's task", { id: input.id }));
  const all = members(store, root).filter((m) => m.status !== "dropped" && m.session);
  let to = [...new Set(input.to ?? [])];
  if (!to.length) {
    if (all.length !== 1) throw new Error(L("这个需求有 {n} 个成员，要 @ 发给谁（{l}）", "This requirement has {n} members: @ the one to tell ({l})", { n: all.length, l: all.map((m) => m.id).join(", ") }));
    to = [all[0].id];
  }
  const targets = to.map((id) => {
    const m = all.find((x) => x.id === id);
    if (!m) throw new Error(L("{id} 不是这个需求里还在的成员（{l}）", "{id} isn't a current member of this requirement ({l})", { id, l: all.map((x) => x.id).join(", ") }));
    return m;
  });
  const name = (m: Task) => m.repo?.split("/").pop() || m.id;
  const list = files.length ? `\nAttachments:\n${files.map((a) => `- ${a.name ?? a.path.split("/").pop()}: ${a.path}`).join("\n")}` : "";
  // The files go with the line (feedFiles): the feed shows them under the words, as the chat does
  const feed = T("superagent.act.told", { w: targets.map(name).join(", "), text });
  for (const [i, m] of targets.entries()) {
    const others = targets.filter((x) => x !== m);
    await wake(ctx, m.id, {
      how: T("superagent.wake.sentMessage"),
      fold: false, // the user's question, as they asked it
      text:
        `[Task panel] The user asks you, through the secretary:\n\n${text}${list}`,
      files: files.map((a) => a.path),
      // One line for all of them, written with the first
      feed: i === 0 ? feed : undefined,
      feedFiles: i === 0 ? files : undefined,
    });
  }
  // Each one's next reply goes back to the secretary's chat, where the user asked (tasks.list sync)
  update(ctx, (s) => {
    for (const m of targets) find(s, m.id).asked = { at: Date.now(), relay: text, back: isChat(ctx, ctx.caller.session) ? ctx.caller.session : undefined };
  });
  return { sent: targets.map((m) => m.id) };
}

/** Where a followed task stands once its worker stopped, in a few words for the secretary's [tN progress] line. */
function followState(t: Task, sess: any) {
  if (sess?.status === "error") return `failed${sess.error ? `: ${cutLine(String(sess.error), 120)}` : ""}`;
  const mine = open(t).filter((w) => w.user);
  if (mine.length) return `stopped, waiting for the user: ${mine.map((w) => cutLine(w.what, 60)).join("; ")}`;
  if (open(t).length) return `waiting on: ${open(t).map((w) => cutLine(w.what, 60)).join("; ")}`;
  if (busyBehind(sess)) return "work still running in the background; it carries on once that's done";
  if (sess?.stopReason && sess.stopReason !== "end_turn") return `this turn didn't end normally (${sess.stopReason})`;
  return "this turn stopped, waiting on nothing";
}

/**
 * The secretary follows a task's progress for the user ("follow t12"): { id }. From now on each time its worker
 * stops (a turn ends, it asks the user, waits on an approval, fails), what it said goes to the secretary's
 * conversation that asked, as [tN progress]: right away, the board's sync runs on every session change
 * (triggers/sessions.json). Until tasks.unfollow, or the user moves the task to done / drops it. A requirement's card
 * (its members do the work) follows every member with a worker. Returns where each stands now, for the first answer.
 */
export function follow(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const back = isChat(ctx, ctx.caller.session) ? ctx.caller.session : undefined;
  return update(ctx, (s) => {
    const t = find(s, input.id);
    const targets = (t.session ? [t] : members(s, t).filter((m) => m.session)).filter((m) => m.status !== "done" && m.status !== "dropped");
    if (!targets.length) throw new Error(t.status === "done" || t.status === "dropped" ? `${t.id} is ${t.status === "done" ? "done" : "dropped"} already` : `${t.id} isn't sent out yet: no worker to follow`);
    return {
      following: targets.map((m) => {
        m.follow = { at: Date.now(), back };
        const sess = ctx.sessions.get(m.session!) as any;
        const now = !sess
          ? "its conversation is gone"
          : sess.status === "running" || sess.status === "starting"
            ? "working"
            : sess.status === "waiting"
              ? `waiting for the user's approval: ${sess.waiting ?? ""}`
              : followState(m, sess);
        return { id: m.id, title: m.title, now, said: m.summary };
      }),
      note: "From now on, each time it stops, its own words come into this conversation as [tN progress]. When the user says to stop following, tasks.unfollow.",
    };
  });
}

/** Stops following (tasks.follow): { id }; a requirement's card stops all its members. */
export function unfollow(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  return update(ctx, (s) => {
    const t = find(s, input.id);
    const was = (t.session ? [t] : members(s, t)).filter((m) => m.follow);
    for (const m of was) m.follow = undefined;
    return { stopped: was.map((m) => m.id) };
  });
}

/** Drops a task (not doing it). { id, reason? } */
export async function drop(input: { id: string; reason?: Text }, ctx: Ctx) {
  setLang(ctx);
  const closing: string[] = [];
  const t = update(ctx, (s) => {
    closing.length = 0;
    const t = find(s, input.id);
    // A requirement dropped: its members with it (each undone with it too: restore)
    const all = t.team ? [t] : members(s, t);
    for (const x of all) {
      if (x.status === "dropped" || (x !== t && x.status === "done")) continue;
      if (input.reason) note(x, T("superagent.note.dropped", { why: input.reason }));
      // Kept so it can be undone (restore): a click on 放弃 is easy to make by mistake
      x.droppedFrom = x.status;
      Object.assign(x, { status: "dropped", doneAt: Date.now(), updatedAt: Date.now() });
      if (x.session) closing.push(x.session);
      closing.push(...helperSessions(ctx, x));
    }
    activity(s, t, { kind: "user", by: t.id, text: input.reason ? T(t.team ? "superagent.act.droppedPartWhy" : "superagent.act.droppedWhy", { why: input.reason }) : T(t.team ? "superagent.act.droppedPart" : "superagent.act.dropped") });
    return t;
  });
  for (const id of closing) if ((ctx.sessions as any).close) await (ctx.sessions as any).close(id).catch(() => {});
  return t;
}

/**
 * A card not sent out yet (the secretary drafted it into 待办 for the user to look over) that the user wants redone in
 * their own words rather than by editing it: the secretary rewrites it in place (title, prompt, repository, agent),
 * splits it into more 待办 cards or drops it, and leaves it in 待办 for another look. Before 2026-11-16 this threw
 * "直接改任务内容再派": fine for a card the user wrote, but a card the secretary drafted from a long message is the
 * secretary's to redo; the user only says what's wrong. Settled when its turn ends (_main.ts sweep).
 */
async function redraft(t: Task, feedback: string, ctx: Ctx) {
  if (t.routing) throw new Error(L("{id} 秘书正在派，等它派完再说", "The secretary is sending {id} out: wait until it's done", { id: t.id }));
  const block = [
    `[Redraft ${t.id}] ${t.title}`,
    `This card is still in To do, not sent out; the user looked at it, isn't happy, and wants you to redo it by their feedback.`,
    `The card now: repository ${t.repo ?? "(none picked)"}${t.agent ? `, agent ${t.agent}` : ""}${t.model ? `, model ${t.model}` : ""}`,
    t.origin ? `Source: ${t.origin.title ?? t.origin.source}${t.origin.url ? ` ${t.origin.url}` : ""}` : "",
    `Its prompt now:\n${t.prompt ?? t.title}`,
    t.remark?.trim() ? `The user's note (their own words, added after the prompt when it's sent out): ${t.remark.trim()}` : "",
    `The user's feedback: ${feedback}`,
    `Change this card by the feedback: tasks.edit '{"id":"${t.id}","title":"…","prompt":"…","repo":"/absolute/path","agent":"…"}' (only what changes); ` +
      `to split it into several, make this card the first and add the rest as new cards with tasks.add (no start: they stay in To do); if none of it needs doing, tasks.drop with a reason. ` +
      `**Leave it in To do when done, don't send it out**: the user wants to look again, unless their feedback says outright to send it once fixed.`,
  ]
    .filter(Boolean)
    .join("\n");
  update(ctx, (s) => {
    const x = find(s, t.id);
    x.reroute = { feedback, at: Date.now(), was: draftOf(x) };
    activity(s, x, { kind: "user", by: x.id, text: T("superagent.act.redraft", { text: feedback }) });
  });
  try {
    return await rerouteTask(ctx, t.id, block);
  } catch (e) {
    update(ctx, (s) => (find(s, t.id).reroute = undefined));
    throw e;
  }
}

/**
 * The user tells the router what's wrong with how a card was handed out ("仓库错了，应该在 operation"): { id,
 * feedback }. The router decides what to do with it (superagent.ts boardTask, reroute): another repository, several
 * workers, keep or stop the old ones, or only pass it on to the worker. The user doesn't pick repositories here, as
 * they don't when creating a task. The workers keep going until it decides.
 */
export async function reroute(input: { id: string; feedback: string }, ctx: Ctx) {
  setLang(ctx);
  const feedback = input.feedback?.trim();
  if (!feedback) throw new Error(L("写一下哪里不对，调度照这个重新安排", "Say what's wrong, and it will be rearranged by that"));
  const { store } = load(ctx);
  const root = reqOf(store, find(store, input.id));
  if (!root) throw new Error(L("没有 {id}", "No {id}", { id: input.id }));
  if (root.status === "todo" && !root.session) return redraft(root, feedback, ctx);
  if (root.status === "done" || root.status === "dropped") throw new Error(root.status === "done" ? L("{id} 已经完成了", "{id} is done", { id: root.id }) : L("{id} 已经放弃了", "{id} was dropped", { id: root.id }));
  const lines = members(store, root)
    .filter((m) => m.status !== "dropped" && (m === root || m.status !== "done"))
    .map((m) => {
      const sess = m.session ? ctx.sessions.get(m.session) : undefined;
      const said = lastWords(String((sess as any)?.reply ?? ""));
      return [
        `- ${m.id}${m === root ? " (lead)" : ""}: repository ${m.repo ?? "(none)"}, ${m.status}${m.agent ? `, agent ${m.agent}` : ""}`,
        m !== root && m.prompt ? `  its part: ${oneLine(m.prompt, 200)}` : "",
        m.summary ? `  progress: ${m.summary}` : "",
        said ? `  said last: ${said}` : "",
        m.session ? `  conversation: gerdr session read ${m.session}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    });
  const block = [
    `[Rearrange ${root.id}] ${root.title}`,
    `The original request: ${root.request ?? root.prompt ?? root.title}`,
    `How it's arranged now:\n${lines.join("\n")}`,
    `The user's feedback: ${feedback}`,
    `Rearrange this card by the feedback, with item "${root.id}" (parts / attach / stop, see the instructions above).`,
  ].join("\n");
  update(ctx, (s) => {
    const t = find(s, root.id);
    t.reroute = { feedback, at: Date.now() };
    activity(s, t, { kind: "user", by: t.id, text: T("superagent.act.reroute", { text: feedback }) });
  });
  try {
    return await rerouteTask(ctx, root.id, block);
  } catch (e) {
    update(ctx, (s) => (find(s, root.id).reroute = undefined));
    throw e;
  }
}

function oneLine(s: string, n: number) {
  const x = s.replace(/\s+/g, " ").trim();
  return [...x].length > n ? [...x].slice(0, n).join("") + "…" : x;
}

/**
 * A handover takes the old task's asks with it: what it asked the user is still needed, now by the new one. Until
 * 2026-11-05 they stayed with the old task: t11 was dropped for t52 to take over, its "approve the release" (t51) was
 * dropped as nothing needed it any more, and the user lost it from 等你 while t52 waited on it. The ones the old task
 * still had open move over; their answers then wake the new worker.
 */
function takeOver(ctx: Ctx, id: string, from: string) {
  update(ctx, (s) => {
    const t = find(s, id);
    const old = find(s, from);
    const moving = (old.asks ?? []).filter((a) => a.status === "open");
    if (moving.length) {
      old.asks = (old.asks ?? []).filter((a) => !moving.includes(a));
      t.asks = [...(t.asks ?? []), ...moving.map((a) => ({ ...a, updatedAt: Date.now() }))];
      // The old task's waits on them would end as "不在了": they aren't over, they moved
      for (const w of old.waits ?? []) if (w.item && moving.some((a) => a.id === w.item) && !w.end) w.end = { how: T("superagent.wait.end.handedTo", { id: t.id }), at: Date.now() };
    }
    // The card's first line: whose work this goes on with (the feed used to start at its first wait)
    activity(s, t, { kind: "join", by: t.id, text: moving.length ? T("superagent.act.tookOverWith", { id: old.id, t: old.title, asks: moving.map((h) => h.title).join(" · ") }) : T("superagent.act.tookOver", { id: old.id, t: old.title }) });
  });
}

/** What a handover worker is told about the task it takes over: what it was for, how far it got, where to read more. */
function handover(t: Task, said: string) {
  return [
    `## Handover: taking over ${t.id} "${t.title}" (it has been stopped)`,
    `What it was to do: ${t.request ?? t.prompt ?? t.title}`,
    t.repo && `Its repository: ${t.repo} (if it opened a worktree, the changes may still be on that branch: see its conversation)`,
    t.summary && `Its last progress: ${t.summary}`,
    t.links?.length && `What it produced:\n${t.links.map((l) => `- ${l.label}: ${l.url}`).join("\n")}`,
    said && `It said last: ${said}`,
    t.session && `How far it got and what it tried: read its conversation, gerdr session read ${t.session}. Carry on from where it got to; don't start over.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Undoes 放弃: { id } — back to where it was (its worker's conversation was only closed: the next message opens it
 * again, and a session it handed work to still reports back to it).
 */
/**
 * The archive (_archive.ts): requirements finished more than 设置 → archiveDays ago, newest first, each with its
 * tasks (id, title, status, when done, last summary). q: only those whose id / title / summary / repository has it.
 * Asking for one by id anywhere (tasks.list {id}, any action) brings it back; so does tasks.unarchive.
 */
/** archived, its stored texts as sentences in the caller's language (_i18n.ts). */
export function archived(input: { q?: string; limit?: number } | null, ctx: Ctx) {
  return sayAll(archivedRaw(input, ctx));
}

function archivedRaw(input: { q?: string; limit?: number } | null, ctx: Ctx) {
  setLang(ctx);
  const q = input?.q?.trim().toLowerCase();
  const hit = (t: { id: string; title: string; summary?: string; repo?: string }) => [t.id, t.title, t.summary, t.repo].some((x) => x?.toLowerCase().includes(q!));
  const groups = archivedGroups(ctx).filter((g) => !q || g.tasks.some(hit));
  return { groups: groups.slice(0, input?.limit ?? 200).map((g) => ({ ...g, doneAt: latest(g) })), total: groups.length };
}

/**
 * Finds tasks by words, on the board and in the archive: { q: words separated by spaces — a task matches when any is in
 * its title, request, latest summary, origin (who sent it, where) or notes, or, for a live one (_clues.ts liveTasks),
 * in what was said in its worker's conversation lately, or in a card of its that still waits for the user (the row then
 * names the card); limit?: 20 }. One line each, newest first, for an agent
 * connecting a message or a person to work (the secretary before letting a message go). Then tasks.list {id} for the
 * one it wants. The conversation counts because ids and names a worker deals with are often only there: 2026-11-23,
 * the defect numbers t123 had fixed and told the tester about were in no title or summary. The open cards count because
 * the user often gets what a card asks for from someone in their own DM: 2026-12-31 (c6271), the release code t1022's card
 * waited for came back there, and the search the secretary did couldn't see any card.
 */
/** search, its stored texts as sentences in the caller's language (_i18n.ts). */
export function search(input: { q: string; limit?: number }, ctx: Ctx) {
  return sayAll(searchRaw(input, ctx));
}

/** The words of a card still waiting for the user: title, steps, and its questions not answered yet. */
function openAskText(a: Ask): string {
  return [a.title, a.steps, ...(a.questions ?? []).filter((q) => !q.at && !q.dropped).flatMap((q) => [q.title, q.steps, ...(q.options ?? [])])].filter(Boolean).join("\n");
}

function searchRaw(input: { q: string; limit?: number }, ctx: Ctx) {
  setLang(ctx);
  const words = (input?.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) throw new Error('q: the words to find, separated by spaces: {"q":"model support"}');
  const hit = (...xs: (string | undefined)[]) => {
    const all = xs.filter(Boolean).join("\n").toLowerCase();
    return words.filter((w) => all.includes(w)).length;
  };
  const cut = (x: string, n: number) => cutLine(x.replace(/\s+/g, " "), n);
  const rows: { at: number; n: number; line: string }[] = [];
  const tasks = load(ctx).store.tasks;
  const live = new Set(liveTasks(tasks).map((t) => t.id));
  for (const t of tasks) {
    const base = [t.id, t.title, t.prompt, t.summary, t.repo, t.origin?.title, ...(t.notes ?? []).map((x) => sayT(x.text))];
    const own = hit(...base);
    const asks = (t.asks ?? []).filter((a) => a.status === "open").map((a) => ({ title: a.title, text: openAskText(a) }));
    const carded = asks.filter((a) => hit(a.text));
    const talk = live.has(t.id) ? said(ctx, t) : "";
    const n = hit(...base, talk, ...asks.map((a) => a.text));
    if (n)
      rows.push({
        at: t.updatedAt ?? t.createdAt,
        n,
        line:
          `- ${t.id} "${t.title}" (${t.status})${t.origin?.title ? ` from ${cut(t.origin.title, 40)}` : ""}${t.summary ? `: ${cut(t.summary, 120)}` : ""}` +
          (carded.length ? ` (waits for the user: ${carded.slice(0, 3).map((a) => `"${cut(a.title, 80)}"`).join(", ")})` : "") +
          (talk && hit(...base, talk) > own ? " (the words are in its conversation)" : ""),
      });
  }
  for (const g of archived({ limit: 1000 }, ctx).groups)
    for (const t of g.tasks as any[]) {
      const n = hit(t.id, t.title, t.summary, t.repo);
      if (n) rows.push({ at: t.doneAt ?? 0, n, line: `- ${t.id} "${t.title}" (archived)${t.summary ? `: ${cut(t.summary, 120)}` : ""}` });
    }
  rows.sort((a, b) => b.n - a.n || b.at - a.at);
  const lim = input?.limit ?? 20;
  return rows.length ? rows.slice(0, lim).map((r) => r.line).join("\n") + (rows.length > lim ? `\n(${rows.length - lim} more: use more specific words)` : "") : `No task has "${words.join('" "')}"`;
}

/** Puts an archived requirement (the one holding task `id`) back on the board, under 已完成. */
export function unarchive(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  if (!bringBack(ctx, input.id)) throw new Error(L("{id} 不在归档里", "{id} isn't in the archive", { id: input.id }));
  return { ok: true };
}

export function restore(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  return update(ctx, (s) => {
    const t = find(s, input.id);
    if (t.status !== "dropped") throw new Error(L("{id} 没有被放弃", "{id} wasn't dropped", { id: t.id }));
    for (const x of t.team ? [t] : members(s, t)) {
      if (x.status !== "dropped" || (x !== t && !x.droppedFrom)) continue;
      note(x, T("superagent.note.restored"));
      Object.assign(x, { status: (x.droppedFrom as string) === "review" ? "running" : (x.droppedFrom ?? (x.session ? "running" : "todo")), droppedFrom: undefined, doneAt: undefined, updatedAt: Date.now() });
    }
    return t;
  });
}

/**
 * No repository given: the Superagent's main session picks one (and the agent, the model, a split into parallel
 * parts) and sends it out with tasks.dispatch. The prompt is saved first, so a failed hand-off leaves a plain
 * todo to dispatch again.
 */
async function route(id: string, prompt: string, ctx: Ctx) {
  update(ctx, (s) => Object.assign(find(s, id), { prompt, updatedAt: Date.now() }));
  return routeTask(ctx, id);
}

type Part = { repo: string; agent?: string; model?: string; effort?: string; title?: string; prompt?: string };

/**
 * Sends a task out in one go, as the router decided: { id, title?, parts: [{ repo, agent?, model?, effort?, title?,
 * prompt? }] }. One part is the task itself. Several run in parallel: the first stays this task (its title /
 * prompt narrowed to that part), each other one becomes a new task split off it (`from`), with the same attachments.
 * from: a task this one takes over (usually just dropped with tasks.drop): its progress and conversation go in the prompt.
 */
export async function dispatch(input: { id: string; title?: string; parts: Part[]; from?: string }, ctx: Ctx) {
  setLang(ctx);
  const parts = input?.parts ?? [];
  if (!parts.length) throw new Error(`parts needs at least one: {"id":"${input?.id}","parts":[{"repo":"/absolute/path"}]}`);
  for (const p of parts) {
    if (!p?.repo?.trim()) throw new Error("every part needs a repo (the working directory's absolute path; work that belongs to no repository uses the general working directory in Settings)");
    await makeGeneral(ctx, p.repo);
    if (!ctx.dirs.stat(p.repo)?.dir) throw new Error(`No such repository folder: ${p.repo}`);
  }
  const split = parts.length > 1;
  if (split && parts.some((p) => !p.prompt?.trim())) throw new Error("when split into several, each part needs a prompt: what this part does");
  // A handover ("关闭 t11，新建一个任务来交接"): this task takes over `from`, told how far it got — in its prompt, or
  // in the first part's when split (that is what its worker is told then). Once: a retry finds `from` already set.
  if (input?.from) {
    if (input.from === input.id) throw new Error("from is the task it takes over, not itself");
    const old = find(load(ctx).store, input.from);
    const t = find(load(ctx).store, input.id);
    const told = handover(old, lastWords(String((old.session && ctx.sessions.get(old.session)?.reply) ?? "")));
    if (split) parts[0] = { ...parts[0], prompt: `${parts[0].prompt}\n\n${told}` };
    else if (t.from !== old.id) edit({ id: t.id, prompt: `${t.prompt ?? t.title}\n\n${told}` }, ctx);
    edit({ id: t.id, from: old.id }, ctx);
    takeOver(ctx, t.id, old.id);
  }
  const { store } = load(ctx);
  const t = find(store, input.id);
  const [first, ...rest] = parts;
  // Split: the title narrows to the first part (each part is a task of its own)
  const title = (split ? first.title : undefined) || input.title;
  if (title) edit({ id: t.id, title }, ctx);
  const out: Task[] = [await start({ id: t.id, repo: first.repo, agent: first.agent, model: first.model, effort: first.effort, prompt: split ? first.prompt : undefined }, ctx)];
  const errors: string[] = [];
  for (const p of rest) {
    try {
      out.push(
        (await add(
          { title: p.title, prompt: p.prompt, repo: p.repo, agent: p.agent, model: p.model, effort: p.effort, attachments: t.attachments, from: t.id, router: t.router, routerClosed: true, start: true },
          ctx,
        )) as Task,
      );
    } catch (e: any) {
      errors.push(`${p.title ?? p.repo}: ${e?.message ?? e}`);
    }
  }
  if (errors.length) throw new Error(`Sent out ${out.map((x) => x.id).join(", ")}; not sent out:\n${errors.join("\n")}`);
  return out;
}

/**
 * A worker starts a new task when the user tells it to ("新建一个 agent 交接给他", "另开一个任务做 X"): { id: the
 * worker's task, prompt, title?, repo? (default: the task's), agent?, model?, effort? }. A row of its own in the list,
 * sent out now, `from` the worker's task. What it is for (taking over, a side job) is only in its prompt: the old task
 * goes on as it was, and the user decides about it. Before 2026-11-26 the worker could only open a helper session:
 * t11's "新建一个 agent 交接给他" came out as a helper reporting back to t11, not a task in the list. A dedicated
 * handover (stopping the old task, moving its asks) was tried first and dropped the same day: "交接这个定义太窄了".
 */
export async function newFrom(input: { id: string; prompt: string; title?: string; repo?: string; agent?: string; model?: string; effort?: string }, ctx: Ctx) {
  setLang(ctx);
  const old = find(load(ctx).store, input?.id);
  if (!input.prompt?.trim()) throw new Error("prompt: what the new task is to do, for someone who hasn't seen your conversation: the goal, the background, how far it got, what's next, where things are");
  // "secretary": the new task goes to the secretary, which picks its working directory and agent like any task the
  // user adds without one (the user, 2026-11-27, on work in another repository: "也可以交给秘书呀")
  if ((input.repo ?? "").trim() === "secretary") {
    const t = (await add({ title: input.title?.trim() || undefined, prompt: input.prompt.trim(), from: old.id } as any, ctx)) as Task;
    return await start({ id: t.id }, ctx);
  }
  const repo = (input.repo ?? old.repo ?? "").trim();
  if (!repo) throw new Error("repo: the new task's repository, as an absolute path");
  if (!ctx.dirs.stat(repo)?.dir) throw new Error(L("仓库目录不存在：", "No such repository folder: ") + repo);
  const t = (await add({ title: input.title?.trim() || undefined, prompt: input.prompt.trim(), from: old.id } as any, ctx)) as Task;
  try {
    return await start({ id: t.id, repo, agent: input.agent, model: input.model, effort: input.effort }, ctx);
  } catch (e) {
    // No worker came of it: no card left behind
    await drop({ id: t.id }, ctx).catch(() => {});
    throw e;
  }
}

/**
 * Where a task came from and where it went, for an agent looking back (or tuning how work is handed out):
 * { id } → the event it came from, the conversation that dispatched it, its workers' conversations (oldest first),
 * the task it was split off and the ones split off it. Read a conversation with `gerdr session read <id>`. The
 * sessions those workers started in turn (any depth) are in tasks.tree.
 */
/** trace, its stored texts as sentences in the caller's language (_i18n.ts). */
export function trace(input: { id: string }, ctx: Ctx) {
  return sayAll(traceRaw(input, ctx));
}

function traceRaw(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const { store } = load(ctx);
  const t = find(store, input.id);
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    origin: t.origin ? { source: t.origin.source, kind: t.origin.kind, key: t.origin.key, title: t.origin.title, url: t.origin.url } : undefined,
    from: t.from,
    router: t.router,
    workers: t.sessions ?? (t.session ? [t.session] : []),
    splits: store.tasks.filter((x) => x.from === t.id).map((x) => ({ id: x.id, title: x.title, status: x.status })),
    followups: t.followups?.length ?? 0,
  };
}

type TreeNode = {
  /** A session's id; a subagent's is "<session>#<toolCallId>" (SessionChat shows it with sub). */
  id: string;
  title: string;
  agent: string;
  status: string;
  role: "router" | "worker" | "helper" | "subagent";
  children: TreeNode[];
};

/** A session's subagents (Claude Code's, its tasks of type local_agent) as tree nodes, nested by who started whom. */
function subagents(session: any): TreeNode[] {
  const ts = ((session?.tasks ?? []) as any[]).filter((x) => x.type === "local_agent" && x.toolCallId);
  const of = (parent?: string): TreeNode[] =>
    ts
      .filter((x) => (x.parent || undefined) === parent)
      .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
      .map((x) => ({
        id: `${session.id}#${x.toolCallId}`,
        title: x.description || x.subagent || "subagent",
        agent: x.subagent ?? "",
        status: x.status === "running" ? "running" : "idle",
        role: "subagent" as const,
        children: of(x.toolCallId),
      }));
  return of(undefined);
}

/**
 * The conversations behind a task as a tree, any number of levels deep: its router and workers, and every session
 * they started (Gerdr records each session's parent), down to helpers of helpers. `up`: who handed out the task
 * itself (the chain above its router: the panel's agent that called tasks.add, …). For the drawer's 链路.
 */
/** tree, its stored texts as sentences in the caller's language (_i18n.ts). */
export function tree(input: { id: string }, ctx: Ctx) {
  return sayAll(treeRaw(input, ctx));
}

function treeRaw(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const { store } = load(ctx);
  const t = find(store, input.id);
  const all = ctx.sessions.list() as (Session & { parent?: string })[];
  const byId = new Map(all.map((x) => [x.id, x]));
  const kids = new Map<string, string[]>();
  for (const x of all) if (x.parent) kids.set(x.parent, [...(kids.get(x.parent) ?? []), x.id]);
  const workers = new Set(t.sessions ?? (t.session ? [t.session] : []));
  const mainRoot = isMain(ctx, t.router);
  const seen = new Set<string>();
  const node = (id: string, depth: number): TreeNode | null => {
    if (seen.has(id) || depth > 12) return null;
    seen.add(id);
    const x = byId.get(id);
    // The Superagent's main session dispatches every task: under it, only this task's own workers
    const children = (kids.get(id) ?? [])
      .filter((k) => id !== t.router || !mainRoot || workers.has(k))
      .map((k) => node(k, depth + 1))
      .filter((n): n is TreeNode => !!n)
      .sort((a, b) => (byId.get(a.id)?.createdAt ?? 0) - (byId.get(b.id)?.createdAt ?? 0));
    // Its subagents first (the work it does itself, in parallel), then the sessions it handed work to
    return { id, title: x?.title || id, agent: x?.agent ?? "", status: x?.status ?? "gone", role: id === t.router ? "router" : workers.has(id) ? "worker" : "helper", children: [...subagents(x), ...children] };
  };
  // Roots: the router, then any worker not under it (started by the board itself, re-dispatched by hand)
  const roots = [t.router, ...workers].filter((id): id is string => !!id).map((id) => node(id, 0)).filter((n): n is TreeNode => !!n);
  const up: { id: string; title: string }[] = [];
  for (let p = roots[0] && byId.get(roots[0].id)?.parent; p && up.length < 12 && !up.some((u) => u.id === p); p = byId.get(p)?.parent) {
    up.unshift({ id: p, title: byId.get(p)?.title || p });
  }
  return {
    origin: t.origin ? { source: t.origin.source, kind: t.origin.kind, title: t.origin.title, url: t.origin.url } : undefined,
    from: t.from ? { id: t.from, title: store.tasks.find((x) => x.id === t.from)?.title ?? "" } : undefined,
    splits: store.tasks.filter((x) => x.from === t.id).map((x) => ({ id: x.id, title: x.title })),
    up,
    roots,
  };
}

/** For the board's @-mentions: the agents and roles a task can go to. */
export async function agents(input: unknown, ctx: Ctx) {
  setLang(ctx);
  return allAgents(ctx);
}

/** Routing conversations whose task has gone out (or was dropped), now idle: closed, they've done their one job. */
async function closeRouters(ctx: Ctx, live: Record<string, any>) {
  // Read once: isMain reads the secretary's whole state file (600 KB+) each time, and every task the main session
  // dispatched asks again on each tasks.list (it is never marked closed) — 38 reads, ~0.4 s of every list (2026-11-18)
  const main = new Set(mains(ctx));
  const done = update(ctx, (s) => {
    const out: string[] = [];
    for (const t of s.tasks) {
      if (!t.router || t.routerClosed || (t.status === "todo" && t.routing)) continue; // still being routed
      if (main.has(t.router)) continue; // the Superagent's main session: it stays for the next one
      const r = live[t.router] ?? ctx.sessions.get(t.router);
      if (r && r.status !== "idle" && r.status !== "error") continue; // still finishing its turn
      out.push(t.router);
      // Closed, not forgotten: t.router stays, so the task can always be traced back to the conversation that
      // dispatched it (the drawer's 链路, tasks.trace) — for tuning the rules, and for a look back.
      t.routerClosed = true;
    }
    return out;
  });
  for (const id of done) await ctx.sessions.close(id).catch(() => {});
}

/**
 * Where an ask stands, cheaply (the chat's task-step card asks for it): status, and what the user handed back. { id:
 * a5, a5#2 for one question of several, or a human task's old id (t206) for a card drawn before 2026-11-19 }.
 */
/** status, its stored texts as sentences in the caller's language (_i18n.ts). */
export function status(input: { id: string }, ctx: Ctx) {
  return sayAll(statusRaw(input, ctx));
}

function statusRaw(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  // One of the secretary's own questions (sN, _secask.ts): drawn by the same card
  if (isSecAsk(String(input?.id ?? ""))) return secStatus(String(input.id), ctx);
  let found;
  try {
    found = findAsk(load(ctx).store, String(input?.id ?? ""));
  } catch {
    return { status: "missing" };
  }
  return askState(found.a, found.q);
}

/**
 * Answers one question of an ask with several: { id, q, value }. The answers wait on the ask until every question has
 * one; then it's done and the worker hears them all in one message. Answering one again changes it: before the rest
 * are answered nobody has acted on it yet; after, the worker is told what changed.
 */
export async function answerQuestion(input: { id: string; q: string; value: string }, ctx: Ctx) {
  setLang(ctx);
  const value = input?.value?.trim();
  if (!value) throw new Error(L("选一个，或者写下你的答案", "Pick one, or write your answer"));
  let changed: { q: Question; old: string } | null = null;
  let finished = false;
  const { t, h } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, input.id);
    const q = h.questions?.find((x) => x.id === String(input.q));
    if (!q) throw new Error(L("{id} 没有第 {q} 个问题", "{id} has no question {q}", { id: h.id, q: input.q }));
    if (h.status === "dropped" || q.dropped) throw new Error(L("这个问题已经不需要了", "This question isn't needed any more"));
    changed = null;
    finished = false;
    const old = q.answer;
    if (old === value) return { t, h };
    q.answer = value;
    if (h.status === "done" && old) {
      changed = { q, old };
      note(t, T("superagent.note.changedAnswer", { t: q.title, old, v: value }));
    } else if (asked(h).every((x) => x.answer)) {
      finished = true;
      finish(s, t, h);
    }
    if (h.status === "done") h.handedBack = summary(h);
    h.updatedAt = Date.now();
    return { t, h };
  });
  if (finished) {
    await deliver(ctx, t, h);
  } else if (changed && worker(t)) {
    const c = changed as { q: Question; old: string };
    // Folded like the first answer (deliver): shown whole, the panel's wrapping read as a message the user typed
    await wake(ctx, t.id, {
      how: T("superagent.wake.changedAnswer", { old: c.old, v: value }),
      text: `The user changed the answer to "${c.q.title}" (${h.id}): it was "${c.old}", now it is "${value}".\nGo by the new one; whatever you already did by the old answer, change it.`,
    }).catch(() => {});
  }
  return { ask: h, task: t.id, done: h.status === "done" };
}

/**
 * Its worker, still there to be told: a conversation, the task not dropped. A done task counts: the user often goes on
 * talking in its chat after marking it 已完成, the worker asks again, and an answer that wakes nobody left the card
 * green with the agent idle (t345, 2026-12-02). complete / reanswer always woke a done task's worker; now all do.
 */
function worker(t: Task) {
  return !!t.session && t.status !== "dropped";
}

/** All of h's questions are answered or set aside: it's done, and the feed says what the user answered. */
function finish(s: Store, t: Task, h: Ask) {
  Object.assign(h, { status: "done", handedBack: summary(h), doneAt: Date.now() });
  for (const q of asked(h)) q.sent = true;
  activity(s, t, { kind: "user", by: t.id, of: h.id, text: T("superagent.act.answeredN", { n: asked(h).length, list: summary(h) }) });
}

/** The answers of a finished ask go to its worker, with the questions the user set aside. */
async function deliver(ctx: Ctx, t: Task, h: Ask, noticeOnly = false) {
  if (!worker(t)) return;
  const skipped = (h.questions ?? []).filter((q) => q.skipped);
  const text =
    `The questions you asked (${h.id}); the user ${asked(h).length ? "answered" : "answered none"}:\n${asked(h).map((q, i) => `${i + 1}. ${q.title}\n   → ${q.answer}`).join("\n")}` +
    (skipped.length ? `\nThe user says these needn't be answered (out of date, don't act on them any more): ${skipped.map((q) => `"${q.title}"`).join(", ")}` : "") +
    `\nCarry on with these.`;
  // Folded to one line that carries the answers: shown whole, the panel's wrapping (the questions you asked … carry on)
  // read as a message the user typed themselves (2026-11-25); the folded row's own look says it came from the panel, so
  // the line is just "You answered: …" (a "[Task panel]" in front made the user's answer read as the panel's)
  const how = asked(h).length ? T("superagent.wait.end.answeredV", { v: asked(h).map((q) => q.answer).join(" · ") }) : T("superagent.wake.noneNeeded", { t: h.title });
  if (noticeOnly) {
    if (!noticeAgent(ctx, t.session, `ignored:${h.id}`, text, sayT(how))) {
      update(ctx, (s) => void (findAsk(s, h.id).a.ignoredReply = text));
    }
    return;
  }
  await wake(ctx, t.id, { how, text }).catch(() => {});
}

/**
 * The user sets a question aside (不用答了): it went moot and the worker didn't take it back (t63#1, 2026-11-05).
 * { id, q }. When the rest are answered, everything goes to the worker now, saying this one was set aside.
 */
export function skipQuestion(input: { id: string; q: string }, ctx: Ctx) {
  setLang(ctx);
  return setAsideQuestion(input, ctx, false);
}

async function setAsideQuestion(input: { id: string; q: string }, ctx: Ctx, noticeOnly: boolean) {
  let finished = false;
  const { t, h, hasUnsentAnswers } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, input.id);
    const q = h.questions?.find((x) => x.id === String(input.q));
    if (!q) throw new Error(L("{id} 没有第 {q} 个问题", "{id} has no question {q}", { id: h.id, q: input.q }));
    if (h.status !== "open" || q.dropped) throw new Error(L("这个问题已经不在等你了", "This question no longer waits for you"));
    if (q.answer != null) throw new Error(L("这个问题你已经答了：", "You answered this question already: ") + q.answer);
    finished = false;
    Object.assign(q, { dropped: T("superagent.reason.noAnswerNeeded"), skipped: true });
    note(t, T("superagent.note.noAnswerNeeded", { t: q.title }));
    activity(s, t, { kind: "user", by: t.id, of: h.id, text: T("superagent.act.noAnswerNeeded", { t: q.title }) });
    const left = asked(h);
    const hasUnsentAnswers = left.some((q) => q.answer != null && !q.sent);
    if (!left.length) {
      // Nothing left to ask: the ask goes, and its worker hears that none of it is needed
      Object.assign(h, { status: "dropped", doneAt: Date.now() });
      finished = true;
    } else if (left.every((x) => x.answer != null)) {
      finished = true;
      finish(s, t, h);
    }
    h.updatedAt = Date.now();
    return { t, h, hasUnsentAnswers };
  });
  // Skipping the last unanswered question releases any answers that were waiting on it.
  if (finished) await deliver(ctx, t, h, noticeOnly && !hasUnsentAnswers);
  return { ok: true };
}

/** The ✕ sets a question aside. It wakes the worker if it releases answers that haven't been sent. */
export async function ignore(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  const id = String(input?.id ?? "");
  if (isSecAsk(id)) return closeSec({ id }, ctx);
  const [aid, qid] = id.split("#");
  if (qid) {
    const h = findAsk(load(ctx).store, aid).a;
    const left = (h.questions ?? []).filter((q) => !q.dropped && q.answer == null && q.id !== qid);
    const answered = (h.questions ?? []).some((q) => !q.dropped && q.answer != null);
    if (left.length || answered) return setAsideQuestion({ id: aid, q: qid }, ctx, true);
  }
  const { session, ask } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, aid);
    if (h.status !== "open") throw new Error(L("「{t}」已经不在等你了", "\"{t}\" no longer waits for you", { t: h.title }));
    for (const q of h.questions ?? []) if (!q.dropped && q.answer == null) Object.assign(q, { dropped: T("superagent.reason.ignored"), skipped: true });
    Object.assign(h, { status: "dropped", dropReason: T("superagent.reason.ignored"), ignored: true, told: true, doneAt: Date.now(), updatedAt: Date.now() });
    activity(s, t, { kind: "user", by: t.id, of: h.id, text: T("superagent.act.ignored", { t: h.title }) });
    return { session: t.session, ask: h };
  });
  if (!noteIgnored(ctx, session, ask)) update(ctx, (s) => void (findAsk(s, aid).a.told = false));
  return { ignored: id };
}

/**
 * 先把已答的发给它: the answers given so far go to the worker now, the rest stay on the board for later. { id }.
 * Answering all at once stays the default (the worker usually needs them together); this is for going on meanwhile.
 */
export async function sendAnswered(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  let fresh: Question[] = [];
  let rest: Question[] = [];
  const { t, h } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, input.id);
    if (h.status !== "open" || !h.questions) throw new Error(L("「{t}」已经不在等你了", "\"{t}\" no longer waits for you", { t: h.title }));
    fresh = asked(h).filter((q) => q.answer != null && !q.sent);
    rest = asked(h).filter((q) => q.answer == null);
    if (!fresh.length) throw new Error(L("还没有答了没发的", "Nothing answered and unsent yet"));
    for (const q of fresh) q.sent = true;
    activity(s, t, { kind: "user", by: t.id, of: h.id, text: T("superagent.act.sentSoFar", { list: fresh.map((q) => `${q.title}: ${q.answer}`).join(" · ") }) });
    h.updatedAt = Date.now();
    return { t, h };
  });
  if (worker(t))
    await wake(ctx, t.id, {
      how: T("superagent.act.sentSoFar", { list: fresh.map((q) => q.answer).join(" · ") }),
      text:
        `The user sends you what they answered so far (${h.id}):\n${fresh.map((q) => `- ${q.title}\n  → ${q.answer}`).join("\n")}\n` +
        `Not answered yet, to be answered later: ${rest.map((q) => `${h.id}#${q.id} "${q.title}"`).join(", ")} (sent to you once answered). Do first what you can by the answers given; any unanswered one no longer needed, cancel_human it.`,
    }).catch(() => {});
  return { sent: fresh.length };
}

/** The questions still asked (not taken back). */
function asked(h: Ask) {
  return (h.questions ?? []).filter((q) => !q.dropped);
}

function summary(h: Ask) {
  return asked(h)
    .map((q) => L("{t}：{a}", "{t}: {a}", { t: q.title, a: q.answer ?? L("（没答）", "(not answered)") }))
    .join(L("；", "; "));
}

/**
 * Changes an answer already given: { id, value } — a decision picked or a value handed back by mistake. The card's
 * own undo only lasts the seconds before it's sent; after that the worker is already acting on it, so it's told
 * what changed (old → new) right away, and is expected to redo what depended on the old one. Not a secret: those are
 * set again in Gerdr's dialog on the board.
 */
export async function reanswer(input: { id: string; value: string }, ctx: Ctx) {
  setLang(ctx);
  const value = input?.value?.trim();
  if (!value) throw new Error(L("写下新的答案", "Write the new answer"));
  let old = "";
  const { t, h } = update(ctx, (s) => {
    const { t, a: h } = findAsk(s, input.id);
    if (h.status !== "done") throw new Error(L("「{t}」还没答，直接答就行", "\"{t}\" isn't answered yet: just answer it", { t: h.title }));
    if (h.handBack.kind !== "choice" && h.handBack.kind !== "value") throw new Error(L("「{t}」没有可以改的答案", "\"{t}\" has no answer to change", { t: h.title }));
    old = h.handedBack ?? "";
    if (old === value) return { t, h };
    note(t, T("superagent.note.changedAnswer", { t: h.title, old, v: value }));
    Object.assign(h, { handedBack: value, updatedAt: Date.now() });
    return { t, h };
  });
  if (old === value) return { ask: h, changed: false };
  const what = h.handBack.kind === "choice" ? "decision" : h.handBack.label || "value handed back";
  const told = t.session && t.status !== "dropped";
  // Folded like the first answer (complete): shown whole, the panel's wrapping read as a message the user typed
  if (told)
    await wake(ctx, t.id, {
      how: T("superagent.wake.changedV", { w: h.handBack.kind === "choice" ? T("superagent.word.decision") : h.handBack.label || T("superagent.word.value"), old, v: value }),
      text: `The user changed the ${what} for "${h.title}" (${h.id}): it was "${old}", now it is "${value}".\nGo by the new one; whatever you already did by the old answer, change it (what can't be changed, say so with ask_human).`,
    }).catch(() => {});
  return { ask: h, changed: true, told: told ? [t.id] : [] };
}

/**
 * Repositories to pick from: the user's own list (设置 → 仓库, local/_config.ts), the board's data
 * source, not Code's workspaces. Until they've written one, recently used directories stand in, marked as suggestions.
 */
export function repos(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const out: { path: string; name: string; suggested?: boolean }[] = [];
  const seen = new Set<string>();
  const add = (p: string, suggested?: boolean) => {
    if (!p || seen.has(p) || p.includes("/.gerdr/")) return;
    seen.add(p);
    out.push({ path: p, name: p.split("/").pop() || p, ...(suggested ? { suggested } : {}) });
  };
  const mine = workflow(ctx).repos.map((r) => r.path);
  for (const p of mine) add(p);
  if (!mine.length) for (const d of ctx.dirs.recent()) add(d.path, true);
  return out.slice(0, 40);
}

// Work asked of the user by someone (assign.ts), as the board's actions: tasks.agree / decline / replyOrigin
export { agree, decline, replyOrigin } from "./assign";

/**
 * A decision its worker made for the user under Let it go (board.ts decideAlone), as its card shows it: { task, at }
 * (Task.decided[].at), or { task, text } for a card made before cards carried `at` (its title, "<question>：<pick>").
 */
export function decision(input: { task: string; at?: number; text?: string }, ctx: Ctx) {
  setLang(ctx);
  return decidedState(findDecided(find(load(ctx).store, input.task), input));
}

function findDecided(t: Task, input: { at?: number; text?: string }) {
  const ds = t.decided ?? [];
  if (input.at) return ds.find((d) => d.at === Number(input.at));
  const text = String(input.text ?? "").trim();
  // The card's title, in either language it was written in
  return [...ds].reverse().find((d) => text === `${d.title}：${d.pick}` || text === `${d.title}: ${d.pick}`);
}

/**
 * The user changes what its worker decided for them under Let it go: { task, at | text (as decision), pick }. Recorded on
 * the decision, and the worker is told to redo what hung on it. Picking the worker's own choice again undoes a change.
 */
export async function overturn(input: { task: string; at?: number; text?: string; pick: string }, ctx: Ctx) {
  setLang(ctx);
  const pick = String(input.pick ?? "").trim();
  if (!pick) throw new Error(L("要选一个", "Pick one"));
  let was = "";
  let title = "";
  const t = update(ctx, (s) => {
    const x = find(s, input.task);
    const d = findDecided(x, input);
    if (!d) throw new Error(L("{id} 上找不到这个决定", "No such decision on {id}", { id: x.id }));
    was = d.overturned?.pick ?? d.pick;
    title = d.title;
    if (was === pick) return x;
    d.overturned = pick === d.pick ? undefined : { pick, at: Date.now() };
    note(x, L("你把「{t}」改成了：{p}", "You changed \"{t}\" to: {p}", { t: d.title, p: pick }));
    x.updatedAt = Date.now();
    return x;
  });
  const d = findDecided(t, input);
  if (was !== pick && t.session) {
    await wake(ctx, t.id, {
      how: L("你把「{t}」改成了：{p}", "You changed \"{t}\" to: {p}", { t: title, p: pick }),
      text:
        `[Task panel] The user changed a decision you made for them under Let it go. "${title}": not "${was}", but "${pick}". ` +
        `Go on by their choice: redo what depended on the old one; if something already done can't be undone (sent, released, data changed), say so plainly in your reply.`,
    });
  }
  return decidedState(d);
}
