/**
 * 消息经秘书分到各任务的流向图，下面是等你处理的事
 * @title 分拣站
 * @en Sorting room — How messages went through the secretary to tasks, and what waits on you
 * @order 4
 */
import * as core from "@gerdr/core";
import type { CardProps } from "@gerdr/core";
import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CornerCard, TaskOutgoing, TaskStep, TaskSteps } from "../../cards";
import { Popover, PopoverAnchor, PopoverContent } from "../../components/ui/popover";
import Graph, { type Doing, type Hit, type Msg, type Status, type Worker } from "../../flow/Graph";
import { ago, MessageCard, ReplayBar, STEP_MS, type Said } from "../../flow/Replay";
import { RoomSettings } from "../../flow/Settings";
import { run } from "../../lib/gerdr";
import { L } from "../../lib/i18n";
import { PRESETS } from "../../lib/repoColor";
import { DEFAULTS, type SortingRoom } from "../../lib/settings";
import { openAsks, useTasks, type Ask, type Task } from "../../lib/tasks";
import { openTask as openFromList, showInCode, useCodeSession } from "../../lib/view";
import { useListGroups } from "../../lib/groups";
import { usePanelChange, useRefresh } from "../../lib/visible";

// A part (Gerdr lists every file in pages/part/, shown by the comment heading it): the sorting room. Above, a tree from the sources through the secretary to the tasks by
// the task list's statuses, with the lines messages took lately (flow/Graph.tsx); below, what waits on the person, to settle without
// opening each conversation: a worker's question answered, a step marked done, a message drafted in their name sent or
// not. The person (2026-12-11) wanted it calm and short, and where messages go drawn as lines that stay ("需要是线条，
// 就和树状关系图那样"): a moving belt only showed a message while you happened to watch. Clicking a robot narrows the
// list to that task; double-clicking opens its conversation. Under the tree, the message drawn white in it in words,
// and a replay that steps through the picture's hours of messages one at a time (flow/Replay.tsx). The gear beside the
// "?" sets how it draws (flow/Settings.tsx, 设置 sortingRoom).

type LogItem = {
  id: string;
  at: number;
  state: string;
  tasks?: string[];
  via?: { task: string; why: "thread" | "wait" }[];
  event: { source: string; who?: string; actor?: string; text?: string; title?: string };
};
/** A draft the secretary holds for the person (local/_secout.ts): ref "sec~o1" is its card's. */
type SecDraft = { ref: string; where: string; text: string; session?: string };
type SecOpen = { id: string; title: string; session?: string; kind?: "choice" | "value" | "none"; steps?: string; options?: string[]; multi?: boolean; label?: string; placeholder?: string };
type Draft = { t: Task; o: NonNullable<Task["outbox"]>[number] };

const DECIDED_TO_TASK = new Set(["delivered", "attached", "accepted"]);
const DECIDED_NOWHERE = new Set(["ignored", "stopped", "handedOff"]);

/** Where a message went, as far as the log knows: a task, nowhere, or not decided yet (undefined). */
/** A source's platform: a bot's and the person's own (slack, slack-me) are one way in. */
const PLATFORMS: { re: RegExp; key: string; label: string; color: string }[] = [
  { re: /^slack/i, key: "slack", label: "Slack", color: "#e01e5a" },
  { re: /^(feishu|lark)/i, key: "feishu", label: L("飞书", "Feishu"), color: "#3370ff" },
  { re: /mail/i, key: "mail", label: L("邮件", "Mail"), color: "#8b97ae" },
  { re: /^(meegle|meego)/i, key: "meegle", label: "Meegle", color: "#d4a017" },
];
function platformOf(source: string) {
  const name = source.split("/")[0];
  return PLATFORMS.find((p) => p.re.test(name)) ?? { key: name, label: name, color: "#8b8d98" };
}

function targetOf(x: LogItem): string | null | undefined {
  if (DECIDED_TO_TASK.has(x.state)) return x.tasks?.[0] ?? null;
  if (DECIDED_NOWHERE.has(x.state)) return null;
  return undefined;
}

function colorOfRepo(repo?: string) {
  if (!repo) return PRESETS[9].hex;
  let h = 0;
  for (const ch of repo) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return PRESETS[Math.abs(h) % (PRESETS.length - 1)].hex;
}

