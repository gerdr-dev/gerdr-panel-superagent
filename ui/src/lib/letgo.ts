// Let it go: policies for what the agents may do without the user, each in effect at its own times. DESIGN.md「Let it go」.
//
// A policy is a whole set of rules, from letting a lot go to letting nothing go, and the times it is in effect are its
// own (the person, 2026-11-26: "就是策略，然后再选一个时间段生效它"; someone may let some repositories go in the day
// and nothing at all once off work). Each has its own times, gates, repositories, people still looked at first (a
// leader), worker permission mode and note. Several may be in effect at once over different repositories (a: all let
// go, all day; the rest: only in the day); for one repository the first in effect that holds there decides. Where none
// does, the default policy decides (LetGo.default): the person's own "as usual", every gate closed until they say
// otherwise. It is a fallback, never added on top of a policy, so "ask everything after work" stays a policy that
// overrides a lax default (the person, 2026-12-22: "我们的默认策略也需要有一个……应该有地方可以配置").
//
// Pure: the shape, the defaults and "which policy is in effect now", for both the page (ui/src/settings/LetGo.tsx) and
// local/_letgo.ts (the code that follows it).

import { L } from "./i18n";

/** What a policy can let go. Each is one place where an agent would otherwise stop for the user; closed = it does. */
export type Gate =
  /** An outside message the secretary takes as work: sent out, not a 待办 card for the user to look over first. */
  | "inbox"
  /** The secretary unsure (take it or not, which repository): it decides by the policy's note, doesn't ask. */
  | "unsure"
  /** A worker's decision (ask_human with options): it picks, the pick is recorded, nobody is asked. */
  | "decide"
  /** What the agents write as the user (send_message): sent at once, not a card for the user to send. */
  | "message";

export const GATES: Gate[] = ["inbox", "unsure", "decide", "message"];

/** "*" in a policy's repos: every repository. */
export const ANY_REPO = "*";

/** A time of the week: from–to on these days (0 = Sunday); to before from runs past midnight; 00:00–24:00 is all day. */
export type Window = { days: number[]; from: string; to: string };

export type Policy = {
  id: string;
  name: string;
  /** When it is in effect. Empty: only when picked by hand. */
  times: Window[];
  gates: Gate[];
  /** Repositories its gates hold in (paths as in 设置 → 仓库, or "*" for all). Work elsewhere: every gate closed. */
  repos: string[];
  /**
   * Which work in its repositories this policy applies to (e.g. "only small bug fixes and simple questions").
   * Empty: all work in its repositories. Outside work is held back by the secretary (Task.letgo = false).
   */
  scope: string;
  /**
   * People and conversations still looked at first under it (a leader, a big channel): a member id, a name as the
   * source shows it, or a conversation / channel id. Writing to them stays a card for the user to send.
   */
  confirm: string[];
  /**
   * The permission mode a worker starts in, in its repositories, by agent id (a role falls back to its engine's
   * entry). Missing or "": 设置 → 干活's.
   */
  mode: Record<string, string>;
  /** Said to the secretary and the workers while it is in effect (red lines, "有八成把握就直接派"). */
  note: string;
  /**
   * The messages an agent writes as the person have three modes, whoever they are for (messageMode): the "message" gate
   * (send directly), this (every one waits for their click), or neither: the agent judges each one (auto).
   */
  review: boolean;
  /** The person's additions to the auto mode's criteria (AUTO_RULE), winning where the two differ. */
  messageNote: string;
};

export type MessageMode = "review" | "auto" | "send";

export const messageMode = (p: Policy): MessageMode => (p.gates.includes("message") ? "send" : p.review ? "review" : "auto");

/**
 * Whether a message goes at once, by the mode and what the agent asked for. Not by whom it is for: replies and messages
 * to others once had different rules, which nobody could tell from the page (the person, 2026-12-22: "要不要不用区分
 * 来源和找人渠道"). An agent may always ask for a card; in auto one that says nothing gets a card.
 */
