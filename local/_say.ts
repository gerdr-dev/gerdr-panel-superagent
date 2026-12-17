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
export function sayTo(ctx: Ctx, to: unknown, text: string) {
  const footer = footerOf(ctx);
  const ev = (ctx as any).events;
  return footer ? ev.reply(to, `${text}\n\n${footer}`, { footer }) : ev.reply(to, text);
}