// A task's branch: the task list's group. Dropped ones are never drawn (Graph.tsx Status), so none gets here; the
// mapping only keeps the type whole
const statusOf = (t: Task): Status => (t.status === "dropped" ? "done" : t.status);

// What its worker is doing now, drawn on its leaf. 等你 is read as the task list reads it (CodeSection needsPerson /
// waitsOn): its worker asked or stopped on the person, or holds a reply for them to send, in any status a worker has
// but done (the person, 2026-12-07: a finished task's open question is moot)
function doingOf(t: Task): Doing | undefined {
  const pending = openAsks(t).length > 0 || (t.outbox ?? []).some((o) => o.state === "pending");
  if (t.status !== "todo" && t.status !== "done" && t.status !== "dropped" && (t.column === "you" || pending)) return "you";
  const s = t.live?.status;
  if (s === "running" || s === "starting") return "run";
  if (t.waits?.some((w) => !w.user)) return "wait";
  return undefined;
}

const STATUS_TEXT: Record<Task["status"], string> = {
  todo: L("待办", "To do"),
  running: L("进行中", "In progress"),
  review: L("待验收", "To review"),
  done: L("已完成", "Done"),
  dropped: L("已放弃", "Dropped"),
};
// What the "?" in the picture's corner says: the few rules looking can't tell, short (the person, 2026-12-11: "在这里加
// 一个问号，写一些简短的话吧"); the whole story is docs/sorting-room.md
const helpLines = (hours: number) => [
  L("白线：最新一条消息，下一条进来才换", "White: the newest message, until the next one comes in"),
  L("灰线：之前的消息，越旧越淡，{n} 小时后不画；数字是条数", "Gray: earlier ones, fainter as they age, gone after {n} hours; numbers count them", { n: hours }),
  L("虚线：直达跟着那段对话的任务，不经过秘书", "Dashed: straight to the task following that conversation, past the secretary"),
  L("分支：任务的状态，数字和任务列表一样；只画有动静的，其余折在 +N，一个都没画的分支不画", "Branches: the tasks' statuses, counted as in the task list; the idle ones fold into +N, a branch with none drawn isn't shown"),
  L("小人：黄底编号等你，绿点在干活，蓝点在等别人，变暗已完成", "Robots: amber id needs you, green dot working, blue dots waiting on others, dim done"),
  L("铺底色：你正开着的。点小人下面只列它的，双击打开", "Shaded: the one you have open. Click a robot to list only its cards, double-click to open"),
];
const DOING_TEXT: Record<Doing, string> = { you: L("等你", "Needs you"), run: L("在干活", "Working"), wait: L("在等别人", "Waiting on others") };

/** A task in words, for the card under the tree and the tooltips: one in progress by what its worker does (its branch
 *  already says 进行中, and the card's line is short), the rest by status and what their worker does, if anything. */
function wordOf(t: Task | undefined) {
  if (!t) return L("已归档", "Archived");
  const d = doingOf(t);
  if (t.status === "running") return d ? DOING_TEXT[d] : L("空着", "Idle");
  return d ? `${STATUS_TEXT[t.status]} · ${DOING_TEXT[d]}` : STATUS_TEXT[t.status];
}

// The settings last read, so the part drawn again (another project, back from Code) starts with them, not the defaults
let lastRoom: SortingRoom = DEFAULTS.sortingRoom;
const toast = (core as unknown as { toast?: { error?: (m: string) => unknown } }).toast;

