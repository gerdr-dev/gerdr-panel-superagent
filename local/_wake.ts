// The one way a waiting task's worker is woken (_waits.ts has why). Whatever came — a message in a conversation it
// follows (a colleague's DM, an MR review, a failed pipeline: _main.ts followUp), the time it asked to look again
// (waits.ts tick), the user's answer or step done on the board (tasks.ts complete / answer / answerQuestion) — it:
//   1. ends the waits it answers, saying how (the chat's wait card, the 在等 list and the trail show it);
//   2. marks the long waits it only touched (an MR still to merge) as woken, by what;
//   3. tells the worker, in one message. The task's status stays as it is: only the user moves it (DESIGN.md
//      「状态只由用户改」).
// A session it handed work to reports to the worker through Gerdr itself, not here: its wait ends when the session
// does (_waits.ts syncSessions).

import { activity, find, ignoredLead, update, type Task } from "./_store";
import { endWaits, isOutside, open, type Wait } from "./_waits";
import { T, foldOpts, say, type Text } from "./_i18n";

export type Wake = {
  /** What came, in a few words, said to the user (the default fold line): "石石 回复了", "你答了：用方案 B". */
  how: Text;
  /** The message for the worker. */
  text: string;
  /** Which open waits this answers (ended). Default: none. */
  ends?: (w: Wait) => boolean;
  /** Only the matching conversation gets a short follow-up window, never its sibling waits. */
  replyId?: string;
  /** The conversation it came from: a long wait on it that doesn't end (an MR still to merge) is marked woken. */
  on?: { source: string; key?: string };
  files?: string[];
  /** Recorded on the task as handled (an event id), so a re-sent one isn't handled twice. */
  followup?: string;
  /** Also before telling, on the same write. */
  also?: (t: Task) => void;
  /** A line for the activity feed of its requirement, when it has teammates (the user's answer, say). */
  feed?: Text;
  /** What the user attached to that line (shown with it in the feed). */
  feedFiles?: { path: string; name?: string }[];
  /**
   * The one line the worker's chat shows instead of the message (Gerdr's send fold): the board's prompt to it is
   * long and mostly instructions, and what came already shows as the chat's wait card. Default: `how` as it is, for
   * what the user did (你答了：…): the row's look already says it isn't typed, and a 「[任务面板]」 in front of the
   * user's own answer read as if the panel had answered (2026-11-25). What the panel says on its own (到点了, 等到了, a
   * reminder) passes its own fold starting with 「[面板]」. false: shown whole.
   */
  fold?: Text | false;
  /** It came from outside (a conversation, a wait coming due), not from the user: held while the task is paused. */
  outside?: boolean;
};

/** A line cut short, for a fold line. */
export function cutLine(text: string, n: number) {
  const t = text.replace(/\s+/g, " ").trim();
  return [...t].length > n ? [...t].slice(0, n).join("") + "…" : t;
}

/** Wakes task `id`'s worker (a task not sent out yet only gets the record). Returns the task as written. */
export async function wake(ctx: Ctx, id: string, m: Wake): Promise<Task> {
  let lead = "";
  let held = false;
  const t = update(ctx, (s) => {
    const x = find(s, id);
    held = !!(m.outside && x.paused && x.session);
    // What the user ignored since it last heard from the board: said first (a worker without a session hears it later)
    if (x.session) lead = ignoredLead(x);
    if (m.followup) x.followups = [...(x.followups ?? []), m.followup];
    // A wait_for ends as a whole when one of its items comes (the tool says so). Until 2026-12-03 a reply ended only
    // its own message wait: the timeout beside it lived on under the next id (w7 for the w6 the worker knew), so the
    // woken worker's cancel_wait w6 / replaces w6 failed, and the orphan woke it again later with "到点了"
    const hit = m.ends ? open(x).filter(m.ends) : [];
    const groups = new Set(hit.filter(isOutside).map((w) => w.since));
    const ended = hit.length ? endWaits(x, (w) => m.ends!(w) || (isOutside(w) && groups.has(w.since)), m.how) : [];
    if (m.replyId) for (const w of hit) if (w.kind === "reply" && w.end) w.end.replyId = m.replyId;
    // What it waited on outside came (an approval, a reply, a job finished): the feed had "在等 X" and, until
    // 2026-11-05, never the answer, so a stretch of waiting ended in nothing (t52: 42 minutes between "等审批" and the
    // next line). Only the world's answers: the user's are logged as theirs (feed), a teammate's as its tell, and
    // "time's up" is no result.
    const came = ended.find((w) => w.kind === "reply" || w.kind === "check");
    if (came) activity(s, x, { kind: "got", by: x.id, text: T("superagent.wait.got", { w: came.what.replace(/^等待?\s*/, "").replace(/^wait(ing)? (for )?/i, ""), how: m.how }) });
    const now = Date.now();
    if (m.on) for (const w of open(x)) if (w.on && w.on.source === m.on.source && w.on.key === m.on.key) w.woke = { how: m.how, at: now };
    m.also?.(x);
    // Paused: recorded as handled above, kept for the worker until the user resumes it (tasks.edit)
    if (held) x.held = [...(x.held ?? []), { text: m.text, files: m.files, how: typeof m.how === "string" ? m.how : say(m.how), at: Date.now() }].slice(-50);
    if (m.feed) activity(s, x, { kind: "user", by: x.id, text: m.feed, ...(m.feedFiles?.length ? { files: m.feedFiles } : {}) });
    x.updatedAt = now;
    return x;
  });
  const fold = m.fold === false ? false : m.fold || (typeof m.how === "string" ? cutLine(m.how, 80) : m.how);
  // fold false: shown whole (Gerdr folds a message from code by default). A plain send, not "send now": a busy worker
  // reads it when its current step ends instead of being cut into (DESIGN.md「消息按普通方式发送」)
  if (t.session && !held) await ctx.sessions.send(t.session, lead ? `${lead}\n\n${m.text}` : m.text, { attachments: m.files, ...foldOpts(fold) } as any);
  return t;
}
