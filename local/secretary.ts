// The secretary (DESIGN.md「秘书」): what the 秘书 page calls (open), what the secretary itself and its schedules call
// (status, briefing, checkStuck, compact), and say for the panel's assistant. The page is the secretary's own chat;
// the session behind it is _main.ts.

import { groupNames } from "./groups";
import { archived, list } from "./tasks";
import { midLines } from "./memory";
import { askText, compactMain, ensureMain, state, toMain, updateState } from "./_main";
import { answerSec, closeSec, secAsks } from "./_secask";
import { L, T, sayAll, setLang } from "./_i18n";

const cut = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return [...t].length > n ? [...t].slice(0, n).join("") + "…" : t;
};

/**
 * For the page: the secretary's session, opened if there's none yet (it starts with no message; its rules are in its
 * system prompt). { main: its id }.
 */
export async function open(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  const { id } = await ensureMain(ctx);
  return { main: id.id };
}

/**
 * Something said to the secretary from elsewhere (the panel's assistant passing on what the user asked it): { text,
 * files? (paths on this machine) }. On the page the user types into the secretary's chat itself.
 */
export async function say(input: { text: string; files?: { path: string; name?: string; mime?: string }[] }, ctx: Ctx) {
  setLang(ctx);
  const text = (input?.text ?? "").trim();
  const files = (input?.files ?? []).filter((f) => f?.path);
  if (!text && !files.length) throw new Error(L("说点什么", "Say something"));
  const id = await toMain(ctx, [`[User] ${text}`], "user", files.map((f) => f.path), false);
  return { main: id };
}

/**
 * This panel's own intake (intakes/secretary.json, DESIGN.md「收件口」): another panel's AI hands over what isn't its
 * business (work for the user to follow up, or it doesn't know whose). It reaches the main conversation as a
 * [Handed over by …] message, handled like something the user asked for. { text, files?, from?, intake } → { summary }.
 */
export async function intake(input: { text: string; files?: string[]; from?: { panel?: string; session?: string; task?: string; label?: string } }, ctx: Ctx) {
  setLang(ctx);
  const text = (input?.text ?? "").trim();
  const files = (input?.files ?? []).filter(Boolean);
  if (!text && !files.length) throw new Error(L("要交什么：text 写清楚要做的事", "What to hand over: say it in text"));
  const f = input?.from ?? {};
  const who = f.label?.trim() || f.panel || L("别的面板", "another panel");
  const where = [f.panel && `panel ${f.panel}`, f.session && `conversation ${f.session}`, f.task && `task ${f.task}`].filter(Boolean).join(", ");
  const main = await toMain(ctx, [`[Handed over by ${who}]${where ? ` (${where})` : ""} ${text}`], "user", files, false);
  return { summary: L("交给了秘书", "Handed to the secretary"), session: main };
}

/** The secretary's own questions (_secask.ts): the open ones, oldest first, and every card's state. */
/** asks, its stored texts as sentences in the caller's language (_i18n.ts). */
export function asks(_input: unknown, ctx: Ctx) {
  return sayAll(asksRaw(_input, ctx));
}

function asksRaw(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  return secAsks(ctx);
}

/** Answers one of the secretary's questions (its card): { id: s3, value }. The answer goes to the secretary. */
export async function answer(input: { id: string; value?: string }, ctx: Ctx) {
  setLang(ctx);
  return answerSec(input, ctx);
}

/** Closes one of the secretary's questions without answering: { id: s3 }. */
export function closeAsk(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  return closeSec(input, ctx);
}

/**
 * Compacts the secretary's conversation (schedules/compact.json): see _main.ts compactMain. { force?: true }
 */
export async function compact(input: { force?: boolean } | null, ctx: Ctx) {
  setLang(ctx);
  return compactMain(ctx, input ?? undefined);
}

