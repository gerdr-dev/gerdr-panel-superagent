// The secretary's own questions to the user (DESIGN.md「秘书的问题」): ask_human / cancel_human called from the
// secretary's conversation land here instead of on a task. Before this the secretary asked in its reply text, its turn
// ended, nothing marked it, and the user missed it (2026-11-19: "我会漏看"). Same card as a worker's ask (cards.tsx
// TaskStep, ref sN); the 秘书 button counts the open ones; the user answers on the card or closes one unanswered.

import { state, toMain, updateState, type SecAsk } from "./_main";
import { isChat } from "./_chats";
import { findAsk, load as loadBoard, noteIgnored, noticeAgent, optionTexts, type Store } from "./_store";
import { logDone, NOTE, opens } from "./_letgo";
import { skillFile } from "./_user";
import { L, T, foldOpts, say, type KeyText, type Text } from "./_i18n";

const SHOWN = 'The question already shows as a card in your conversation, where the user can answer it directly, and the "Secretary" row in the task list shows a "Waiting for you" count: don\'t write the question or its options again in your reply; one sentence on why you ask is enough.';

export function isSecAsk(id: string) {
  return /^s\d+$/.test(String(id ?? "").split("#")[0]);
}

function findSec(asks: SecAsk[] | undefined, id: string): SecAsk {
  const a = (asks ?? []).find((x) => x.id === id);
  if (!a) throw new Error(L("没有 {id} 这个问题", "There is no question {id}", { id }));
  return a;
}

