/**
 * The chat card for something a worker's tool just changed on the board (ui/src/cards.tsx TaskEvent). Every change the
 * user would see on the board shows in the worker's chat too, where they may be reading instead: a folded "called
 * task_update" row said nothing of what changed.
 *
 * How loud it is follows how much it matters to the user:
 * - "card": a result or a change of who's on it (review, done, a part added, a progress line for the feed);
 * - "line": bookkeeping they may glance at (the card's summary updated, a message to another part, a message handed
 *   back, a memory kept).
 * Things waiting on the user or on something outside have their own cards (task-step, task-wait).
 */
import { L } from "./_i18n";

export type EventKind = "progress" | "working" | "review" | "done" | "join" | "tell" | "handBack" | "remember" | "message" | "reply" | "decided";

// What the card's heading says, in the computer's language (the card is stored in the conversation, shown to the user)
const KICKER: Record<EventKind, () => string> = {
  progress: () => L("更新进度", "Progress"),
  working: () => L("更新概要", "Summary updated"),
  review: () => L("等你验收", "Ready for your review"),
  done: () => L("做完了", "Done"),
  join: () => L("加了一部分", "Part added"),
  tell: () => L("告诉另一部分", "Told another part"),
  handBack: () => L("交回 Superagent", "Handed back to Superagent"),
  remember: () => L("记忆", "Memory"),
  message: () => L("发给你", "Needs you"),
  reply: () => L("发出去了", "Sent"),
  decided: () => L("按策略替你定了", "Decided for you by policy"),
};

const LOUD: Record<EventKind, "card" | "line"> = {
  progress: "card",
  working: "line",
  review: "card",
  done: "card",
  join: "card",
  tell: "line",
  handBack: "line",
  remember: "line",
  message: "card",
  reply: "card",
  decided: "card",
};

export function eventCard(ctx: Ctx, task: string | undefined, kind: EventKind, title: string, more?: { body?: string; links?: { label?: string; url: string }[]; /** In place of the kind's own heading */ kicker?: string; /** reply: the files sent with the words */ files?: string[]; /** decided: Task.decided[].at, for changing it from the card */ decision?: number }) {
  return {
    type: "task-event",
    ref: `${task ?? "-"}:${kind}:${Date.now()}`,
    project: ctx.workspace.project,
    task,
    kind,
    at: Date.now(),
    level: LOUD[kind],
    kicker: more?.kicker ?? (task ? `${KICKER[kind]()} · ${task}` : KICKER[kind]()),
    title,
    body: more?.body,
    links: more?.links?.length ? more.links : undefined,
    ...(more?.files?.length ? { files: more.files } : {}),
    tone: kind === "done" || kind === "reply" ? "ok" : kind === "review" ? "warn" : "info",
    ...(more?.decision ? { decision: more.decision } : {}),
  };
}