function when(ms?: number) {
  if (!ms) return "";
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return `${Math.max(m, 0)} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

/**
 * The facts, for the secretary to talk from (it must not tell the user from memory): what waits on the user (with
 * question ids and options, for tasks.answerQuestion), results to review, work in progress, not dispatched yet, and
 * what finished since `since` (ms; default the last 24 hours). Text, as the secretary reads it.
 */
export async function status(input: { since?: number }, ctx: Ctx) {
  setLang(ctx);
  const since = input?.since ?? Date.now() - 24 * 3600_000;
  const { tasks } = await list({}, ctx);
  // Members of a requirement are listed under it in the board; here every task stands on its own, flat
  const flat = tasks as any[];
  const groups = groupNames(ctx);
  const long: string[] = [];
  const you: string[] = [];
  const review: string[] = [];
  const active: string[] = [];
  const todo: string[] = [];
  const done: string[] = [];
  for (const t of flat) {
    // Followed for the user (tasks.follow): the secretary is asked "which are you following" and says so from here, not from memory
    const head = `${t.id} "${t.title}"${groups[t.id] ? ` (long-running, in the user's group "${groups[t.id]}")` : ""}${t.follow ? " (you follow its progress)" : ""}`;
    if (t.status === "dropped") continue;
    if (t.status === "done") {
      if ((t.doneAt ?? t.updatedAt) >= since) done.push(`- ${head} ${when(t.doneAt ?? t.updatedAt)}${t.summary ? `: ${cut(t.summary, 200)}` : ""}`);
      continue;
    }
    if (t.column === "you") {
      const ask = askText(t);
      if (ask && !t.live?.status?.match(/waiting|error/)) {
        you.push(`- ${head} waits for the user to answer / do\n${ask}`);
        continue;
      }
      const why = t.live?.status === "waiting" ? `the worker waits for approval: ${t.live.waiting ?? ""}` : t.live?.status === "error" ? "the worker hit an error" : t.stopped ? `${t.stopWhy ?? "stopped"}${t.said ? `, it last said: ${cut(t.said, 200)}` : ""}` : "waits for the user";
      you.push(`- ${head} ${why}`);
    } else if (t.column === "review") review.push(`- ${head} ${cut(t.summary ?? "", 300)}`);
    else if (groups[t.id] && t.session) long.push(`- ${head} updated ${when(t.updatedAt)}${t.summary ? `: ${cut(t.summary, 160)}` : ""}`);
    else if (t.session || t.status === "running" || t.status === "delivering") active.push(`- ${head} updated ${when(t.updatedAt)}${t.summary ? `: ${cut(t.summary, 160)}` : ""}`);
    else todo.push(`- ${head}${t.blockedBy?.length ? ` (waits for ${t.blockedBy.join(", ")})` : t.routing ? " (being handed out)" : ""}`);
  }
  // Asked about further back than the archive's cutoff: what was archived counts too (_archive.ts)
  for (const g of archived({}, ctx).groups)
    for (const t of g.tasks)
      if (t.status === "done" && (t.doneAt ?? 0) >= since) done.push(`- ${t.id} "${t.title}" ${when(t.doneAt!)} (archived)${t.summary ? `: ${cut(t.summary, 200)}` : ""}`);
  const sec = (title: string, l: string[]) => `## ${title} (${l.length})\n${l.join("\n") || "none"}`;
  return [
    sec("Waiting on the user", you),
    sec("Waiting for the user's sign-off", review),
    sec("In progress", active),
    // Only when there are any: most people have no groups of their own
    ...(long.length ? [sec("Long-running conversations (never finished; nothing to chase)", long)] : []),
    sec("Not handed out yet", todo),
    sec(`Done (${when(since)} until now)`, done),
  ].join("\n\n");
}

/**
 * The mid-term memory tidy-up (schedules/tidy.json): lines whose task ended or whose date passed go to the secretary
 * to delete, update or turn into long-term memory (references/mid-memory.md says how). Nothing stale: the secretary
 * isn't woken (no cost). { dry?: true — only list them }
 */
export async function tidy(input: { dry?: boolean } | null, ctx: Ctx) {
  setLang(ctx);
  const stale = midLines(ctx, true);
  if (input?.dry || !stale.length) return stale.length ? stale : L("中期记忆里没有该整理的，没叫秘书", "Nothing to tidy in mid-term memory: the secretary wasn't called");
  await toMain(
    ctx,
    [`[Tidy] These mid-term memory lines look settled or out of date; tidy them as mid-memory.md says: delete them, update them to how things are now, or, if one is really a long-term rule, ask the user first and put it in long-term memory as memory.md says. Reply with just one sentence on what you did.\n${stale.join("\n")}`],
    "notice",
    undefined,
    T("superagent.fold.tidy", { n: stale.length }),
  );
  return L("{n} 条交给秘书整理", "{n} lines handed to the secretary to tidy", { n: stale.length });
}

/**
 * The briefing (schedules/briefing.json, at the times the user set): the facts since the last one, to the secretary
 * to write up as the user's secretary.md says. Its reply lands in the conversation as a briefing.
 */
export async function briefing(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const last = state(ctx).briefAt;
  const facts = await status({ since: last }, ctx);
  await toMain(
    ctx,
    [`[Brief] Time to write a brief${last ? ` (the last one was ${when(last)})` : ""}. Write it to the user as "Briefs ([Brief])" says; below are the facts as they are now, "Done" being what finished since the last brief.\n\n${facts}`],
    "brief",
    undefined,
    T("superagent.fold.briefing"),
  );
  updateState(ctx, (s) => {
    s.briefAt = Date.now();
  });
  return L("已交给秘书", "Handed to the secretary");
}

