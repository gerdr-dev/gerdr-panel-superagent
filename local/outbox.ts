// What a worker says to the people in a chat its task follows (board.ts send_message), when 设置 → 回话 is "review":
// the words wait as a card in the worker's chat (ui/src/cards.tsx "task-outgoing") and on the task's card, and the user
// sends them or lets them go. Unlike ask_human nothing waits on it: the worker carries on without a turn of its own for
// the user's choice, but hears it with its next message (sessions.note): not told, it went on saying "the draft still
// waits for you" after the user had sent it (t461, 2026-12-02). DESIGN.md「回话先过目」.

import { footerOf, sayTo } from "./_say";
import { find, load, note, noticeAgent, update, type Outgoing, type Task } from "./_store";
import { outgoingState } from "./_cardstate";
import { L, T, setLang } from "./_i18n";
import { SEC, secDrafts, secSettle, tellSecretary } from "./_secout";

function split(ref: string): [string, string] {
  const [task, id] = String(ref ?? "").split("~");
  if (!task || !id) throw new Error(L("不认识的待发送消息：", "Unknown message to send: ") + ref);
  return [task, id];
}

function done(state: string) {
  return state === "sent" ? L("已经发过了", "Sent already") : state === "withdrawn" ? L("worker 已经撤回了这条（过时了）", "The worker took this back (out of date)") : L("已经选了不发", "You chose not to send it");
}

/** The card asks how one stands: { ref: "t5~o1" } → { state, text, where, doneAt, edited } or { state: "missing" }. */
export function status(input: { ref: string }, ctx: Ctx) {
  setLang(ctx);
  const [task, id] = split(input?.ref);
  if (task === SEC) return outgoingState(secDrafts(ctx).find((x) => x.id === id), footerOf(ctx));
  const t = load(ctx).store.tasks.find((x) => x.id === task);
  return outgoingState(t?.outbox?.find((x) => x.id === id), footerOf(ctx));
}

/**
 * The user sends it: { ref, text? } (text: their own wording instead). Sent through the message's own reply address,
 * the same way for every source. The worker hears it with its next message.
 */
export async function send(input: { ref: string; text?: string }, ctx: Ctx) {
  setLang(ctx);
  const [task, id] = split(input?.ref);
  if (task === SEC) return sendSec(id, input, ctx);
  const t = find(load(ctx).store, task);
  const o = t.outbox?.find((x) => x.id === id);
  if (!o) throw new Error(L("{r} 不在了", "{r} is gone", { r: input.ref }));
  if (o.state !== "pending") throw new Error(done(o.state));
  const text = (input.text ?? o.text).trim();
  if (!text) throw new Error(L("内容是空的", "It's empty"));
  const ev = (ctx as any).events;
  if (!ev?.reply) throw new Error(L("这个 Gerdr 还没有事件功能：升级 Gerdr 后再用", "This Gerdr has no events yet: update Gerdr first"));
  sayTo(ctx, o.to, text);
  const r = update(ctx, (s) => {
    const x = find(s, task);
    const y = x.outbox!.find((z) => z.id === id)!;
    Object.assign(y, { state: "sent", doneAt: Date.now(), ...(text !== o.text ? { text, edited: true } : {}) });
    note(x, T("superagent.note.sentTo", { w: y.where, text }));
    x.updatedAt = Date.now();
    return { t: x, o: y };
  });
  tellWorker(ctx, r.t, r.o);
  return { ref: input.ref, state: r.o.state };
}

/** The user sends one of the secretary's drafts (_secout.ts): the same as a worker's, kept in its own state. */
function sendSec(id: string, input: { ref: string; text?: string }, ctx: Ctx) {
  const o = secDrafts(ctx).find((x) => x.id === id);
  if (!o) throw new Error(L("{r} 不在了", "{r} is gone", { r: input.ref }));
  if (o.state !== "pending") throw new Error(done(o.state));
  const text = (input.text ?? o.text).trim();
  if (!text) throw new Error(L("内容是空的", "It's empty"));
  const ev = (ctx as any).events;
  if (!ev?.reply) throw new Error(L("这个 Gerdr 还没有事件功能：升级 Gerdr 后再用", "This Gerdr has no events yet: update Gerdr first"));
  sayTo(ctx, o.to, text);
  const y = secSettle(ctx, id, { state: "sent", ...(text !== o.text ? { text, edited: true } : {}) }, done);
  tellSecretary(ctx, y);
  return { ref: input.ref, state: y.state };
}

/** The user lets it go: { ref }. Nothing is sent; the worker hears it with its next message. */
export function skip(input: { ref: string }, ctx: Ctx) {
  setLang(ctx);
  const [task, id] = split(input?.ref);
  if (task === SEC) {
    const o = secSettle(ctx, id, { state: "skipped" }, done);
    tellSecretary(ctx, o);
    return { ref: input.ref, state: o.state };
  }
  const r = update(ctx, (s) => {
    const x = find(s, task);
    const y = x.outbox?.find((z) => z.id === id);
    if (!y) throw new Error(L("{r} 不在了", "{r} is gone", { r: input.ref }));
    if (y.state !== "pending") throw new Error(done(y.state));
    Object.assign(y, { state: "skipped", doneAt: Date.now() });
    note(x, T("superagent.note.notSentTo", { w: y.where, text: y.text }));
    x.updatedAt = Date.now();
    return { t: x, o: y };
  });
  tellWorker(ctx, r.t, r.o);
  return { ref: input.ref, state: r.o.state };
}

/**
 * Leaves the user's choice on a draft for its worker's next message, without starting a turn (the user's words:
 * nothing should wait on it). `now`: a worker mid-turn hears it in that turn when its agent can take it.
 */
function tellWorker(ctx: Ctx, t: Task, o: Outgoing) {
  if (!t.session || t.status === "dropped" || t.status === "done") return;
  const sent = o.state === "sent";
  const text = sent
    ? `The user sent your draft ${o.id} (to ${o.where})${o.edited ? ", edited before sending; what went out" : ", as written"}:\n${o.text}\nDon't say any more that it waits for the user to look at it; their answer comes to you as usual.`
    : `The user chose not to send your draft ${o.id} (to ${o.where}); it didn't go out:\n${o.text}`;
  const fold = sent ? L("你把 {id} 发给了 {w}", "You sent {id} to {w}", { id: o.id, w: o.where }) : L("你没发 {id}", "You didn't send {id}", { id: o.id });
  noticeAgent(ctx, t.session, `outbox:${t.id}~${o.id}`, text, fold, true);
}