/** ask_human from the secretary's conversation: { title, steps?, options?, multi?, handBack?, replaces? }. */
export function secAsk(input: any, ctx: Ctx) {
  if (input?.handBack?.kind === "secret" || input?.secrets != null) throw new Error("The secretary takes no secrets: hand work that needs a secret to a worker, which asks for it on its task with ask_human");
  const title = String(input?.title ?? "").trim();
  if (!title) throw new Error("title is what you ask");
  const options = optionTexts(input?.options);
  // Let it go (unsure): a decision isn't asked — the secretary picks by the policy's note. A step only the user can do still is
  if (options.length && opens(ctx, "unsure")) {
    const pick = String(input?.pick ?? "").trim();
    if (!pick)
      return {
        asked: false,
        note: `The user's current policy has you decide yourself when unsure: this question isn't asked. Pick from the options yourself by the policy's note (the [Let it go] part at the start of the message; how to use it: ${skillFile(ctx, NOTE)}), then call ask_human again with pick (your choice) and why (one sentence), which goes into the brief when the policy changes; then carry on with what you picked (e.g. decide this message).`,
      };
    logDone(ctx, { kind: "secretary", text: `${title}${L("：", ": ")}${pick}${input?.why ? L("（{w}）", " ({w})", { w: String(input.why).trim() }) : ""}` });
    return { asked: false, note: `Noted: you decided "${pick}" for "${title}". Carry on with it; the user sees it in the brief when they're back.` };
  }
  // Passing on workers' asks (for: a241 / a241#2, several when merged into one question): the ones settled there
  // already aren't asked again; the rest are linked, so their answers in the workers' chats take this one back
  const forRefs = refsOf(input?.for);
  if (forRefs.length) {
    const store = loadBoard(ctx).store;
    // A whole ask that holds several questions (a241 with #1 #2 #3): one ref per open question, so the user answering
    // one of them in the worker's chat makes this card out of date, not only all of them
    forRefs.splice(0, forRefs.length, ...new Set(forRefs.flatMap((r) => perQuestion(store, r))));
    const missing = forRefs.filter((r) => !relayedState(store, r));
    if (missing.length) throw new Error(`No such item ${missing.join(", ")}: for takes the id of the worker's item (written in secretary.status, like a241 or a241#2)`);
    const done = forRefs.map((r) => ({ r, st: relayedState(store, r)! })).filter((x) => x.st.how);
    if (done.length)
      return {
        asked: false,
        note:
          `Not asked: ${done.map((x) => `${x.r} (${x.st.task}): ${say(x.st.how, "en")}`).join("; ")}. ` +
          (done.length < forRefs.length ? `Ask only the ones still open, ${forRefs.filter((r) => !done.some((x) => x.r === r)).join(", ")}: reword the question and ask_human again with only them in for.` : "Don't ask them about this again."),
      };
  }
  const kind: SecAsk["kind"] = options.length ? "choice" : input?.handBack?.kind === "none" ? "none" : "value";
  const replaced = (Array.isArray(input?.replaces) ? input.replaces : input?.replaces ? [input.replaces] : []).map(String);
  const from = isChat(ctx, ctx.caller.session) ? ctx.caller.session : undefined;
  const a = updateState(ctx, (x) => {
    x.asks ??= [];
    for (const id of replaced) {
      const old = x.asks.find((y) => y.id === id && y.status === "open");
      if (old) Object.assign(old, { status: "dropped", reason: T("superagent.reason.replacedByNew"), doneAt: Date.now() });
    }
    const n = x.nextAsk ?? 1;
    // Messages waiting on a replaced question wait on this one (decide's wait links them by id)
    for (const it of x.items ?? []) if (it.state === "waiting" && it.ask && replaced.includes(it.ask)) it.ask = `s${n}`;
    x.nextAsk = n + 1;
    const a: SecAsk = {
      id: `s${n}`,
      title,
      session: from,
      steps: input?.steps ? String(input.steps) : undefined,
      kind,
      options: options.length ? options : undefined,
      multi: options.length && input?.multi === true ? true : undefined,
      label: input?.handBack?.label,
      placeholder: (typeof input?.placeholder === "string" && input.placeholder.trim()) || undefined,
      ...(forRefs.length ? { for: forRefs } : {}),
      status: "open",
      at: Date.now(),
    };
    x.asks.push(a);
    // Kept: the open ones and the last 50 settled (their cards still ask how they ended)
    const settled = x.asks.filter((y) => y.status !== "open");
    if (settled.length > 50) x.asks = x.asks.filter((y) => y.status === "open" || settled.slice(-50).includes(y));
    return a;
  });
  const project = ctx.workspace.project;
  const choose =
    kind === "choice"
      ? { project, fn: "secretary.answer", input: { id: a.id }, field: "value", options: a.options, multi: a.multi, other: true, placeholder: a.placeholder }
      : kind === "value"
        ? { project, fn: "secretary.answer", input: { id: a.id }, field: "value", options: [], other: true, placeholder: a.placeholder }
        : { project, fn: "secretary.answer", input: { id: a.id }, field: "value", options: [L("做完了", "Done")], other: false };
  return {
    id: a.id,
    title: a.title,
    note: `${SHOWN} The user's answer comes into this conversation as [Your ask ${a.id}] (maybe much later); they may also ignore it, and then you learn of it at the start of your next turn. Don't wait for it; end this turn as usual.`,
    gerdrCard: {
      type: "task-step",
      ref: a.id,
      project,
      // 等你, as a worker's cards say (local/board.ts): whose it is, the conversation it's in says
      kicker: L("等你", "Needs you"),
      title: a.title,
      body: a.steps || undefined,
      tone: kind === "none" ? "warn" : "info",
      choose,
    },
  };
}

/** cancel_human from the secretary's conversation: { id, reason }. */
export function secCancel(input: { id: string; reason: string }, ctx: Ctx) {
  const id = String(input?.id ?? "").split("#")[0];
  const reason: Text = String(input?.reason ?? "").trim() || T("superagent.reason.takenBack");
  const a = updateState(ctx, (x) => {
    const a = findSec(x.asks, id);
    if (a.status === "done") throw new Error(`${id} was answered by the user already: ${a.answer ?? "done"}`);
    if (a.status === "open") Object.assign(a, { status: "dropped", reason, doneAt: Date.now() });
    return a;
  });
  return { id: a.id, status: "dropped", gerdrCard: { type: "task-taken-back", ref: `${a.id}:taken-back`, title: L("撤回了「{t}」", "Took back \"{t}\"", { t: a.title }), body: say(reason), tone: "info" } };
}

