// The secretary's chat conversations (_chats.ts, DESIGN.md「秘书会话组」): what the list's + and the triggers call.

import { freshChat, isChat, syncChats } from "./_chats";

/** The 秘书 row's +: a chat to talk in (an empty one if there is one, else a new one). { session } */
export async function open(_input: unknown, ctx: Ctx) {
  const session = await freshChat(ctx);
  // A new one may be where the sidebar's call should go now
  await syncChats(ctx).catch((e) => ctx.log(`chats.sync：${e?.message ?? e}`));
  return { session };
}

/**
 * Keeps the live-voice add-on pointed at the right chat (_chats.ts syncChats). From triggers/chats.json on every
 * change of a panel conversation (only a chat's matters: the event's key is the session) and schedules/chats.json.
 */
export async function sync(input: any, ctx: Ctx) {
  const key = typeof input?.event?.key === "string" ? input.event.key : "";
  if (key && !isChat(ctx, key)) return "不是聊天会话";
  return syncChats(ctx);
}
