// The Superagent's decisions and its log: what the main session calls (decide) and what the page reads (log,
// retry). How it works is in _main.ts; why, in DESIGN.md「Superagent」.

import { sayTo } from "./_say";
import { confirmFor, logDone, opens, policyFor } from "./_letgo";
import { ackOrigin, add, dispatch, drop, edit, lastWords, say, start } from "./tasks";
import { activity, find, load, memberName, members, note, update, type Task } from "./_store";
import { contextLines, evaluate, findItem, follows, followUp, followWhy, mainId, placeOf, routeOf, state, threadsOf, updateState, type Item } from "./_main";
import { waitingOn } from "./_waits";
import { workflow } from "./_config";
import { secAsks } from "./_secask";
import { intakeLabel, otherIntakes } from "./_intakes";
import { L, T, say as sayT, sayAll, setLang, type KeyText, type Text } from "./_i18n";

/**
 * Where a follow-up starts in a to-do's description: a paragraph opening "Addendum…" / "补充…" (the secretary's own) or
 * "<who> went on:" / "<who> 接着说：" (_main.ts followUp; the Chinese forms in descriptions written in Chinese and before
 * 2026-12-14). The todo page cuts its bubbles at the same place.
 */
const FOLLOW_UP = /\n\s*\n(?=补充[（(：:]|[^\n]{0,60}?接着说[：:]|Addendum[ (:]|[^\n]{0,60}?went on:)/;

/** task: on a reroute, an existing worker of the card kept for this part (it is told, not restarted). */
type Part = { repo: string; agent?: string; model?: string; effort?: string; title?: string; prompt?: string; task?: string };
type Decision = { item: string; decision?: "accept" | "attach" | "stop" | "ignore" | "wait" | "handoff"; intake?: string; title?: string; parts?: Part[]; task?: string; reason?: string; reply?: string; told?: boolean; ask?: string; prompt?: string; edited?: boolean; dispatch?: boolean; /** accept: the policy would let it go, but by its note this one needs the user (a complex requirement): why. To do, and its worker asks as usual */ hold?: string; /** accept / attach to a 待办: the reply the secretary drafts for the sender (settings aiReply) */ draftReply?: string };

/**
 * The main session's decisions on a batch, in one call: { decisions: [{ item, decision?, title?, parts?, task?,
 * reason?, reply? }] }. A board task (item tN) only needs parts. A message (item cN): accept (with parts; dispatch:
 * true when the user said to send it out, past the policy's 待办; hold: why the policy's note keeps this one for the
 * user, into 待办 even where the policy lets work go) / attach
 * (task; told: true when the task already has the message, only linked; prompt: a card still in 待办 rewritten with
 * what the message adds) / stop (task, reason) / ignore (reason, reply?) /
 * wait (ask: the open sN its ask_human made, reason: what it asked; decided again once they answer) / handoff (intake:
 * another panel's intake key, reason: given to that panel, no task, nothing said back: _intakes.ts). Each is applied on its own; the ones that failed are
 * reported together, so it fixes and resends only those.
 */
export async function decide(input: { decisions: Decision[] }, ctx: Ctx) {
  setLang(ctx);
  const ds = input?.decisions;
  if (!Array.isArray(ds) || !ds.length) throw new Error(`decisions needs at least one: {"decisions":[{"item":"t12","parts":[{"repo":"/absolute/path"}]}]}`);
  const done: unknown[] = [];
  const errors: string[] = [];
  for (const d of ds) {
    try {
      done.push(await one(d, ctx));
    } catch (e: any) {
      errors.push(`${d?.item ?? "?"}: ${e?.message ?? e}`);
    }
  }
  if (errors.length) throw new Error(`${done.length ? `The other ${done.length} were handled. ` : ""}These failed (fix them and resend only these):\n${errors.join("\n")}`);
  return done;
}

async function one(d: Decision, ctx: Ctx) {
  if (/^t\d+$/.test(d?.item ?? "")) return boardTask(d, ctx);
  const it = findItem(state(ctx), d?.item ?? "");
  // Closed by the user from 去向 while it was being judged: nothing left to do, not an error for the secretary
  if (it.dismissed && it.state === "ignored") return { item: it.id, note: "The user closed this one by hand: nothing more to do" };
  if (it.state !== "pending" && it.state !== "unavailable" && it.state !== "waiting") throw new Error(`Already handled (${it.state})`);
  const e = it.event;
  const settle = (patch: Partial<Item>) =>
    updateState(ctx, (s) => Object.assign(findItem(s, it.id), { decidedAt: Date.now(), ...patch }));
  if (it.inferred) {
    settle({ state: "filtered", reason: T("superagent.reason.proactiveRemoved") });
    return { item: it.id, filtered: true };
  }
  switch (d.decision) {
    case "accept": {
      if (e.me) throw new Error("These are the user's own words: no new task. Attach to a relevant task, stop a resolved To do card, or ignore");
      if (!d.parts?.length) throw new Error("accept needs parts");
      return accept(ctx, it, d.title, d.parts, d.dispatch === true, d.draftReply, d.dispatch === true ? undefined : d.hold?.trim() || undefined);
    }
    case "attach": {
      const t = receiver(notDone(live(ctx, d.task)));
      // Why this task: the user asks "why did that message go there?" and the secretary, asked later, has no memory of
      // it (c700 → t202, 2026-11-25: attached without a word, nobody could say why). 去向 shows it.
      if (!d.reason?.trim()) throw new Error("attach needs a reason: why this task (which words in the message match which part of the task)");
      // Its worker already said it isn't theirs (hand_back): attaching it back only bounces it again. Only the user's
      // own say-so (去向's 重新判断, which sets hint) sends it back there.
      const back = it.handBacks?.find((h) => h.task === t.id);
      if (back && !it.hint)
        throw new Error(
          `${t.id}'s worker gave this message back ("${back.reason}"): don't attach it to ${t.id} again. Attach it to another task, make it a new one, or ignore it; if you think it really is ${t.id}'s, leave it (ignore) and say so in the reason, so the user can send it back with 重新判断`,
        );
      // A card still in 待办 is what the user reads before sending it out, and what its worker is sent: the message's
      // material (a trace, the expected value, who said what) is folded into it, not left as a raw "went on" tail nor
      // promised for later. 2026-11-26, c898: a trace for t341 was judged ignore with "I'll bring it along when it's handed out" — the
      // secretary remembers nothing between turns, so it would never have been.
      const todo = t.status === "todo" && !t.session;
      if (todo && !d.told && !d.edited && !d.prompt?.trim())
        throw new Error(
          `${t.id} is still in To do, not handed out: attach it with "prompt", working the material this message brings into its description (a whole new description: keep the original request and existing material, put the new material where it belongs); it is what the user reads before handing it out. ` +
            `If you already wrote the material into the description with tasks.edit, give "edited": true and no prompt`,
        );
      // prompt replaces the whole description. A pointer in its place ("见 tasks.edit 已更新") wiped out what the
      // secretary had just written with tasks.edit, round after round (t574 / t585, 2026-12-10: the card read only that
      // line). One far shorter than what's there drops the original request: refused before anything else happens.
      // Measured against the request as first written down, not the whole description: follow-ups appended to it
      // ("Addendum…", "<who> went on: …") are what a rewrite should fold together, and a dozen repeats of one alert summed up
      // in a line made the rewrite "too short" and refused, so the secretary appended yet another addendum (the person,
      // 2026-12-14: the card grew longer with every firing)
      const cur = String(t.request ?? t.prompt ?? "").trim();
      const first = cur.split(FOLLOW_UP)[0].trim();
      const next = d.prompt?.trim() ?? "";
      if (todo && next && first.length > 80 && next.length < first.length / 2)
        throw new Error(
          `"prompt" replaces ${t.id}'s whole current description, and yours is only ${next.length} characters, less than half of the original request (${first.length} characters): the original request would be lost. ` +
            `Either give a whole new description (keep the original request; later addenda can be merged and summed up), or, if you already changed it with tasks.edit, give "edited": true and no prompt`,
        );
      const linked =
        !!e.key &&
        update(ctx, (s) => {
          const x = find(s, t.id);
          const th = x.threads ?? (x.origin?.key ? [{ source: x.origin.source, key: x.origin.key }] : []);
          if (th.some((y) => y.source === e.source && y.key === e.key)) return false;
          x.threads = [...th, { source: e.source, key: e.key!, ...(e.me ? {} : { where: placeOf(e) }) }];
          return true;
        });
      // told: the task already has it (the secretary asked the user first, then made the task itself): only linked,
      // so the item stops hanging in 去向 and the sender's follow-ups reach the task
      if (!d.told) await followUp(ctx, t.id, e);
      // The rewrite replaces followUp's raw tail (the note it left in the card's history stays)
      // (request, when set, is what the card shows: it gets the same words)
      // The secretary's draft of the reply, updated with what the message adds (settings aiReply)
      if (todo && d.draftReply?.trim()) edit({ id: t.id, replySuggest: d.draftReply.trim() }, ctx);
      if (todo && d.prompt?.trim()) {
        const p = d.prompt.trim();
        edit({ id: t.id, prompt: p, ...(find(load(ctx).store, t.id).request ? { request: p } : {}) }, ctx);
      }
      settle({ state: "attached", tasks: [t.id], reason: d.reason.trim(), linked: linked || undefined });
      // Paused (its message receiving): attached, but its worker won't see it until the user resumes it. Said, so the
      // secretary doesn't take it as handed on (the user, 2026-12-19: 「秘书遇见一个暂停的任务……会怎么解决」)
      if (!d.told && t.session && find(load(ctx).store, t.id).paused)
        return {
          item: it.id,
          tasks: [t.id],
          note: `${t.id} has message receiving paused: this was attached and held, and its worker gets it only once the user resumes it. If it can't wait, ask the user (ask_human) whether to resume ${t.id}; otherwise leave it held.`,
        };
      return { item: it.id, tasks: [t.id] };
    }
    case "stop": {
      const t = live(ctx, d.task);
      if (!d.reason) throw new Error("stop needs a reason");
      // Only a card still in 待办: once handed out, its worker knows where it stands and the user decides whether it
      // stops (workers can't, nor should the secretary on a guess). 2026-12-02, c1686: 千一's "好的" to t492's own answer
      // was read as "done, stop it" and the running task was dropped.
      if (t.status !== "todo" || t.session)
        throw new Error(
          `${t.id} is already handed out (${t.status}) and can't be stopped from a message: give it this message with attach; the worker will make clear where it stands, and the user decides whether it stops. ` +
            `If the other side really said it's no longer needed, say so in attach's reason`,
        );
      await drop({ id: t.id, reason: e.me ? T("superagent.reason.answeredThere", { why: d.reason ?? "" }) : T("superagent.reason.saidStop", { who: e.who ?? e.source, why: d.reason ?? "" }) }, ctx);
      settle({ state: "stopped", tasks: [t.id], reason: d.reason });
      // Nothing is said back in the conversation: the task is the user's bookkeeping, not the other side's. Telling a
      // colleague "好，t492「千一问：…」停了。" (2026-12-02, c1686) leaked the board's ids and titles into his DM, after a
      // stop that was itself a misreading of his "好的".
      return { item: it.id, stopped: t.id };
    }
    case "wait": {
      // Asked the user first (2026-11-24, c623: "要不要建个任务估排期？"): its own state, not 没判断成, until a later
      // decide settles it
      if (!d.reason?.trim()) throw new Error("wait needs a reason: what you asked the user");
      // The question must be a card (ask_human), not words in the reply: 2026-11-25, c764 / c765 were put on wait,
      // the question was only a sentence in the secretary's reply ("c764、c765 还在等你回"), nothing lit 等你, and the
      // user, who doesn't read the secretary's chat, never saw it. The card is made by ask_human (its gerdrCard is
      // drawn where the tool was called), so decide can't make it: it only checks one is open and links it.
      const askId = String(d.ask ?? "").split("#")[0].trim();
      const how = `First ask the user with ask_human (only then does a card appear in the conversation and the "Secretary" row light "Waiting for you"; written only in your reply they won't see it), then give the id it returned: {"item":"${it.id}","decision":"wait","ask":"s8","reason":"…"}`;
      if (!askId) throw new Error(`wait needs ask: ${how}`);
      const a = (state(ctx).asks ?? []).find((x) => x.id === askId);
      if (!a) throw new Error(`There is no question ${askId}: ${how}`);
      if (a.status !== "open") throw new Error(`${askId} "${a.title}" ${a.status === "done" ? `was answered already (${a.answer ?? "done"}): decide ${it.id} by the answer` : "no longer waits on the user"}; to ask again, ask_human anew`);
      settle({ state: "waiting", reason: d.reason.trim(), ask: askId });
      return { item: it.id, waiting: true, ask: askId, note: `Decide this one once the user has answered ${askId}` };
    }
    case "ignore": {
      if (!d.reason) throw new Error("ignore needs a reason");
      if (d.reply?.trim() && !e.me) mayAnswer(ctx, it);
      settle({ state: "ignored", reason: d.reason });
      // The user's own words are never answered back to themselves
      if (d.reply?.trim() && !e.me) answer(ctx, it, d.reply.trim());
      return { item: it.id, ignored: true };
    }
    case "handoff":
      return handoff(ctx, it, d, settle);
    default:
      throw new Error(`decision is one of accept / attach / stop / ignore / wait / handoff, not "${d.decision ?? ""}"`);
  }
}

/**
 * A board task in a decision: only a card the user asked the router to rearrange (tasks.reroute). That one is the
 * router's to settle, like a message: it has a pending state (reroute) the sweep watches. Any other board task is
 * the board's own: the router uses the board's commands (tasks.dispatch / drop / say / add / edit), the ones the
 * user's buttons use. Until 2026-11-05 decide also sent board tasks out, then also stopped / attached for them
 * (t52: "关闭 t11，新建一个任务来交接"): a second name for each board command, which the user found to be needless
 * concepts.
 */
async function boardTask(d: Decision, ctx: Ctx) {
  const self = find(load(ctx).store, d.item);
  if (self.reroute?.was !== undefined)
    throw new Error(`${self.id} isn't handed out yet: you are asked to change the card, no decide needed: tasks.edit {"id":"${self.id}",…} and leave it in To do (to split it, tasks.add; not needed, tasks.drop)`);
  if (self.reroute) return rearrange(d, self, ctx);
  throw new Error(
    `Tasks on the task panel need no decide; use the task panel's commands: hand out with tasks.dispatch {"id":"${self.id}","parts":[…]}; stop another task with tasks.drop {"id":"tN","reason":"…"}; ` +
      `pass something on with tasks.say {"id":"tN","text":"…"}; it is only an instruction and it's done: tasks.edit {"id":"${self.id}","status":"done","summary":"…"}`,
  );
}

/**
 * The user's feedback on a card (tasks.reroute), decided by the router, the way it decides a new task: the user
 * doesn't pick repositories. On the same card, so the requirement keeps its feed and its id:
 * - parts: the new arrangement. A part with task keeps that worker (told the feedback and its part); workers left
 *   out are stopped; parts without task get new workers, the first one taking the lead's place if the lead is out.
 * - attach (task?, the lead by default): the feedback goes to that worker, to adjust itself.
 * - stop (reason): the whole requirement is dropped.
 */
async function rearrange(d: Decision, self: Task, ctx: Ctx) {
  const fb = self.reroute!.feedback;
  const settle = (text: Text) =>
    update(ctx, (s) => {
      const t = find(s, self.id);
      t.reroute = undefined;
      activity(s, t, { kind: "join", text });
    });
  const card = members(load(ctx).store, self).filter((m) => m.status !== "dropped" && (m === self || m.status !== "done"));
  const onCard = (id: string) => {
    const m = card.find((x) => x.id === id);
    if (!m) throw new Error(`${id} isn't on ${self.id}'s card (${card.map((x) => x.id).join(", ")})`);
    return m;
  };
  switch (d.decision ?? "accept") {
    case "attach": {
      const t = d.task ? onCard(d.task) : self;
      await say({ id: t.id, text: `The user objects to how this was arranged; the dispatcher passes it to you to adjust by: ${fb}${d.reason ? `\nThe dispatcher adds: ${d.reason}` : ""}` }, ctx);
      settle(T("superagent.act.feedbackPassed", { m: memberName(t) }));
      return { item: self.id, tasks: [t.id] };
    }
    case "stop": {
      if (!d.reason) throw new Error("stop needs a reason");
      update(ctx, (s) => (find(s, self.id).reroute = undefined));
      await drop({ id: self.id, reason: T("superagent.reason.stoppedByFeedback", { why: d.reason ?? "" }) }, ctx);
      return { item: self.id, stopped: self.id };
    }
    case "accept":
      break;
    default:
      throw new Error(`A rearranging decision is one of accept (with parts) / attach / stop, not "${d.decision}"`);
  }
  const parts = d.parts ?? [];
  if (!parts.length) throw new Error(`Handing it out again needs parts (the new complete arrangement); to have the current worker fix it itself, give "decision": "attach"`);
  const kept = new Map<string, Part>();
  for (const p of parts) {
    if (p.task) {
      onCard(p.task);
      if (kept.has(p.task)) throw new Error(`${p.task} appears twice in parts`);
      kept.set(p.task, p);
    } else if (!p.repo?.trim() || !ctx.dirs.stat(p.repo)?.dir) throw new Error(`The repository folder doesn't exist: ${p.repo ?? "(no repo given)"}`);
  }
  const fresh = parts.filter((p) => !p.task);
  if (!kept.has(self.id) && !fresh.length) throw new Error(`Not keeping the lead ${self.id} needs a new part (without task) to take its place`);
  if (fresh.length + kept.size > 1 && fresh.some((p) => !p.prompt?.trim())) throw new Error("With several parts, each new one needs a prompt: what this part does and how it works with the others");
  const gone = card.filter((m) => !kept.has(m.id));
  const req = self.request ?? self.prompt ?? self.title;
  if (!self.request && self.prompt) edit({ id: self.id, request: self.prompt }, ctx);
  // What the stopped ones got to, read before their conversations close
  const before = gone.map((m) => {
    const said = lastWords(String((m.session && ctx.sessions.get(m.session)?.reply) ?? ""));
    return [L("- {id} 在 {r}", "- {id} in {r}", { id: m.id, r: m.repo ?? L("（无仓库）", "(no repository)") }), said && L("，最后说：{s}", ", last said: {s}", { s: said }), m.session && L("（对话：gerdr session read {s}）", " (conversation: gerdr session read {s})", { s: m.session })].filter(Boolean).join("");
  });
  for (const m of gone) if (m.session) await ctx.sessions.close(m.session).catch(() => {});
  update(ctx, (s) => {
    for (const m of gone) {
      if (m.id === self.id) continue;
      const x = find(s, m.id);
      note(x, T("superagent.note.stoppedRearranged", { fb }));
      x.droppedFrom = x.status;
      Object.assign(x, { status: "dropped", doneAt: Date.now(), updatedAt: Date.now() });
    }
  });
  const told =
    `\n\n${L("## 用户对上一次安排的意见", "## The user's view on the last arrangement")}\n${fb}` +
    (before.length ? `\n\n${L("停掉的之前的 worker（有用的结论可以去它的对话里找，但按上面的意见做，别沿用它错的前提）：", "The earlier workers, now stopped (useful conclusions may be in their conversations, but work by the view above and don't carry on their wrong premises):")}\n${before.join("\n")}` : "");
  const changes: KeyText[] = [];
  const errors: string[] = [];
  let rest = fresh;
  if (!kept.has(self.id)) {
    const [p, ...r] = fresh;
    rest = r;
    const was = self.repo?.split("/").pop();
    await start({ id: self.id, repo: p.repo, agent: p.agent, model: p.model, effort: p.effort, prompt: `${p.prompt?.trim() || req}${told}` }, ctx);
    changes.push(T("superagent.change.moved", { id: self.id, a: was ?? T("superagent.word.none"), b: p.repo.split("/").pop() ?? "" }));
  }
  for (const p of rest) {
    try {
      const t = (await add(
        { title: p.title, prompt: `${p.prompt?.trim() || req}${told}`, repo: p.repo, agent: p.agent, model: p.model, effort: p.effort, attachments: self.attachments, from: self.id, router: self.router, routerClosed: true, start: true },
        ctx,
      )) as Task;
      changes.push(T("superagent.change.added", { m: memberName(t) }));
    } catch (e: any) {
      errors.push(`${p.title ?? p.repo}: ${e?.message ?? e}`);
    }
  }
  for (const m of gone) if (m.id !== self.id) changes.push(T("superagent.change.stopped", { m: memberName(m) }));
  for (const [id, p] of kept) {
    const m = find(load(ctx).store, id);
    const yours = p.prompt?.trim() ? `\nYour part is now: ${p.prompt.trim()}` : "";
    await say({ id, text: `The dispatcher rearranged this by the user's view. The user said: ${fb}${yours}` }, ctx).catch((e: any) => errors.push(`${id}: ${e?.message ?? e}`));
    if (p.prompt?.trim()) changes.push(T("superagent.change.nowDoes", { m: memberName(m), p: p.prompt.trim().slice(0, 40) }));
  }
  settle(T("superagent.act.rearranged", { list: changes.length ? changes.reduce((a, b) => T("superagent.list.pair", { a, b })) : T("superagent.word.unchanged") }));
  if (errors.length) throw new Error(`Rearranged ${self.id}; these failed:\n${errors.join("\n")}`);
  // The card and the cards split off it that are still going
  const now = load(ctx).store.tasks.filter((m) => (m.id === self.id || m.from === self.id) && m.status !== "dropped" && m.status !== "done");
  return { item: self.id, tasks: now.map((m) => m.id) };
}

/**
 * Accepting an event: a task from it, following its conversation, sent out as the parts say, and "taken" said where
 * it came from according to 设置 → 回复对方.
 */
async function accept(ctx: Ctx, it: Item, title: string | undefined, parts: Part[], told = false, draftReply?: string, hold?: string) {
  const e = it.event;
  const { ack } = workflow(ctx);
  const settle = (patch: Partial<Item>) => updateState(ctx, (s) => Object.assign(findItem(s, it.id), { decidedAt: Date.now(), ...patch }));
  const text = (e.text ?? "").trim() || e.title || "";
  // The description people read (and its worker gets): in the user's language
  const from = [e.who && L("来自 {w}", "from {w}", { w: e.who }), `${e.source}/${e.kind}`].filter(Boolean).join(L("，", ", "));
  const source = L("（{f}）", "({f})", { f: `${from}${e.url ? `${L("：", ": ")}${e.url}` : ""}` });
  // Let it go (inbox): sent out instead of a 待办 card when the policy in effect lets go every part's repository.
  // told: the user already said to send it out (answering the secretary's question: "需要做，派出去"). The 待办 card is
  // there for them to look first, which they just did: before this, decide put it in 待办 and the secretary sent it
  // out with tasks.dispatch right after, a card flashing in 待办 for a second (t372, 2026-12-02).
  // hold: the gate is open, but the policy's note (the user's own words for what may go: "simple questions and bug
  // fixes, not new features") says this one needs them. The secretary judges by the note; the code only follows it,
  // and the task is held back from the policy for its worker too (Task.letgo false), so it runs as without one.
  const letgo = !hold && parts.length > 0 && parts.every((p) => opens(ctx, "inbox", p.repo));
  const review = !told && !letgo;
  const [first, ...rest] = parts;
  const split = parts.length > 1;
  const named = (split ? first?.title : undefined) || title;
  const t = (await add(
    {
      title: named || firstLine(text) || e.title || `${e.source}/${e.kind}`,
      // Taken by hand without a name: the message's first line stands in until its worker's conversation is named
      ...(named ? {} : { autoTitle: true }),
      prompt: `${split && first?.prompt?.trim() ? first.prompt.trim() : text}\n\n${source}`,
      attachments: e.files,
      origin: { id: e.id, source: e.source, kind: e.kind, key: e.key, title: e.title, url: e.url, reply: e.reply, who: e.who },
      threads: e.key ? [{ source: e.source, key: e.key }] : undefined,
      router: mainId(ctx),
      // To review (设置 → 外面来的消息): where the secretary would send it, already on the card for 派出去
      ...(review && first ? { repo: first.repo, agent: first.agent, model: first.model, effort: first.effort } : {}),
      ...(review && ack === "dispatch" ? { ackOnStart: true } : {}),
      ...(review && draftReply?.trim() ? { replySuggest: draftReply.trim() } : {}),
      ...(hold ? { letgo: false, holdReason: hold } : {}),
    } as any,
    ctx,
  )) as Task;
  let ids = [t.id];
  if (review) {
    // A card per part, each to look at, change and send out on its own
    for (const p of rest)
      ids.push(((await add({ title: p.title, prompt: `${p.prompt?.trim() || text}\n\n${source}`, repo: p.repo, agent: p.agent, model: p.model, effort: p.effort, attachments: e.files, from: t.id, router: mainId(ctx), ...(hold ? { letgo: false, holdReason: hold } : {}) } as any, ctx)) as Task).id);
    settle({ state: "accepted", tasks: ids, reason: hold ? T("superagent.reason.heldByNote", { r: hold }) : T("superagent.reason.putInTodo") });
    if (ack === "accept") ackOrigin(ctx, find(load(ctx).store, t.id));
    return { item: it.id, tasks: ids, review: `Put in To do: the user looks at it, adjusts it and hands it out${hold ? "; held back from the policy, its worker asks the user as usual" : ""}` };
  }
  try {
    ids = ((await dispatch({ id: t.id, parts }, ctx)) as Task[]).map((x) => x.id);
  } catch (err: any) {
    // Accepted all the same: the task is on the board; only sending it out is to redo, as a board task
    settle({ state: "accepted", tasks: ids, reason: undefined });
    throw new Error(`Created task ${t.id} but couldn't hand it out: ${err?.message ?? err}. Fix it and hand it out with tasks.dispatch {"id":"${t.id}","parts":[…]}`);
  }
  settle({ state: "accepted", tasks: ids, reason: undefined });
  if (ack !== "never") ackOrigin(ctx, find(load(ctx).store, t.id));
  // The policy's doing only when the user hadn't said so: 已放开 lists what was done without them
  if (letgo && !told) logDone(ctx, { kind: "dispatched", task: ids.join(L("、", ", ")), text: `${e.who ? L("{w} 的", "{w}: ", { w: e.who }) : ""}${firstLine(text) || e.title || L("消息", "a message")}` });
  return { item: it.id, tasks: ids, note: told ? "Handed out directly as the user said, not via To do" : letgo ? "The current policy lets go of work from outside: handed out directly, not via To do" : undefined };
}

/**
 * handoff: the message goes to another panel's intake (the content panel's 收藏并分析), which keeps its result in its own
 * page. No task, and nothing said back in the conversation (like ignore: the other side was not answered by a task).
 * What the intake said it did is the item's 去向; an intake that throws fails this decision, to be fixed and resent.
 */
async function handoff(ctx: Ctx, it: Item, d: Decision, settle: (patch: Partial<Item>) => void) {
  const e = it.event;
  if (!d.reason?.trim()) throw new Error("handoff needs a reason: why this intake");
  const key = d.intake?.trim() ?? "";
  const all = otherIntakes(ctx);
  const x = all.find((y) => y.key === key);
  if (!x) throw new Error(all.length ? `No intake "${key}"; these can take it: ${all.map((y) => y.key).join(", ")}` : "No other panel has an intake (Gerdr too old, or no panel declares one): accept / ignore as usual");
  const text = (e.text ?? "").trim() || e.title || "";
  const before = contextLines(e);
  const from = [e.who, e.place, `${e.source}/${e.kind}`].filter(Boolean).join(" · ");
  const body = [text, before && `\nSaid earlier in this conversation:\n${before}`, `\n(${from}${e.url ? `: ${e.url}` : ""})`].filter(Boolean).join("\n");
  const r = await ctx.intakes!.send(x.key, {
    text: body,
    ...(e.files?.length ? { files: e.files.map((f) => f.path) } : {}),
    from: { label: e.who ? `${e.source} ${e.who}` : e.source, session: mainId(ctx) },
  });
  const summary = String(r?.summary ?? "").trim() || L("交过去了", "Handed over");
  const handed = { key: x.key, name: intakeLabel(x), summary, ...(r?.session ? { session: String(r.session) } : {}), ...(r?.folder ? { folder: String(r.folder) } : {}) };
  settle({ state: "handedOff", reason: d.reason.trim(), handoff: handed });
  return { item: it.id, handoff: handed };
}

function live(ctx: Ctx, id?: string): Task {
  if (!id) throw new Error("Give task (tN)");
  const t = find(load(ctx).store, id);
  if (t.status === "dropped") throw new Error(`${id} was dropped`);
  return t;
}

/**
 * A finished task takes no more messages: what comes after it is done is new work (a task of its own, naming the old one
 * as background), another live task's, or nothing. 2026-12-16, c3265: the secretary took t547 (done 45 minutes before,
 * the user had closed it) for one still under way and attached a question about another matter; that woke its worker, which
 * only handed it back. The user: "已完成的任务一律不能再挂消息，后续都开新任务或转给还在做的任务".
 */
function notDone(t: Task): Task {
  if (t.status === "done")
    throw new Error(
      `${t.id} is done: a finished task takes no more messages. More work on the same thing → accept it as a new task, naming ${t.id} in its prompt as background${t.session ? ` (its conversation: gerdr session read ${t.session})` : ""}; ` +
        `about a task still under way → attach it there; nothing to do → ignore`,
    );
  return t;
}

/**
 * An attached message must reach someone: a task sent out whose conversation is gone is refused, so the secretary
 * picks another task or ignores it instead of believing it was delivered (2026-11-19, c379: attached to a human task,
 * which had no worker — recorded on it, read by nobody, decide said it was done). A task not sent out yet is fine:
 * the message goes with it when it is (followUp).
 */
function receiver(t: Task): Task {
  if (!t.session && t.status !== "todo") throw new Error(`${t.id} has no worker conversation, so the message can't reach anyone; attach it to another task, or ignore it`);
  return t;
}

/** Refused before anything is settled when this reply must wait for the user: send_message makes it a card. */
function mayAnswer(ctx: Ctx, it: Item) {
  const p = policyFor(ctx);
  const kept = confirmFor(p, it.event as any);
  if (p.review || kept)
    throw new Error(
      `${kept ? `The user still looks first at "${kept}"` : "The user has every message wait for their click"}: write the reply with send_message (to "${it.id}"), which puts it on a card for them, then decide without "reply".`,
    );
}

function answer(ctx: Ctx, it: Item, text: string) {
  if (!it.event.reply) return;
  try {
    sayTo(ctx, { ...it.event, at: 0 }, text, 0, { session: (ctx as any).caller?.session, role: "router" });
  } catch (err: any) {
    ctx.log(`回复失败：${err?.message ?? err}`);
  }
}

function firstLine(text: string) {
  const line = text.split("\n")[0].trim();
  return [...line].length > 40 ? [...line].slice(0, 40).join("") + "…" : line;
}

/**
 * For the page's 去向: every event and where it went, newest first, and the main session. { limit?, since?, id?, q? }:
 * id is one item (cN) whole, q keeps the items whose sender / text / place has every word — what the secretary runs
 * when the user asks why a message went somewhere. since (ms) keeps the ones that came in from then on, all of them
 * unless a limit is given too: the sorting room asks for its hours. It asked for the last 60 once, and on a busy board
 * those reached back two hours of the eight it said it drew (2026-12-11, t836).
 */
/** log, its stored texts as sentences in the caller's language (_i18n.ts). */
export function log(input: { limit?: number; since?: number; id?: string; q?: string }, ctx: Ctx) {
  return sayAll(logRaw(input, ctx));
}

function logRaw(input: { limit?: number; since?: number; id?: string; q?: string }, ctx: Ctx) {
  setLang(ctx);
  const s = state(ctx);
  if (input?.id) return { item: findItem(s, input.id) };
  const m = s.main ? ctx.sessions.get(s.main) : null;
  return {
    main: s.main ? { id: s.main, status: m?.status ?? "gone", waiting: m?.waiting } : null,
    // Its own questions to the user (_secask.ts): the 秘书 button counts the open ones, their cards read the states
    asks: secAsks(ctx),
    items: (input?.q ? s.items.filter((it) => hasAll(it, input.q!)) : s.items)
      .filter((it) => !input?.since || it.at >= input.since)
      .slice(-(input?.limit ?? (input?.since ? Infinity : 200)))
      .reverse()
      .map((it) => ({ ...it, event: { ...it.event, text: (it.event.text ?? "").slice(0, 600) } })),
  };
}

/**
 * Closes events by hand: { ids } — pending (still being judged), waiting or unavailable ones the user doesn't want handled.
 * They become 没接 with the user as the reason, so they leave the board's alert and can still be judged again.
 */
export function dismiss(input: { ids: string[] }, ctx: Ctx) {
  setLang(ctx);
  const ids = input?.ids ?? [];
  updateState(ctx, (s) => {
    for (const id of ids) {
      const it = findItem(s, id);
      if (it.state !== "pending" && it.state !== "unavailable" && it.state !== "waiting") throw new Error(L("{id} 已经处理过了（{s}）", "{id} was handled already ({s})", { id, s: it.state }));
    }
    for (const id of ids) Object.assign(findItem(s, id), { state: "ignored", dismissed: true, reason: T("superagent.reason.youClosed"), decidedAt: Date.now() });
  });
  return { closed: ids };
}

/**
 * Sends events to the main session again: { ids, hint? } — ignored / filtered / unavailable ones, by a person's
 * say-so. hint is what the person wants done differently ("this is work, give it to the X repo"), passed with them.
 */
export async function retry(input: { ids: string[]; hint?: string }, ctx: Ctx) {
  setLang(ctx);
  const ids = input?.ids ?? [];
  const s = state(ctx);
  for (const id of ids) {
    const it = findItem(s, id);
    if (it.inferred || it.state === "observed") throw new Error(L("{id} 是旧触发器的记录，只供查看", "{id} is an old trigger's record, only for reading", { id }));
    if (it.state === "handedOff") throw new Error(L("{id} 已经交给了 {to}", "{id} went to {to} already", { id, to: it.handoff?.name ?? "" }));
    if (it.state === "accepted" || it.state === "attached" || it.state === "delivered") throw new Error(L("{id} 已经交给任务了（{t}）", "{id} went to a task already ({t})", { id, t: it.tasks?.join(", ") ?? "" }));
  }
  await evaluate(ctx, ids, load(ctx).store.tasks, input?.hint);
  return { sent: ids };
}

function hasAll(it: Item, q: string) {
  const e = it.event;
  const hay = [e.who, e.actor, e.place, e.title, e.text, e.source, sayT(it.reason), it.handoff?.name, it.handoff?.summary, ...(it.tasks ?? [])].filter(Boolean).join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

type Conv = {
  source: string;
  key: string;
  /** "slack-me · 私聊 · Liber", from the newest message seen there; the key when none is in the log. */
  place: string;
  url?: string;
  lastAt?: number;
  /** The newest message there in 去向. */
  last?: string;
  /** Who spoke there (and in the chat a thread is in), as 去向 still holds them: what the search also looks in. */
  names?: string[];
  tasks: { id: string; title: string; status: string; why: "thread" | "wait" }[];
  /** Where the next message there goes: straight to these tasks, or the secretary (why). */
  straight: boolean;
  to: string[];
  why: string;
};

/**
 * 去向's 对话: every conversation some task follows (its threads, and those it waits on for now), which tasks, and where
 * the next message there goes. This table is what sends a message past the secretary, and it was shown nowhere: the
 * user couldn't see why a DM went to t229, or that it would go to t202 from then on (c700, 2026-11-25).
 * { q? }: only conversations whose place / task has every word. Ended tasks are listed too (dropped ones aren't): a
 * conversation they're in goes to the secretary, which sees them.
 */
/** threads, its stored texts as sentences in the caller's language (_i18n.ts). */
export function threads(input: { q?: string }, ctx: Ctx) {
  return sayAll(threadsRaw(input, ctx));
}

function threadsRaw(input: { q?: string }, ctx: Ctx) {
  setLang(ctx);
  const tasks = load(ctx).store.tasks;
  const s = state(ctx);
  const convs = new Map<string, Conv>();
  for (const t of tasks) {
    if (t.status === "dropped") continue;
    for (const c of follows(t)) {
      const k = `${c.source}\u0000${c.key}`;
      let v = convs.get(k);
      if (!v) {
        const here = s.items.filter((x) => x.event.source === c.source && x.event.key === c.key);
        const seen = here[here.length - 1];
        // Named after the other side: the user's own last line there made a DM read "私聊 · <the user>", and searching
        // the colleague's name found nothing (2026-12-14, t388 following the user's DM with Liber)
        const named = [...here].reverse().find((x) => !x.event.me)?.event ?? seen?.event;
        const ev = named ?? (t.origin?.source === c.source && t.origin?.key === c.key ? t.origin : undefined);
        // A thread nobody spoke in lately (only its key, "D09…/1796…") still carries the names of the chat it is in
        const top = c.key.split("/")[0];
        const outer = top !== c.key ? s.items.filter((x) => x.event.source === c.source && x.event.key === top) : [];
        const at = (k: string) => k === c.key || k === top;
        const names = [
          ...new Set(
            [
              ...[...here, ...outer].map((x) => [x.event.who, x.event.place].filter(Boolean).join(" ")),
              // What the tasks themselves remember of it: past the log's window these are the only names left
              ...tasks.flatMap((y) => [
                ...threadsOf(y).filter((h) => h.source === c.source && at(h.key)).map((h) => (h as { where?: string }).where),
                ...(y.waits ?? []).filter((w) => w.on?.source === c.source && at(w.on.key)).map((w) => w.where),
                y.origin?.source === c.source && y.origin.key && at(y.origin.key) ? placeOf(y.origin as any) : undefined,
              ]),
            ].filter((n): n is string => !!n),
          ),
        ];
        // Shown for a conversation with nothing left in the log, instead of its bare key
        const remembered = tasks
          .flatMap((y) => [...threadsOf(y).filter((h) => h.source === c.source && h.key === c.key).map((h) => (h as { where?: string }).where), ...(y.waits ?? []).filter((w) => w.on?.source === c.source && at(w.on.key)).map((w) => w.where)])
          .find(Boolean);
        const r = routeOf(ctx, tasks, c);
        v = {
          source: c.source,
          key: c.key,
          place: (ev ? placeOf(ev) : remembered) || c.key,
          url: ev?.url,
          lastAt: seen?.at,
          last: seen ? firstLine(seen.event.text || seen.event.title || "") : undefined,
          names,
          tasks: [],
          straight: r.straight,
          to: r.straight ? r.owners.map((x) => x.id) : [],
          why: r.why,
        };
        convs.set(k, v);
      }
      v.tasks.push({ id: t.id, title: t.title, status: t.status, why: followWhy(t, c) });
    }
  }
  let out = [...convs.values()];
  if (input?.q) {
    const ws = input.q.toLowerCase().split(/\s+/).filter(Boolean);
    out = out.filter((c) => {
      const hay = [c.place, c.key, c.last, ...(c.names ?? []), ...c.tasks.flatMap((t) => [t.id, t.title])].join(" ").toLowerCase();
      return ws.every((w) => hay.includes(w));
    });
  }
  // Where messages go past the secretary first, then the newest talk
  out.sort((a, b) => Number(b.straight) - Number(a.straight) || (b.lastAt ?? 0) - (a.lastAt ?? 0));
  return { conversations: out };
}

/**
 * A task stops following a conversation: { task, source, key }. What is said there next goes to the secretary first
 * (unless another task still follows it). A wait (it waits on an answer there) is the worker's own and stays: tell it
 * (tasks.say) to take it back.
 */
export function unfollow(input: { task: string; source: string; key: string }, ctx: Ctx) {
  setLang(ctx);
  const { task, source, key } = input ?? ({} as any);
  if (!task || !source || !key) throw new Error(L("要给 task、source、key：{ex}（gerdr panel run superagent.threads 里有）", "Give task, source and key: {ex} (gerdr panel run superagent.threads lists them)", { ex: `{"task":"t12","source":"slack-me","key":"…"}` }));
  const t = find(load(ctx).store, task);
  const had = threadsOf(t).some((x) => x.source === source && x.key === key);
  if (had)
    update(ctx, (s) => {
      const x = find(s, task);
      x.threads = threadsOf(x).filter((y) => !(y.source === source && y.key === key));
    });
  const waits = waitingOn(t).some((x) => x.source === source && x.key === key);
  if (!had && !waits) throw new Error(L("{t} 没有跟着这段对话", "{t} doesn't follow this conversation", { t: task }));
  return {
    unfollowed: had,
    note: waits
      ? L("{t} 还在等这段对话里的回复（wait_for），等到之前那里的消息仍会给它；要它别等了用 tasks.say 告诉它", "{t} still waits for an answer in this conversation (wait_for): until it comes, messages there still go to it; to have it stop waiting, tell it with tasks.say", { t: task })
      : L("之后那里的消息先给秘书判断", "Messages there now go to the secretary first"),
  };
}
