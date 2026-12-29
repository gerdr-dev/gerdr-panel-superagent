// The secretary's drafts to people, held for the user like a worker's (_outbox.ts), but it has no task to hold them on:
// they live in its own state (superagent.json `outbox`), card ref "sec~o1". The same card (ui/src/cards.tsx
// "task-outgoing") and the same outbox.send / skip (outbox.ts) settle them. DESIGN.md「回话先过目」.

import { noticeAgent, type Outgoing } from "./_store";
import { mainId, state, updateState } from "./_main";
import { L, type Text } from "./_i18n";

/** The pseudo task id in a secretary draft's card ref. */
export const SEC = "sec";

/** session: the secretary's conversation that wrote it (a chat, or the main one): told how it ended. */
export type SecOutgoing = Outgoing & { session?: string };

export function secDrafts(ctx: Ctx): SecOutgoing[] {
  return state(ctx).outbox ?? [];
}

export function secHold(ctx: Ctx, text: string, to: Outgoing["to"], where: string, session?: string, why?: string, files?: string[]): SecOutgoing {
  return updateState(ctx, (s) => {
    const all = s.outbox ?? [];
    const n = all.reduce((m, o) => Math.max(m, Number(o.id.slice(1)) || 0), 0) + 1;
    const o: SecOutgoing = { id: `o${n}`, text, to, where, at: Date.now(), state: "pending", session, why, files };
    // Settled ones are kept a while for their cards' states, not forever
    s.outbox = [...all.filter((x) => x.state === "pending" || Date.now() - (x.doneAt ?? x.at) < 30 * 86_400_000), o];
    return o;
  });
}

/** Settles one: patch is applied when it is still pending; returns it as it was before and after. */
export function secSettle(ctx: Ctx, id: string, patch: Partial<Outgoing>, done: (state: string) => string): SecOutgoing {
  return updateState(ctx, (s) => {
    const o = s.outbox?.find((x) => x.id === id);
    if (!o) throw new Error(L("没有待发送的 {id}（秘书的有：{list}）", "No pending draft {id} (the secretary's are: {list})", { id, list: (s.outbox ?? []).filter((x) => x.state === "pending").map((x) => x.id).join(L("、", ", ")) || L("无", "none") }));
    if (o.state !== "pending") throw new Error(done(o.state));
    Object.assign(o, { doneAt: Date.now(), ...patch });
    return { ...o };
  });
}

/** Changes one whatever its state (how a send went, looked at later): undefined when it's gone. */
export function secPatch(ctx: Ctx, id: string, patch: Partial<Outgoing>): SecOutgoing | undefined {
  return updateState(ctx, (s) => {
    const o = s.outbox?.find((x) => x.id === id);
    if (!o) return undefined;
    Object.assign(o, patch);
    return { ...o };
  });
}

export function secWithdraw(ctx: Ctx, id: string, reason: Text): SecOutgoing {
  return secSettle(ctx, id, { state: "withdrawn", reason }, (st) => (st === "sent" ? L("{id} 用户已经发出去了，撤不回", "{id} was already sent by the user: it can't be taken back", { id }) : L("{id} 已经不在待发送里了", "{id} is no longer pending", { id })));
}

/** The user's choice on a draft, for the conversation that wrote it, with its next message (no turn of its own). */
export function tellSecretary(ctx: Ctx, o: SecOutgoing) {
  const sent = o.state === "sent";
  const text = sent
    ? `The draft you wrote, ${o.id} (reply to ${o.where}), was sent by the user${o.edited ? ", edited before sending; what went out is" : ", as you wrote it"}:\n${o.text}`
    : o.state === "pending" && o.failed
      ? `The draft you wrote, ${o.id} (reply to ${o.where}), was sent by the user but didn't go out after all (${o.failed}); it's back waiting for the user to send again.`
      : `The draft you wrote, ${o.id} (reply to ${o.where}), was not sent: the user chose not to send it:\n${o.text}`;
  noticeAgent(ctx, o.session ?? mainId(ctx), `outbox:${SEC}~${o.id}`, text, sent ? L("你把 {id} 发给了 {w}", "You sent {id} to {w}", { id: o.id, w: o.where }) : L("你没发 {id}", "You didn't send {id}", { id: o.id }), true);
}
