import { useMemo } from "react";
import { L } from "../lib/i18n";
import { robotPal, robotRows, sprite, SECRETARY, SECRETARY_PAL } from "./pixels";

// The sorting room's picture: a honeycomb, as in the hive the person showed (2026-12-11, "需要是线条，就和树状关系图那
// 样"): the secretary in the middle, where messages come in above her, and the workers around her by state. Where
// messages went is drawn as lines that stay: a line from a source to her for what came in, from her to a worker for
// what she handed out, from a source straight to a worker for a conversation that worker follows. The newer, the
// brighter. A conveyor belt only showed a message while it moved, so the picture was mostly the tasks' states, which
// the list beside it already shows.

export type State = "you" | "run" | "wait" | "done";
export type Worker = { id: string; title: string; state: State; color: string; drafts?: number };
export type Source = { key: string; label: string; color: string };
/** A message as the log has it: where it came in, the task it went to (null: nowhere; undefined: being judged). */
export type Msg = { id: string; source: string; target?: string | null; direct: boolean; at: number; label: string };
export type Hit =
  | { kind: "task"; id: string }
  | { kind: "sec" }
  | { kind: "src"; key: string }
  | { kind: "more"; state: State; ids: string[] }
  | { kind: "line"; msgs: Msg[] }
  | null;

// Layout, in the picture's own units (it scales to its column): flat-topped cells of radius R, spaced as if Rs
const W = 360;
const R = 62;
const Rs = 66;
const HH = (Math.sqrt(3) / 2) * R; // half a cell's height
const COL = [W / 2 - 1.5 * Rs, W / 2, W / 2 + 1.5 * Rs];
const TOP = HH + 3;
const ROWH = Math.sqrt(3) * Rs;
const CELLS = {
  src: { x: COL[1], y: TOP },
  sec: { x: COL[1], y: TOP + ROWH },
  you: { x: COL[0], y: TOP + ROWH / 2 },
  run: { x: COL[2], y: TOP + ROWH / 2 },
  wait: { x: COL[0], y: TOP + ROWH * 1.5 },
  done: { x: COL[2], y: TOP + ROWH * 1.5 },
};
export const HEIGHT = Math.ceil(CELLS.done.y + HH + 26);
const AWAY_Y = CELLS.sec.y + HH + 12; // the first task with no cell, below the secretary
const SC = 1.5; // a sprite pixel, in picture units
const RW = 13 * SC;
const RH = 14 * SC;

const NAME: Record<State, string> = {
  you: L("等你", "Needs you"),
  run: L("在干活", "Working"),
  wait: L("等别人", "Waiting"),
  done: L("待验收", "To review"),
};
// How long a message's line stays, fading: older ones are history the 去向 list keeps
export const WINDOW = 8 * 3600_000;

/** About how wide a text is at a font size: CJK a full em, the rest a little over half. */
function textW(s: string, size: number) {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 0x2e80 ? size : ch === " " ? size * 0.3 : size * 0.6;
  return w;
}

function hex(cx: number, cy: number, r = R) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i;
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}

/** Where each worker of a cell stands: four across the middle, two below; more than six folds into "+N". */
function seats(state: State, ws: Worker[]) {
  const c = CELLS[state];
  const fit = ws.length > 6 ? 5 : ws.length;
  const shown = ws.slice(0, fit);
  const rows = [shown.slice(0, Math.min(4, fit)), shown.slice(4)];
  const more = ws.slice(fit);
  const out: { w: Worker | null; x: number; y: number }[] = [];
  const items = [...rows[0].map((w) => ({ w, r: 0 })), ...rows[1].map((w) => ({ w, r: 1 })), ...(more.length ? [{ w: null, r: 1 }] : [])];
  for (const r of [0, 1]) {
    const row = items.filter((i) => i.r === r);
    const step = 29;
    row.forEach((it, i) => out.push({ w: it.w, x: c.x + (i - (row.length - 1) / 2) * step, y: c.y + (r === 0 ? -10 : 27) }));
  }
  return { seats: out, more };
}

