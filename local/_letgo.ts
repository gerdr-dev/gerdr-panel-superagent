// Let it go as the code follows it (a helper file: nothing here is callable). The shape, the defaults and the clock are
// ui/src/lib/letgo.ts; what each gate changes is at its own place:
// - inbox:   superagent.ts accept (sent out instead of a 待办 card)
// - unsure:  _secask.ts secAsk (the secretary's decision isn't asked) and the line on its messages (_main.ts toMain)
// - decide:  board.ts ask_human (the worker's pick stands, recorded on the task)
// - message: board.ts send_message (sent instead of a card, except to the policy's `confirm` people)
// - mode:    tasks.ts workerOf (the permission mode a worker starts in)
// One task may also be let go by hand (Task.letgo, its menu's switch): decide and message open for its worker whatever
// the policies say (taskOpens), the deciding policy's people still reviewed stay reviewed. Task.letgo false holds it back
// instead: nothing let go for its worker whatever the policies say (turned off by hand, or the secretary judged by the
// policy's note that this one needs the user: superagent.ts accept hold).
// A task with no choice of its own in one of the person's groups that is let go (local/groups.ts letgo) goes as if let go
// by hand, for as long as it is in there (letgoOf). Read from the group each time, never written on the task: taken out,
// or the group turned off, it is back to the policies with nothing left behind.
// Several policies may be in effect at once, each over its repositories: for work in a repository, the first in effect
// holding there decides (policyFor). Where none does, the default policy does (fallbackOf), untouched: nothing let go. How the agents should judge is that policy's
// note, put in their messages whole; skills/superagent-panel/references/letgo.md says how the mechanism works.
// DESIGN.md「Let it go」.

import { ANY_REPO, DEFAULT_ID, activeAt, fallbackOf, messageMode, says, GATE_TEXT_EN, HOLD_RULE_AGENT, policyFor as pick, type Gate, type Manual, type Policy } from "../ui/src/lib/letgo";
import { workflow } from "./_config";
import { letGoIn, loadGroups } from "./_groups";
import { DATA, skillFile } from "./_user";
import { L, lang } from "./_i18n";

export const NOTE = "superagent-panel/references/letgo.md";
const FILE = `${DATA}/letgo.json`;

/** What was done without asking the user (a gate open), for the briefing when the policies in effect change. */
export type Done = { at: number; kind: "dispatched" | "decided" | "sent" | "secretary"; task?: string; text: string };

type State = {
  /** Set by hand (the page's buttons, letgo.set): only that policy, until `until`. */
  manual?: Manual;
  /** The policies last seen in effect by letgo.tick (ids, joined), and since when: a change hands the log over. */
  last?: { policy: string; since: number };
  log?: Done[];
  /** What the secretary was last told in full (agentText): later messages get one short line. */
  toldSecretary?: string;
};

export function state(ctx: Ctx): State {
  const st = ctx.fs.stat(FILE);
  if (!st) return {};
  try {
    return JSON.parse(ctx.fs.read(FILE));
  } catch {
    return {};
  }
}

export function updateState<T>(ctx: Ctx, f: (s: State) => T): T {
  const s = state(ctx);
  const out = f(s);
  ctx.fs.write(FILE, JSON.stringify(s, null, 2) + "\n");
  return out;
}

/** The policies in effect now (in order), how (manual / time / none), until when, the default, and the settings. */
export function current(ctx: Ctx) {
  const l = workflow(ctx).letgo;
  const at = new Date();
  const manual = state(ctx).manual;
  return { ...activeAt(l, at, manual), fallback: fallbackOf(l), letgo: l };
}

const deciding = (c: ReturnType<typeof current>, repo?: string): Policy => pick(c.policies, repo) ?? c.fallback;

/**
 * The policy that decides for work in this repository now: the first in effect holding there, else the default. Without
 * a repository (the secretary): an all-repository one in effect, else the default.
 */
export function policyFor(ctx: Ctx, repo?: string): Policy {
  return deciding(current(ctx), repo);
}

/**
 * Whether `gate` is open now for work in `repo`: the policy deciding there has it. `unsure` is the secretary's, before
 * there is a repository: any policy in effect that opens it.
 */
