// The panel's settings: values the code acts on (who runs the router and the workers, the repositories, which GitLab
// the MR watcher asks). One file for both sides: the 设置 page edits with it, local/_config.ts reads
// with it. What a person stores (user/settings.json) is only what they set; everything else is the default here,
// the careful one, so a later default reaches whoever never chose. How MRs are merged / rebased was a setting here
// until 2026-11-04, when the watcher still did it; now the worker does, so it's prose in the skill (mr.md). Which
// repositories take small changes straight (repos[].direct) was one until 2026-11-05: it's a fact about one repository,
// so it's in the user's memory now (local/_memory.ts), with who merges and who approves a release.
//
// Why settings and not variables in the skill: these are values only code acts on, and prose around them was read
// by nobody (an extra sentence next to {{合并}} changed nothing). How the agents should do things stays prose in
// skills/; a value an agent also needs (repositories, the worker's default model) is written into its message by
// the code, from here. DESIGN.md, 「设置和流程」.

/** mode: the permission mode its sessions start in (claude: default / acceptEdits / plan / auto; codex: ask / auto / read-only). */
import { isColor } from "./repoColor";
import { LETGO_DEFAULTS, normalizeLetGo, type LetGo } from "./letgo";

export type Who = { agent: string; model: string; effort: string; mode: string };

/**
 * A working directory (工作目录) a task's worker starts in: usually a repository, but any folder will do, empty or not
 * under git (only a worktree needs git). Called repos in the code and the file since before that was so.
 */
export type Repo = {
  path: string;
  /** One line for the router: what this repository is (which service / product). */
  note?: string;
  /** Its colour in the list and on the new-conversation page (#rrggbb: lib/repoColor.ts). */
  color?: string;
};

/**
 * The sorting room (pages/part/flow.tsx, flow/Graph.tsx), set from the gear beside its "?" (the person, 2026-12-11:
 * "在问号旁边添加一个设置能力把，点击下拉弹窗中可以进行一些常规的设置"), or by an agent with settings.set.
 * - hours: how far back it looks: lines, fading, the replay, and which idle tasks a message went to are drawn (1–48;
 *   the log keeps its last 300 messages, about two days on a busy board). 24 by default: the person picked it over
 *   the 8 the picture had.
 * - rows: a branch's leaves at most, the rest fold into "+N" (3–20; the picture is as tall as its longest branch).
 * Idle tasks drawn or not, the legend and the replay's speed were settings for an hour too; the person had them taken
 * out ("去掉"), so they are what they were before: idle ones fold, the legend shows, a replay steps every 2.4 s.
 */
export type SortingRoom = { hours: number; rows: number };

export type Settings = {
  /** The Superagent's main session (routing only). "" = Gerdr's default for that agent. */
  router: Who;
  /**
   * The secretary's chat conversations (local/_chats.ts): their own agent, so the secretary can run on one and the
   * chats on another (the person, 2026-11-30: they were started as router, one choice for both). Never set: the
   * secretary's, as before; from the first save on it is its own (switching the secretary's agent leaves it).
   */
  chat: Who;
  /** Workers' defaults; a task's own agent / model wins, and these models only go with this agent. */
  worker: Who;
  repos: Repo[];
  /**
   * How the list's 进行中 group is ordered (CodeSection.tsx): "waiting-first" = what waits on the person first (amber),
   * the rest with a worker running first; "recent" = by time alone, the last to move first, nothing pulled to the top.
   * The person asked for the second on 2026-12-05: a task waiting on them from days ago sat above everything they had
   * just touched. Either way 等你 rows are still marked and counted in the group's title.
   */
  runningOrder: "waiting-first" | "recent";
  /**
   * A message in a conversation a task follows: "worker" = straight to that task's worker; "secretary" = judged first,
   * so it can be left alone or go to another task.
   */
  followUps: "worker" | "secretary";
  /** When the person who sent it hears back: "accept" = when it's taken, "dispatch" = when it's sent out, "never". */
  ack: "accept" | "dispatch" | "never";
  /** What they hear: {id} and {title} are the task's. */
  ackText: string;
  /**
   * The secretary drafts the reply of each 待办 from outside (decide's draftReply) when it writes or updates the card,
   * in place of ackText: one fixed 「收到！」 fits no request in particular (the person, 2026-12-14). Off by default.
   */
  aiReply: boolean;
  /**
   * A line under every message the panel sends in the person's name ("Sent by {Agent}"), so the other side knows an
   * agent wrote it (local/_say.ts). {Agent} becomes the sending agent's name. "Sent by {Agent}" by default; "" = none.
   */
  footer: string;
  /**
   * The secretary's conversation is compacted (schedules/compact.json, hourly by default, once it has sat idle an
   * hour) when its context holds at least this percent of its window (a share, like workerCompact, not a token count:
   * the user, 2026-11-30, since windows differ by model). 1–100, required: there is no by-time mode any more (the user,
   * same day). DESIGN.md「秘书」「一个会话，靠压缩」.
   */
  compactPercent: number;
  /** ...and only once it has said nothing for this many minutes (60: the prompt cache is cold by then). */
  compactIdleMinutes: number;
  /**
   * Workers' conversations compacted by tasks.compactWorkers (schedules/worker-compact.json, every 10 minutes): one
   * whose context is at least `percent`% of its window and that has said nothing for `idleMinutes` (its prompt cache
   * is cold by then, so the compaction costs about what its next message would). Tasks that ended are left alone.
   * percent 0 = never. The user asked for it on 2026-11-23 (">60% and quiet 30 min").
   */
  workerCompact: { percent: number; idleMinutes: number };
  /**
   * A requirement whose tasks all ended (done / dropped) more than this many days ago is archived: moved out of
   * user/data/reqs/, so the board stops reading it every run. Comes back when asked for (local/_archive.ts). 0 = never.
   */
  archiveDays: number;
  /**
   * A question card's answer, picked in the chat, waits this many seconds (with an undo) before it's sent to the
   * worker: once sent, it acts on it. 0 = sent at once. Gerdr's own default is 3 (it was 6, which felt slow).
   */
  undoSeconds: number;
  /**
   * Let it go (lib/letgo.ts): the policies for what the agents may do without the user, and the times that pick one.
   * Whether outside work goes to 待办 and whether a worker's messages wait for the user are gates of a policy now
   * (they were inboxWork / replies here until 2026-11-26).
   */
  letgo: LetGo;
  /** The sorting room's picture (SortingRoom above). */
  sortingRoom: SortingRoom;
  /**
   * The general working directory (local/_config.ts seedGeneral) was put in `repos` once. Kept so a person who removed
   * it doesn't get it back: it is an entry like any other, theirs to change, remove or copy.
   */
  generalSeeded: boolean;
};