/**
 * The stuck check (schedules/stuck.json, every 3 hours by default; DESIGN.md「秘书是辅助」): the board finds what's
 * stuck — waiting on the user for `hours`, no word from its worker for that long, an error, one turn running that
 * long — and only then hands it to the secretary to report. Nothing stuck: the secretary isn't woken (no cost, no
 * message). { hours?: 3, dry?: true — only list them: the secretary isn't told, nothing is remembered }
 */
export async function checkStuck(input: { hours?: number; dry?: boolean } | null, ctx: Ctx) {
  setLang(ctx);
  const hours = Number(input?.hours) > 0 ? Number(input!.hours) : 3;
  const since = Date.now() - hours * 3600_000;
  const { tasks } = await list({}, ctx);
  const stuck: { id: string; line: string }[] = [];
  const groups = groupNames(ctx);
  for (const t of tasks as any[]) {
    if (t.status === "done" || t.status === "dropped" || t.remote) continue;
    const head = `${t.id} "${t.title}"`;
    const ago = (ms: number) => when(ms);
    if (t.status === "todo") continue;
    // Waiting on something it asked of the user: that ask is what's reported, not the task's silence
    const asks = (t.asks ?? []).filter((a: any) => a.status === "open");
    if (asks.length) {
      const first = Math.min(...asks.map((a: any) => a.createdAt));
      if (first < since) stuck.push({ id: t.id, line: `${head} waits for you to ${asks.some((a: any) => a.handBack?.kind === "choice" || a.questions) ? "decide" : "do something yourself"}, since ${ago(first)}\n${askText(t)}` });
      continue;
    }
    const last = Math.max(t.reportedAt ?? 0, t.updatedAt ?? 0, t.live?.updatedAt ?? 0);
    if (t.live?.status === "error") stuck.push({ id: t.id, line: `${head}: the worker hit an error: ${cut(t.live.error ?? "", 120)}` });
    else if (t.live?.status === "waiting" && (t.live.waitingSince ?? last) < since) stuck.push({ id: t.id, line: `${head}: the worker has waited for your approval since ${ago(t.live.waitingSince ?? last)}: ${t.live.waiting ?? ""}` });
    else if (t.live?.status === "running" && (t.live.turnStartedAt ?? Date.now()) < since) stuck.push({ id: t.id, line: `${head}: this turn started ${ago(t.live.turnStartedAt)} and hasn't stopped yet` });
    else if (t.column === "review" && last < since) stuck.push({ id: t.id, line: `${head} handed in a result and has waited for your sign-off since ${ago(last)}: ${cut(t.summary ?? "", 160)}` });
    else if (t.column === "you" && last < since) stuck.push({ id: t.id, line: `${head} has waited for you since ${ago(last)}: ${t.stopped ? `${t.stopWhy ?? "stopped"}${t.said ? `, it last said: ${cut(t.said, 160)}` : ""}` : "see its conversation"}` });
    // Quiet is how a long-running conversation (a group of the person's own) mostly is, not stuck
    else if (t.column === "active" && !groups[t.id] && t.live?.status !== "running" && last < since) {
      const w = (t.waits ?? []).find((x: any) => !x.user);
      stuck.push({ id: t.id, line: `${head}: no progress since ${ago(last)}${w ? `, waiting on: ${w.what}` : ""}` });
    }
  }
  if (input?.dry) return stuck.map((x) => x.line);
  const before = new Set(state(ctx).stuck ?? []);
  updateState(ctx, (s) => {
    s.stuck = stuck.map((x) => x.id);
  });
  if (!stuck.length) return L("没有卡住的任务（{h} 小时为界），没叫秘书", "No stuck tasks ({h} hours as the limit): the secretary wasn't called", { h: hours });
  const lines = stuck.map((x) => `- ${x.line}${before.has(x.id) ? " (also reported by the last check)" : ""}`).join("\n");
  await toMain(ctx, [`[Check] The scheduled check (${hours} hours as the limit) found these tasks stuck; tell the user as "Checking stuck tasks ([Check])" says:\n${lines}`], "brief", undefined, T("superagent.fold.stuck", { n: stuck.length, ids: stuck.map((x) => x.id).join(", ") }));
  return L("{n} 个卡住的任务，已交给秘书汇报", "{n} stuck tasks, handed to the secretary to report", { n: stuck.length });
}
