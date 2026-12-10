// Events into the Superagent: the 触发器 settings page and the function its triggers run.
//
// Which events come in is the user's choice, kept as Gerdr trigger files (triggers/inbox-*.json), one per source:
// the page writes them, Gerdr runs inbox.onEvent for each matching event. Nothing here names a source: the choices
// come from ctx.events.catalog() (what the installed add-ons emit, what came lately), so someone without Slack sees
// no Slack and a Feishu add-on shows up by itself. What happens to an event is _main.ts: the gate (who may ask, the
// trigger's `allow`), a task following its conversation, or the main session's judgement.

import { load } from "./_store";
import { compact, evaluate, followUp, followWhy, onMine, record, routeOf, state } from "./_main";
import { onAssignEvent } from "./assign";
import { L, setLang } from "./_i18n";

// Which events this person takes in is theirs: their trigger files live in user/triggers/ (Gerdr reads them beside the
// panel's own triggers/, like triggers/mr.json)
const DIR = "user/triggers";
const PREFIX = "inbox-";
const FN = "inbox.onEvent";

/** scopes: parts of it the add-on says can be taken alone (the email add-on's mailboxes), as key patterns. */
type Source = { on: string; title?: string; description?: string; addon?: string; canReply?: boolean; seen?: number; scopes?: { key: string; title?: string }[] };

function events(ctx: Ctx): any {
  const e = (ctx as any).events;
  if (!e?.catalog) throw new Error(L("这个 Gerdr 还没有事件功能：升级 Gerdr 后再用", "This Gerdr has no events yet: update Gerdr first"));
  return e;
}

/** triggers/inbox-<slug>.json for a source/kind ("slack/dm" → inbox-slack-dm.json). */
function fileOf(on: string) {
  return `${DIR}/${PREFIX}${on.replace(/[^A-Za-z0-9._-]+/g, "-")}.json`;
}

type Ours = { path: string; key?: string; allow?: string[]; deny?: string[] };

function ours(ctx: Ctx): Record<string, Ours> {
  const out: Record<string, Ours> = {};
  if (!ctx.fs.stat(DIR)) return out;
  for (const f of ctx.fs.list(DIR)) {
    const name = f.path.split("/").pop() ?? "";
    if (!name.startsWith(PREFIX) || !name.endsWith(".json")) continue;
    try {
      const t = JSON.parse(ctx.fs.read(f.path));
      if (t.fn === FN && t.on) out[t.on] = { path: f.path, key: t.key, allow: Array.isArray(t.input?.allow) ? t.input.allow : undefined, deny: Array.isArray(t.input?.deny) ? t.input.deny : undefined };
    } catch {
      // a broken file is Gerdr's to report (gerdr panel triggers)
    }
  }
  return out;
}

type Builtin = { id: string; on: string; name?: string; key?: string; fn?: string; off?: boolean; fixed?: boolean };

/**
 * Only a built-in trigger that takes messages in (inbox.onEvent) is the person's to switch off. The others are the
 * board's own machinery (tasks.sync on gerdr/session.*: cards and the inbox following the workers): off, the board only
 * catches up on the 5-minute schedule, nobody chose that on purpose, and the page showed it with the same "收进来"
 * box as a Slack source (2026-11-24, the user: "这里不应该可以关闭才对").
 */
function switchable(t: { fn?: string }) {
  return t.fn === FN;
}

/**
 * The panel's own triggers (triggers/*.json, shipped with it, like mr.json): on unless this person switched one off.
 * Off is their copy in user/triggers/ (Gerdr reads it over the panel's) marked `"off": true` (Gerdr then neither runs
 * it nor counts it as a subscription), and `input.off`, which onEvent takes as "not taking these" on a Gerdr from
 * before triggers had a switch.
 */