/** Where one stands, the shape cards.tsx TaskStep reads (as _cardstate.ts askState). */
export function secAskState(a: SecAsk | undefined) {
  if (!a) return { status: "missing" };
  return { status: a.status === "open" ? "todo" : a.status, title: a.title, handedBack: a.answer, kind: a.kind, reason: a.closedByUser ? L("你忽略了", "You ignored it") : a.reason && say(a.reason) };
}

export function secStatus(id: string, ctx: Ctx) {
  return secAskState((state(ctx).asks ?? []).find((x) => x.id === id));
}

/** The open ones, oldest first, and every card's state (keyed as cards.tsx looks them up: step:sN). */
export function secAsks(ctx: Ctx) {
  const all = state(ctx).asks ?? [];
  const cards: Record<string, unknown> = {};
  for (const a of all) {
    const { title, ...st } = secAskState(a) as { title?: string };
    cards[`step:${a.id}`] = st;
  }
  // Its drafts to people (_secout.ts): the card reads their states through outbox.status, the 秘书 row counts them
  const drafts = (state(ctx).outbox ?? []).filter((o) => o.state === "pending").map((o) => ({ ref: `sec~${o.id}`, where: o.where, text: o.text, at: o.at, session: o.session }));
  return { project: ctx.workspace.project, open: all.filter((a) => a.status === "open").map((a) => ({ id: a.id, title: a.title, kind: a.kind, at: a.at, session: a.session, steps: a.steps, options: a.options, multi: a.multi, label: a.label, placeholder: a.placeholder })), drafts, cards };
}

/** The user answered on the card: { id, value }. Goes to the secretary as a message of its own, shown whole. */
export async function answerSec(input: { id: string; value?: string }, ctx: Ctx) {
  const value = String(input?.value ?? "").trim();
  const a = updateState(ctx, (x) => {
    const a = findSec(x.asks, String(input?.id ?? ""));
    if (a.status === "done") throw new Error(L("已经答了：", "Already answered: ") + (a.answer ?? L("做完了", "Done")));
    if (a.status === "dropped") throw new Error(a.closedByUser ? L("「{t}」已经忽略了", "\"{t}\" was ignored", { t: a.title }) : L("「{t}」已经撤回了", "\"{t}\" was taken back", { t: a.title }));
    if (a.kind !== "none" && !value) throw new Error(a.kind === "choice" ? L("选一个，或者写下你的决定", "Pick one, or write your decision") : L("写下{x}", "Write {x}", { x: a.label || L("你的回答", "your answer") }));
    Object.assign(a, { status: "done", answer: value || undefined, doneAt: Date.now() });
    return a;
  });
  // Messages put on wait for this question (superagent.decide wait + ask): named, so the answer gets them decided
  const waiting = (state(ctx).items ?? []).filter((x) => x.state === "waiting" && x.ask === a.id).map((x) => x.id);
  const then = waiting.length ? `\nMessages waiting on this answer: ${waiting.join(", ")}; decide them by the answer with superagent.decide (if they said to hand it out, add "dispatch": true to accept to hand it out directly).` : "";
  const text = (a.kind === "none" ? `[Your ask ${a.id}] "${a.title}": the user did it.` : `[Your ask ${a.id}] "${a.title}": the user answered: ${a.answer}`) + then;
  // Asked in a chat conversation: answered there, not in the main one
  if (a.session) await ctx.sessions.send(a.session, text, { show: true, now: true } as any);
  else await toMain(ctx, [text], "user", undefined, false);
  return { ask: a.id, answer: a.answer };
}

