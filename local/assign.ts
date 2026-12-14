// Work someone asks of the user (DESIGN.md「来自别处的任务」): an event carrying `data.assign`, from any source (a team
// panel, a ticket system). It isn't judged by the secretary: the person asked decides.
//
//   data.assign = { title, body?, by?, agreed?, how?, agent?, repos? }
//     not agreed: a card under 等你 — 同意 (an agent does it: picks agent and repository, sent out at once; or 我自己安排:
//       it stays in 待办, sent out — whole or split — when they like) or 拒绝 (with why).
//     agreed: no one to ask (their own, or agreed elsewhere): taken as `how` says at once.
//   data.update = { state: "agreed" | "rejected" | "returned" | "accepted" | "dropped" | "taken", text? } on the same key: what
//     happened there since (agreed / rejected elsewhere: this card goes; returned: back to work, the worker told why).
//
// Everything said back goes through the event's own reply address with what step it is: `data.step` agree (with
// `share`: whoever asked may read the agent's conversation, "view", and talk to it, "talk"), how, reject, say, deliver,
// and session (the conversation the agent works in, when one starts: tasks.ts start). Only a person delivers: the agents' tools have nothing for it, it's the 回复并交付 button.
// Other messages on the same key are follow-ups, like any conversation a task follows (_main.ts followUp).

import { find, load, update, note, type Task } from "./_store";
import { add, drop, start } from "./tasks";
import { cutLine, wake } from "./_wake";
import { addWait, endWaits } from "./_waits";
import { compact } from "./_main";
import { L, T, setLang } from "./_i18n";

export type Assigned = {
  /** ask: waiting for the user to agree; agreed: being done; delivered: waiting for whoever asked; done. */
  state: "ask" | "agreed" | "delivered" | "done";
  by?: string;
  how?: "agent" | "self";
  /** The agent and repositories the source suggested (agent: a Gerdr agent id). */
  agent?: string;
  repos?: string[];
  /** Whoever asked may read the agent's conversation (view) and talk to it (talk): the user's choice when agreeing. */
  share?: "" | "view" | "talk";
  /** The worker's delivery note (board.ts reply_requester), filling the user's 回复并交付 box until they send it. */
  draft?: string;
  /** Where to put what whoever asked should see: the source's shared folder, the same path on their computer. */
  shareDir?: string;
  /** 无人值守: nobody reviews here — it started without agreeing, and the agent's delivery note delivers. */
  unattended?: boolean;
};

type AssignData = { title?: string; body?: string; by?: string; agreed?: boolean; how?: "agent" | "self"; agent?: string; repos?: string[]; shareDir?: string; unattended?: boolean };

/** An event carrying an assignment or an update to one: handled here (true), or not one (false). */
export async function onAssignEvent(ctx: Ctx, e: GerdrEvent): Promise<{ handled: boolean; task?: string; note?: string }> {
  const a = e.data?.assign as AssignData | undefined;
  const u = e.data?.update as { state?: string; text?: string } | undefined;
  if (!a && !u) return { handled: false };
  const { store } = load(ctx);
  const mine = store.tasks.filter((t) => t.assigned && t.origin?.source === e.source && t.origin?.key === e.key && t.status !== "dropped");
  if (u) return { handled: true, ...(await onUpdate(ctx, mine, u)) };
  if (mine.some((t) => t.status !== "done")) return { handled: true, note: L("已经有这个任务了", "There is a task for this already") };
  const ev = compact(e);
  const origin = { id: e.id, source: e.source, kind: e.kind, key: e.key, title: e.title, url: e.url, reply: e.reply };
  const title = (a!.title || e.title || "").trim();
  const body = (a!.body ?? e.text ?? "").trim();
  const assigned: Assigned = { state: a!.agreed ? "agreed" : "ask", by: a!.by || ev.who, how: a!.how, agent: a!.agent, repos: a!.repos, shareDir: a!.shareDir, unattended: a!.unattended };
  const threads = e.key ? [{ source: e.source, key: e.key }] : undefined;
  // Their own to arrange: a task in 待办 like any other (there are no tasks for people, 2026-11-19), sent out when they want
  if (a!.agreed && a!.how === "self") {
    setLang(ctx);
    const t = await add({ title, prompt: body || title, origin, threads, assigned } as any, ctx);
    hello(ctx, t);
    return { handled: true, task: t.id };
  }
  const repo = a!.repos?.find((r) => ctx.dirs.stat(r)?.dir);
  const t = await add({ title, prompt: body || title, repo, agent: a!.agent, origin, threads, assigned } as any, ctx);
  hello(ctx, t);
  // Agreed (or nobody to ask) and an agent does it: out at once; without a repository the secretary picks one
  if (a!.agreed) await start({ id: t.id }, ctx).catch((err: any) => ctx.log(`${t.id} 没派出去：${err?.message ?? err}`));
  return { handled: true, task: t.id };
}