export function opens(ctx: Ctx, gate: Gate, repo?: string) {
  if (gate === "unsure") {
    const c = current(ctx);
    return [...c.policies, c.fallback].some((p) => p.gates.includes("unsure"));
  }
  return policyFor(ctx, repo).gates.includes(gate);
}

/**
 * Said to every let-go worker: letting a task go lets its small steps go, not the big ones (the person, 2026-12-21:
 * 「修 bug 可以 let it go，但修着修着发现要去改数据、影响非常多的东西……修完要上线，上线这一步我肯定不想让它 let it go」).
 * A default the policy's note may change; board.ts ask_human redLine puts the question before the user.
 */
const RED_LINES =
  `Red lines still go to the user while let go: deploying or releasing to production, changing live data, and anything irreversible or reaching far beyond this task (a migration, a change across many modules or other people's services), plus whatever the policy's note names; where the note says otherwise, the note counts. ` +
  `Stop before such a step, finish what doesn't depend on it, and ask: ask_human with options and redLine: true (it is put before the user, not decided by you). Never take such a step on your own just because the task is let go.`;

/**
 * Said to the secretary with the policies, on every message: "not let go" was read as "ask before taking it", so it asked
 * "send a worker?" about work accept would have put in 待办 for the user anyway (c4391, 2026-12-22).
 */
const NOT_LET_GO = `Work from outside that isn't let go is still accepted without asking: accept puts it in To do, where the user decides; don't ask them whether to take it or hand it out.`;

/** The gates a task's own switch (Task.letgo) opens: those of its worker. */
const TASK_GATES: Gate[] = ["decide", "message"];

/** The name of the person's let-go group this task goes by; undefined with a choice of its own, or in no such group. */
export function letgoGroup(ctx: Ctx, t: { id: string; letgo?: boolean }): string | undefined {
  if (t.letgo !== undefined) return undefined;
  try {
    return letGoIn(loadGroups(ctx).data).get(t.id);
  } catch (e: any) {
    // A broken file lets nothing go; the worker's tools still work
    ctx.log(`reading the groups: ${e?.message ?? e}`);
    return undefined;
  }
}

/** A task's Let it go: its own choice, else its group's (true), else undefined: the policies decide. */
export const letgoOf = (ctx: Ctx, t: { id: string; letgo?: boolean }): boolean | undefined => t.letgo ?? (letgoGroup(ctx, t) !== undefined || undefined);

/** Told to a worker whose task goes by a let-go group from now on. */
export const inGroupNote = (name: string) =>
  `[Task panel] The user let this task go through its group "${name}": carry it through without waiting for them to look. Decisions you'd ask them about (ask_human with options) you make yourself, recorded for them; your messages are sent directly. See my_task's letgo.`;

/**
 * Whether `gate` is open for this task's worker: the task let go by hand or by its group, held back (letgo false:
 * nothing open), else the policy deciding in its repository.
 */
export function taskOpens(ctx: Ctx, gate: Gate, t: { id: string; repo?: string; letgo?: boolean }) {
  const letgo = letgoOf(ctx, t);
  if (letgo === false) return false;
  return (!!letgo && TASK_GATES.includes(gate)) || opens(ctx, gate, t.repo);
}

/** The permission mode the deciding policy gives this agent (a role: else its engine's) in this repository; "" = 设置's. */
export function modeFor(ctx: Ctx, agent: string, base: string | undefined, repo?: string) {
  const p = policyFor(ctx, repo);
  return p.mode[agent] || (base ? p.mode[base] : "") || "";
}

/**
 * The entry of the deciding policy's 仍要我过目 this conversation / person matches, if any: writing to them stays a card
 * for the user. Matched on the member id, the conversation (a channel id covers its threads), the name as the source
 * shows it (contained, any case) and the link.
 */
export function confirmFor(policy: Policy | undefined, to: { actor?: string; who?: string; key?: string; url?: string }) {
  const low = (s?: string) => (s ?? "").toLowerCase();
  return policy?.confirm.find((c) => {
    const x = low(c);
    if (!x) return false;
    if (low(to.actor) === x) return true;
    const key = low(to.key);
    if (key && (key === x || key.split("/").includes(x))) return true;
    if (to.who && low(to.who).includes(x)) return true;
    return !!to.url && low(to.url).includes(x);
  });
}

