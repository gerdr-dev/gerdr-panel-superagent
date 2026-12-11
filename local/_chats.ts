// The secretary's chat conversations (DESIGN.md「秘书会话组」): the same secretary as its main conversation (_main.ts)
// — its persona, the user's memory, the panel's commands — without the outside messages, which go to the main one
// only. For chatting, looking into things, a quick question, a voice call; no status, nothing to accept. Listed
// under the 秘书 row. A helper file: chats.ts is what Gerdr and the triggers call.
//
// The secretary is a bot (intakes/secretary.json), and its chats are that bot's conversations, Gerdr's (the person,
// 2026-12-11: 「秘书也是 bot……一样的代码，一样的结果，以后维护也只需要一套」): tagged bot=<this install's key>:secretary,
// listed, reused by +, closed (botClosed) and moved to another agent by Gerdr (core BotChats, /api/bots/*), as every
// bot's are. The key carries the project, so one project's chats never show in another's (why chats.json existed:
// a bare tag superagent: chat mixed them, 2026-11-30). What stays here: how a chat starts (its agent from 设置 →
// 聊天会话, its system file), and the live-voice add-on's homeSession.
//
// The live-voice add-on can't call a panel function, so this panel writes its homeSession — per project (the
// setting's "scope": "project"): the chat the sidebar's call goes to in this project, the one last talked in, or a
// fresh one after FRESH of quiet. Every call is handled alike wherever it goes (the add-on's own voice-calls skill
// tells any agent how), so that is all the add-on needs to know of the chats.

import { workflow } from "./_config";
import { DATA } from "./_user";
import { writeChatSystem } from "./_main";
import { L } from "./_i18n";

const STATE = `${DATA}/chats.json`;
/** Quiet this long, the sidebar's call starts a new chat rather than carry on the last one. */
export const FRESH = 6 * 3600_000;
const ADDON = "live-voice";

/** The chats as this file once listed them (before they were Gerdr's bot conversations): read once, to tag them. */
type OldChat = { id: string; at: number; spoken?: boolean; closedAt?: number };

type State = {
  /** The old record, gone once its chats are tagged (`bots`). */
  chats?: OldChat[];
  /** The chats are Gerdr's bot conversations now: tagged, the old record dropped. */
  bots?: boolean;
  /** What was last written to the add-on (or tried: error), so it's only written again when it changes. */
  home?: string;
  error?: string;
  /** A sync is starting a fresh chat: another one meanwhile doesn't start a second. */
  startingAt?: number;
};

/** The secretary's key as a bot, its chats' bot tag: "<project>/<panel>:secretary" (intakes/secretary.json). */
export const chatsKey = (ctx: Ctx) => `${ctx.workspace.project}:secretary`;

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
 * Once: the chats this file listed (or, older still, the sessions tagged superagent: "chat" this install started)
 * become the bot's conversations, tagged bot=<key>, closed ones botClosed, so Gerdr lists and closes them as every
 * bot's. Then the old record goes.
 */
function toBots(ctx: Ctx) {
  const { s } = read(ctx);
  if (s.bots) return;
  const key = chatsKey(ctx);
  const old: OldChat[] =
    s.chats ??
    ctx.sessions
      .list({ tags: { superagent: "chat" } })
      .filter((x) => !x.id.includes(":") && x.tags?.panel === ctx.workspace.project)
      .map((x) => ({ id: x.id, at: x.updatedAt, ...(x.tags?.chatClosed ? { closedAt: Number(x.tags.chatClosed) || Date.now() } : {}) }));
  for (const c of old) {
    if (!ctx.sessions.get(c.id)) continue;
    try {
      ctx.sessions.tag(c.id, { bot: key, ...(c.closedAt ? { botClosed: String(c.closedAt) } : {}) });
    } catch (e: any) {
      ctx.log(`chats: tagging ${c.id}: ${e?.message ?? e}`);
    }
  }
  update(ctx, (x) => {
    x.bots = true;
    delete x.chats;
  });
}

/** One of this install's chats (closed ones too: a question asked there is still answered there). */
export function isChat(ctx: Ctx, id?: string): boolean {
  if (!id) return false;
  toBots(ctx);
  const tags = ctx.sessions.get(id)?.tags;
  // Not the main conversation: it is the secretary bot's too (botMain), the one outside messages come into
  return tags?.bot === chatsKey(ctx) && !tags?.botMain;
}

/** The open chats, most recently active first. */
function live(ctx: Ctx) {
  toBots(ctx);
  return ctx.sessions
    .list({ tags: { bot: chatsKey(ctx) } })
    .filter((x) => !x.tags?.botClosed && !x.tags?.botMain)
    .map((x) => ({ id: x.id, at: x.updatedAt, agent: x.agent }))
    .sort((a, b) => b.at - a.at);
}

/** Whether anything was said in it yet. */
function spokenIn(ctx: Ctx, id: string): boolean {
  return !!ctx.sessions.read(id, { last: 1 })?.length;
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
    // bot: the secretary's conversations as a bot (Gerdr lists and closes them); superagent: for people reading the list
    tags: { superagent: "chat", bot: chatsKey(ctx) },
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
  for (const x of live(ctx)) {
    if (spokenIn(ctx, x.id)) continue;
    if (!want || !x.agent || x.agent === want) return x.id;
    ctx.sessions.tag(x.id, { botClosed: String(Date.now()) });
    await ctx.sessions.close(x.id).catch(() => {});
  }
  return await startChat(ctx);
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
  const all = live(ctx);
  const picked = update(ctx, (s): { home: string; start?: boolean } => {
    const last = all.find((x) => spokenIn(ctx, x.id));
    if (last && Date.now() - last.at < FRESH) return { home: last.id };
    const empty = all.find((x) => !spokenIn(ctx, x.id));
    if (empty) return { home: empty.id };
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
