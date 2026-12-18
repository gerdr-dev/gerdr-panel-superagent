// What goes out to people in a chat in the user's name: send_message, the drafts they send, the "taken" reply. With
// 设置 → 外面来的消息 → 消息脚注 filled in, each ends with that line ("Claude 代发"), so the other side knows an agent
// wrote it (the user, 2026-12-17, after a colleague's messages that do). Not the words they type to someone themselves
// (tasks.reply), nor what goes to another panel (assign.ts), which isn't a chat.

import { workflow } from "./_config";

export function footerOf(ctx: Ctx): string {
  return workflow(ctx).footer;
}

/**
 * ctx.events.reply plus the footer. The footer is the text's last paragraph, which every source can send, and is named
 * in data.footer as well: a source that can draw it smaller (slack-me: Slack's grey context line) takes it off the text.
 */
export function sayTo(ctx: Ctx, to: unknown, text: string, wait = 0) {
  const footer = footerOf(ctx);
  const ev = (ctx as any).events;
  const opts = wait > 0 ? { wait } : undefined;
  return footer ? ev.reply(to, `${text}\n\n${footer}`, { footer }, opts) : ev.reply(to, text, {}, opts);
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
export function deliverTo(ctx: Ctx, to: unknown, text: string): Delivery {
  const r = sayTo(ctx, to, text, SEND_WAIT);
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