// A message this fresh still flows along its line; after that the line just stays, fading
const FRESH = 3 * 60_000;
const fillOf = (s: State, n: number) => (s === "you" && n > 0 ? "color-mix(in oklab, var(--warn) 9%, var(--card))" : "var(--card)");
// Words drawn over lines get a rim of their cell's colour, so a line passes behind them instead of through them
const halo = (fill: string) => ({ stroke: fill, strokeWidth: 3.5, strokeLinejoin: "round" as const, paintOrder: "stroke" as const });

export default function Graph(props: {
  sources: Source[];
  workers: Worker[];
  msgs: Msg[];
  secretary: { busy: boolean; asks: number };
  /** Tasks messages went to that have no cell (to do, done, idle), with a word for what they are now. */
  elsewhere?: Record<string, string>;
  now: number;
  selected?: string | null;
  onPoint?: (h: Hit, e: React.MouseEvent) => void;
  onPick?: (h: Hit, e: React.MouseEvent) => void;
  onOpen?: (h: Hit) => void;
}) {
  const { sources, workers, msgs, secretary, now, selected } = props;
  const groups = useMemo(() => {
    const by = { you: [], run: [], wait: [], done: [] } as Record<State, Worker[]>;
    for (const w of workers) by[w.state]?.push(w);
    return (Object.keys(by) as State[]).map((s) => ({ state: s, ...seats(s, by[s]), n: by[s].length }));
  }, [workers]);
  // Where each worker's robot is, so lines can end at it (a folded one ends at its "+N")
  const at = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const g of groups) {
      const more = g.seats.find((s) => !s.w);
      for (const s of g.seats) if (s.w) m.set(s.w.id, s);
      if (more) for (const w of g.more) m.set(w.id, more);
    }
    return m;
  }, [groups]);

  const recent = msgs.filter((m) => now - m.at < WINDOW);
  // The sources' chips in the top cell, as wide as their words, packed into the rows the cell is wide enough for
  const chips = useMemo(() => {
    const c = CELLS.src;
    const rows: { y: number; items: (Source & { w: number; n: number })[] }[] = [];
    for (const y of [c.y - 4, c.y + 18, c.y + 40]) rows.push({ y, items: [] });
    const room = (y: number) => 2 * (R - Math.abs(y - c.y) / Math.sqrt(3)) - 8;
    let r = 0;
    for (const s of sources) {
      const n = recent.filter((m) => m.source === s.key).length;
      const w = Math.ceil(textW(s.label, 10) + (n ? textW(` ${n}`, 10) : 0) + 16);
      while (r < rows.length && rows[r].items.reduce((t, x) => t + x.w + 4, 0) + w > room(rows[r].y)) r++;
      if (r >= rows.length) break;
      rows[r].items.push({ ...s, w, n });
    }
    return rows.flatMap((row) => {
      const total = row.items.reduce((t, x) => t + x.w, 0) + 4 * (row.items.length - 1);
      let x = c.x - total / 2;
      return row.items.map((it) => {
        const out = { ...it, x: x + it.w / 2, left: x, y: row.y };
        x += it.w + 4;
        return out;
      });
    });
  }, [sources, msgs, now]);

  const fade = (t: number) => 0.28 + 0.72 * Math.max(0, 1 - (now - t) / WINDOW);
  const sec = CELLS.sec;
  const secTop = { x: sec.x, y: sec.y - 30 };
  const secOut = { x: sec.x, y: sec.y - 2 };

  // One line per way a message went: source → secretary, secretary → worker, source → worker (direct)
  type Line = { key: string; d: string; color: string; o: number; w: number; msgs: Msg[]; end?: { x: number; y: number } };
  const lines: Line[] = [];
  const add = (key: string, d: string, color: string, ms: Msg[], end?: { x: number; y: number }) => {
    const latest = Math.max(...ms.map((m) => m.at));
    lines.push({ key, d, color, o: fade(latest), w: Math.min(2.2, 1 + 0.3 * (ms.length - 1)), msgs: ms, end });
  };
  const bySrc = new Map<string, Msg[]>();
  const toTask = new Map<string, Msg[]>();
  const direct = new Map<string, Msg[]>();
  for (const m of recent) {
    if (m.direct && m.target) {
      const k = `${m.source}>${m.target}`;
      direct.set(k, [...(direct.get(k) ?? []), m]);
      continue;
    }
    bySrc.set(m.source, [...(bySrc.get(m.source) ?? []), m]);
    if (m.target) toTask.set(m.target, [...(toTask.get(m.target) ?? []), m]);
  }
  for (const [k, ms] of bySrc) {
    const c = chips.find((c) => c.key === k);
    if (!c) continue;
    add(`in:${k}`, `M${c.x},${c.y + 8} C${c.x},${c.y + 34} ${secTop.x},${secTop.y - 24} ${secTop.x},${secTop.y}`, "var(--muted-foreground)", ms);
  }
  // Tasks a message went to that have no cell (still to do, done, idle) wait below her, so every message she handed
  // out has a line: a count under her that the lines didn't add up to was the first thing the person would see
  const awayBy = new Map<string, { latest: number; via: number }>();
  for (const m of recent)
    if (m.target && !at.has(m.target)) {
      const e = awayBy.get(m.target) ?? { latest: 0, via: 0 };
      e.latest = Math.max(e.latest, m.at);
      if (!m.direct) e.via++;
      awayBy.set(m.target, e);
    }
  const awayList = [...awayBy.entries()].sort((a, b) => b[1].latest - a[1].latest);
  const awayShown = awayList.length > 3 ? awayList.slice(0, 2) : awayList;
  const awayMore = awayList.slice(awayShown.length).map(([id]) => id);
  const away = awayShown.map(([id, e], i) => ({ id, via: e.via, x: sec.x, y: AWAY_Y + i * 17 }));
  const awayAt = (id: string) => away.find((a) => a.id === id) ?? (awayMore.includes(id) ? { x: sec.x, y: AWAY_Y + away.length * 17 } : undefined);
  for (const [id, ms] of toTask) {
    const q = at.has(id) ? undefined : awayAt(id);
    if (q) {
      add(`out:${id}`, `M${sec.x},${sec.y + 37} L${q.x},${q.y - 7}`, "var(--brand)", ms);
      continue;
    }
    const p = at.get(id);
    if (!p) continue;
    const up = p.y < sec.y;
    const side = p.x < sec.x ? -1 : 1;
    const from = { x: sec.x + side * 15, y: sec.y - 8 };
    const end = up ? { x: p.x, y: p.y + RH / 2 + 14 } : { x: p.x, y: p.y - RH / 2 - 3 };
    add(`out:${id}`, `M${from.x},${from.y} C${from.x + side * 30},${from.y} ${end.x},${end.y + (up ? 30 : -30)} ${end.x},${end.y}`, "var(--brand)", ms, end);
  }
  for (const [k, ms] of direct) {
    const [s, id] = k.split(">");
    const c = chips.find((c) => c.key === s);
    const p = at.get(id);
    if (!c || !p) continue;
    const end = { x: p.x, y: p.y - RH / 2 - 3 };
    const side = p.x < sec.x ? -1 : 1;
    const sx = side < 0 ? c.left : c.left + c.w;
    add(`direct:${k}`, `M${sx},${c.y} C${sx + side * 40},${c.y} ${end.x},${end.y - 40} ${end.x},${end.y}`, "var(--ok)", ms, end);
  }
  const ignored = recent.filter((m) => !m.direct && m.target === null).length;
  const handed = recent.filter((m) => !m.direct && m.target).length;
  const judging = msgs.filter((m) => m.target === undefined).length;

  const hitOf = (e: React.MouseEvent): Hit => {
    const el = (e.target as Element).closest("[data-hit]");
    if (!el) return null;
    const [kind, ...rest] = el.getAttribute("data-hit")!.split(":");
    const v = rest.join(":");
    if (kind === "task") return { kind, id: v };
    if (kind === "sec") return { kind };
    if (kind === "src") return { kind, key: v };
    if (kind === "more") {
      const g = groups.find((g) => g.state === v)!;
      return { kind, state: g.state, ids: g.more.map((w) => w.id) };
    }
    if (kind === "line") return { kind, msgs: lines.find((l) => l.key === v)?.msgs ?? [] };
    if (kind === "away") return { kind: "more", state: "done", ids: awayMore };
    return null;
  };

  return (
    <svg
      viewBox={`0 0 ${W} ${HEIGHT}`}
      className="block w-full select-none"
      style={{ fontFamily: "inherit" }}
      onMouseMove={(e) => props.onPoint?.(hitOf(e), e)}
      onMouseLeave={(e) => props.onPoint?.(null, e)}
      onClick={(e) => props.onPick?.(hitOf(e), e)}
      onDoubleClick={(e) => props.onOpen?.(hitOf(e))}
    >
      {/* the cells */}
      {(["src", "sec"] as const).map((k) => (
        <polygon key={k} points={hex(CELLS[k].x, CELLS[k].y)} fill="var(--card)" stroke="var(--border)" strokeWidth={1.2} />
      ))}
      {groups.map((g) => {
        const c = CELLS[g.state];
        const hot = g.state === "you" && g.n > 0;
        return (
          <polygon
            key={g.state}
            points={hex(c.x, c.y)}
            fill={fillOf(g.state, g.n)}
            stroke={hot ? "var(--warn)" : "var(--border)"}
            strokeWidth={hot ? 1.6 : 1.2}
            opacity={g.n ? 1 : 0.55}
          />
        );
      })}

      {/* the lines, under the people */}
      <g fill="none" strokeLinecap="round">
        {lines.map((l) => (
          <g key={l.key} data-hit={`line:${l.key}`} opacity={l.o}>
            <path d={l.d} stroke="transparent" strokeWidth={8} />
            <path d={l.d} stroke={l.color} strokeWidth={l.w} />
            {l.end && <circle cx={l.end.x} cy={l.end.y} r={2} fill={l.color} stroke="none" />}
            {now - Math.max(...l.msgs.map((m) => m.at)) < FRESH && (
              <circle r={2.6} fill={l.color} stroke="none">
                <animateMotion dur="1.6s" repeatCount="indefinite" path={l.d} />
              </circle>
            )}
          </g>
        ))}
      </g>

      {/* where messages come in */}
      <text x={CELLS.src.x} y={CELLS.src.y - HH + 18} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--foreground)">
        {L("来源", "Sources")}
      </text>
      {chips.map((c) => (
        <g key={c.key} data-hit={`src:${c.key}`} className="cursor-default">
          <rect x={c.left} y={c.y - 8} width={c.w} height={16} rx={4} fill="var(--background)" stroke="var(--border)" />
          <rect x={c.left + 4} y={c.y - 3} width={6} height={6} rx={1.5} fill={c.color} />
          <text x={c.left + 13} y={c.y + 3.5} fontSize={10} fill={c.n ? "var(--foreground)" : "var(--muted-foreground)"}>
            {c.label}
            {c.n ? <tspan fill="var(--muted-foreground)">{` ${c.n}`}</tspan> : null}
          </text>
        </g>
      ))}
      {!chips.length && (
        <text x={CELLS.src.x} y={CELLS.src.y + 4} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">
          {L("没有开着的来源", "No sources on")}
        </text>
      )}

      {/* the secretary */}
      <g data-hit="sec" className="cursor-pointer">
        <polygon points={hex(sec.x, sec.y, R - 6)} fill="transparent" />
        {selected === "sec" && <polygon points={hex(sec.x, sec.y, R - 3)} fill="none" stroke="var(--foreground)" strokeWidth={1} />}
        <image href={sprite(SECRETARY, SECRETARY_PAL)} x={sec.x - 16} y={sec.y - 32 + (secretary.busy ? -1 : 0)} width={32} height={34} style={{ imageRendering: "pixelated" }} />
        <text x={sec.x} y={sec.y + 17} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--foreground)" {...halo("var(--card)")}>
          {L("秘书", "Secretary")}
        </text>
        <text x={sec.x} y={sec.y + 31} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)" {...halo("var(--card)")}>
          {judging
            ? L("在判断 {n} 条", "Judging {n}", { n: judging })
            : handed + ignored
              ? [handed && L("派出 {n}", "{n} handed out", { n: handed }), ignored && L("没接 {n}", "{n} dropped", { n: ignored })].filter(Boolean).join(" · ")
              : secretary.busy
                ? L("在忙", "Busy")
                : L("空闲", "Idle")}
        </text>
        {secretary.asks > 0 && (
          <g>
            <rect x={sec.x + 12} y={sec.y - 47} width={34} height={14} rx={7} fill="var(--warn)" />
            <text x={sec.x + 29} y={sec.y - 37} textAnchor="middle" fontSize={9.5} fontWeight={600} fill="var(--background)">
              {L("等你 {n}", "{n} for you", { n: secretary.asks })}
            </text>
          </g>
        )}
      </g>

      {/* the workers, by state */}
      {groups.map((g) => {
        const c = CELLS[g.state];
        return (
          <g key={g.state}>
            <text x={c.x} y={c.y - HH + 18} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={g.n ? "var(--foreground)" : "var(--muted-foreground)"} {...halo(fillOf(g.state, g.n))}>
              {NAME[g.state]}
              <tspan fontWeight={400} fill="var(--muted-foreground)">{` ${g.n}`}</tspan>
            </text>
            {g.seats.map((s, i) =>
              s.w ? (
                <g key={s.w.id} data-hit={`task:${s.w.id}`} className="cursor-pointer">
                  <rect x={s.x - 14} y={s.y - RH / 2 - 3} width={28} height={RH + 16} fill="transparent" />
                  {selected === s.w.id && <rect x={s.x - 14} y={s.y - RH / 2 - 3} width={28} height={RH + 16} rx={4} fill="none" stroke="var(--foreground)" strokeWidth={1} />}
                  <image href={sprite(robotRows(s.w.state), robotPal(s.w.color, s.w.state))} x={s.x - RW / 2} y={s.y - RH / 2} width={RW} height={RH} style={{ imageRendering: "pixelated" }} />
                  {!!s.w.drafts && <rect x={s.x + 6} y={s.y - RH / 2 - 1} width={6} height={4.5} rx={1} fill="var(--bad)" />}
                  <text x={s.x} y={s.y + RH / 2 + 9} textAnchor="middle" fontSize={9} fill="var(--muted-foreground)" {...halo(fillOf(g.state, g.n))}>
                    {s.w.id}
                  </text>
                </g>
              ) : (
                <g key={`more${i}`} data-hit={`more:${g.state}`} className="cursor-default">
                  <rect x={s.x - 13} y={s.y - 9} width={26} height={18} rx={9} fill="var(--background)" stroke="var(--border)" />
                  <text x={s.x} y={s.y + 3.5} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">
                    +{g.more.length}
                  </text>
                </g>
              ),
            )}
          </g>
        );
      })}

      {/* tasks a message went to that have no cell */}
      {away.map((a) => {
        const word = props.elsewhere?.[a.id] ?? "";
        const w = Math.ceil(textW(`${a.id} ${word}`, 9.5) + 12);
        return (
          <g key={a.id} data-hit={`task:${a.id}`} className="cursor-pointer">
            <rect x={a.x - w / 2} y={a.y - 7} width={w} height={14} rx={7} fill="var(--background)" stroke={a.via ? "var(--border)" : "var(--ok)"} strokeDasharray="2.5 2" />
            <text x={a.x} y={a.y + 3.3} textAnchor="middle" fontSize={9.5} fill="var(--muted-foreground)">
              {a.id}
              {word && <tspan fillOpacity={0.75}>{` ${word}`}</tspan>}
            </text>
          </g>
        );
      })}
      {awayMore.length > 0 && (
        <g data-hit="away:" className="cursor-default">
          <rect x={sec.x - 13} y={AWAY_Y + away.length * 17 - 7} width={26} height={14} rx={7} fill="var(--background)" stroke="var(--border)" strokeDasharray="2.5 2" />
          <text x={sec.x} y={AWAY_Y + away.length * 17 + 3.3} textAnchor="middle" fontSize={9.5} fill="var(--muted-foreground)">
            +{awayMore.length}
          </text>
        </g>
      )}

      {/* the legend */}
      <g fontSize={10} fill="var(--muted-foreground)">
        {[
          [L("秘书派出", "Handed out"), "var(--brand)"],
          [L("直达（跟着的对话）", "Straight in (followed)"), "var(--ok)"],
          [L("进来", "Came in"), "var(--muted-foreground)"],
        ].map(([t, c], i, all) => {
          const x = 14 + all.slice(0, i).reduce((s, [t]) => s + t.length * 10.5 + 30, 0);
          return (
            <g key={t}>
              <line x1={x} x2={x + 14} y1={HEIGHT - 9} y2={HEIGHT - 9} stroke={c} strokeWidth={1.6} />
              <text x={x + 19} y={HEIGHT - 5.5}>
                {t}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
