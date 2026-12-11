// The secretary's chat conversations (_chats.ts, DESIGN.md「秘书会话组」): what Gerdr and the triggers call. Listing,
// closing and moving a chat to another agent are Gerdr's, as for every bot's conversations (core BotChats).

import { freshChat, isChat, syncChats } from "./_chats";
import { L, setLang } from "./_i18n";

/**
 * The secretary bot's + (intakes/secretary.json "open"; Gerdr reuses an empty chat before calling it): a chat to
 * talk in, started as 设置 → 聊天会话 says. { session }
 */
export async function open(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  const session = await freshChat(ctx);
  // A new one may be where the sidebar's call should go now
  await syncChats(ctx).catch((e) => ctx.log(`chats.sync：${e?.message ?? e}`));
  return { session };
}

/**
 * Keeps this project's sidebar call pointed at the right chat (_chats.ts syncChats). From triggers/chats.json on
 * every change of a panel conversation (only a chat's matters: the event's key is the session; a chat closed in
 * Gerdr is one too) and schedules/chats.json.
 */
export async function sync(input: any, ctx: Ctx) {
  setLang(ctx);
  const key = typeof input?.event?.key === "string" ? input.event.key : "";
  if (key && !isChat(ctx, key)) return L("不是聊天会话", "Not a chat");
  return syncChats(ctx);
}
