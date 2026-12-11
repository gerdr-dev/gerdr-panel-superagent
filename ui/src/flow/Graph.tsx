import { useCallback, useMemo } from "react";
import { L } from "../lib/i18n";
import { robotPal, robotRows, sprite, SECRETARY, SECRETARY_PAL } from "./pixels";

// The sorting room's picture: a tree, which the person picked out of three on the same sample (2026-12-11, t836; a
// metro map and a circuit board were the others; "最好懂"). Where messages come in is on top, the secretary under it,
// a branch per status the task list groups tasks by (待办, 进行中, 待验收, 已完成: its words, order and icons) and the
// tasks as its leaves. What a worker is doing right now is on its leaf, not a branch of its own: its id amber when it
// needs the person, a dot pulsing after it while it works, three dots while it waits on someone else. The first tree
// had a branch each for 等你, 在干活 and 等别人 next to 待验收, with to-do and done tasks off to her side, and the person
// found the split a muddle ("我们的任务状态又是4个…但是又把 review 放进来了", 2026-12-11): two ways of sorting in one
// row, and a task jumped branches whenever its worker asked something. The task list decided the same long before:
// 等你 is amber and first inside 进行中, not a group (DESIGN.md, 2026-11-13).
//
// Where messages went is drawn as lines that stay: from a source to her for what came in; from her down a branch to a
// task for what she handed out; from a source down a lane of its own to a task for a conversation that task follows
// (it never passed her); out to her left for what she dropped. A conveyor belt before it only showed a message while it
// moved, and a honeycomb after it copied the picture the person had shown instead of being our own.
//
// One message is drawn white the whole way, its two ends outlined: the newest, or the one a replay is at (Replay.tsx);
// every other line is gray, brighter the newer, with how many messages took it written on it. Taken from Antigravity's
// swarm graph (2026-12-11), whose mentions are gray arrows with counts and whose post at the playhead is white.

/** A task's status as the task list groups them: the branches, in the list's order. Dropped ones aren't drawn: the
 *  list shows none (its 已完成 is done ones only), and they hung on 已完成 here, robots that opened nothing (the
 *  person, 2026-12-11: "放弃的任务我认为就不需要显式出来"). */
export type Status = "todo" | "running" | "review" | "done";
/** What a task's worker is doing right now, drawn on its leaf: it needs the person, it works, it waits on someone else. */
export type Doing = "you" | "run" | "wait";
export type Worker = {
  id: string;
  title: string;
  status: Status;
  doing?: Doing;
  color: string;
  drafts?: number;
  /** No worker's conversation (a 待办 not handed out): no robot, its id in an outline. Unset: a 待办 is one. */
  bare?: boolean;
};
export type Source = { key: string; label: string; color: string };
/** A message as the log has it: where it came in, the task it went to (null: nowhere; undefined: being judged). */
export type Msg = {
  id: string;
  source: string;
  target?: string | null;
  direct: boolean;
  at: number;
  label: string;
  /** The task it went to, given up since: not drawn, so the message is with 没接 (target null); the card names it. */
  was?: string;
};
export type Hit =
  | { kind: "task"; id: string }
  | { kind: "sec" }
  | { kind: "src"; key: string }
  | { kind: "more"; ids: string[] }
  | { kind: "line"; msgs: Msg[] }
  | { kind: "help" }
  | { kind: "settings" }
  | null;

// How long a message's line stays, fading, is the picture's `windowMs` (设置 sortingRoom.hours, 24 by default): older
// ones are history the list keeps
// The white message this fresh still flows along its line (a replay's always is: its clock is the message's)
const FRESH = 3 * 60_000;