/** The user ignored it (the ✕ on its card or its row). Tell the secretary without starting a turn. */
export function closeSec(input: { id: string }, ctx: Ctx) {
  const { session, ask, waiting } = updateState(ctx, (x) => {
    const a = findSec(x.asks, String(input?.id ?? ""));
    if (a.status !== "open") throw new Error(L("「{t}」已经不在等你了", "\"{t}\" no longer waits for you", { t: a.title }));
    const waiting = (x.items ?? []).filter((y) => y.state === "waiting" && y.ask === a.id).map((y) => y.id);
    Object.assign(a, { status: "dropped", closedByUser: true, told: true, doneAt: Date.now() });
    return { session: a.session ?? x.main, ask: a, waiting };
  });
  if (!noteIgnored(ctx, session, ask, waiting, true)) updateState(ctx, (x) => void (findSec(x.asks, ask.id).told = false));
  return { closed: ask.id };
}

/**
 * Where a worker's ask the secretary passed on (SecAsk.for) stands: its task, and `how` once it's settled there (in
 * the user's terms: "answered in t12: A", stored text). null: no such ask.
 */
export function relayedState(store: Store, ref: string): { task: string; how?: KeyText } | null {
  let found;
  try {
    found = findAsk(store, ref);
  } catch {
    return null;
  }
  const { t, a, q } = found;
  if (a.ignored) return { task: t.id, how: T("superagent.relayed.ignored", { t: t.id }) };
  const qs = a.questions ?? [];
  if (q) {
    const one = qs.find((x) => x.id === q);
    if (one?.answer != null) return { task: t.id, how: T("superagent.relayed.answered", { t: t.id, a: one.answer }) };
    if (one?.dropped) return { task: t.id, how: T("superagent.relayed.dropped", { t: t.id }) };
    if (one?.skipped) return { task: t.id, how: T("superagent.relayed.skipped", { t: t.id }) };
  }
  if (a.status === "done") {
    const answers = qs.filter((x) => x.answer != null).map((x) => x.answer);
    const said = a.handedBack ?? (answers.length ? answers.join("；") : undefined);
    return { task: t.id, how: said ? T("superagent.relayed.answered", { t: t.id, a: said }) : T("superagent.relayed.done", { t: t.id }) };
  }
  if (a.status === "dropped") return { task: t.id, how: a.dropReason ? T("superagent.relayed.withdrawnWhy", { t: t.id, why: a.dropReason }) : T("superagent.relayed.withdrawn", { t: t.id }) };
  return { task: t.id };
}

/** a241 → a241#1, a241#2… for an ask of several questions still open (answered / taken back ones left out); else as is. */
export function perQuestion(store: Store, ref: string): string[] {
  if (ref.includes("#")) return [ref];
  try {
    const { a } = findAsk(store, ref);
    const open = (a.questions ?? []).filter((q) => q.answer == null && !q.dropped && !q.skipped);
    return a.status === "open" && (a.questions ?? []).length > 1 && open.length ? open.map((q) => `${ref}#${q.id}`) : [ref];
  } catch {
    return [ref];
  }
}

/** ask_human's `for` as a list: one id, several, or a comma / space separated string. */
function refsOf(v: unknown): string[] {
  const all = (Array.isArray(v) ? v : v == null ? [] : [v]).flatMap((x) => String(x).split(/[,，、\s]+/));
  return [...new Set(all.map((x) => x.trim()).filter(Boolean))];
}

/**
 * The secretary's open questions that pass on workers' asks (SecAsk.for), against where those asks stand — mostly the
 * user answering in a worker's own chat (2026-11-30, the user: "我在 Worker 中已经答过了，秘书能知道然后撤销掉吗").
 * All of them settled: taken back, so the 秘书 row stops counting a question nobody needs answered. Some of them (it merged
 * several questions into one — three from one worker, or two workers' — and the user answered one of them in a
 * worker's chat): its question is out of date, so it is woken (a turn of its own) to ask again with only what's left
 * and replace the old card — the user: "秘书的问题已经过时了，秘书可以再问一次，再撤销掉之前的". The old card stays
 * until then, so what's left is never off the board. Rewording is the secretary's; each settled one is told once.
 * Fully settled is only noted (noticeAgent): nothing is left to do, so no turn. Called from the board's sync (tasks.list: every session change and once a minute); `store`: the
 * board as that sync just wrote it.
 */