export function builtin(input: unknown, ctx: Ctx): Builtin[] {
  setLang(ctx);
  const out: Builtin[] = [];
  for (const f of ctx.fs.stat("triggers") ? ctx.fs.list("triggers") : []) {
    const name = f.path.split("/").pop() ?? "";
    if (f.dir || !name.endsWith(".json")) continue;
    try {
      const t = JSON.parse(ctx.fs.read(f.path));
      const own = `${DIR}/${name}`;
      const mineT = ctx.fs.stat(own) ? JSON.parse(ctx.fs.read(own)) : null;
      let off = !!mineT && (!!mineT.off || !!mineT.input?.off);
      // Switched off before it stopped being switchable: back on (the copy only ever held the switch)
      if (off && !switchable(t)) {
        ctx.fs.trash(own);
        off = false;
      }
      if (t.on) out.push({ id: name.slice(0, -5), on: t.on, name: t.name, key: t.key, fn: t.fn, ...(off ? { off } : {}), ...(switchable(t) ? {} : { fixed: true }) });
    } catch {
      // a broken file is Gerdr's to report (gerdr panel triggers)
    }
  }
  return out;
}

/** Switches one of the panel's own triggers off (this person's copy marked off) or back on (the copy removed): { id, on }. */
export function setBuiltin(input: { id: string; on: boolean }, ctx: Ctx) {
  setLang(ctx);
  const id = input?.id ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || !ctx.fs.stat(`triggers/${id}.json`)) throw new Error(L("面板没有自带的触发器 {id}", "The panel has no built-in trigger {id}", { id }));
  const own = `${DIR}/${id}.json`;
  if (!input.on && !switchable(JSON.parse(ctx.fs.read(`triggers/${id}.json`)))) throw new Error(L("这个触发器是看板自己运转要用的，不能关", "The panel needs this trigger to work: it can't be turned off"));
  if (input.on) {
    if (ctx.fs.stat(own)) ctx.fs.trash(own);
    return { id, off: false };
  }
  const t = JSON.parse(ctx.fs.read(`triggers/${id}.json`));
  // Gerdr's own switch (no runs, and no subscription for on-demand sources), and the old one for a Gerdr before it
  t.off = true;
  t.input = { ...(t.input ?? {}), off: true };
  ctx.fs.mkdir(DIR);
  ctx.fs.write(own, JSON.stringify(t, null, 2) + "\n");
  return { id, off: true };
}