// Layout, in the picture's own units (it scales to its column)
const W = 360;
const STATUSES: Status[] = ["todo", "running", "review", "done"];
// The task list's words (CodeSection LABEL), and its icons' colours (STATUS_ICON)
const NAME: Record<Status, string> = {
  todo: L("待办", "To do"),
  running: L("进行中", "In progress"),
  review: L("待验收", "To review"),
  done: L("已完成", "Done"),
};
const TONE: Record<Status, string> = { todo: "var(--muted-foreground)", running: "var(--brand)", review: "var(--ok)", done: "var(--ok)" };
const GRAY = "var(--muted-foreground)";
const HOT = "var(--foreground)"; // the white message
const PICK = "var(--brand)"; // what the list below is narrowed to
// Words and counts drawn over lines get a rim of the background, so a line passes behind them
const HALO = { stroke: "var(--background)", strokeWidth: 3, strokeLinejoin: "round" as const, paintOrder: "stroke" as const };
const SRC_Y = 12; // the sources' row
// The "?" in the top-left corner, whose tooltip says how to read the picture (the person, 2026-12-11: "在这里加一个
// 问号，写一些简短的话吧"), and the gear beside it, which opens the sorting room's settings ("在问号旁边添加一个设置
// 能力把，点击下拉弹窗中可以进行一些常规的设置"); the sources' row keeps clear of both
const HELP = { x: 11, r: 7 };
const GEAR = { x: HELP.x + 2 * HELP.r + 3, r: 7 };
const LEFT = GEAR.x + GEAR.r + 6;
// The gear itself, filled: six teeth and a hole. Lucide's outlined one, eight teeth in lines under a pixel wide, blurred
// into a blob at the picture's size, about 8 px in a narrow column (the person, 2026-12-11: "这个icon 糊成一坨了").
// Drawn five ways at that size, the filled six-toothed one read as a gear and weighs what the "?" beside it does
const GEAR_D = (() => {
  const [cx, cy, R, r, hole, n] = [GEAR.x, SRC_Y, 4.7, 3.3, 1.45, 6];
  const per = (2 * Math.PI) / n;
  const tip = (0.42 * per) / 2; // half a tooth's top
  const flank = (0.2 * per) / 2; // its side, out from the root
  const at = (a: number, d: number) => `${(cx + d * Math.cos(a)).toFixed(2)},${(cy + d * Math.sin(a)).toFixed(2)}`;
  const pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * per - Math.PI / 2;
    pts.push(at(a - tip, R), at(a + tip, R), at(a + tip + flank, r), at(a + per - tip - flank, r));
  }
  return `M${pts.join(" L")} Z M${cx + hole},${cy} A${hole},${hole} 0 1 0 ${cx - hole},${cy} A${hole},${hole} 0 1 0 ${cx + hole},${cy} Z`;
})();
const MEET = 27; // where what came in meets, above her
const TURN = 33; // where a line straight to a task turns toward its lane
const CARD = { x: 116, y: 44, w: 128, h: 46 };
const MID = CARD.x + CARD.w / 2;
const CARD_B = CARD.y + CARD.h;
const BUS = 104;
const BR = 118; // the branches' pills
const LEAF0 = 142;
const LEAF = 20;
// A branch's leaves at most unless the picture is told otherwise (`rows`, 设置 sortingRoom.rows); more fold into "+N".
// The picture shares the column with the list of what waits on the person, so it has to stay short (2026-12-11: "高度
// 不能太高，如果元素太多，可以不显示"), and 待验收 alone ran to 18. Five first; the person then asked for more ("这里最多
// 几个？我感觉可以多一点", 2026-12-11), so eight: 60 units taller
const ROWS = 8;
// Where the bus meets a branch's pill: the branches drawn share the width evenly, each in the middle of its column, so
// one left out leaves no hole (the person, 2026-12-11: "不应该空着"). All four are where they always were: 46, 136,
// 226, 316
const bxAt = (i: number, k: number) => Math.round(((i + 0.5) * W) / k) + 1;
const SPINE = 30; // a branch's spine, this far left of its bx; its leaves hang right of it
const PILL_MIN = 64; // so the spine always comes out of its pill
const ICON_W = 11; // the status icon at a pill's left
// The lane a line straight to a task comes down, between the branches so it crosses no leaves: the first and the last
// branch's along the picture's edges (the last is come into from the right, past its words), the others' in the gap
// left of their spines; one right under her goes round her first. All four: 4, 96, 186, 356, as they always were
const laneAt = (i: number, k: number, bx: number) => (i === k - 1 ? W - 4 : i === 0 ? 4 : bx - SPINE - 10);
const ROUND = { left: CARD.x - 10, right: CARD.x + CARD.w + 10 };
const DROP_R = 88; // where 没接 ends, left of her
const SC = 1.2; // a robot's pixel, in picture units
const RW = 13 * SC;
const RH = 14 * SC;
const STUB = 12; // a leaf's twig from its spine to its robot: long enough for the count on it
const ROBOT_X = STUB + 2;
const ID_X = ROBOT_X + RW + 3.4;
const MORE_W = 28;
// What follows a leaf's id for what its worker is doing: the amber behind the id sticks out a little, a dot, three
const MARK_W: Record<Doing, number> = { you: 2.5, run: 8, wait: 13 };

/** About how wide a text is at a font size: CJK a full em, the rest a little over half. */
function textW(s: string, size: number) {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 0x2e80 ? size : ch === " " ? size * 0.3 : size * 0.6;
  return w;
}

/** The length of a path of M / H / V steps: the white message's dot keeps one speed on long and short ways. */
function pathLen(d: string) {
  let x = 0;
  let y = 0;
  let n = 0;
  for (const m of d.matchAll(/([MHV])(-?[\d.]+)(?:,(-?[\d.]+))?/g)) {
    const v = +m[2];
    if (m[1] === "M") {
      x = v;
      y = +(m[3] ?? 0);
    } else if (m[1] === "H") {
      n += Math.abs(v - x);
      x = v;
    } else {
      n += Math.abs(v - y);
      y = v;
    }
  }
  return n;
}

function group<K>(xs: Msg[], key: (m: Msg) => K | undefined) {
  const out = new Map<K, Msg[]>();
  for (const x of xs) {
    const k = key(x);
    if (k !== undefined) out.set(k, [...(out.get(k) ?? []), x]);
  }
  return out;
}
const newest = (ms: Msg[]) => Math.max(...ms.map((m) => m.at));