// Just "收到。" (the person, 2026-11-25): the task number and title meant nothing to whoever asked, and the result comes
// back in the same conversation anyway. {id} / {title} still work for whoever wants them.
export const ACK_TEXT = "收到。";
export const ACK_TEXT_EN = "Got it.";

/**
 * The reply text to use: the stored default ("收到。") is said in English for an English-speaking user. Anyone who
 * typed their own text keeps it as typed.
 */
export const ackFor = (text: string, l: "zh" | "en"): string => (l === "en" && text === ACK_TEXT ? ACK_TEXT_EN : text);

export const DEFAULTS: Settings = {
  router: { agent: "", model: "", effort: "", mode: "" },
  chat: { agent: "", model: "", effort: "", mode: "" },
  worker: { agent: "", model: "", effort: "", mode: "" },
  repos: [],
  runningOrder: "waiting-first",
  followUps: "worker",
  ack: "dispatch",
  ackText: "",
  aiReply: false,
  footer: "Sent by {Agent}",
  compactPercent: 30,
  compactIdleMinutes: 60,
  workerCompact: { percent: 60, idleMinutes: 30 },
  archiveDays: 14,
  undoSeconds: 3,
  letgo: LETGO_DEFAULTS,
  sortingRoom: { hours: 24, rows: 8 },
  generalSeeded: false,
};

const str = (v: unknown, d: string) => (typeof v === "string" ? v.trim() : d);
const oneOf = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const count = (v: unknown, d: number) => (v !== "" && v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : d);
const who = (v: any, d: Who): Who => ({ agent: str(v?.agent, d.agent), model: str(v?.model, d.model), effort: str(v?.effort, d.effort), mode: str(v?.mode, d.mode) });

/** Whatever is stored (partial, old, hand-edited) → complete settings: a missing or unfitting value is the default. */
export function normalize(raw: any): Settings {
  const d = DEFAULTS;
  const r = raw && typeof raw === "object" ? raw : {};
  const repos: Repo[] = [];
  for (const x of Array.isArray(r.repos) ? r.repos : []) {
    const path = str(typeof x === "string" ? x : x?.path, "");
    if (!path || repos.some((y) => y.path === path)) continue;
    const note = str(x?.note, "");
    const color = isColor(x?.color) ? x.color.toLowerCase() : "";
    repos.push({ path, ...(note ? { note } : {}), ...(color ? { color } : {}) });
  }
  return {
    router: who(r.router, d.router),
    chat: who(r.chat ?? r.router, d.chat),
    worker: who(r.worker, d.worker),
    repos,
    runningOrder: oneOf(r.runningOrder, ["waiting-first", "recent"] as const, d.runningOrder),
    followUps: oneOf(r.followUps, ["worker", "secretary"] as const, d.followUps),
    ack: oneOf(r.ack, ["accept", "dispatch", "never"] as const, d.ack),
    // Emptied on purpose means say nothing: falling back to the default here put "收到。" back on every save (t725)
    ackText: str(r.ackText, d.ackText),
    aiReply: typeof r.aiReply === "boolean" ? r.aiReply : d.aiReply,
    // One short line: it is drawn as a footnote, and is added to every message
    footer: [...str(r.footer, d.footer).replace(/\s+/g, " ")].slice(0, 100).join(""),
    // The old compactTokens (a token count) can't be turned into a share without the window: it falls back to the default
    compactPercent: Math.min(100, count(r.compactPercent, d.compactPercent)) || d.compactPercent,
    compactIdleMinutes: count(r.compactIdleMinutes, d.compactIdleMinutes),
    workerCompact: {
      percent: Math.min(100, count(r.workerCompact?.percent, d.workerCompact.percent)),
      idleMinutes: count(r.workerCompact?.idleMinutes, d.workerCompact.idleMinutes),
    },
    archiveDays: count(r.archiveDays, d.archiveDays),
    undoSeconds: Math.min(30, count(r.undoSeconds, d.undoSeconds)),
    letgo: normalizeLetGo(r.letgo, { inboxWork: r.inboxWork, replies: r.replies }),
    sortingRoom: {
      hours: Math.min(48, count(r.sortingRoom?.hours, d.sortingRoom.hours)) || d.sortingRoom.hours,
      rows: Math.max(3, Math.min(20, count(r.sortingRoom?.rows, d.sortingRoom.rows))),
    },
    generalSeeded: r.generalSeeded === true,
  };
}
