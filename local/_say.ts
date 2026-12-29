// What goes out to people in a chat in the user's name: send_message, the drafts they send, the "taken" reply. With
// 设置 → 外面来的消息 → 消息脚注 filled in, each ends with that line ("Claude 代发"), so the other side knows an agent
// wrote it (the user, 2026-12-17, after a colleague's messages that do). Not the words they type to someone themselves
// (tasks.reply), nor what goes to another panel (assign.ts), which isn't a chat.

import { workflow } from "./_config";

export type FooterWho = { agent?: string; session?: string; role?: "router" | "worker" };

const AGENT_VAR = "{agent}";

function listedAgents(ctx: Ctx): Array<{ id: string; name?: string }> {
  try {
    const raw = ctx.sessions.agents();
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function labelFor(agents: Array<{ id: string; name?: string }>, id?: string): string {
  const key = (id ?? "").trim();
  if (!key) return "AI";
  const a = agents.find((x) => x.id === key);
  const name = (a?.name ?? "").trim();
  // Built-in Claude Code displays as "Claude" in short footers unless the user renamed it
  if (key === "claude" && (!name || name === "Claude Code")) return "Claude";
  return name || key;
}

function sessionAgent(ctx: Ctx, id?: string): string {
  if (!id) return "";
  try {
    return ctx.sessions.get(id)?.agent?.trim() ?? "";
  } catch {
    return "";
  }
}

export function footerOf(ctx: Ctx, who?: FooterWho): string {
  const tpl = workflow(ctx).footer;
  if (!tpl || !tpl.includes(AGENT_VAR)) return tpl;
  const cfg = workflow(ctx);
  const agentId =
    sessionAgent(ctx, who?.session) ||
    who?.agent?.trim() ||
    (!who ? sessionAgent(ctx, (ctx as any).caller?.session) : "") ||
    (who?.role === "router" ? cfg.router.agent : cfg.worker.agent) ||
    cfg.router.agent ||
    "";
  const agents = listedAgents(ctx);
  const fallbackId = agentId || agents[0]?.id;
  return tpl.split(AGENT_VAR).join(labelFor(agents, fallbackId));
}

/** Every footer this panel's agents could have appended, so echo matching strips the right one (_main.ts sentBy). */
export function possibleFooters(ctx: Ctx): string[] {
  const tpl = workflow(ctx).footer;
  if (!tpl) return [];
  if (!tpl.includes(AGENT_VAR)) return [tpl];
  const agents = listedAgents(ctx);
  const labels = new Set<string>(["AI", "Claude", ...agents.map((a) => labelFor(agents, a.id))]);
  return [...labels].map((l) => tpl.split(AGENT_VAR).join(l));
}

/**
 * ctx.events.reply plus the footer. The footer is the text's last paragraph, which every source can send, and is named
 * in data.footer as well: a source that can draw it smaller (slack-me: Slack's grey context line) takes it off the text.
 */
export function sayTo(ctx: Ctx, to: unknown, text: string, wait = 0, who?: FooterWho, files?: string[]) {
  const footer = footerOf(ctx, who);
  const ev = (ctx as any).events;
  const opts = wait > 0 ? { wait } : undefined;
  const more = files?.length ? { files } : {};
  return footer ? ev.reply(to, `${text}\n\n${footer}`, { ...more, footer }, opts) : ev.reply(to, text, more, opts);
}

/**
 * send_message's files, as absolute paths of files that are there. Refused when the source they go to doesn't say it
 * takes files (`takesFiles` in the reply address of its events): it would post the words and drop the files silently.
 */
export function checkFiles(ctx: Ctx, to: { source: string; reply?: { data?: unknown } }, files?: unknown): string[] | undefined {
  if (files === undefined || files === null) return undefined;
  // A conversation opened before send_message had files doesn't know its type, and its list arrives as a string
  if (typeof files === "string") {
    const one = files.trim();
    try {
      files = one.startsWith("[") ? JSON.parse(one) : one ? [one] : [];
    } catch {
      throw new Error("files: a list of absolute paths");
    }
  }
  if (!Array.isArray(files) || files.some((f) => typeof f !== "string" || !f.trim())) throw new Error("files: a list of absolute paths");
  if (!files.length) return undefined;
  const paths = files.map((f: string) => {
    const p = f.trim();
    if (!/^(\/|~\/|[A-Za-z]:[\\/])/.test(p)) throw new Error(`files: "${p}" isn't an absolute path`);
    const st = ctx.dirs.stat(p);
    if (!st) throw new Error(`files: nothing at ${p}`);
    if (st.dir) throw new Error(`files: ${p} is a folder`);
    return st.path || p;
  });
  const takes = (r?: { data?: unknown }) => (r?.data as { takesFiles?: boolean } | undefined)?.takesFiles === true;
  // An event kept from before its add-on took files doesn't say so: what came from that source lately does
  if (!takes(to.reply) && !ctx.events.list({ since: Date.now() - 30 * 86_400_000, limit: 1000 }).some((e) => e.source === to.source && takes(e.reply)))
    throw new Error(`Nothing was sent or drafted: ${to.source} hasn't said it takes files (its add-on can't, or no message came in since it could). Send the words without files, and tell the user which files to send there themselves.`);
  return paths;
}

/**
 * How long a send that someone watches (the 发送 button, an agent's send_message) waits for the add-on delivering it
 * to say it went out. Under the 3 minutes an agent's panel tool call may take; past it the message isn't called
 * failed (the add-on may still be retrying), only not confirmed yet.
 */
export const SEND_WAIT = 120_000;

/**
 * How a send went (Gerdr's receipts, ctx.events.reply's wait). none: nothing answers for that source (an add-on
 * without receipts, an older Gerdr), so it's taken as sent, as before. timeout: not confirmed yet; event: its id, to
 * look again with ctx.events.receipt.
 */
export type Delivery = { state: "none" | "pending" | "done" | "failed" | "timeout"; error?: string; link?: string; event?: string };

/**
 * sayTo for a send someone watches: waits until it's in the chat (or not). Every send used to show "sent" the moment
 * it was emitted; on 2026-12-18 one to a Slack channel had failed and one went out three minutes late, both shown as
 * sent, and the worker posted the late one again by hand.
 */
export function deliverTo(ctx: Ctx, to: unknown, text: string, who?: FooterWho, files?: string[]): Delivery {
  const r = sayTo(ctx, to, text, SEND_WAIT, who, files);
  return toDelivery(r?.receipt, r?.event?.id);
}

/** A receipt as a Delivery; a late look (ctx.events.receipt) gives the same shape. */
export function toDelivery(rc: any, event?: string): Delivery {
  const state = (rc?.state ?? "none") as Delivery["state"];
  return { state, ...(rc?.error ? { error: String(rc.error) } : {}), ...(rc?.data?.link ? { link: String(rc.data.link) } : {}), ...(event ? { event } : {}) };
}

/** A send still not confirmed (a wait that timed out): how it stands now, without waiting. */
export function lookAgain(ctx: Ctx, event: string): Delivery {
  const ev = (ctx as any).events;
  return ev?.receipt ? toDelivery(ev.receipt(event), event) : { state: "none" };
}