/** Records what was done without asking the user, for the briefing when the policies in effect change. */
export function logDone(ctx: Ctx, d: Omit<Done, "at">) {
  updateState(ctx, (s) => {
    s.log = [...(s.log ?? []), { ...d, at: Date.now() }].slice(-300);
  });
}

/** "14:05", or "11/27 09:00" for another day. */
export function hhmm(ms?: number) {
  if (!ms) return "";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  const today = new Date().toDateString() === d.toDateString();
  return `${today ? "" : `${d.getMonth() + 1}/${d.getDate()} `}${p(d.getHours())}:${p(d.getMinutes())}`;
}

const name = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;
/** L() in a given language: `l` "en" for agents' messages (English whatever the user's language), else the current one. */
function LL(l: "zh" | "en", zh: string, en: string, vars?: Record<string, string | number>) {
  if (l !== "en") return L(zh, en, vars);
  let s = en;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

const reposText = (p: Policy, l = lang()) =>
  p.repos.includes(ANY_REPO) ? LL(l, "所有仓库", "all repositories") : p.repos.map(name).join(LL(l, "、", ", ")) || LL(l, "（没选仓库）", "(no repository picked)");

/**
 * "策略「a 全放行」（管 annulo）、「白天」（管 所有仓库）（按时间，到 19:00）", or "默认策略（手动选的，到 09:00）". Shown on the
 * Let it go page (letgo.status) in the page's language, and put into agents' messages in English (`l` "en").
 */
export function policyText(c: ReturnType<typeof current>, l: "zh" | "en" = lang()) {
  const how = c.by === "manual" ? LL(l, "手动选的", "picked by hand") : c.by === "time" ? LL(l, "按时间", "by the clock") : "";
  const until = c.until ? LL(l, "到 {t}", "until {t}", { t: hhmm(c.until) }) : "";
  const more = how || until ? LL(l, "（{x}）", " ({x})", { x: [how, until].filter(Boolean).join(LL(l, "，", ", ")) }) : "";
  if (!c.policies.length) {
    // The default policy is a policy too, so never "no policy in effect" (the person, 2026-12-22: 「名字是不是得改下？」)
    const text = LL(l, "默认策略", "the default policy");
    return text + more;
  }
  const rest = c.policies.some((p) => p.repos.includes(ANY_REPO)) ? "" : LL(l, "，其余按默认策略", ", the default policy for the rest");
  return LL(l, "策略{p}在生效", "Policies in effect: {p}", { p: c.policies.map((p) => LL(l, "「{n}」（管 {r}）", "\"{n}\" (for {r})", { n: p.name, r: reposText(p, l) })).join(LL(l, "、", ", ")) }) + more + rest;
}

// Agents' messages: the gates in English
const MESSAGE_LINE = {
  review: "every message is a card for the user, whatever delivery you pass",
  auto: "you judge each message and pass delivery, as send_message describes",
  send: `pass delivery "send"; "review" ${HOLD_RULE_AGENT}; it needs why. The red lines below are about steps you take, not about telling someone what happened`,
};

const gateLine = (p: Policy, g: Gate) => {
  const t = GATE_TEXT_EN[g];
  if (g !== "message") return `${t.label}: ${p.gates.includes(g) ? t.open : t.closed}`;
  const mode = messageMode(p);
  const own = mode === "auto" && p.messageNote ? `\n  The user's additions for judging (they win where they differ): ${p.messageNote}` : "";
  return `${t.label}: ${mode === "send" ? t.open : mode === "review" ? t.review : t.closed} (${MESSAGE_LINE[mode]})${own}`;
};

/**
 * What an agent is told about the policies in effect. The secretary: each one with its repositories, its two gates,
 * people and note (a repository none holds: everything asked). A worker: the one deciding in its repository. "" when
 * nothing of theirs is let go and there's nothing to say: then they work as always, asking.
 */
export function agentText(ctx: Ctx, who: "secretary" | "worker", repo?: string, taskLetgo?: boolean, holdReason?: string, /** The let-go group it goes by (letgoGroup) */ group?: string): string {
  const c = current(ctx);
  const head = `[Let it go] Now: ${policyText(c, "en")}.`;
  if (who === "worker") {
    const p = deciding(c, repo);
    const which = p.id === DEFAULT_ID ? "the default policy" : `the policy for your repository ("${p.name}")`;
    if (taskLetgo === false) {
      if (!says(p)) return "";
      return (
        `[Let it go] This task is held back from ${which}` +
        (holdReason ? `: by its note it needs the user (${holdReason})` : ": the user set it to ask them everything") +
        `. Work as if nothing were let go: ask them about decisions, and every message you write goes to them as a card to send.`
      );
    }
    if (taskLetgo || group !== undefined) {
      const confirm = p.confirm.length ? `\nPeople and conversations the user still reviews (messages to them always go to the user to send): ${p.confirm.join(", ")}` : "";
      return (
        `[Let it go] The user let this task go (${group !== undefined ? `through the group it is in, "${group}"` : "the switch on the task itself"}): carry it through without waiting for them to look.\n` +
        `- ${GATE_TEXT_EN.decide.label}: ${GATE_TEXT_EN.decide.open}\n- ${GATE_TEXT_EN.message.label}: ${GATE_TEXT_EN.message.open} (${MESSAGE_LINE.send})${confirm}` +
        `\nWhat only the user can do (signing in, 2FA, approvals, paying) still goes to them; push, merge, release and the like follow their memory's rules as always.\n${RED_LINES}` +
        (p.note ? `\n\nThe note of ${which}:\n${p.note}` : "")
      );
    }
    if (!p.gates.some((g) => g === "decide" || g === "message") && !p.review && !p.scope && !p.note && !p.messageNote) return "";
    const confirm = p.confirm.length ? `\nPeople and conversations the user still reviews (messages to them always go to the user to send): ${p.confirm.join(", ")}` : "";
    const scope = p.scope ? `\nWork this policy covers: ${p.scope}` : "";
    const red = p.gates.includes("decide") || p.gates.includes("message") ? `\n${RED_LINES}` : "";
    const whose = p.id === DEFAULT_ID ? "No policy covers your repository, so the default one applies" : `The policy for your repository is "${p.name}"`;
    return `${head}\n${whose}:\n- ${gateLine(p, "decide")}\n- ${gateLine(p, "message")}${confirm}${scope}${red}${p.note ? `\n\nThis policy's red lines & notes:\n${p.note}` : ""}`;
  }
  const forMe = (p: Policy) => p.gates.some((g) => g !== "decide") || p.review || !!p.scope || !!p.note || !!p.messageNote;
  if (![...c.policies, c.fallback].some(forMe)) return "";
  // Whole once per set of policies (the notes can be long), then a line on each message
  const key = `${c.until ?? ""}:${JSON.stringify([c.policies, c.fallback])}`;
  if (state(ctx).toldSecretary === key) return `${head} Go by the policies given to you before (how to use them: ${skillFile(ctx, NOTE)}). ${NOT_LET_GO}`;
  updateState(ctx, (s) => void (s.toldSecretary = key));
  const each = [...c.policies, ...(says(c.fallback) ? [c.fallback] : [])].map(
    (p) =>
      (p.id === DEFAULT_ID ? "### The default policy, for every repository none above holds, and for your own messages" : `### "${p.name}" for ${reposText(p, "en")}`) +
      `\n- Work it covers: ${p.scope || "all work in these repositories"}\n- ${gateLine(p, "inbox")}\n- ${gateLine(p, "unsure")}` +
      (messageMode(p) !== "auto" || p.messageNote ? `\n- ${gateLine(p, "message")}` : "") +
      (p.confirm.length ? `\n- The user still reviews: ${p.confirm.join(", ")}` : "") +
      (p.note ? `\nRed lines & notes:\n${p.note}` : ""),
  );
  return (
    `${head} When several policies hold one repository, the one listed first counts; a repository none holds goes by the default policy (when it isn't listed below, nothing is let go there). ${NOT_LET_GO} ` +
    `"When unsure" is about the time before handing work out: where a policy lets it go, decide yourself by that policy's note. ` +
    `A policy that lets work from outside go only applies to what its "Work it covers" allows (and any narrowing in its note): when incoming work is outside that scope (e.g. a new feature or complex requirement when it only covers small bug fixes), accept it with "hold": "<why, a short sentence>": it goes to To do, and its worker asks the user as if no policy held. When "Work it covers" says all work and the note doesn't narrow it, everything in its repositories is let go.\n\n${each.join("\n\n")}`
  );
}
