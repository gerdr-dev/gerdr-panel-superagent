import type { Task } from "./_store";
import { L } from "./_i18n";

// What on the board waits on the user, in Gerdr's inbox (ctx.inbox.set) — what's under 等你, and what came in from
// outside and sits in 待办 —: on every device and as a phone notification,
// so a task asking something isn't seen only by someone who happens to open the board. One item per task under 等你,
// said the way its chat's line says it. Left out on purpose: a worker's approval or error, which Gerdr's inbox already
// has from the session itself (a second item would say the same twice).

type Listed = Task & {
  column: string;
  question?: string;
  stopped?: boolean;
  stopWhy?: string;
  said?: string;
  live?: { status: string; waiting?: string } | null;
  helpers?: { title: string; waiting?: string; waitingKind?: string; left?: boolean }[];
};

const cut = (s: string, n = 120) => ([...s].length > n ? [...s].slice(0, n).join("") + "…" : s);

type Line = { id: string; title: string; body?: string; session?: string };

/** What waits on the user, one line per task: for Gerdr's inbox, and for the secretary's news (_main.ts notice). */
export function waitingLines(tasks: Listed[]): Line[] {
  const items: Line[] = [];
  for (const t of tasks) {
    // Work the secretary took in from outside and left in 待办 for the user to look at and send out (设置 → 外面来的消息:
    // 放进待办): it waits on them too (the person, 2026-11-25), and without a notification it sat unseen while they
    // were elsewhere. Only what came from outside: a to-do the user wrote down themselves is no news to them
    if (t.status === "todo" && !t.session && t.origin) {
      const who = t.origin.title?.split(/[:：]/)[0]?.trim();
      items.push({ id: t.id, title: `${t.id} ${L("待办", "To do")}${L("：", ": ")}${cut(t.title, 80)}`, body: who ? L("来自 {who}", "From {who}", { who }) : t.title });
      continue;
    }
    // A reply its worker wrote and holds for the user to send or not (设置 → 回复对方 = review; _outbox.ts): the list
    // counts it under 等你, but the inbox didn't have it, so nothing told someone away from the panel that the work was
    // done and only their 发送 was left (2026-11-25). Opening it goes to the chat, where the card is
    const held = (t.outbox ?? []).filter((o) => o.state === "pending");
    if (held.length) {
      const to = held[0].where.split(" · ").pop();
      const more = held.length > 1 ? L("（还有 {n} 条）", " ({n} more)", { n: held.length - 1 }) : "";
      items.push({ id: t.id, title: `${t.id} ${L("待发给 {to}", "To send to {to}", { to: to ?? "" })}${L("：", ": ")}${cut(held[0].text.replace(/\s*\n\s*/g, " "), 80)}${more}`, body: t.title, session: t.session });
      continue;
    }
    if (t.column !== "you") continue;
    // What its worker asked of the user (its asks): opening it goes to the task's chat, where the ask's card is.
    // Named by the task (t113), the card the user knows; one question: the body is the task's title, not the question
    // a second time
    const asks = (t.asks ?? []).filter((a) => a.status === "open");
    if (asks.length) {
      const h = asks[asks.length - 1];
      const left = (h.questions ?? []).filter((q) => !q.dropped && !q.answer);
      // 等你, the one word (local/board.ts kicker); several questions say how many
      const what = h.questions && left.length > 1 ? L("等你 {n}", "Needs you {n}", { n: left.length }) : L("等你", "Needs you");
      const more = asks.length > 1 ? L("（还有 {n} 项）", " ({n} more)", { n: asks.length - 1 }) : "";
      const body = left.length > 1 ? left.map((q) => `· ${q.title}`).join("\n") : t.title;
      items.push({ id: t.id, title: `${t.id} ${what}${L("：", ": ")}${cut(h.title, 80)}${more}`, body, session: t.session });
      continue;
    }
    if (t.live?.status === "waiting" || t.live?.status === "error") continue;
    const k = t.helpers?.find((x) => x.left);
    const line = k
        ? (k.waitingKind === "ask" ? L("它派出去的「{t}」在问：", "Its \"{t}\" asks: ", { t: k.title }) : L("它派出去的「{t}」要你批准：", "Its \"{t}\" needs your approval: ", { t: k.title })) + (k.waiting ?? "")
        : t.stopped
          ? `${t.stopWhy ?? L("停下了", "Stopped")}${t.said ? L("。它最后说：", ". It last said: ") + t.said : ""}`
          : L("在等你", "Waiting for you");
    items.push({ id: t.id, title: `${t.id} ${cut(line)}`, body: t.title, session: t.session });
  }
  return items;
}

export function tellInbox(ctx: Ctx, tasks: Listed[]) {
  const inbox = (ctx as any).inbox as { set(items: Line[]): void } | undefined;
  if (!inbox?.set) return; // a Gerdr from before ctx.inbox
  try {
    inbox.set(waitingLines(tasks));
  } catch (err: any) {
    ctx.log(`收件箱没更新：${err?.message ?? err}`);
  }
}