export async function settleRelayed(ctx: Ctx, store: Store) {
  const linked = (state(ctx).asks ?? []).filter((a) => a.status === "open" && refsOf(a.for).length);
  if (!linked.length) return;
  // Each linked ask's refs and how each stands ("" = still open)
  const how = (ref: string) => {
    const st = relayedState(store, ref);
    return { ref, task: st?.task, how: st ? st.how : T("superagent.relayed.gone", { r: ref }) };
  };
  const plan = new Map(linked.map((a) => [a.id, refsOf(a.for).map(how)]));
  const out = updateState(ctx, (x) => {
    const out: { ask: SecAsk; all: boolean; fresh: ReturnType<typeof how>[]; left: ReturnType<typeof how>[]; session?: string }[] = [];
    for (const a of x.asks ?? []) {
      const refs = plan.get(a.id);
      if (!refs || a.status !== "open") continue;
      const settled = refs.filter((r) => r.how);
      const left = refs.filter((r) => !r.how);
      const fresh = settled.filter((r) => !(a.forTold ?? []).includes(r.ref));
      if (!settled.length) continue;
      if (!left.length) {
        Object.assign(a, { status: "dropped", reason: T("superagent.reason.settledInWorker", { list: settled.map((r) => r.how!).reduce((x, y) => T("superagent.list.pair", { a: x, b: y })) }), doneAt: Date.now() });
        out.push({ ask: a, all: true, fresh: settled, left, session: a.session ?? x.main });
      } else if (fresh.length) {
        a.forTold = [...(a.forTold ?? []), ...fresh.map((r) => r.ref)];
        out.push({ ask: a, all: false, fresh, left, session: a.session ?? x.main });
      }
    }
    return out;
  });
  const line = (r: ReturnType<typeof how>) => `${r.ref} (${r.task ?? "?"}): ${say(r.how, "en")}`;
  for (const c of out) {
    const head = `Your question "${c.ask.title}" (${c.ask.id})`;
    if (c.all) {
      const text = `[Task panel] ${head} was taken back: everything it asked for workers is settled: ${c.fresh.map(line).join("; ")}. The workers already have it; don't ask again or hand anything in for the user.`;
      noticeAgent(ctx, c.session, `settled:${c.ask.id}`, text, L("[面板] {id} 用户在 worker 那边都答了，撤掉了", "[Panel] {id}: the user answered it all in the workers' chats, taken back", { id: c.ask.id }), true);
      continue;
    }
    const left = c.left.map((r) => r.ref);
    const text =
      `[Task panel] ${head} is out of date: the user already settled part of it in the workers' chats: ${c.fresh.map(line).join("; ")} (the workers have it; don't hand it in for them). ` +
      `Still open: ${c.left.map((r) => `${r.ref} (${r.task ?? "?"})`).join(", ")}. ` +
      `Ask again now, only about the ones still open: ask_human with replaces ["${c.ask.id}"] (the old card is taken back with it) and for ${JSON.stringify(left)}. ` +
      `Rewrite the question and options for what's left, leaving out what's answered. Do only this in this turn, and end with a one-line reply like "now asking only what's left".`;
    const fold = T("superagent.fold.reaskRest", { id: c.ask.id });
    // Asked in one of its chats: re-asked there; the main conversation otherwise. A chat gone since: the main one
    const toMainNow = () => toMain(ctx, [text], "notice", undefined, fold);
    await (c.session && c.session !== state(ctx).main ? ctx.sessions.send(c.session, text, { ...foldOpts(fold), now: true } as any).catch(toMainNow) : toMainNow()).catch((err: any) =>
      ctx.log(`${c.ask.id} 过时了，没能让秘书重新问：${err?.message ?? err}`),
    );
  }
}
