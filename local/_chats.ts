// The secretary's chat conversations (DESIGN.md「秘书会话组」): the same secretary as its main conversation (_main.ts)
// — its persona, the user's memory, the panel's commands — without the outside messages, which go to the main one
// only. For chatting, looking into things, a quick question, a voice call; no status, nothing to accept. Listed
// under the 秘书 row. A helper file: chats.ts is what the page and triggers call.
//
// Which chats there are is this install's own data (user/data/chats.json), as its tasks and its main conversation
// are: every project has its own install of the panel, and Gerdr's session list holds every project's sessions, so
// picking them out of it by a tag (as first done) mixed one project's chats into another's (2026-11-30).
//
// The live-voice add-on can't call a panel function, so this panel writes its homeSession — per project (the
// setting's "scope": "project"): the chat the sidebar's call goes to in this project, the one last talked in, or a
// fresh one after FRESH of quiet. Every call is handled alike wherever it goes (the add-on's own voice-calls skill
// tells any agent how), so that is all the add-on needs to know of the chats.

import { diff, FILE, stored, workflow } from "./_config";
import { normalize } from "../ui/src/lib/settings";
import { DATA } from "./_user";
import { writeChatSystem } from "./_main";
import { L } from "./_i18n";

const STATE = `${DATA}/chats.json`;
/** Quiet this long, the sidebar's call starts a new chat rather than carry on the last one. */
export const FRESH = 6 * 3600_000;
const ADDON = "live-voice";

type Chat = {
  id: string;
  at: number;
  /** Something was said in it: once is enough, a sync doesn't read it again. A fresh one waits for its first message. */
  spoken?: boolean;
  /** Closed from its menu (chats.close): out of the list, never the sidebar call's; the conversation is kept. */
  closedAt?: number;
};

type State = {
  /** This install's chats, oldest first. Absent until the first read, which takes over the ones from before (migrate). */
  chats?: Chat[];
  /** What was last written to the add-on (or tried: error), so it's only written again when it changes. */
  home?: string;
  error?: string;
  /** A sync is starting a fresh chat: another one meanwhile doesn't start a second. */
  startingAt?: number;
};

function read(ctx: Ctx): { s: State; etag?: string; text?: string } {
  const st = ctx.fs.stat(STATE);
  if (!st) return { s: {} };
  const text = ctx.fs.read(STATE);
  try {
    return { s: JSON.parse(text), etag: st.etag, text };
  } catch {
    return { s: {}, etag: st.etag, text };
  }
}