/** Tells the source which panel took its task (step "panel"), so its page can act on the card from there. */
function hello(ctx: Ctx, t: Task) {
  try {
    tell(ctx, t, "", { step: "panel", task: t.id });
  } catch {}
}

async function onUpdate(ctx: Ctx, mine: Task[], u: { state?: string; text?: string }) {
  if (!mine.length) return { note: L("这里没有这个任务", "No such task here") };
  const text = (u.text ?? "").trim();
  for (const t of mine) {
    switch (u.state) {
      case "agreed":
      case "rejected":
        // Decided on another computer of theirs: this card goes
        if (t.assigned?.state === "ask") await drop({ id: t.id, reason: u.state === "agreed" ? T("superagent.reason.agreedElsewhere") : T("superagent.reason.declinedElsewhere") }, ctx);
        break;
      case "accepted":
        update(ctx, (s) => {
          const x = find(s, t.id);
          Object.assign(x, { status: "done", doneAt: Date.now(), updatedAt: Date.now(), assigned: { ...x.assigned, state: "done" } });
          endWaits(x, delivered, T("superagent.wait.end.accepted"));
          note(x, text ? T("superagent.note.theyAcceptedText", { text }) : T("superagent.note.theyAccepted"));
        });
        break;
      case "returned":
        // Back to work, with what's wrong: its worker is told; one not sent out yet waits in 待办 with the note
        update(ctx, (s) => {
          const x = find(s, t.id);
          x.assigned = { ...(x.assigned as Assigned), state: "agreed" };
          endWaits(x, delivered, T("superagent.wait.end.sentBack"));
          note(x, T("superagent.note.theySentBack", { text }));
          x.updatedAt = Date.now();
        });
        if (t.session)
          await wake(ctx, t.id, { how: T("superagent.wake.assignRejected"), fold: T("superagent.fold.assignRejected", { text: cutLine(text, 60) }), text: `[Task panel] The requester didn't accept it:\n\n${text}\n\nChange it accordingly, and say in your reply what you changed.` });
        break;
      case "dropped":
        if (t.status !== "done") await drop({ id: t.id, reason: text ? T("superagent.reason.unwantedText", { text }) : T("superagent.reason.unwanted") }, ctx);
        break;
      case "taken":
        // Someone else took it over: off the user's hands, but its worker stays (not closed) — whoever took it may
        // read its conversation and ask it things (the team panel hands those to it)
        if (t.status === "done" || t.status === "dropped") break;
        update(ctx, (s) => {
          const x = find(s, t.id);
          Object.assign(x, { status: "done", doneAt: Date.now(), updatedAt: Date.now(), assigned: { ...x.assigned, state: "done" } });
          endWaits(x, () => true, T("superagent.wait.end.takenOver"));
          note(x, text || T("superagent.note.takenOver"));
        });
        break;
    }
  }
  return { task: mine[0].id };
}

/** The wait a delivered task shows while whoever asked looks at it. */
const DELIVERED = () => L("等发起人验收", "Waiting for the requester to accept");
// Stored in either language (the computer's at the time)
const delivered = (w: { what: string }) => w.what.startsWith("等发起人验收") || w.what.startsWith("Waiting for the requester to accept");

function assignedTask(ctx: Ctx, id: string) {
  const t = find(load(ctx).store, id);
  if (!t.assigned || !t.origin?.reply) throw new Error(L("{id} 不是别人指给你的任务", "{id} isn't a task someone asked of you", { id }));
  return t;
}

function tell(ctx: Ctx, t: Task, text: string, data: Record<string, unknown>) {
  const ev = (ctx as any).events;
  if (!ev?.reply) throw new Error(L("这个 Gerdr 还没有事件功能：升级 Gerdr 后再用", "This Gerdr has no events yet: update Gerdr first"));
  // panel: which task panel this is, so the source can act on its card from its own page (forOrigin, agree…)
  return ev.reply(t.origin as any, text, { ...data, panel: ctx.workspace.project });
}

/**
 * The card a source's task became here, for that source's page to act on it in place (the team panel's drawer):
 * { source, key } → { id, status, assigned, session } or null.
 */
export function forOrigin(input: { source: string; key: string }, ctx: Ctx) {
  setLang(ctx);
  const t = load(ctx).store.tasks.filter((x) => x.assigned && x.origin?.source === input.source && x.origin?.key === input.key).pop();
  if (!t) return null;
  return { id: t.id, title: t.title, status: t.status, assigned: t.assigned, session: t.session, repo: t.repo, prompt: t.prompt };
}

/**
 * The user agrees: { id, how: "agent" | "self", agent?, repo?, prompt? }. agent: sent out at once (with the agent and
 * repository chosen, else the suggested ones); self: it stays in 待办 for them to send out when they like (whole, or
 * split into new tasks from it). A task agreed as self can still go to an agent this way (how: "agent").
 */
