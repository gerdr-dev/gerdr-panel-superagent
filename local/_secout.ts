// The secretary's drafts to people, held for the user like a worker's (_outbox.ts), but it has no task to hold them on:
// they live in its own state (superagent.json `outbox`), card ref "sec~o1". The same card (ui/src/cards.tsx
// "task-outgoing") and the same outbox.send / skip (outbox.ts) settle them. DESIGN.md「回话先过目」.

import { noticeAgent, type Outgoing } from "./_store";
import { mainId, state, updateState } from "./_main";
import { type Text } from "./_i18n";

/** The pseudo task id in a secretary draft's card ref. */
export const SEC = "sec";

/** session: the secretary's conversation that wrote it (a chat, or the main one): told how it ended. */
export type SecOutgoing = Outgoing & { session?: string };

export function secDrafts(ctx: Ctx): SecOutgoing[] {
  return state(ctx).outbox ?? [];
}

export function secHold(ctx: Ctx, text: string, to: Outgoing["to"], where: string, session?: string): SecOutgoing {
  return updateState(ctx, (s) => {
    const all = s.outbox ?? [];
    const n = all.reduce((m, o) => Math.max(m, Number(o.id.slice(1)) || 0), 0) + 1;
    const o: SecOutgoing = { id: `o${n}`, text, to, where, at: Date.now(), state: "pending", session };
    // Settled ones are kept a while for their cards' states, not forever
    s.outbox = [...all.filter((x) => x.state === "pending" || Date.now() - (x.doneAt ?? x.at) < 30 * 86_400_000), o];
    return o;
  });
}

/** Settles one: patch is applied when it is still pending; returns it as it was before and after. */
export function secSettle(ctx: Ctx, id: string, patch: Partial<Outgoing>, done: (state: string) => string): SecOutgoing {
  return updateState(ctx, (s) => {
    const o = s.outbox?.find((x) => x.id === id);
    if (!o) throw new Error(`没有待发送的 ${id}（秘书的有：${(s.outbox ?? []).filter((x) => x.state === "pending").map((x) => x.id).join("、") || "无"}）`);
    if (o.state !== "pending") throw new Error(done(o.state));
    Object.assign(o, { doneAt: Date.now(), ...patch });
    return { ...o };
  });
}

export function secWithdraw(ctx: Ctx, id: string, reason: Text): SecOutgoing {
  return secSettle(ctx, id, { state: "withdrawn", reason }, (st) => (st === "sent" ? `${id} 用户已经发出去了，撤不回` : `${id} 已经不在待发送里了`));
}

/** The user's choice on a draft, for the conversation that wrote it, with its next message (no turn of its own). */
export function tellSecretary(ctx: Ctx, o: SecOutgoing) {
  const sent = o.state === "sent";
  const text = sent
    ? `你写的待发送消息 ${o.id}（回给 ${o.where}），用户已经发出去了${o.edited ? "，发之前改过，实际发的是" : "，原样发的"}：\n${o.text}`
    : `你写的待发送消息 ${o.id}（回给 ${o.where}），用户选了不发，没有发出去：\n${o.text}`;
  noticeAgent(ctx, o.session ?? mainId(ctx), `outbox:${SEC}~${o.id}`, text, sent ? `你把 ${o.id} 发给了 ${o.where}` : `你没发 ${o.id}`, true);
}