/** "gitlab/*" matches "gitlab/mr.merged": a trigger's on, as Gerdr reads it. */
function covers(on: string, what: string) {
  return new RegExp(`^${on.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(what);
}

/**
 * For the 触发器 page: every source one can subscribe to, and whether it makes tasks now. `by`: one of the panel's
 * own triggers already takes it (the page shows that instead of a switch: turning it on too would take it twice).
 */
export function sources(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const on = ours(ctx);
  const own = builtin(input, ctx);
  const list: (Source & { enabled: boolean; key?: string; allow?: string[]; deny?: string[]; by?: string })[] = (events(ctx).catalog() as Source[]).map((s) => ({
    ...s,
    enabled: !!on[s.on],
    key: on[s.on]?.key,
    allow: on[s.on]?.allow,
    deny: on[s.on]?.deny,
    by: on[s.on] ? undefined : own.find((b) => !b.off && covers(b.on, s.on))?.name,
  }));
  // Turned on earlier for a source that's gone from the catalog (its add-on removed): still listed, so it can be turned off
  for (const [k, v] of Object.entries(on)) if (!list.some((s) => s.on === k)) list.push({ on: k, enabled: true, key: v.key, allow: v.allow, deny: v.deny });
  return list;
}

/**
 * Turns a source on (writes its trigger) or off (removes it): { on, enabled, key?, title?, allow?, deny? }.
 * `allow`: who may ask for work through it, as the source names them (event.actor: a Slack member id or display name).
 * Empty = whoever the source lets through (the Slack add-on has its own list). `deny`: who never may, named the same
 * way, checked after `allow` (2026-11-11: most let through, a few bots or people kept out).
 */
export function setSource(input: { on: string; enabled: boolean; key?: string; title?: string; allow?: string[] | string; deny?: string[] | string }, ctx: Ctx) {
  setLang(ctx);
  if (!/^[A-Za-z0-9._*-]+\/[A-Za-z0-9._*-]+$/.test(input?.on ?? "")) throw new Error(L("事件写成 来源/类型：", "Write the event as source/kind: ") + (input?.on ?? ""));
  const cur = ours(ctx)[input.on];
  const p = cur?.path ?? fileOf(input.on);
  if (!input.enabled) {
    if (cur) ctx.fs.trash(cur.path);
    return { on: input.on, enabled: false };
  }
  const t: Record<string, unknown> = { on: input.on, fn: FN, name: `${input.title || input.on} → Superagent` };
  if (input.key?.trim()) t.key = input.key.trim();
  const names = (v?: string[] | string) => (Array.isArray(v) ? v : (v ?? "").split(/[,，\s]+/)).map((x) => String(x).trim()).filter(Boolean);
  const allow = names(input.allow);
  const deny = names(input.deny);
  const extra: Record<string, unknown> = {};
  if (allow.length) extra.allow = allow;
  if (deny.length) extra.deny = deny;
  if (Object.keys(extra).length) t.input = extra;
  ctx.fs.write(p, JSON.stringify(t, null, 2) + "\n");
  return { on: input.on, enabled: true, key: t.key, allow, deny };
}

/**
 * A trigger's run (dsh-superagent's flow, _main.ts). A message in a conversation some task follows goes to that
 * task's worker first, whoever sent it: it's context for work already allowed, and grants nothing new (dsh: a
 * Subscription bypasses the gate). Anything else passes the gate (`allow` / `deny` in the trigger file: who may ask
 * through this source) and goes to the main session, which decides whether it's work. Every event is logged in 去向,
 * and a repeated event is handled once.
 */
export async function onEvent(input: { event: GerdrEvent; trigger?: string; allow?: string[]; deny?: string[]; off?: boolean }, ctx: Ctx) {
  setLang(ctx);
  const e = input?.event;
  if (!e?.id) throw new Error("没有事件（这个函数由 triggers/*.json 调用）");
  // One of the panel's own triggers this person switched off (setBuiltin)
  if (input.off) return { off: true };
  const { store } = load(ctx);
  if (store.tasks.some((t) => t.origin?.id === e.id || t.followups?.includes(e.id)) || state(ctx).items.some((x) => x.event.id === e.id)) return { duplicate: true };
  // Work asked of the user (data.assign) and what became of it (data.update): theirs to decide, not the secretary's
  const as = await onAssignEvent(ctx, e);
  if (as.handled) {
    const it = record(ctx, compact(e), { state: as.task ? "delivered" : "filtered", tasks: as.task ? [as.task] : undefined, reason: as.note });
    return { item: it.id, assign: as };
  }
  const ev = compact(e);
  // The user's own words there: never new work, only for the tasks following the conversation
  if (ev.me) {
    const it = await onMine(ctx, ev, store.tasks);
    return { item: it.id, mine: true, state: it.state };
  }
  // A conversation some task is in: straight to the task(s) following it, or to the secretary (routeOf says which, and why)
  const { owners, known, straight } = routeOf(ctx, store.tasks, ev);
  if (!straight && known.length) {
    const it = record(ctx, ev, { state: "pending", sentAt: Date.now() });
    await evaluate(ctx, [it.id], store.tasks);
    return { item: it.id, pending: true, followUpOf: owners.map((t) => t.id) };
  }
  if (owners.length) {
    for (const t of owners) await followUp(ctx, t.id, ev);
    const it = record(ctx, ev, { state: "delivered", tasks: owners.map((t) => t.id), via: owners.map((t) => ({ task: t.id, why: followWhy(t, ev) })) });
    return { item: it.id, delivered: it.tasks };
  }
  const allow = input.allow ?? [];
  if (allow.length && ![ev.actor, ev.who].some((w) => w && allow.includes(w))) {
    const it = record(ctx, ev, { state: "filtered", reason: L("{who} 不在「只收这些人」里", "{who} isn't in \"only from these people\"", { who: ev.who || ev.actor || L("发送人不明", "Unknown sender") }) });
    return { item: it.id, filtered: true };
  }
  const deny = input.deny ?? [];
  if (deny.length && [ev.actor, ev.who].some((w) => w && deny.includes(w))) {
    const it = record(ctx, ev, { state: "filtered", reason: L("{who} 在「不收这些人」里", "{who} is in \"not from these people\"", { who: ev.who || ev.actor || "" }) });
    return { item: it.id, filtered: true };
  }
  const it = record(ctx, ev, { state: "pending", sentAt: Date.now() });
  await evaluate(ctx, [it.id], store.tasks);
  return { item: it.id, pending: true };
}