/** Read, change, write back (only when changed); retried when another run wrote meanwhile (a trigger and the schedule). */
function update<T>(ctx: Ctx, fn: (s: State) => T): T {
  for (let i = 0; ; i++) {
    const { s, etag, text } = read(ctx);
    if (!s.chats) s.chats = migrate(ctx);
    const out = fn(s);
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

/**
 * The chats from before they were recorded here: sessions tagged superagent: "chat" that this install started (its
 * key in tags.panel), closed ones (tags.chatClosed) kept as closed. Once; from then on only this file says.
 */
function migrate(ctx: Ctx): Chat[] {
  return ctx.sessions
    .list({ tags: { superagent: "chat" } })
    .filter((x) => !x.id.includes(":") && x.tags?.panel === ctx.workspace.project)
    .map((x) => ({ id: x.id, at: x.updatedAt, ...(x.tags?.chatClosed ? { closedAt: Number(x.tags.chatClosed) || Date.now() } : {}) }))
    .sort((a, b) => a.at - b.at);
}

/** One of this install's chats (closed ones too: a question asked there is still answered there). */
export function isChat(ctx: Ctx, id?: string): boolean {
  return !!id && update(ctx, (s) => s.chats!.some((c) => c.id === id));
}

/** This install's open chats, as the page lists them: { id, spoken }. */
export function chatList(ctx: Ctx): { id: string; spoken: boolean }[] {
  return update(ctx, (s) => s.chats!.filter((c) => !c.closedAt).map((c) => ({ id: c.id, spoken: !!c.spoken })));
}

/** The open chats whose conversation still exists, most recently active first. */
function live(ctx: Ctx, s: State) {
  return s
    .chats!.filter((c) => !c.closedAt)
    .flatMap((c) => {
      const x = ctx.sessions.get(c.id);
      return x ? [{ chat: c, at: x.updatedAt }] : [];
    })
    .sort((a, b) => b.at - a.at);
}

/** Whether anything was said in it yet; remembered once true. */
function spokenIn(ctx: Ctx, c: Chat): boolean {
  if (!c.spoken && ctx.sessions.read(c.id, { last: 1 })?.length) c.spoken = true;
  return !!c.spoken;
}

/** Starts a chat's conversation as 设置 → 聊天会话 says (its own agent, not the secretary's), or carrying `from` on. */
async function startChat(ctx: Ctx, opts: { agent?: string; from?: string } = {}): Promise<string> {
  const w = workflow(ctx).chat;
  // Another agent than the setting's: its own defaults (a claude model means nothing to codex)
  const same = !opts.agent || opts.agent === w.agent;
  const sess = await ctx.sessions.start({
    cwd: ctx.workspace.dir,
    agent: opts.agent || w.agent || undefined,
    model: (same && w.model) || undefined,
    effort: (same && w.effort) || undefined,
    mode: (same && w.mode) || undefined,
    systemFile: await writeChatSystem(ctx),
    // For people reading the session list; which chats are this panel's is chats.json, not this tag
    tags: { superagent: "chat" },
    workspace: "none",
    ...(opts.from ? { continueFrom: opts.from } : {}),
  } as any);
  return sess.id;
}

/**
 * A chat to talk in: one nothing was said in yet if there is one on the agent chats run as now, else a new one,
 * titled by Gerdr after its first message. Not muted: the user is in it, a long answer finishing is news. An empty one
 * on another agent (the setting changed since) is closed: nothing is lost, and + would otherwise open the old agent.
 */
export async function freshChat(ctx: Ctx): Promise<string> {
  const want = workflow(ctx).chat.agent;
  const stale: string[] = [];
  const empty = update(ctx, (s) => {
    for (const x of live(ctx, s)) {
      if (spokenIn(ctx, x.chat)) continue;
      const agent = ctx.sessions.get(x.chat.id)?.agent;
      if (!want || !agent || agent === want) return x.chat.id;
      x.chat.closedAt = Date.now();
      stale.push(x.chat.id);
    }
    return undefined;
  });
  for (const id of stale) await ctx.sessions.close(id).catch(() => {});
  if (empty) return empty;
  const id = await startChat(ctx);
  update(ctx, (s) => void s.chats!.push({ id, at: Date.now() }));
  return id;
}

/**
 * Moves a chat to another agent: a new conversation carrying the old one on (Gerdr's continueFrom, as a task's
 * 更换 agent), listed in its place; the old one is closed (kept as a chat, so a question asked there is still
 * answered there). New chats follow the pick too (设置 → 聊天会话), the secretary keeps its own.
 */
export async function switchChat(ctx: Ctx, id: string, agent: string): Promise<string> {
  const c = read(ctx).s.chats?.find((x) => x.id === id);
  if (!c || c.closedAt) throw new Error(L("不是这个项目秘书开着的聊天会话", "Not an open chat of this project's secretary"));
  const from = ctx.sessions.get(id);
  if (!from) throw new Error(L("找不到这条聊天会话", "This chat isn't there"));
  if (!agent || agent === from.agent) throw new Error(L("请选择另一个 agent", "Pick another agent"));
  if (from.status === "running" || from.status === "waiting") throw new Error(L("请先等它这一轮说完，再更换 agent", "Wait for it to finish this turn before switching agents"));
  const cur = workflow(ctx).chat;
  const st = stored(ctx);
  if (cur.agent !== agent && !st.broken) {
    const next = normalize({ ...st.raw, chat: { agent } });
    ctx.fs.write(FILE, JSON.stringify(diff(next), null, 2) + "\n", st.etag ? { etag: st.etag } : undefined);
  }
  const spoken = spokenIn(ctx, c);
  const next = await startChat(ctx, spoken ? { from: id } : {});
  update(ctx, (s) => {
    const old = s.chats!.find((x) => x.id === id);
    if (old) old.closedAt = Date.now();
    s.chats!.push({ id: next, at: Date.now(), ...(spoken ? { spoken: true } : {}) });
  });
  await ctx.sessions.close(id).catch(() => {});
  return next;
}

/** Closes a chat: out of the list and never the sidebar call's; its agent stops, the conversation is kept. */
export async function closeChat(ctx: Ctx, id: string) {
  const ok = update(ctx, (s) => {
    const c = s.chats!.find((x) => x.id === id);
    if (c) c.closedAt = Date.now();
    return !!c;
  });
  if (!ok) throw new Error(L("不是这个项目秘书的聊天会话", "Not a chat of this project's secretary"));
  await ctx.sessions.close(id).catch(() => {});
}

/** The Gerdr project this install belongs to: its key is "<project>/<panel>". */
const projectOf = (ctx: Ctx) => ctx.workspace.project.split("/")[0];

/**
 * Points the live-voice add-on's homeSession for this project at the right chat (DESIGN.md「插件怎么知道打给哪条」):
 * the one last talked in while that was less than FRESH ago, else a fresh one. Run on every change of a chat
 * (triggers/chats.json) and on a schedule (schedules/chats.json: going quiet has no event). Writes only when it
 * changes; without the add-on it does nothing more.
 */
export async function syncChats(ctx: Ctx): Promise<{ home: string; wrote: boolean; error?: string }> {
  // The rules follow the settings and the user's memory, as the main one's do (read again when its agent restarts)
  await writeChatSystem(ctx);
  const picked = update(ctx, (s): { home: string; start?: boolean } => {
    const all = live(ctx, s);
    const last = all.find((x) => spokenIn(ctx, x.chat));
    if (last && Date.now() - last.at < FRESH) return { home: last.chat.id };
    const empty = all.find((x) => !x.chat.spoken);
    if (empty) return { home: empty.chat.id };
    if (s.startingAt && Date.now() - s.startingAt < 60_000) return { home: s.home ?? "" };
    s.startingAt = Date.now();
    return { home: "", start: true };
  });
  let home = picked.home;
  if (picked.start) {
    home = await freshChat(ctx);
    update(ctx, (s) => void (s.startingAt = undefined));
  }
  const s = read(ctx).s;
  if (!home || s.home === home) return { home, wrote: false, error: s.error };
  const r = await ctx
    .exec("gerdr", ["addon", "config", ADDON, `homeSession=${home}`, "--project", projectOf(ctx)], { timeout: 20_000 })
    .catch((e: any) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }) as ExecResult);
  const error = r.code === 0 ? undefined : (r.stderr || r.stdout || L("gerdr addon config 失败", "gerdr addon config failed")).trim().slice(0, 300);
  if (error) ctx.log(`没能更新 ${ADDON} 的设置：${error}`);
  update(ctx, (x) => Object.assign(x, { home, error }));
  return { home, wrote: !error, error };
}
