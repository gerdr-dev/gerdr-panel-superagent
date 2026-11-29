// The secretary's chat conversations (DESIGN.md「秘书会话组」): the same secretary as its main conversation (_main.ts)
// — its persona, the user's memory, the panel's commands — without the outside messages, which go to the main one
// only. For chatting, looking into things, a quick question, a voice call; no status, nothing to accept. Sessions
// tagged superagent: "chat", listed under the 秘书 row. A helper file: chats.ts is what the page and triggers call.
//
// The live-voice add-on can't call a panel function or see a session's tags, so this panel writes its settings:
// homeSession (the one the sidebar's call goes to: the chat last talked in, or a fresh one after FRESH of quiet) and
// homeSessions (the recent chats: a call from one's own composer is treated the same way, briefing and transcript).

import { workflow } from "./_config";
import { DATA } from "./_user";
import { mains, writeChatSystem } from "./_main";

const STATE = `${DATA}/chats.json`;
/** Quiet this long, the sidebar's call starts a new chat rather than carry on the last one. */
export const FRESH = 6 * 3600_000;
/** Chats the add-on is told about (homeSessions). */
const HOMES = 30;
const ADDON = "live-voice";

type State = {
  /** What was last written to the add-on (or tried: error), so it's only written again when it changes. */
  home?: string;
  homes?: string;
  error?: string;
  /** Chats that have been spoken in: once is enough, so each sync doesn't read every one again. */
  spoken?: string[];
  /** A sync is starting a fresh chat: another one meanwhile doesn't start a second. */
  startingAt?: number;
};

function load(ctx: Ctx): State {
  try {
    return ctx.fs.stat(STATE) ? JSON.parse(ctx.fs.read(STATE)) : {};
  } catch {
    return {};
  }
}

function save(ctx: Ctx, s: State) {
  const next = JSON.stringify(s, null, 2);
  const st = ctx.fs.stat(STATE);
  if (st && ctx.fs.read(STATE) === next) return;
  ctx.fs.write(STATE, next);
}

export function isChat(ctx: Ctx, id?: string): boolean {
  return !!id && (ctx.sessions.get(id) as any)?.tags?.superagent === "chat";
}

/** This computer's chats, most recently active first. */
export function chats(ctx: Ctx) {
  return ctx.sessions.list({ tags: { superagent: "chat" } }).filter((s) => !s.id.includes(":"));
}

/** Whether anything was said in it yet (a fresh one waits for its first message: + and the call use it first). */
function spokenIn(ctx: Ctx, s: State, id: string): boolean {
  if (s.spoken?.includes(id)) return true;
  const said = !!ctx.sessions.read(id, { last: 1 })?.length;
  if (said) s.spoken = [...(s.spoken ?? []), id].slice(-200);
  return said;
}

/**
 * A chat to talk in: one nothing was said in yet if there is one, else a new one, run as the secretary is (设置 →
 * 秘书), titled by Gerdr after its first message. Not muted: the user is in it, a long answer finishing is news.
 */
export async function freshChat(ctx: Ctx): Promise<string> {
  const s = load(ctx);
  const empty = chats(ctx).find((c) => !spokenIn(ctx, s, c.id));
  save(ctx, s);
  if (empty) return empty.id;
  const r = workflow(ctx).router;
  const sess = await ctx.sessions.start({
    cwd: ctx.workspace.dir,
    agent: r.agent || undefined,
    model: r.model || undefined,
    effort: r.effort || undefined,
    mode: r.mode || undefined,
    systemFile: await writeChatSystem(ctx),
    tags: { superagent: "chat" },
    workspace: "none",
  } as any);
  return sess.id;
}

/**
 * Points the live-voice add-on at the right chat (DESIGN.md「插件怎么知道打给哪条」): the one last talked in while
 * that was less than FRESH ago, else a fresh one. Run on every change of a chat (triggers/chats.json) and on a
 * schedule (schedules/chats.json: going quiet has no event). Writes the add-on's settings only when they change;
 * without the add-on it does nothing more.
 */
export async function syncChats(ctx: Ctx): Promise<{ home: string; homes: string[]; wrote: boolean; error?: string }> {
  // The rules follow the settings and the user's memory, as the main one's do (read again when its agent restarts)
  await writeChatSystem(ctx);
  const s = load(ctx);
  const all = chats(ctx);
  const talked = all.filter((c) => spokenIn(ctx, s, c.id));
  const last = talked[0];
  let home = last && Date.now() - last.updatedAt < FRESH ? last.id : "";
  if (!home) {
    const empty = all.find((c) => !talked.includes(c));
    if (empty) home = empty.id;
    else if (s.startingAt && Date.now() - s.startingAt < 60_000) home = s.home ?? "";
    else {
      save(ctx, { ...s, startingAt: Date.now() });
      home = await freshChat(ctx);
      Object.assign(s, load(ctx), { startingAt: undefined });
    }
  }
  const homes = [...new Set([home, ...talked.map((c) => c.id)].filter(Boolean))].slice(0, HOMES);
  const joined = homes.join(",");
  if (!home || (s.home === home && s.homes === joined)) {
    save(ctx, s);
    return { home, homes, wrote: false, error: s.error };
  }
  const error = await writeAddon(ctx, home, joined, [...mains(ctx), ...all.map((c) => c.id), s.home ?? ""]);
  if (error) ctx.log(`没能更新 ${ADDON} 的设置：${error}`);
  save(ctx, { ...s, home, homes: joined, error });
  return { home, homes, wrote: !error, error };
}

const failed = (r: { stdout?: string; stderr?: string }) => (r.stderr || r.stdout || "gerdr addon config 失败").trim().slice(0, 300);

/**
 * Writes the add-on's two settings; an error in words, or undefined. Only while its homeSession is unset or one of
 * this panel's own conversations (`ours`): another install of this panel (another project's) or the person may have
 * pointed it elsewhere, and two panels each writing their own would take turns overwriting it.
 */
async function writeAddon(ctx: Ctx, home: string, homes: string, ours: string[]): Promise<string | undefined> {
  const run = (args: string[]) =>
    ctx.exec("gerdr", ["addon", "config", ADDON, ...args], { timeout: 20_000 }).catch((e: any) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }) as ExecResult);
  const now = await run([]);
  if (now.code !== 0) return failed(now);
  let cur = "";
  try {
    cur = String(JSON.parse(now.stdout).settings?.find((x: any) => x.key === "homeSession")?.value ?? "").trim();
  } catch {
    return `读不懂 ${ADDON} 的设置`;
  }
  if (cur && !ours.includes(cur)) return `${ADDON} 的默认会话指向 ${cur}，不是这个面板的会话，没改`;
  const r = await run([`homeSession=${home}`, `homeSessions=${homes}`]);
  return r.code === 0 ? undefined : failed(r);
}