export const sends = (mode: MessageMode, delivery?: "send" | "review") => (mode === "send" ? delivery !== "review" : mode === "auto" && delivery === "send");

/**
 * When an agent may still hold a message back where messages are sent directly, always with its reason (board.ts
 * send_message refuses a card without one). Left open ("when the user should see it first"), workers applied auto's
 * criteria: a report of checked results got a card seconds after the worker read "Send directly" (t706, 2026-12-22).
 */
export const HOLD_RULE = {
  zh: "只有两种情况 agent 会拦下来给你看，卡片上写明原因：替你答应或决定了你没同意过的事（接新活、定时间、对请求说行或不行、给钱或权限），或者你说过这类要先看。汇报结果和结论不算，涉及线上、金额也一样。",
  en: "Only two things may hold one back, with the reason on the card: it promises or decides something you haven't agreed to (new work, a date, yes or no to a request, money or access), or you said you want to see this kind first. Reporting results and conclusions is neither, production and figures included.",
};

/** HOLD_RULE as agents read it (prompts are English and speak of "the user"). */
export const HOLD_RULE_AGENT =
  `only when the message promises or decides something the user hasn't agreed to (new work, a date, yes or no to a request, money or access), ` +
  `or the user wants to see it first (they told you, or their memory or the policy's note says so). ` +
  `Reporting results, conclusions and figures is not a reason, production and money included: check them, and say in the message what you haven't`;

/**
 * How an agent judges a message in auto mode: the panel's criteria, shown on the page above the person's own additions
 * (messageNote). The English one is in send_message's description.
 */
export const AUTO_RULE = {
  zh: "问问题、催进度、简单确认、你让它发的话，直接发；给结论或答复、做承诺、定时间，涉及钱、权限、线上，或者拿不准的，出卡片。",
  en: "Sent directly: questions, chasing, simple acknowledgements, words you told it to send. A card: conclusions or answers, commitments or dates, anything about money, permissions or production, or when unsure.",
};

/** The default policy's id: reserved, no policy of the list takes it. */
export const DEFAULT_ID = "default";

/**
 * The policies, in order. Several can be in effect at once, each over its own repositories (2026-11-26, the person:
 * "对于不同的仓库，我可以设计不同的权限"); where two in effect hold in one repository, the one higher up wins.
 */
export type LetGo = {
  policies: Policy[];
  /**
   * For folders no policy in effect covers, and the secretary (which has none) when no all-folder one is. A policy
   * without times or folders; its name is put on by fallbackOf, in the reader's language.
   */
  default: Policy;
};

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

const HHMM = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strings = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(str).filter(Boolean))];

/** A policy's rules: the gates, the narrowing, the people still reviewed, the notes. `unsetReview`: `review` never said. */
function rules(p: any, unsetReview: boolean) {
  const gates = GATES.filter((g) => Array.isArray(p?.gates) && p.gates.includes(g));
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    gates,
    scope: text(p?.scope),
    confirm: strings(p?.confirm),
    note: text(p?.note),
    review: !gates.includes("message") && (typeof p?.review === "boolean" ? p.review : unsetReview),
    messageNote: text(p?.messageNote),
  };
}

// The default has no narrowing and no note (the person, 2026-12-22: "这些不需要"): dropped here too, so nothing the
// page can't show is ever in force. Untouched, its messages are auto
const defaultOf = (p?: any): Policy => ({ id: DEFAULT_ID, name: "", times: [], repos: [ANY_REPO], mode: {}, ...rules(p, false), scope: "", note: "" });

/** As it comes: no policy, and a default one letting nothing go. */
export const LETGO_DEFAULTS: LetGo = { policies: [], default: defaultOf() };