/** A leaf: x is its branch's spine; bx, lane and last are its branch's (where the bus meets it, the lane down to it,
 *  whether it is the rightmost branch drawn). */
type Leaf = { s: Status; x: number; y: number; w: Worker | null; more: Worker[]; bx: number; lane: number; last: boolean };
type Box = { x: number; y: number; w: number; h: number; rx: number };
type Line = { key: string; d: string; dash?: boolean; msgs: Msg[] };
type Count = { key: string; x: number; y: number; n: number; hot: boolean };

export default function Graph(props: {
  sources: Source[];
  /** The tasks in the picture: every one a message went to lately, and those doing something. */
  workers: Worker[];
  /** The task list's ids in each status (lib/groups.ts): a branch says how many, and the ones not drawn fold into "+N". */
  listed?: Partial<Record<Status, string[]>>;
  msgs: Msg[];
  secretary: { busy: boolean; asks: number };
  now: number;
  /** How far back lines reach, fading on the way (ms): 设置 sortingRoom.hours. */
  windowMs: number;
  /** A branch's leaves at most before "+N" (ROWS unless set). */
  rows?: number;
  /** The settings the gear opens are open: the gear is drawn pressed. */
  settingsOpen?: boolean;
  /** What it is drawn from hasn't all come yet (flow.tsx): her card says so, and nothing claims she or the tasks are
   *  idle. Without it the first second said 空闲 and 没有在忙的任务 over a picture still empty. */
  loading?: boolean;
  /** The message drawn white the whole way, its ends outlined: the newest, or the one a replay is at. */
  focus?: string | null;
  /** The white message is the one a replay is at, not the newest: the legend says which. */
  replaying?: boolean;
  /** The task (or "sec") the list below is narrowed to. */
  selected?: string | null;
  /** The task whose conversation is open beside the picture (Code's focused pane), or "sec" for hers: drawn on the
   *  background the task list gives that row (its current row, bg-accent), so both point at the same task. */
  open?: string | null;
  onPoint?: (h: Hit, e: React.MouseEvent) => void;
  onPick?: (h: Hit, e: React.MouseEvent) => void;
  onOpen?: (h: Hit) => void;
}) {
  const { sources, workers, msgs, secretary, now, selected, windowMs } = props;
  const limit = props.rows ?? ROWS;
  const recent = useMemo(() => msgs.filter((m) => now - m.at < windowMs), [msgs, now, windowMs]);
  // The white message's dot starts where its way begins when it is drawn, a new message or a replay's step (its <g>
  // is keyed by the message), and only then. A ref made anew in each render restarted it on every render, the log's
  // poll every 10 seconds and each move of the pointer among them, so it kept jumping back (the person, 2026-12-11)
  const fromStart = useCallback((el: SVGElement | null) => (el as SVGAnimationElement | null)?.beginElement(), []);

  // The leaves, per branch: what needs the person first (amber and first, as the task list has it), then the ones a
  // message went to lately, then by what they're doing. When they don't all fit, the rest fold into "+N", and so do
  // the list's tasks the picture doesn't draw: the branch says the list's number, and every one of them is somewhere.
  // A branch with none of its tasks drawn isn't drawn at all: its pill over a lone "+18" said one number twice (the
  // person, 2026-12-11: "要不这种空的就不显示了？"). It was drawn dim when the list had none in it, and with "+N" when
  // none of the list's moved. The ones drawn then share the width (bxAt): kept in their places, they left a hole where
  // the missing one stood (the person, 2026-12-11: "不应该空着")
  const branches = useMemo(() => {
    const latest = new Map<string, number>();
    for (const m of recent) if (m.target) latest.set(m.target, Math.max(latest.get(m.target) ?? 0, m.at));
    const rank = (w: Worker) => (w.doing === "run" ? 0 : w.doing === "wait" ? 1 : 2);
    const drawnBranches = STATUSES.map((s) => ({
      s,
      ws: workers
        .filter((w) => w.status === s)
        .sort((a, b) => +(b.doing === "you") - +(a.doing === "you") || (latest.get(b.id) ?? 0) - (latest.get(a.id) ?? 0) || rank(a) - rank(b)),
    })).filter((b) => b.ws.length);
    const k = drawnBranches.length;
    const list = drawnBranches.map(({ s, ws }, i) => {
      const bx = bxAt(i, k);
      const lane = laneAt(i, k, bx);
      const last = i === k - 1;
      const drawn = new Set(ws.map((w) => w.id));
      const left: Worker[] = (props.listed?.[s] ?? []).filter((id) => !drawn.has(id)).map((id) => ({ id, title: "", status: s, color: "" }));
      const shown = ws.length > (left.length ? limit - 1 : limit) ? ws.slice(0, limit - 1) : ws;
      const more = [...ws.slice(shown.length), ...left];
      const x = bx - SPINE;
      const leaves: Leaf[] = shown.map((w, j) => ({ s, x, y: LEAF0 + j * LEAF, w, more: [], bx, lane, last }));
      if (more.length) leaves.push({ s, x, y: LEAF0 + shown.length * LEAF, w: null, more, bx, lane, last });
      const n = props.listed?.[s]?.length ?? ws.length;
      const w = Math.max(PILL_MIN, Math.ceil(ICON_W + textW(NAME[s], 10) + textW(` ${n}`, 10) + 16));
      return { s, n, bx, list: leaves, pill: { x: bx - w / 2, w } };
    });
    // Pills centred on their branch, pushed apart where wide words (English) would run into each other, and kept
    // clear of the lanes along the edges
    const gap = 4;
    for (let i = 0; i < list.length; i++) {
      const p = list[i].pill;
      p.x = Math.max(p.x, i ? list[i - 1].pill.x + list[i - 1].pill.w + gap : 8);
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i].pill;
      p.x = Math.min(p.x, i < list.length - 1 ? list[i + 1].pill.x - gap - p.w : W - 8 - p.w);
    }
    return list;
  }, [workers, recent, props.listed, limit]);
  const leafOf = useMemo(() => {
    const m = new Map<string, Leaf>();
    for (const b of branches)
      for (const l of b.list) {
        if (l.w) m.set(l.w.id, l);
        for (const w of l.more) m.set(w.id, l);
      }
    return m;
  }, [branches]);
  const rows = Math.max(2, ...branches.map((b) => b.list.length));
  const H = LEAF0 + (rows - 1) * LEAF + 32;

  // The sources, one row of pills as wide as their words; what doesn't fit folds into "+N"
  const pills = useMemo(() => {
    const gap = 6;
    const all = sources.map((s) => {
      const n = recent.filter((m) => m.source === s.key).length;
      return { key: s.key, label: s.label, color: s.color, n, w: Math.ceil(textW(s.label, 10) + (n ? textW(` ${n}`, 10) : 0) + 24), keys: [s.key] };
    });
    const span = (xs: { w: number }[]) => xs.reduce((t, p) => t + p.w, 0) + gap * Math.max(0, xs.length - 1);
    const room = W - 4 - LEFT;
    let shown = all;
    if (span(all) > room) {
      shown = [];
      for (const p of all) {
        if (span([...shown, p]) + gap + 30 > room) break;
        shown.push(p);
      }
    }
    const folded = all.slice(shown.length);
    const row = folded.length ? [...shown, { key: "+", label: `+${folded.length}`, color: "", n: 0, w: 30, keys: folded.map((s) => s.key) }] : shown;
    let x = Math.max(LEFT, (W - span(row)) / 2);
    return row.map((p) => {
      const out = { ...p, left: x, x: x + p.w / 2 };
      x += p.w + gap;
      return out;
    });
  }, [sources, recent]);
  type Pill = (typeof pills)[number];
  const pillOf = (key: string) => pills.find((p) => p.keys.includes(key));
  // Where a source's line leaves its pill: straight above her when the pill is over her, else its middle, turning
  // toward her where the lines meet. From the middle of a pill a little off hers it went down, a step sideways and
  // down again (the person, 2026-12-11: "这里没有必要拐一下")
  const outX = (p: Pill) => (MID > p.left + 10 && MID < p.left + p.w - 10 ? MID : p.x);
  /** A source's way down to the point where it meets her line (then she is straight below). */
  const down = (p: Pill) => `M${outX(p)},${SRC_Y + 9} V${MEET}` + (outX(p) === MID ? "" : ` H${MID}`);

  // ---- where lines end ----
  const twigEnd = (l: Leaf) => l.x + STUB;
  // A task with no worker (not handed out yet) has no robot: its id in a dashed outline. Double-clicked, it opens its
  // card, as its row in the list does (flow.tsx)
  const bare = (l: Leaf) => !!l.w && (l.w.bare ?? l.w.status === "todo");
  const idEnd = (l: Leaf) =>
    !l.w ? l.x + ROBOT_X + MORE_W : bare(l) ? l.x + ROBOT_X + textW(l.w.id, 9.5) + 12 : l.x + ID_X + textW(l.w.id, 9.5) + (l.w.doing ? MARK_W[l.w.doing] : 0);
  const leafBox = (l: Leaf): Box =>
    l.w && !bare(l) ? { x: l.x + ROBOT_X - 3, y: l.y - 10, w: idEnd(l) - l.x - ROBOT_X + 6, h: 20, rx: 4 } : { x: l.x + ROBOT_X, y: l.y - 7, w: idEnd(l) - l.x - ROBOT_X, h: 14, rx: 7 };
  const dropped = recent.filter((m) => !m.direct && m.target === null);
  const dropText = L("没接 {n}", "Dropped {n}", { n: dropped.length });
  const dropW = Math.ceil(textW(dropText, 9.5) + 12);
  const dropY = CARD.y + CARD.h / 2;
  const dropBox: Box = { x: DROP_R - dropW, y: dropY - 7, w: dropW, h: 14, rx: 7 };

  /** A source down its lane to the task that follows the conversation, never passing her; where its count sits. */
  const straight = (p: Pill, l: Leaf) => {
    const lane = l.lane;
    const x = outX(p);
    let d = `M${x + (lane < x ? -6 : 6)},${SRC_Y + 9} V${TURN}`; // beside the pill's own line down to her
    if (lane > ROUND.left && lane < ROUND.right) d += ` H${x <= MID ? ROUND.left : ROUND.right} V${BUS - 7}`;
    // the rightmost branch is come into from the right, past its words; the rest at the robot, from the left
    d += ` H${lane} V${l.y} H${l.last ? idEnd(l) + 3 : twigEnd(l)}`;
    // its count on the lane just before it turns in: on the row itself it stood next to the twig's own count, two
    // numbers in a row that couldn't be told apart (2026-12-11)
    return { d, count: { x: Math.min(W - 6, Math.max(6, lane)), y: l.y - 8 } };
  };

  // ---- where messages went, gray, with how many on each ----
  const f = props.focus ? recent.find((m) => m.id === props.focus) : undefined;
  const lines: Line[] = [];
  const counts: Count[] = [];
  const has = (ms: Msg[]) => !!f && ms.includes(f);
  // came in: a source to her (its count is on its pill)
  for (const [key, ms] of group(
    recent.filter((m) => !m.direct),
    (m) => pillOf(m.source)?.key,
  )) {
    const p = pills.find((p) => p.key === key)!;
    lines.push({ key: `in:${key}`, d: `${down(p)} V${CARD.y}`, msgs: ms });
  }
  // handed out: her down a branch to a task (a line per branch's trunk, one per leaf below its pill, counted there)
  const out = recent.filter((m) => !m.direct && m.target);
  for (const [bx, ms] of group(out, (m) => leafOf.get(m.target!)?.bx)) lines.push({ key: `trunk:${bx}`, d: `M${MID},${CARD_B} V${BUS} H${bx} V${BR}`, msgs: ms });
  for (const [l, ms] of group(out, (m) => leafOf.get(m.target!))) {
    const key = `out:${l.w ? l.w.id : `more:${l.s}`}`;
    lines.push({ key, d: `M${l.x},${BR} V${l.y} H${twigEnd(l)}`, msgs: ms });
    counts.push({ key, x: l.x + STUB / 2, y: l.y, n: ms.length, hot: has(ms) });
  }
  // dropped: her out to the left, to nowhere (its count is on its chip)
  if (dropped.length) lines.push({ key: "drop", d: `M${CARD.x},${dropY} H${DROP_R}`, msgs: dropped });
  // straight in
  for (const [k, ms] of group(
    recent.filter((m) => m.direct && m.target),
    (m) => `${pillOf(m.source)?.key}\n${m.target}`,
  )) {
    const [pk, id] = k.split("\n");
    const p = pills.find((p) => p.key === pk);
    const l = leafOf.get(id);
    if (!p || !l) continue;
    const r = straight(p, l);
    lines.push({ key: `direct:${pk}>${id}`, d: r.d, dash: true, msgs: ms });
    counts.push({ key: `direct:${pk}>${id}`, ...r.count, n: ms.length, hot: has(ms) });
  }
  lines.sort((a, b) => newest(a.msgs) - newest(b.msgs)); // the newest on top, for the pointer too

  // ---- the white message: its whole way in one line, over the gray ones and under the nodes (so it passes under her
  // card), its start and end outlined ----
  const hot = (() => {
    if (!f) return null;
    const p = pillOf(f.source);
    if (!p) return null;
    const l = f.target ? leafOf.get(f.target) : undefined;
    const start: Box = { x: p.left, y: SRC_Y - 9, w: p.w, h: 18, rx: 9 };
    if (f.direct && l) return { d: straight(p, l).d, ends: [start, leafBox(l)] };
    let d = down(p);
    let end: Box = { ...CARD, rx: 10 }; // still being judged: it ends with her
    if (f.target === null) {
      d += ` V${dropY} H${DROP_R}`;
      end = dropBox;
    } else if (l) {
      d += ` V${BUS} H${l.bx} V${BR} H${l.x} V${l.y} H${twigEnd(l)}`;
      end = leafBox(l);
    } else d += ` V${CARD.y + 6}`;
    return { d, ends: [start, end] };
  })();

  const handed = out.length;
  const judging = msgs.filter((m) => m.target === undefined).length;
  const fade = (t: number) => 0.3 + 0.7 * Math.max(0, 1 - (now - t) / windowMs);
  const title = L("秘书", "Secretary");
  const status = props.loading
    ? L("加载中", "Loading")
    : judging
      ? L("在判断 {n} 条", "Judging {n}", { n: judging })
      : handed
        ? L("派出 {n}", "{n} handed out", { n: handed })
        : secretary.busy
          ? L("在忙", "Busy")
          : L("空闲", "Idle");
  const asks = L("等你 {n}", "{n} for you", { n: secretary.asks });
  const asksW = Math.ceil(textW(asks, 9) + 12);

  const legend = (() => {
    const items = [
      { t: props.replaying ? L("回放到的这条", "This one") : L("最新一条", "Latest"), c: HOT, w: 2.2 },
      { t: L("之前的，数字是条数", "Earlier, n = count"), c: GRAY, w: 1.6 },
      { t: L("直达（跟着的对话）", "Straight in (followed)"), c: GRAY, w: 1.6, dash: true },
    ];
    let x = 8;
    return items.map((it) => {
      const at = x;
      x += 19 + textW(it.t, 9.5) + 14;
      return { ...it, x: at };
    });
  })();

  const hitOf = (e: React.MouseEvent): Hit => {
    const el = (e.target as Element).closest("[data-hit]");
    if (!el) return null;
    const [kind, ...rest] = el.getAttribute("data-hit")!.split(":");
    const v = rest.join(":");
    if (kind === "task") return { kind, id: v };
    if (kind === "sec" || kind === "help" || kind === "settings") return { kind };
    if (kind === "src") return { kind, key: v };
    if (kind === "srcs") return { kind: "more", ids: (pills.find((p) => p.key === "+")?.keys ?? []).map((k) => sources.find((s) => s.key === k)?.label ?? k) };
    if (kind === "more") return { kind, ids: (branches.find((b) => b.s === v)?.list.find((l) => !l.w)?.more ?? []).map((w) => w.id) };
    if (kind === "line") return { kind, msgs: v === "hot" ? (f ? [f] : []) : (lines.find((l) => l.key === v)?.msgs ?? []) };
    return null;
  };

  // The task list's status icons, drawn small (CodeSection STATUS_ICON: Circle, CircleDashed, CircleDotDashed,
  // CheckCircle2), so a branch reads as that list's group at a glance
  const icon = (s: Status, cx: number) => {
    const line = { fill: "none", stroke: TONE[s], strokeWidth: 1.2 };
    const ring = <circle cx={cx} cy={BR} r={3.6} {...line} strokeDasharray={s === "running" || s === "review" ? "2.2 1.6" : undefined} />;
    if (s === "review")
      return (
        <g>
          {ring}
          <circle cx={cx} cy={BR} r={1} fill={TONE[s]} />
        </g>
      );
    if (s === "done")
      return (
        <g>
          {ring}
          <path d={`M${cx - 1.7},${BR} l1.2,1.2 l2.3,-2.4`} {...line} />
        </g>
      );
    return ring;
  };

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full select-none"
      style={{ fontFamily: "inherit" }}
      onMouseMove={(e) => props.onPoint?.(hitOf(e), e)}
      onMouseLeave={(e) => props.onPoint?.(null, e)}
      onClick={(e) => props.onPick?.(hitOf(e), e)}
      onDoubleClick={(e) => props.onOpen?.(hitOf(e))}
    >
      {/* the tree itself, dim */}
      <g fill="none" stroke="var(--border)" strokeWidth={1.4} strokeLinejoin="round">
        {pills.map((p) => (
          <path key={p.key} d={`${down(p)} V${CARD.y}`} />
        ))}
        {/* her trunk, and the bus across to the branches drawn (from her, wherever they are) */}
        {branches.length > 0 && <path d={`M${MID},${CARD_B} V${BUS} M${Math.min(MID, ...branches.map((b) => b.bx))},${BUS} H${Math.max(MID, ...branches.map((b) => b.bx))}`} />}
        {branches.map((b) => (
          <path key={b.s} d={`M${b.bx},${BUS} V${BR}` + (b.list.length ? ` M${b.list[0].x},${BR} V${b.list.at(-1)!.y} ` + b.list.map((l) => `M${l.x},${l.y} H${twigEnd(l)}`).join(" ") : "")} />
        ))}
      </g>

      {/* where messages went lately, gray */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {lines.map((l) => (
          <g key={l.key} data-hit={`line:${l.key}`} opacity={fade(newest(l.msgs))}>
            <path d={l.d} stroke="transparent" strokeWidth={8} />
            <path d={l.d} stroke={GRAY} strokeWidth={Math.min(2.2, 1.4 + 0.2 * (l.msgs.length - 1))} strokeDasharray={l.dash ? "4 3" : undefined} />
          </g>
        ))}
      </g>

      {/* the white message */}
      {hot && f && (
        <g key={f.id} data-hit="line:hot" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={hot.d} stroke="transparent" strokeWidth={8} />
          <path d={hot.d} stroke={HOT} strokeWidth={2.4} strokeDasharray={f.direct ? "5 3" : undefined} />
          {now - f.at < FRESH && (
            <circle r={2.8} fill={HOT} stroke="none">
              <animateMotion ref={fromStart} begin="indefinite" dur={`${Math.max(0.9, pathLen(hot.d) / 150).toFixed(2)}s`} repeatCount="indefinite" path={hot.d} />
            </circle>
          )}
        </g>
      )}

      {/* how many took each line */}
      <g fontSize={8.5} textAnchor="middle" pointerEvents="none">
        {counts.map((c) => (
          <text key={c.key} x={c.x} y={c.y + 3} fill={c.hot ? HOT : GRAY} fontWeight={c.hot ? 700 : 500} {...HALO}>
            {c.n}
          </text>
        ))}
      </g>

      {/* where messages come in */}
      {pills.map((p) => (
        <g key={p.key} data-hit={p.key === "+" ? "srcs:" : `src:${p.key}`} className="cursor-default">
          <rect x={p.left} y={SRC_Y - 9} width={p.w} height={18} rx={9} fill="var(--card)" stroke="var(--border)" />
          {p.color && <circle cx={p.left + 10} cy={SRC_Y} r={3} fill={p.color} />}
          <text x={p.color ? p.left + 17 : p.x} y={SRC_Y + 3.5} textAnchor={p.color ? "start" : "middle"} fontSize={10} fill={p.n ? "var(--foreground)" : "var(--muted-foreground)"}>
            {p.label}
            {p.n ? <tspan fill="var(--muted-foreground)">{` ${p.n}`}</tspan> : null}
          </text>
        </g>
      ))}
      {!pills.length && (
        <text x={MID} y={SRC_Y + 3.5} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">
          {L("没有开着的来源", "No sources on")}
        </text>
      )}
      <g data-hit="help" className="cursor-help">
        <circle cx={HELP.x} cy={SRC_Y} r={HELP.r} fill="var(--card)" stroke="var(--border)" />
        <text x={HELP.x} y={SRC_Y + 3.3} textAnchor="middle" fontSize={9.5} fontWeight={600} fill="var(--muted-foreground)">
          ?
        </text>
      </g>
      <g data-hit="settings" className="cursor-pointer">
        <circle cx={GEAR.x} cy={SRC_Y} r={GEAR.r} fill={props.settingsOpen ? "var(--accent)" : "var(--card)"} stroke={props.settingsOpen ? "var(--muted-foreground)" : "var(--border)"} />
        <path d={GEAR_D} fillRule="evenodd" fill={props.settingsOpen ? "var(--foreground)" : "var(--muted-foreground)"} />
      </g>

      {/* the secretary */}
      <g data-hit="sec" className="cursor-pointer">
        <rect
          x={CARD.x}
          y={CARD.y}
          width={CARD.w}
          height={CARD.h}
          rx={10}
          fill={props.open === "sec" ? "var(--accent)" : "var(--card)"}
          // amber in the picture is only what waits on the person (等你 N, an id on amber): her own judging drew an
          // amber edge beside her amber 等你 N, read as one thing (the person picked dropping it, 2026-12-11); 在判断 N 条
          // on the line below says it
          stroke={selected === "sec" ? PICK : "var(--border)"}
          strokeWidth={selected === "sec" ? 1.5 : 1.2}
        />
        <image href={sprite(SECRETARY, SECRETARY_PAL)} x={CARD.x + 10} y={CARD.y + 10} width={24} height={25.5} style={{ imageRendering: "pixelated" }} />
        <text x={CARD.x + 42} y={CARD.y + 20} fontSize={11.5} fontWeight={600} fill="var(--foreground)">
          {title}
        </text>
        {secretary.busy && (
          <circle cx={CARD.x + 42 + textW(title, 11.5) + 7} cy={CARD.y + 16} r={2.6} fill="var(--ok)">
            <animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite" />
          </circle>
        )}
        <text x={CARD.x + 42} y={CARD.y + 35} fontSize={9.5} fill="var(--muted-foreground)">
          {status}
        </text>
      </g>

      {/* what she dropped */}
      {dropped.length > 0 && (
        <g data-hit="line:drop" className="cursor-default">
          <rect {...rectOf(dropBox)} fill="var(--background)" stroke="var(--border)" strokeDasharray="2.5 2" />
          <text x={DROP_R - dropW / 2} y={dropY + 3.3} textAnchor="middle" fontSize={9.5} fill="var(--muted-foreground)">
            {dropText}
          </text>
        </g>
      )}

      {/* the branches, by status, and their tasks */}
      {branches.map((b) => (
        <g key={b.s}>
          <g>
            <rect x={b.pill.x} y={BR - 9} width={b.pill.w} height={18} rx={9} fill="var(--card)" stroke={TONE[b.s]} strokeWidth={1.3} />
            {icon(b.s, b.pill.x + 11)}
            <text x={b.pill.x + (b.pill.w + ICON_W) / 2} y={BR + 3.5} textAnchor="middle" fontSize={10} fontWeight={600} fill="var(--foreground)">
              {NAME[b.s]}
              <tspan fontWeight={400} fill="var(--muted-foreground)">{` ${b.n}`}</tspan>
            </text>
          </g>
          {b.list.map((l) => {
            // the open task folded in here: its fold takes the open row's background
            const holds = !l.w && l.more.some((w) => w.id === props.open);
            if (!l.w)
              return (
                <g key="more" data-hit={`more:${b.s}`} className="cursor-default">
                  <rect {...rectOf(leafBox(l))} fill={holds ? "var(--accent)" : "var(--background)"} stroke="var(--border)" />
                  <text x={l.x + ROBOT_X + MORE_W / 2} y={l.y + 3.3} textAnchor="middle" fontSize={9.5} fill={holds ? "var(--foreground)" : "var(--muted-foreground)"}>
                    +{l.more.length}
                  </text>
                </g>
              );
            const w = l.w;
            const picked = selected === w.id;
            const open = props.open === w.id;
            if (bare(l))
              return (
                <g key={w.id} data-hit={`task:${w.id}`} className="cursor-pointer">
                  <rect {...rectOf(leafBox(l))} fill={open ? "var(--accent)" : "var(--background)"} stroke={picked ? PICK : "var(--border)"} strokeDasharray={picked ? undefined : "2.5 2"} />
                  <text x={l.x + ROBOT_X + 6} y={l.y + 3.3} fontSize={9.5} fill={picked || open ? "var(--foreground)" : "var(--muted-foreground)"}>
                    {w.id}
                  </text>
                </g>
              );
            // Dim says finished and nothing else. An idle one in progress was dim too, beside a task to review just as
            // idle and bright, and the person asked why the two differed (2026-12-11): what a worker is doing is told
            // only by the mark after its id (and its eyes, half shut and gray when idle)
            const eyes = w.doing ?? (w.status === "running" ? "idle" : "done");
            const rest = w.status === "done" && !w.doing;
            const tx = l.x + ID_X;
            const tw = textW(w.id, 9.5);
            return (
              <g key={w.id} data-hit={`task:${w.id}`} className="cursor-pointer">
                <rect {...rectOf(leafBox(l))} fill={open ? "var(--accent)" : "transparent"} stroke={picked ? PICK : "none"} />
                <image href={sprite(robotRows(eyes), robotPal(w.color, eyes))} x={l.x + ROBOT_X} y={l.y - RH / 2} width={RW} height={RH} opacity={rest ? 0.5 : 1} style={{ imageRendering: "pixelated" }} />
                {!!w.drafts && <rect x={l.x + ROBOT_X + 12} y={l.y - 10} width={5} height={4} rx={0.8} fill="var(--bad)" />}
                {w.doing === "you" && <rect x={tx - 2.5} y={l.y - 6.5} width={tw + 5} height={13} rx={3} fill="var(--warn)" />}
                <text x={tx} y={l.y + 3.5} fontSize={9.5} fontWeight={w.doing === "you" ? 600 : 400} fill={w.doing === "you" ? "var(--background)" : picked || open ? "var(--foreground)" : "var(--muted-foreground)"} fillOpacity={rest && !picked && !open ? 0.7 : 1}>
                  {w.id}
                </text>
                {w.doing === "run" && (
                  <circle cx={tx + tw + 5} cy={l.y} r={2} fill="var(--ok)">
                    <animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite" />
                  </circle>
                )}
                {w.doing === "wait" && [0, 1, 2].map((k) => <circle key={k} cx={tx + tw + 4 + k * 3.4} cy={l.y + 1.5} r={1} fill="var(--brand)" />)}
              </g>
            );
          })}
        </g>
      ))}
      {!props.loading && !branches.some((b) => b.list.length) && (
        <text x={MID} y={LEAF0 + 4} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">
          {L("没有在忙的任务", "No tasks at work")}
        </text>
      )}

      {/* the white message's two ends */}
      {hot && (
        <g fill="none" stroke={HOT} strokeWidth={1.4} pointerEvents="none">
          {hot.ends.map((b, i) => (
            <rect key={i} x={b.x - 1.5} y={b.y - 1.5} width={b.w + 3} height={b.h + 3} rx={b.rx + 1.5} />
          ))}
        </g>
      )}

      {/* what she waits on the person for, on her card's corner: over the white message's outline, which ran through
          "等你 1" when the newest message was still with her (the person, 2026-12-11: "会挡住 等你 1") */}
      {secretary.asks > 0 && (
        <g data-hit="sec" className="cursor-pointer">
          <rect x={CARD.x + CARD.w - asksW + 6} y={CARD.y - 7} width={asksW} height={14} rx={7} fill="var(--warn)" />
          <text x={CARD.x + CARD.w - asksW / 2 + 6} y={CARD.y + 3} textAnchor="middle" fontSize={9} fontWeight={600} fill="var(--background)">
            {asks}
          </text>
        </g>
      )}

      {/* the legend */}
      <g fontSize={9.5} fill="var(--muted-foreground)">
        {legend.map((it) => (
          <g key={it.t}>
            <line x1={it.x} x2={it.x + 14} y1={H - 9} y2={H - 9} stroke={it.c} strokeWidth={it.w} strokeDasharray={it.dash ? "4 3" : undefined} />
            <text x={it.x + 19} y={H - 5.5}>
              {it.t}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}

const rectOf = (b: Box) => ({ x: b.x, y: b.y, width: b.w, height: b.h, rx: b.rx });
