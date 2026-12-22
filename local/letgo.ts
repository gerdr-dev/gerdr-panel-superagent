// Let it go: the page's and agents' commands. The policies themselves (each with its times, gates, repositories,
// people still looked at first, mode, note) are `settings.letgo` (settings.get / settings.set); this is which one is in
// effect right now (several at once, each over its repositories), picking one by hand until a time, and the tick that hands what was done without asking to the
// secretary for a briefing when the policy changes. DESIGN.md「Let it go」; the rules: ui/src/lib/letgo.ts, local/_letgo.ts.

import { current, hhmm, policyText, state, updateState, type Done } from "./_letgo";
import { toMain } from "./_main";
import { L, T, setLang } from "./_i18n";

/** → { policies (those in effect, in order), by (manual / time / none), until, text, manual, log so far } */
export function status(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const c = current(ctx);
  return { policies: c.policies, by: c.by, until: c.until, text: policyText(c), manual: state(ctx).manual ?? null, log: state(ctx).log ?? [] };
}

/** → { policies in effect, until }: what the task list's Let it go marks need (ui/src/lib/letgoNow.ts), without the log. */
export function now(input: unknown, ctx: Ctx) {
  const c = current(ctx);
  // The default last: it marks the tasks it lets go like any policy
  return { policies: [...c.policies, c.fallback], until: c.until };
}

/**
 * By hand: { policy: a policy's id, or "" for the default policy only; until: ms, "HH:MM" (the next one) or hours (< 100) }.
 * { clear: true } goes back to the times.
 */
export function set(input: { policy?: string; until?: number | string; clear?: boolean }, ctx: Ctx) {
  setLang(ctx);
  if (input?.clear) {
    updateState(ctx, (s) => void delete s.manual);
    return status({}, ctx);
  }
  const policy = String(input?.policy ?? "").trim();
  const all = current(ctx).letgo.policies;
  if (policy && !all.some((p) => p.id === policy))
    throw new Error(L("没有策略 {p}：有 {all}；\"\" 是只用默认策略", "No policy {p}: there are {all}; \"\" is the default policy only", { p: policy, all: all.map((p) => `${p.id} (${p.name})`).join(", ") || L("（还没建）", "(none yet)") }));
  const until = untilOf(input?.until);
  if (!until || until <= Date.now()) throw new Error(L('until 要是以后的时间：毫秒时间戳、"HH:MM"（下一个这个钟点）或小时数', 'until must be in the future: a timestamp in ms, "HH:MM" (the next such time) or a number of hours'));
  updateState(ctx, (s) => void (s.manual = { policy, until }));
  return status({}, ctx);
}

function untilOf(v: unknown): number | undefined {
  if (typeof v === "number" && v > 0) return v < 100 ? Date.now() + v * 3600_000 : v;
  if (typeof v !== "string") return undefined;
  if (/^\d+(\.\d+)?$/.test(v.trim())) return untilOf(Number(v));
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return undefined;
  const d = new Date();
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Each kind of thing done without asking, in the briefing request to the secretary. */
const KIND: Record<Done["kind"], string> = { dispatched: "handed out directly", decided: "decided for the user", sent: "sent directly", secretary: "the secretary decided itself" };

/**
 * schedules/letgo.json, every few minutes: notes the policies in effect; when they change and something was done without
 * asking under the one before, hands that to the secretary for a briefing.
 */
export async function tick(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const c = current(ctx);
  const s = state(ctx);
  const now = c.policies.map((p) => p.id).join();
  const was = s.last?.policy ?? "";
  if (s.last && was === now) return { policy: now };
  const log = s.log ?? [];
  const before = was.split(",").map((id) => c.letgo.policies.find((p) => p.id === id)?.name).filter(Boolean).map((n) => `"${n}"`).join(", ");
  updateState(ctx, (x) => {
    x.last = { policy: now, since: Date.now() };
    x.log = [];
    // A manual choice that ran out: gone, so the page shows the times again
    if (x.manual && x.manual.until <= Date.now()) delete x.manual;
  });
  if (!log.length) return { policy: now, was };
  const lines = log.map((d) => `- ${hhmm(d.at)} ${KIND[d.kind]}${d.task ? ` · ${d.task}` : ""}: ${d.text}`);
  await toMain(
    ctx,
    [
      `[Policy changed] ${before ? `Policy ${before}` : "The last stretch"}, from ${hhmm(s.last?.since)} until now, has ended; now: ${policyText(c, "en")}.\n` +
        `Done in that time without asking the user:\n${lines.join("\n")}\n\n` +
        `Write the user a brief: what got done, what was decided for them (they may want to overturn it), what was sent in their name, and what still waits on them (column you in \`gerdr panel run tasks.list\`). ` +
        `Write it the way briefs are written ("Briefs ([Brief])" in secretary.md), only what they need to know.`,
    ],
    "brief",
    undefined,
    T("superagent.fold.policyChanged"),
  );
  return { policy: now, was, briefed: log.length };
}