export default function FlowPart() {
  const { tasks } = useTasks();
  // How the picture draws (设置 sortingRoom: how far back it looks, a branch's rows), set from the gear beside its "?"
  // or by the secretary (settings.set), and read again whenever the file changes
  const [room, setRoom] = useState(lastRoom);
  useRefresh(
    () =>
      run<{ settings: { sortingRoom?: SortingRoom } }>("settings.get").then(
        (r) => r.settings.sortingRoom && setRoom((lastRoom = r.settings.sortingRoom)),
        () => {},
      ),
    [usePanelChange("user/settings.json")],
    { fallback: 600_000, poll: 600_000 },
  );
  const putRoom = (p: Partial<SortingRoom>) => {
    setRoom((lastRoom = { ...room, ...p }));
    run("settings.set", { sortingRoom: p }).catch((e) => toast?.error?.(String(e?.message ?? e)));
  };
  const windowMs = room.hours * 3600_000;
  // Every message of those hours: asked by time, not a count. The last 60 reached back two hours of the eight on a
  // busy board (2026-12-11), and the picture said eight
  const [log, setLog] = useState<{ items: LogItem[]; sec: SecOpen[]; secDrafts: SecDraft[]; project?: string; busy: boolean; main?: string } | null>(null);
  useRefresh(
    () =>
      run<{ items: LogItem[]; main?: { id?: string; status: string } | null; asks?: { open: SecOpen[]; drafts?: SecDraft[]; project?: string } }>("superagent.log", { since: Date.now() - windowMs }).then(
        (r) => setLog({ items: r.items, sec: r.asks?.open ?? [], secDrafts: r.asks?.drafts ?? [], project: r.asks?.project, busy: r.main?.status === "running", main: r.main?.id }),
        () => {},
      ),
    [usePanelChange("user/data/superagent.json"), windowMs],
    { fallback: 120_000, poll: 10_000 },
  );

  // The ways in: sources turned on (设置 → 触发器), and any a message came from lately (some reach the panel by
  // other routes than its own triggers, slack-me among them)
  const [subs, setSubs] = useState<{ on: string; title?: string; enabled: boolean }[]>([]);
  useEffect(() => {
    run<{ on: string; title?: string; enabled: boolean }[]>("inbox.sources").then(setSubs, () => {});
  }, []);
  const inlets = useMemo(() => {
    const seen = new Map<string, { key: string; label: string; color: string; ons: string[] }>();
    for (const on of [...subs.filter((x) => x.enabled).map((x) => x.on), ...(log?.items ?? []).map((x) => x.event.source)]) {
      const p = platformOf(on);
      const e = seen.get(p.key) ?? { key: p.key, label: p.label, color: p.color, ons: [] };
      if (!e.ons.includes(on)) e.ons.push(on);
      seen.set(p.key, e);
    }
    return [...seen.values()];
  }, [subs, log]);

  // The board the cards answer to (its project key, as the chat's cards carry it): what the panel's functions say
  const board = log?.project ?? "";
  const live = useMemo(() => (tasks ?? []).filter((t) => !t.in && (t.status === "running" || t.status === "review")), [tasks]);
  const drafts: Draft[] = useMemo(() => live.flatMap((t) => (t.outbox ?? []).filter((o) => o.state === "pending").map((o) => ({ t, o }))), [live]);
  const asks = useMemo(() => live.flatMap((t) => openAsks(t).map((a) => ({ t, a }))), [live]);
  // Waiting on the person with nothing to answer here (a permission, a worker that stopped and wants their next word)
  const others = useMemo(() => live.filter((t) => t.column === "you" && !openAsks(t).length && !(t.outbox ?? []).some((o) => o.state === "pending")), [live]);

  // ---- the picture ----
  // Lines fade with age and a fresh one flows for a few minutes: the clock the picture is drawn at moves on its own
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setNow(Date.now()), [log]);
  // What came in and where it went: straight to a task that follows its conversation (or waits on an answer there),
  // or through the secretary to the task she gave it to, or to nobody. A task given up since isn't drawn, so what she
  // gave it is with 没接, as a message that stopped a task is: nothing goes on with it (12 of her 27 on the lb board,
  // 2026-12-11). One that went straight to such a task never passed her and has nowhere to be drawn: left out
  const gone = useMemo(() => new Set((tasks ?? []).filter((t) => t.status === "dropped").map((t) => t.id)), [tasks]);
  const msgs: Msg[] = useMemo(
    () =>
      (log?.items ?? [])
        .filter((x) => x.state !== "filtered")
        .flatMap((x) => {
          const target = targetOf(x);
          const via = x.via?.find((v) => target === undefined || v.task === target);
          const to = via ? via.task : target;
          const was = to && gone.has(to) ? to : undefined;
          if (was && via) return [];
          const who = x.event.who || x.event.actor || "";
          return [
            {
              id: x.id,
              source: platformOf(x.event.source).key,
              target: was ? null : to,
              direct: !!via,
              at: x.at,
              label: `${who ? who + L("：", ": ") : ""}${(x.event.text || x.event.title || "").slice(0, 80)}`,
              ...(was ? { was } : {}),
            },
          ];
        }),
    [log, gone],
  );
  // The conversation open beside the picture (Code's focused pane, as the task list marks its current row): its task,
  // or the secretary's own
  const cur = useCodeSession();
  const openTask = useMemo(() => (cur ? (tasks ?? []).find((t) => t.session === cur || t.sessions?.includes(cur)) : undefined), [cur, tasks]);
  const open = openTask?.id ?? (cur && cur === log?.main ? "sec" : null);
  // What the task list has in each group, for the branches' numbers and their "+N". The branches are statuses only, so
  // a conversation in a group of the person's own counts under 进行中 here, where the list has it apart
  const groups = useListGroups(tasks);
  const listed = useMemo(() => ({ todo: groups.todo.map((t) => t.id), running: groups.running.map((t) => t.id), review: groups.review.map((t) => t.id), done: groups.done.map((t) => t.id) }), [groups]);
  // The tasks in the picture, each on its status's branch, by one rule whatever the status: the ones something goes on
  // with (working, waiting on someone, needing the person), every task a message went to lately, whatever it is now, so
  // each message she handed out has a line to its end (a count under her that the lines didn't add up to was the first
  // thing the person saw), and the one open beside it, so the picture always says where that one stands (the person,
  // 2026-12-11: "当前激活的…给一个状态显式"). Idle ones nothing went to lately aren't drawn: the person found them noise
  // (2026-12-11), and they were most of the picture; they fold into their branch's "+N", which says the list's number.
  // Every task to review was drawn too once, a leftover of the first branches (等你 / 在干活 / 等别人 / 待验收), where it
  // stood for 等你验收: 18 of 19 were as idle as the 13 of 进行中 left out, and the person asked why the two differed
  const workers = useMemo(() => {
    const out = new Map<string, Worker>();
    const add = (t: Task) =>
      out.set(t.id, {
        id: t.id,
        title: t.title,
        status: statusOf(t),
        doing: doingOf(t),
        color: colorOfRepo(t.repo),
        drafts: (t.outbox ?? []).filter((o) => o.state === "pending").length,
        bare: !(t.session && t.status !== "todo"),
      });
    for (const t of live) if (doingOf(t)) add(t);
    const byId = new Map((tasks ?? []).map((t) => [t.id, t]));
    for (const m of msgs) {
      if (!m.target || out.has(m.target) || now - m.at >= windowMs) continue;
      const t = byId.get(m.target);
      // archived since (local/_archive.ts moves old done ones out): with done, gray
      if (t) add(t);
      else out.set(m.target, { id: m.target, title: "", status: "done", color: PRESETS[9].hex });
    }
    if (openTask && !out.has(openTask.id) && openTask.status !== "dropped") add(openTask);
    return [...out.values()];
  }, [live, tasks, msgs, now, openTask, windowMs]);
  const box = useRef<HTMLDivElement>(null);

  // ---- choosing what the list below shows ----
  const [tab, setTab] = useState<"you" | "out">("you");
  const [only, setOnly] = useState<string | null>(null); // a task id, or "sec"
  const [tip, setTip] = useState<{ x: number; y: number; flip: boolean; text: string; sub?: string; lines?: string[] } | null>(null);
  // The settings the gear opens, held at the gear's place in the box (it is drawn in the picture, not a button of its own)
  const [menu, setMenu] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const pickTask = (id: string) => {
    const next = only === id ? null : id;
    setOnly(next);
    if (next) setTab(asks.some((x) => x.t.id === next) || others.some((t) => t.id === next) || !drafts.some((d) => d.t.id === next) ? "you" : "out");
  };
  const onPick = (h: Hit, e: React.MouseEvent) => {
    if (h?.kind === "help") return onPoint(h, e); // a tap shows it too: a phone has no hover
    if (h?.kind === "settings") {
      const g = (e.target as Element).closest("[data-hit]")!.getBoundingClientRect();
      const b = box.current!.getBoundingClientRect();
      setTip(null);
      return setMenu(menu ? null : { x: g.left - b.left, y: g.top - b.top, w: g.width, h: g.height });
    }
    const id = h?.kind === "task" ? h.id : h?.kind === "line" ? h.msgs.find((m) => m.target)?.target : undefined;
    if (id) pickTask(id);
    else if (h?.kind === "sec") (setOnly(only === "sec" ? null : "sec"), setTab("you"));
  };

  // ---- the white message, and stepping through them ----
  // The picture's hours of messages, oldest first. A replay is at one of them, held by id so a message leaving the
  // window or a new one coming in doesn't move it; live, the white one is the newest
  const timeline = useMemo(() => msgs.filter((m) => now - m.at < windowMs).sort((a, b) => a.at - b.at), [msgs, now, windowMs]);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const [at, setAt] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const k = at ? timeline.findIndex((m) => m.id === at) : -1;
  useEffect(() => {
    if (at && k < 0) (setAt(null), setPlaying(false));
  }, [at, k]);
  // Playing steps on a timer of its own: the log's 10-second refresh rebuilds the timeline, and restarting the step
  // with it made the replay stall now and then
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      const tl = timelineRef.current;
      const i = at ? tl.findIndex((m) => m.id === at) : -1;
      if (i >= 0 && i + 1 < tl.length) setAt(tl[i + 1].id);
      else (setAt(null), setPlaying(false));
    }, STEP_MS);
    return () => clearTimeout(t);
  }, [playing, at]);
  const step = (i: number | null) => {
    setPlaying(false);
    setAt(i === null ? null : (timeline[i]?.id ?? null));
  };
  const play = () => {
    if (!timeline.length) return;
    if (k < 0 || k >= timeline.length - 1) setAt(timeline[0].id);
    setPlaying(true);
  };
  const replay = k >= 0;
  const white = replay ? timeline[k] : timeline.at(-1);
  const items = useMemo(() => new Map((log?.items ?? []).map((x) => [x.id, x])), [log]);
  const said: Said | undefined = useMemo(() => {
    const x = white && items.get(white.id);
    if (!white || !x) return undefined;
    const p = platformOf(x.event.source);
    // A task given up since is drawn as 没接 (msgs above); in words it is still where she gave it
    const id = white.was ?? white.target;
    const t = id ? (tasks ?? []).find((t) => t.id === id) : undefined;
    const word = id ? wordOf(t) : "";
    const where =
      id === undefined
        ? L("秘书在判断", "Being judged")
        : id === null
          ? L("秘书没接", "Dropped")
          : `${white.direct ? L("直达", "Straight to") : L("派给", "Handed to")} ${id}${word ? ` · ${word}` : ""}`;
    const text = (x.event.text || x.event.title || "").replace(/\s+/g, " ").trim();
    return { source: p.label, color: p.color, who: x.event.who || x.event.actor || "", text, at: x.at, where, title: t ? `${t.id} ${t.title}` : undefined };
  }, [white, items, tasks]);
  const whiteTask = white?.target ? (tasks ?? []).find((t) => t.id === white.target) : undefined;
  // Double-click: what a click on its row in the list opens, its worker's conversation or, for a 待办 with none, its
  // card (lib/view.ts openTask). Only conversations opened here once, and a 待办 did nothing (the person, 2026-12-11:
  // "为什么有一些无法双击打开"); with no list of ours on screen to open the card, it says so
  const onOpen = (h: Hit) => {
    const t = h?.kind === "task" ? (tasks ?? []).find((t) => t.id === h.id) : undefined;
    if (!t) return;
    if (t.session && t.status !== "todo") return showInCode(t.session);
    if (!openFromList(t.id)) toast?.error?.(L("{id} 还没有对话：在任务列表里点它看任务卡片", "{id} has no conversation yet: click it in the task list for its card", { id: t.id }));
  };
  // A tooltip beside the pointer, on the side with more room, and never past the column's edges: opened leftward from
  // the middle it ran out of the column and was cut off (the person, 2026-12-11). Placed once its width is known,
  // before it is painted
  const tipBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = tipBox.current;
    if (!el || !tip || !box.current) return;
    const w = el.offsetWidth;
    const left = tip.flip ? tip.x - 12 - w : tip.x + 12;
    el.style.left = `${Math.max(4, Math.min(box.current.clientWidth - w - 4, left))}px`;
  }, [tip]);
  const onPoint = (h: Hit, e: React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect();
    // Right of the middle it opens to the left of the pointer (2026-12-11)
    const flip = e.clientX - r.left > r.width / 2;
    const at = { x: e.clientX - r.left, y: e.clientY - r.top + 12, flip };
    if (h?.kind === "task") {
      const t = (tasks ?? []).find((t) => t.id === h.id);
      const got = msgs.filter((m) => m.target === h.id && now - m.at < windowMs).length;
      const word = wordOf(t);
      return setTip({ ...at, text: t ? `${t.id} ${t.title}` : h.id, sub: word + (got ? L(" · 最近收到 {n} 条消息", " · {n} messages lately", { n: got }) : "") });
    }
    if (h?.kind === "line") {
      const ms = [...h.msgs].sort((a, b) => b.at - a.at);
      return setTip({ ...at, text: ms[0]?.label ?? "", sub: [ago(ms[0]?.at ?? now, now), ms.length > 1 ? L("共 {n} 条", "{n} in all", { n: ms.length }) : ""].filter(Boolean).join(" · ") });
    }
    if (h?.kind === "src") {
      const e = inlets.find((x) => x.key === h.key);
      const titles = (e?.ons ?? []).map((on) => subs.find((x) => x.on === on)?.title || on);
      const n = msgs.filter((m) => m.source === h.key && now - m.at < windowMs).length;
      return setTip({ ...at, text: titles.join(L("、", ", ")), sub: n ? L("最近 {h} 小时进来 {n} 条", "{n} came in over {h} hours", { n, h: room.hours }) : L("最近没有消息", "Nothing lately") });
    }
    if (h?.kind === "sec") return setTip({ ...at, text: L("秘书", "Secretary"), sub: L("没有任务跟着的消息先到她这里，由她判断派给谁", "Messages no task follows come to her first; she decides who takes them") });
    if (h?.kind === "more") return setTip({ ...at, text: L("还有 {n} 个", "{n} more", { n: h.ids.length }), sub: h.ids.join(" ") });
    if (h?.kind === "help") return setTip({ ...at, text: L("怎么看这张图", "How to read this"), lines: helpLines(room.hours) });
    if (h?.kind === "settings") return setTip(menu ? null : { ...at, text: L("这张图的设置", "Settings for this picture") });
    setTip(null);
  };

  const mine = <T extends { t: Task }>(xs: T[]) => (only && only !== "sec" ? xs.filter((x) => x.t.id === only) : only === "sec" ? [] : xs);
  const youCount = asks.length + others.length + (log?.sec.length ?? 0);
  const shownAsks = mine(asks);
  const shownOthers = only === "sec" ? [] : only ? others.filter((t) => t.id === only) : others;
  const shownSec = !only || only === "sec" ? (log?.sec ?? []) : [];
  const shownDrafts = mine(drafts);
  const shownSecDrafts = !only || only === "sec" ? (log?.secDrafts ?? []) : [];
  // The picture waits for both what came in (the log) and the task list: a message's task is placed by the list, and
  // the log comes first (0.07s against 0.7s on the default board, 2026-12-11), so for that second every task a message
  // went to was drawn gray under 已完成 0, the fallback for one archived since (the person: "这是不是当数据没加载出来就
  // 显式这样？"). Until then it draws neither, and says it is loading
  const loading = !log || !tasks;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={box} className="relative shrink-0 border-b px-1 pt-1">
        <Graph
          sources={inlets}
          workers={loading ? [] : workers}
          listed={listed}
          msgs={loading ? [] : replay ? timeline.slice(0, k + 1) : msgs}
          secretary={{ busy: !!log?.busy, asks: log?.sec.length ?? 0 }}
          now={replay ? timeline[k].at : now}
          windowMs={windowMs}
          rows={room.rows}
          settingsOpen={!!menu}
          loading={loading}
          focus={white?.id ?? null}
          replaying={replay}
          selected={only}
          open={open}
          onPoint={onPoint}
          onPick={onPick}
          onOpen={onOpen}
        />
        {replay && <ReplayBar n={timeline.length} k={k} playing={playing} onStep={step} onPlay={play} onPause={() => setPlaying(false)} />}
        <MessageCard
          said={loading ? undefined : said}
          live={!replay}
          now={now}
          hours={room.hours}
          loading={loading}
          onTo={white?.target ? () => pickTask(white.target!) : undefined}
          onOpen={whiteTask?.session ? () => showInCode(whiteTask.session!) : undefined}
          onReplay={!replay && timeline.length > 1 ? play : undefined}
        />
        {tip && (
          <div
            ref={tipBox}
            className="pointer-events-none absolute z-10 w-max max-w-56 rounded-md border bg-popover px-2 py-1 text-[12px] text-popover-foreground shadow"
            style={{ top: tip.y, maxWidth: tip.lines ? "min(18rem, calc(100% - 8px))" : undefined }}
          >
            <div className={tip.lines ? "font-medium" : "line-clamp-2"}>{tip.text}</div>
            {tip.sub && <div className="text-muted-foreground">{tip.sub}</div>}
            {tip.lines && (
              <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
                {tip.lines.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <Popover open={!!menu} onOpenChange={(o) => !o && setMenu(null)}>
          <PopoverAnchor asChild>
            <span className="pointer-events-none absolute" style={menu ? { left: menu.x, top: menu.y, width: menu.w, height: menu.h } : undefined} />
          </PopoverAnchor>
          <PopoverContent
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="w-auto p-3"
            onOpenAutoFocus={(e) => e.preventDefault()}
            // The gear toggles it: a press on the gear isn't one outside, or that closed it and the click opened it again
            onInteractOutside={(e) => (e.target as Element | null)?.closest?.('[data-hit="settings"]') && e.preventDefault()}
          >
            <RoomSettings value={room} onChange={putRoom} />
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex shrink-0 items-center gap-1 px-2 py-1.5 text-[12px]">
        {(
          [
            ["you", L("等你", "Needs you"), youCount, "text-warn"],
            ["out", L("待发送", "To send"), drafts.length + (log?.secDrafts.length ?? 0), "text-bad"],
          ] as const
        ).map(([k, label, n, tone]) => (
          <button key={k} className={clsx("rounded-full px-2 py-0.5", tab === k ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => setTab(k)}>
            {label}
            {n > 0 && <b className={clsx("ml-1 font-semibold", tone)}>{n}</b>}
          </button>
        ))}
        {only && (
          <button className="ml-auto text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOnly(null)}>
            {only === "sec" ? L("秘书", "Secretary") : only} · {L("全部", "All")}
          </button>
        )}
      </div>
      <div className="flow-cards min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-y-contain px-2 pb-2">
        {!board ? null : tab === "you" ? (
          <>
            {shownSec.map((s) => (
              <Entry key={s.id} session={s.session} body={s.steps}>
                {(body, corner) => <TaskStep card={secCard(s, board, body)} session={s.session ?? ""} corner={corner} />}
              </Entry>
            ))}
            {shownAsks.map(({ t, a }) => (
              <Entry key={a.id} session={t.session} body={a.questions ? undefined : a.steps}>
                {(body, corner) =>
                  a.questions ? (
                    <TaskSteps card={questionsCard(a, board, kickerOf(t))} session={t.session ?? ""} corner={corner} />
                  ) : (
                    <TaskStep card={askCard(a, board, kickerOf(t), body)} session={t.session ?? ""} corner={corner} />
                  )
                }
              </Entry>
            ))}
            {shownOthers.map((t) => (
              <Entry key={t.id} session={t.session}>
                {(_, corner) => <CornerCard card={{ type: "flow-other", kicker: kickerOf(t), title: t.live?.waiting || t.stopWhy || L("等你接着说", "Waiting for your next message"), tone: "warn" }} corner={corner} />}
              </Entry>
            ))}
            {!shownSec.length && !shownAsks.length && !shownOthers.length && <Empty text={L("没有等你定的事", "Nothing waits on you")} />}
          </>
        ) : (
          <>
            {shownDrafts.map((d) => (
              <Entry key={`${d.t.id}~${d.o.id}`} session={d.t.session}>
                {(_, corner) => <TaskOutgoing card={{ type: "task-outgoing", ref: `${d.t.id}~${d.o.id}`, project: board, task: d.t.id, where: d.o.where, text: d.o.text } as unknown as Card} session={d.t.session ?? ""} corner={corner} />}
              </Entry>
            ))}
            {shownSecDrafts.map((d) => (
              <Entry key={d.ref} session={d.session ?? log?.main}>
                {(_, corner) => <TaskOutgoing card={{ type: "task-outgoing", ref: d.ref, project: board, where: d.where, text: d.text } as unknown as Card} session={d.session ?? log?.main ?? ""} corner={corner} />}
              </Entry>
            ))}
            {!shownDrafts.length && !shownSecDrafts.length && <Empty text={L("没有等你发的消息", "No messages to send")} />}
          </>
        )}
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-[12px] text-muted-foreground">{text}</p>;
}

/**
 * One thing in the list: the very card its worker's chat shows (cards.tsx), so it looks and answers the same here as
 * there (undo, ✕ to ignore, the settled state), with ↗ to its conversation beside the ✕. Its kicker names the task
 * instead of 等你, which the tab already says. A long explanation shows its first paragraph until 展开说明: in a side
 * column a whole one pushed the options a screen down. The person (2026-12-11) found hand-made cards, and then a row
 * of ours over the real card, out of place.
 * The ↗ goes to the card as its `corner`, into the kicker's line: laid over the card, it and the ✕ sat on the words of
 * a long task title (the person, 2026-12-11: "这个按钮有点问题，重叠看不清").
 */
function Entry({ session, body, children }: { session?: string; body?: string; children: (body: string | undefined, corner: React.ReactNode) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const short = brief(body);
  const cut = !!body && short !== body.trim();
  const go = session && (
    <button className="flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground" title={L("打开对话", "Open the conversation")} onClick={() => showInCode(session)}>
      <ArrowUpRight className="size-3.5" />
    </button>
  );
  return (
    <div>
      {children(open || !cut ? body : short, go)}
      {cut && (
        <button className="px-2.5 pt-0.5 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)}>
          {open ? L("收起说明", "Less") : L("展开说明", "Show all")}
        </button>
      )}
    </div>
  );
}

/** The first paragraph of an explanation, at most 80 characters: the person wanted less text here (2026-12-11). */
function brief(s?: string) {
  if (!s) return s;
  const first = s.trim().split(/\n\s*\n/)[0];
  return first.length > 80 ? first.slice(0, 80) + "…" : first;
}

const kickerOf = (t: Task) => `${t.id} · ${t.title}`;

// The cards ask_human puts in a chat, built here from the ask the same way (local/board.ts ask_human, questionCard;
// local/_secask.ts for the secretary's). Keep them in step: a card that differs is the complaint this fixed.
type Card = CardProps["card"];

function askCard(a: Ask, board: string, kicker: string, steps?: string): Card {
  const k = a.handBack.kind;
  if (k === "choice")
    return { type: "task-step", ref: a.id, project: board, kicker, title: a.title, body: steps || undefined, tone: "info", choose: { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: a.handBack.options, multi: a.handBack.multi, other: true } } as Card;
  const back = k === "value" ? "\n\n" + L("做完要交回：", "Hand back when done: ") + (a.handBack.label || L("一个值", "a value")) : "";
  return {
    type: "task-step",
    ref: a.id,
    project: board,
    kicker,
    title: a.title,
    body: `${steps ?? ""}${back}` || undefined,
    tone: "warn",
    secrets: a.handBack.secrets,
    choose:
      k === "secret"
        ? undefined
        : k === "secrets"
          ? { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: [], other: false }
        : k === "value"
          ? { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: [], other: true }
          : { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: [L("做完了", "Done")], other: false },
  } as Card;
}

function questionsCard(a: Ask, board: string, kicker: string): Card {
  const steps = (a.questions ?? []).map((q) => ({
    type: "task-step",
    ref: `${a.id}#${q.id}`,
    project: board,
    kicker,
    title: q.title,
    body: [q.steps, q.kind === "value" && q.label ? L("要交回：", "To hand back: ") + q.label : ""].filter(Boolean).join("\n\n") || undefined,
    tone: "info",
    choose: { project: board, fn: "tasks.answerQuestion", input: { id: a.id, q: q.id }, field: "value", options: q.options ?? [], multi: q.multi, other: true, placeholder: q.placeholder },
  }));
  return { type: "task-steps", ref: a.id, project: board, title: steps.map((c) => c.title).join(" / "), steps } as unknown as Card;
}

function secCard(a: SecOpen, board: string, steps?: string): Card {
  const k = a.kind ?? (a.options?.length ? "choice" : "value");
  const choose =
    k === "choice"
      ? { project: board, fn: "secretary.answer", input: { id: a.id }, field: "value", options: a.options, multi: a.multi, other: true, placeholder: a.placeholder }
      : k === "value"
        ? { project: board, fn: "secretary.answer", input: { id: a.id }, field: "value", options: [], other: true, placeholder: a.placeholder }
        : { project: board, fn: "secretary.answer", input: { id: a.id }, field: "value", options: [L("做完了", "Done")], other: false };
  return { type: "task-step", ref: a.id, project: board, kicker: L("秘书", "Secretary"), title: a.title, body: steps || undefined, tone: k === "none" ? "warn" : "info", choose } as Card;
}