export async function agree(input: { id: string; how: "agent" | "self"; agent?: string; repo?: string; prompt?: string; share?: "" | "view" | "talk" }, ctx: Ctx) {
  setLang(ctx);
  const t = assignedTask(ctx, input.id);
  const share = input.how === "agent" && typeof input.share === "string" ? { share: input.share } : {};
  // Agreed to arrange it themselves (or one's own task, which arrives agreed), then handing it to an agent after all
  if (t.assigned!.state === "agreed" && t.assigned!.how === "self" && input.how === "agent" && !t.session) {
    tell(ctx, t, "", { step: "how", how: "agent" });
    update(ctx, (s) => {
      const x = find(s, t.id);
      const prompt = (input.prompt ?? x.prompt ?? x.title).trim();
      Object.assign(x, { prompt, status: "todo", updatedAt: Date.now(), assigned: { ...x.assigned, how: "agent", ...share } });
    });
    return start({ id: t.id, repo: input.repo || t.repo || t.assigned!.repos?.[0], agent: input.agent || t.agent }, ctx);
  }
  if (t.assigned!.state !== "ask") throw new Error(L("{id} 已经同意过了", "{id} was already agreed to", { id: t.id }));
  if (input.how !== "agent" && input.how !== "self") throw new Error(L("how 只能是 agent 或 self", "how must be agent or self"));
  tell(ctx, t, "", { step: "agree", how: input.how, ...share });
  if (input.how === "self") {
    update(ctx, (s) => {
      const x = find(s, t.id);
      Object.assign(x, { prompt: input.prompt ?? x.prompt, status: "todo", updatedAt: Date.now(), assigned: { ...x.assigned, state: "agreed", how: "self" } });
    });
    return find(load(ctx).store, t.id);
  }
  update(ctx, (s) => {
    const x = find(s, t.id);
    Object.assign(x, { assigned: { ...x.assigned, state: "agreed", how: "agent", ...share }, ...(input.prompt ? { prompt: input.prompt } : {}) });
  });
  return start({ id: t.id, repo: input.repo || t.repo || t.assigned!.repos?.[0], agent: input.agent || t.agent }, ctx);
}

/** The user says no: { id, reason } — told to whoever asked; the card goes. */
export async function decline(input: { id: string; reason: string }, ctx: Ctx) {
  setLang(ctx);
  const t = assignedTask(ctx, input.id);
  if (t.assigned!.state !== "ask") throw new Error(L("{id} 已经同意了：不做就放弃它，并在回复里说一声", "{id} is agreed to already: to not do it, drop it and say so in a reply", { id: t.id }));
  const why = input.reason?.trim();
  if (!why) throw new Error(L("写一句为什么不做", "Say in a sentence why not"));
  tell(ctx, t, why, { step: "reject" });
  return drop({ id: t.id, reason: T("superagent.reason.declined", { why }) }, ctx);
}

/**
 * The user answers whoever asked: { id, text, deliver? }. deliver: it's done as far as they're concerned (after they
 * looked at the work themselves); it waits for whoever asked to accept or return it. Delivering needs no text: the
 * agent's delivery note (draft) goes along when there is one.
 */
export async function replyOrigin(input: { id: string; text: string; deliver?: boolean; byAgent?: string }, ctx: Ctx) {
  setLang(ctx);
  const t = assignedTask(ctx, input.id);
  // Delivering is one action: no words needed; the agent's delivery note goes along when it wrote one
  const text = (input.text?.trim() || (input.deliver ? (t.assigned?.draft ?? "").trim() : "")) as string;
  if (!text && !input.deliver) throw new Error(L("说点什么", "Say something"));
  if (input.deliver && t.assigned!.state !== "agreed") throw new Error(t.assigned!.state === "ask" ? L("还没同意", "Not agreed to yet") : L("{id} 已经交付过了", "{id} was delivered already", { id: t.id }));
  if (input.deliver && input.byAgent) throw new Error(L("只有人能交付", "Only a person can deliver"));
  tell(ctx, t, text, { step: input.deliver ? "deliver" : "say", ...(input.byAgent ? { byAgent: input.byAgent } : {}) });
  return update(ctx, (s) => {
    const x = find(s, t.id);
    const by = input.byAgent ? `${input.byAgent} ` : "";
    note(x, input.deliver ? (text ? T("superagent.note.deliveredText", { by, text }) : T("superagent.note.delivered", { by })) : text ? T("superagent.note.repliedText", { by, text }) : T("superagent.note.replied", { by }));
    if (input.deliver) {
      x.assigned = { ...(x.assigned as Assigned), state: "delivered", draft: undefined };
      // Woken by whatever happens on that conversation (accepted, returned, a question): it's theirs now
      addWait(x, { kind: "reply", what: `${DELIVERED()}${x.assigned.by ? L("（{b}）", " ({b})", { b: x.assigned.by }) : ""}`, ...(x.origin?.key ? { on: { source: x.origin.source, key: x.origin.key } } : {}) } as any);
    }
    x.updatedAt = Date.now();
    return x;
  });
}
