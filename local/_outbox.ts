// Holding a worker's message for the user (outbox.ts has what the card and the page call, and why).

import { find, note, update, type Outgoing, type Task } from "./_store";
import { T, type Text } from "./_i18n";

/** The pending ones of a task, oldest first. */
export function pending(t: Task): Outgoing[] {
  return (t.outbox ?? []).filter((o) => o.state === "pending");
}

/** Puts a message in the task's outbox; returns it (its card ref is `<task>~<id>`). */
export function hold(ctx: Ctx, taskId: string, text: string, to: Outgoing["to"], where: string, why?: string, files?: string[]): Outgoing {
  return update(ctx, (s) => {
    const t = find(s, taskId);
    const n = (t.outbox ?? []).reduce((m, o) => Math.max(m, Number(o.id.slice(1)) || 0), 0) + 1;
    const o: Outgoing = { id: `o${n}`, text, to, where, at: Date.now(), state: "pending", why, files };
    t.outbox = [...(t.outbox ?? []), o];
    note(t, T("superagent.note.drafted", { where }));
    t.updatedAt = Date.now();
    return o;
  });
}

/** The pending ones going to the conversation an event is in (same source and thread / DM), oldest first. */
export function pendingFor(t: Task, e: { source: string; key?: string }): Outgoing[] {
  return pending(t).filter((o) => o.to.source === e.source && (o.to.key ?? "") === (e.key ?? ""));
}

/** How pending drafts read in a message to the worker: one line each, with the id its tools take. */
export function draftLines(l: Outgoing[]): string {
  return l.map((o) => `- ${o.id} (to ${o.where}): ${o.text.replace(/\s*\n\s*/g, " ")}${o.files?.length ? ` [files: ${o.files.join(", ")}]` : ""}`).join("\n");
}

/**
 * The worker takes back a draft the user hasn't chosen on yet (board.ts drop_reply, send_message replaces): the
 * conversation moved on (the user answered there themselves, the other side asked something else) and it no longer
 * fits. The card shows it struck through with the reason.
 */
export function withdraw(ctx: Ctx, taskId: string, id: string, reason: Text): Outgoing {
  return update(ctx, (s) => {
    const t = find(s, taskId);
    const o = t.outbox?.find((x) => x.id === id);
    if (!o) throw new Error(`No draft ${id} waiting to be sent (${taskId} has: ${(t.outbox ?? []).map((x) => x.id).join(", ") || "none"})`);
    if (o.state !== "pending") throw new Error(o.state === "sent" ? `The user already sent ${id}: it can't be taken back` : `${id} no longer waits to be sent`);
    Object.assign(o, { state: "withdrawn", doneAt: Date.now(), reason });
    note(t, T("superagent.note.withdrew", { where: o.where, reason, text: o.text }));
    t.updatedAt = Date.now();
    return o;
  });
}