function windows(v: unknown): Window[] {
  const out: Window[] = [];
  for (const w of Array.isArray(v) ? (v as any[]) : []) {
    const from = str(w?.from);
    const to = str(w?.to);
    if (!HHMM.test(from) || from === "24:00" || !HHMM.test(to) || from === to) continue;
    const days = [...new Set((Array.isArray(w?.days) ? w.days : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() as number[];
    if (days.length) out.push({ days, from, to });
  }
  return out;
}

/**
 * Whatever is stored → complete. `legacy`: the settings' old inboxWork / replies (before policies, 2026-11-26): someone
 * who had "直接派出去" or "直接发" and no policies gets one in effect all the time doing just that, so nothing changes for them.
 */
export function normalizeLetGo(raw: any, legacy?: { inboxWork?: unknown; replies?: unknown }): LetGo {
  const r = raw && typeof raw === "object" ? raw : {};
  let list: any[] = Array.isArray(r.policies) ? r.policies : [];
  if (!Array.isArray(r.policies)) {
    const gates = [...(legacy?.inboxWork === "dispatch" ? ["inbox"] : []), ...(legacy?.replies === "auto" ? ["message"] : [])];
    if (gates.length) list = [{ id: "always", name: L("一直", "Always"), times: [{ days: ALL_DAYS, from: "00:00", to: "24:00" }], gates, repos: [ANY_REPO] }];
  }
  const policies: Policy[] = [];
  for (const p of list) {
    let id = str(p?.id).replace(/[^\w-]/g, "") || `p${policies.length + 1}`;
    if (id === DEFAULT_ID) id = `p${policies.length + 1}`;
    if (policies.some((x) => x.id === id)) continue;
    policies.push({
      id,
      name: str(p?.name) || id,
      times: windows(p?.times),
      repos: strings(p?.repos).map((x) => x.replace(/(.)\/+$/, "$1")),
      mode: Object.fromEntries(Object.entries(p?.mode && typeof p.mode === "object" ? p.mode : {}).map(([k, v]) => [k, str(v)]).filter(([k, v]) => k && v)),
      // Never said: saved when a closed message gate read "a card, sent when I click", so it stays that
      ...rules(p, true),
    });
  }
  return { policies, default: defaultOf(r.default) };
}

const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Whether a window covers `at` (local time). */
export function covers(w: Window, at: Date): boolean {
  const now = at.getHours() * 60 + at.getMinutes();
  const day = at.getDay();
  const f = mins(w.from);
  const t = mins(w.to);
  // Same day, or one that started yesterday and runs past midnight
  return f < t ? w.days.includes(day) && now >= f && now < t : (w.days.includes(day) && now >= f) || (w.days.includes((day + 6) % 7) && now < t);
}

/** The policies one of whose windows covers `at`, in order. */
export function byTime(l: LetGo, at: Date): Policy[] {
  return l.policies.filter((p) => p.times.some((w) => covers(w, at)));
}

/** By hand, until a time: only this policy is in effect (the others wait). policy "": only the default one. */
export type Manual = { policy: string; until: number };

/**
 * The policies in effect at `at`, in order (several at once, each over its own repositories): the one picked by hand
 * while that lasts, else every one whose times cover it. None: nothing let go.
 */
export function activeAt(l: LetGo, at: Date, manual?: Manual): { policies: Policy[]; by: "manual" | "time" | "none"; until?: number } {
  if (manual && manual.until > at.getTime()) return { policies: l.policies.filter((p) => p.id === manual.policy), by: "manual", until: manual.until };
  const ps = byTime(l, at);
  return { policies: ps, by: ps.length ? "time" : "none", until: nextChange(l, at) };
}

/** The default policy as it decides, named in the reader's language. */
export function fallbackOf(l: LetGo): Policy {
  return { ...l.default, name: L("默认", "Default") };
}

/** Whether a policy changes anything for a worker or the secretary (the default, untouched, does not). */
export const says = (p: Policy) => !!(p.gates.length || p.review || p.scope || p.note || p.messageNote || p.confirm.length);

const normRepo = (p?: string) => (p ?? "").trim().replace(/(.)\/+$/, "$1");

/** Whether a policy holds in this repository ("*" = all). */
export function holds(p: Policy, repo?: string): boolean {
  if (p.repos.includes(ANY_REPO)) return true;
  const r = normRepo(repo);
  return !!r && p.repos.some((x) => normRepo(x) === r);
}

/** The policy that decides for work in `repo`: the first in effect holding there (the one higher up wins). */
export function policyFor(active: Policy[], repo?: string): Policy | undefined {
  return active.find((p) => holds(p, repo));
}

/** When the set of policies in effect by the times next changes (minute steps over the next 8 days); undefined: never. */
export function nextChange(l: LetGo, at: Date): number | undefined {
  if (!l.policies.some((p) => p.times.length)) return undefined;
  const of = (d: Date) => byTime(l, d).map((p) => p.id).join();
  const now = of(at);
  const t = new Date(at.getTime());
  t.setSeconds(0, 0);
  for (let i = 1; i <= 8 * 24 * 60; i++) {
    t.setTime(t.getTime() + 60_000);
    if (of(t) !== now) return t.getTime();
  }
  return undefined;
}

/**
 * Each gate open / closed, in words for the page and the agents. local/_letgo.ts imports this file too (agents' prompts
 * are English: GATE_TEXT_EN); the page picks with gateText(lang).
 */
export const GATE_TEXT: Record<Gate, { label: string; open: string; closed: string; review?: string }> = {
  inbox: { label: "外面来的活", open: "直接派出去", closed: "放进待办等我过目" },
  unsure: { label: "秘书拿不准时", open: "按说明自己定", closed: "问我" },
  decide: { label: "worker 要拍板时", open: "自己选，记成「替你定了」", closed: "问我" },
  message: { label: "以我的名义发消息", open: "直接发", closed: "自动", review: "审核" },
};

export const GATE_TEXT_EN: typeof GATE_TEXT = {
  inbox: { label: "Work from outside", open: "Dispatch it right away", closed: "Put it in To do for me to look at" },
  unsure: { label: "When the secretary isn't sure", open: "Decide by the instructions", closed: "Ask me" },
  decide: { label: "When a worker must decide", open: "Choose, noted as \"decided for you\"", closed: "Ask me" },
  message: { label: "Messages sent as me", open: "Send directly", closed: "Auto", review: "Review" },
};

/** GATE_TEXT in the page's language (lib/i18n lang). */
export const gateText = (lang: "zh" | "en") => (lang === "en" ? GATE_TEXT_EN : GATE_TEXT);

export const DAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];
const DAY_NAMES_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** DAY_NAMES in the page's language: a weekday's short name, Sunday first. */
export const dayNames = (lang: "zh" | "en") => (lang === "en" ? DAY_NAMES_EN : DAY_NAMES);

/** One window in words: "工作日 19:00–09:00（次日）", "每天 全天" (lang "en": "Weekdays 19:00–09:00 (next day)", "Every day, all day"). */
export function windowText(w: Window, lang: "zh" | "en" = "zh"): string {
  const d = w.days.join();
  if (lang === "en") {
    const days = w.days.length === 7 ? "Every day" : d === "1,2,3,4,5" ? "Weekdays" : d === "0,6" ? "Weekends" : w.days.map((x) => DAY_NAMES_EN[x]).join(", ");
    if (w.from === "00:00" && w.to === "24:00") return `${days}, all day`;
    return `${days} ${w.from}–${w.to}${mins(w.to) < mins(w.from) ? " (next day)" : ""}`;
  }
  const days = w.days.length === 7 ? "每天" : d === "1,2,3,4,5" ? "工作日" : d === "0,6" ? "周末" : `周${w.days.map((x) => DAY_NAMES[x]).join("、")}`;
  if (w.from === "00:00" && w.to === "24:00") return `${days} 全天`;
  return `${days} ${w.from}–${w.to}${mins(w.to) < mins(w.from) ? "（次日）" : ""}`;
}
