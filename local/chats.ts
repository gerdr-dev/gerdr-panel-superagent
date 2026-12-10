// The secretary's chat conversations (_chats.ts, DESIGN.md「秘书会话组」): what the list and the triggers call.

import { chatList, closeChat, freshChat, isChat, switchChat, syncChats } from "./_chats";
import { L, setLang } from "./_i18n";

/** The chats this project's secretary has, for the 秘书 group: { chats: [{ id, spoken }] }. */
export function list(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  return { chats: chatList(ctx) };
}

/** The 秘书 row's +: a chat to talk in (an empty one if there is one, else a new one). { session } */
export async function open(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  const session = await freshChat(ctx);
  // A new one may be where the sidebar's call should go now
  await syncChats(ctx).catch((e) => ctx.log(`chats.sync：${e?.message ?? e}`));
  return { session };
}

/**
 * Keeps this project's sidebar call pointed at the right chat (_chats.ts syncChats). From triggers/chats.json on
 * every change of a panel conversation (only a chat's matters: the event's key is the session) and schedules/chats.json.
 */
export async function sync(input: any, ctx: Ctx) {
  setLang(ctx);
  const key = typeof input?.event?.key === "string" ? input.event.key : "";
  if (key && !isChat(ctx, key)) return L("不是聊天会话", "Not a chat");
  return syncChats(ctx);
}

/**
 * Closes a chat (its menus' 关闭这条聊天): { session }. It leaves the 秘书 group and is never where the sidebar call goes
 * again; the conversation is kept, its agent stopped.
 */
export async function close(input: { session: string }, ctx: Ctx) {
  setLang(ctx);
  const id = String(input?.session ?? "");
  await closeChat(ctx, id);
  // It may have been where the sidebar call went: point it at the next one
  await syncChats(ctx).catch((e) => ctx.log(`chats.sync：${e?.message ?? e}`));
  return { closed: id };
}

/**
 * A chat on another agent (its menus' 更换 agent): { session, agent }. The conversation carries on in a new one, in
 * the old one's place; new chats use that agent from now on. { session: the new one }
 */
export async function switchAgent(input: { session: string; agent: string }, ctx: Ctx) {
  setLang(ctx);
  const session = await switchChat(ctx, String(input?.session ?? ""), String(input?.agent ?? ""));
  await syncChats(ctx).catch((e) => ctx.log(`chats.sync：${e?.message ?? e}`));
  return { session };
}
