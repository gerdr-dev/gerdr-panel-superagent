import type { Task } from "./_store";
import { T, say, type KeyText, type Text } from "./_i18n";

// What on the board waits on the user, in Gerdr's inbox (ctx.inbox.set) — what's under 等你, and what came in from
// outside and sits in 待办 —: on every device and as a phone notification,
// so a task asking something isn't seen only by someone who happens to open the board. One item per task under 等你,
// said the way its chat's line says it. Left out on purpose: a worker's approval or error, which Gerdr's inbox already
// has from the session itself (a second item would say the same twice).

type Listed = Task & {
  column: string;
  question?: string;
  stopped?: boolean;
  stopWhy?: Text;
  said?: string;
  live?: { status: string; waiting?: string } | null;
  helpers?: { title: string; waiting?: string; waitingKind?: string; left?: boolean }[];
};

const cut = (s: string, n = 120) => ([...s].length > n ? [...s].slice(0, n).join("") + "…" : s);

// titleText / bodyText: Gerdr shows each device its own language (_i18n.ts); title / body are the same in this run's,
// for a Gerdr from before them and for the secretary's news
type Line = { id: string; title: string; body?: string; titleText?: KeyText; bodyText?: KeyText; session?: string };

function line(id: string, title: KeyText, body: Text | undefined, session?: string): Line {
  return { id, title: say(title), titleText: title, ...(body == null ? {} : { body: say(body) }), ...(typeof body === "object" ? { bodyText: body } : {}), ...(session ? { session } : {}) };
}

/** What waits on the user, one line per task: for Gerdr's inbox, and for the secretary's news (_main.ts notice). */
export function waitingLines(tasks: Listed[]): Line[] {
  const items: Line[] = [];
  for (const t of tasks) {
    // Work the secretary took in from outside and left in 待办 for the user to look at and send out (设置 → 外面来的消息:
    // 放进待办): it waits on them too (the person, 2026-11-25), and without a notification it sat unseen while they
    // were elsewhere. Only what came from outside: a to-do the user wrote down themselves is no news to them
    if (t.status === "todo" && !t.session && t.origin) {
      const who = t.origin.title?.split(/[:：]/)[0]?.trim();
      items.push(line(t.id, T("superagent.inbox.todo", { id: t.id, t: cut(t.title, 80) }), who ? T("superagent.inbox.from", { who }) : t.title));
      continue;
    }
    // A reply its worker wrote and holds for the user to send or not (设置 → 回复对方 = review; _outbox.ts): the list
    // counts it under 等你, but the inbox didn't have it, so nothing told someone away from the panel that the work was
    // done and only their 发送 was left (2026-11-25). Opening it goes to the chat, where the card is
    const held = (t.outbox ?? []).filter((o) => o.state === "pending");
    if (held.length) {
      const to = held[0].where.split(" · ").pop();
      const more = held.length > 1 ? T("superagent.inbox.moreMsgs", { n: held.length - 1 }) : "";
      items.push(line(t.id, T("superagent.inbox.toSend", { id: t.id, to: to ?? "", text: cut(held[0].text.replace(/\s*\n\s*/g, " "), 80), more }), t.title, t.session));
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
      const what = h.questions && left.length > 1 ? T("superagent.inbox.needsN", { n: left.length }) : T("superagent.inbox.needs");
      const more = asks.length > 1 ? T("superagent.inbox.moreAsks", { n: asks.length - 1 }) : "";
      const body = left.length > 1 ? left.map((q) => `· ${q.title}`).join("\n") : t.title;
      items.push(line(t.id, T("superagent.inbox.ask", { id: t.id, what, t: cut(h.title, 80), more }), body, t.session));
      continue;
    }
    if (t.live?.status === "waiting" || t.live?.status === "error") continue;
    const k = t.helpers?.find((x) => x.left);
    const what = k
      ? T(k.waitingKind === "ask" ? "superagent.inbox.helperAsks" : "superagent.inbox.helperApproval", { t: k.title, w: cut(k.waiting ?? "") })
      : t.stopped
        ? t.said
          ? T("superagent.inbox.stoppedSaid", { why: t.stopWhy ?? T("superagent.stop.stopped"), said: cut(t.said) })
          : T("superagent.inbox.stopped", { why: t.stopWhy ?? T("superagent.stop.stopped") })
        : T("superagent.inbox.waiting");
    items.push(line(t.id, T("superagent.inbox.line", { id: t.id, what }), t.title, t.session));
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
