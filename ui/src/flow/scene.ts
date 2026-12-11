import { L } from "../lib/i18n";
import { PALETTE, SPRITES, type Sprite } from "./sprites";

// The sorting room (pages/part/flow.tsx): a pixel-art picture of where outside messages go, laid out like the concept
// the person picked (a mail sorting station, 2026-12-11): the sources as named signs, a belt in with the latest
// senders on it, the secretary at her sorter, a green pipe past her for conversations a task already follows (labelled,
// arrows on it: unlabelled, nobody could tell what it was), a line handing letters out to the workers' cards, and an
// outgoing belt of drafts waiting for the person. Every part says what it is in words; the first version said nothing
// and was "far from the generated picture".
//
// Workers are cards (state light and id, robot, a bar naming the state), three a row, at most two rows: the most
// pressing first (等你, 在干活, 在等别人, 待验收), the rest folded into "+N". Idle ones aren't drawn. So the picture keeps
// its height whatever the task count. Drawn at a whole number of device pixels per sprite pixel (scale()), since pixel
// art at a fractional scale smears. Calm unless something moves: belts run only while a letter is on them, and with
// nothing in flight it draws 6 frames a second. The pixel art is code (sprites.ts), not images.

export type CellState = "you" | "run" | "wait" | "idle" | "done";
export type Cell = { id: string; title: string; state: CellState; color: string };
export type Hit = { kind: "task"; id: string } | { kind: "in"; key: string } | { kind: "sec" } | { kind: "out" } | { kind: "more" } | { kind: "env"; label: string } | null;

const W = 300;
const RANK: Record<CellState, number> = { you: 0, run: 1, wait: 2, done: 3, idle: 4 };
const STATE_WORD: Record<CellState, [string, string]> = { you: ["等你", "Needs you"], run: ["在干活", "Working"], wait: ["等别人", "Waiting"], done: ["待验收", "To review"], idle: ["空着", "Idle"] };
// The panel's language, as the rest of its text (lib/i18n), not the browser's
const T = (z: string, e: string) => L(z, e);
const word = (s: CellState) => T(...STATE_WORD[s]);

// Layout, in sprite pixels
const BELT_Y = 18; // the belt in
const SPX = 150; // the sorter's middle, where letters drop in and come out
const SORTER_Y = 34;
const LINE_Y = 92; // the belt handing letters out to the cards (12 high)
const PIPE_X = 284; // the following pipe, down the right
const CARDS_Y = 112;
const CARD_W = 94;
const CARD_H = 56;
const ROW = 60;
const PER_ROW = 3;
const ROWS = 2;
const FONT = "-apple-system, system-ui, 'PingFang SC', sans-serif";

// 3 × 5 digits for task ids, drawn at 2 sprite pixels a dot
const GLYPH: Record<string, string> = {
  "0": "111101101101111", "1": "010110010010111", "2": "110001010100111", "3": "110001010001110", "4": "101101111001001",
  "5": "111100110001110", "6": "011100111101111", "7": "111001010010010", "8": "111101111101111", "9": "111101111001110",
  t: "010111010010011", "+": "000010111010000", " ": "000000000000000",
};

type Pos = { x: number; y: number; w: number; h: number };
type Env = { label: string; pts: [number, number][]; i: number; x: number; y: number; then?: (e: Env) => void; green?: boolean; dead?: boolean };
type Held = { label: string; target?: string | null; decided: boolean; at: number };

// Each sprite is drawn from its rows of palette letters (sprites.ts), pixel by pixel, once, into a canvas of its own
const images = new Map<Sprite, HTMLCanvasElement>();
function img(k: Sprite) {
  let c = images.get(k);
  if (!c) {
    const rows = SPRITES[k];
    c = document.createElement("canvas");
    c.width = rows[0].length;
    c.height = rows.length;
    const g = c.getContext("2d")!;
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const col = PALETTE[row[x]];
        if (!col) continue;
        g.fillStyle = col;
        g.fillRect(x, y, 1, 1);
      }
    });
    images.set(k, c);
  }
  return c;
}

export class Scene {
  private g: CanvasRenderingContext2D;
  private tick = 0;
  private belt = 0;
  private cells: (Cell & { born: number; flash: number })[] = [];
  private first = true;
  private shown: Scene["cells"] = [];
  private hiddenCells: Scene["cells"] = [];
  private pos = new Map<string, Pos>();
  private envs: Env[] = [];
  private held = new Map<string, Held>(); // letters in the sorter, by log item
  private secAsks = 0;
  private inlets: { key: string; label: string; color: string; x: number; w: number }[] = [];
  private recent: { name: string; source: string }[] = [];
  private direct = ""; // the task a letter is taking the pipe to, named on the pipe's tag meanwhile
  private drafts = 0;
  private outFlash = 0;
  private selected: string | null = null;
  private colors: Record<string, string> = {};
  private raf = 0;
  private last = 0;
  private dpr = 1;
  private k = 1; // device pixels per sprite pixel
  private h = CARDS_Y + ROW + 30; // the picture's height now: one or two rows of cards, then the belt out
  private width = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext("2d")!;
    this.readColors();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const busy = this.envs.length > 0 || this.held.size > 0 || this.cells.some((c) => this.tick - c.born < 16 || c.flash > 0) || this.outFlash > 0;
      if (now - this.last < (busy ? 1000 / 24 : 1000 / 6)) return;
      this.last = now;
      this.step(busy ? 1 : 4);
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
  }

  /** Fit the scene in a box `width` CSS pixels wide, at a whole number of device pixels per sprite pixel. */
  scale(width: number) {
    this.dpr = window.devicePixelRatio || 1;
    this.k = Math.max(1, Math.floor((width * this.dpr) / W));
    this.width = width;
    this.canvas.width = W * this.k;
    this.canvas.height = this.h * this.k;
    this.canvas.style.width = `${(W * this.k) / this.dpr}px`;
    this.canvas.style.height = `${(this.h * this.k) / this.dpr}px`;
    this.draw();
  }

  /** The tasks to show; a task not seen before gets its card built (not on the first call: those were there already). */
  setCells(cells: Cell[]) {
    const old = new Map(this.cells.map((c) => [c.id, c]));
    this.cells = cells.map((c) => ({ ...c, born: old.get(c.id)?.born ?? (this.first ? -99 : this.tick), flash: old.get(c.id)?.flash ?? 0 }));
    this.first = false;
    this.layout();
  }

  /** The sources messages come in from, as signs along the top; each as wide as its name. */
  setSources(list: { key: string; label: string; color: string }[]) {
    const g = this.g;
    g.font = `10px ${FONT}`;
    let x = 2;
    this.inlets = [];
    for (const s of list) {
      const w = Math.ceil(g.measureText(s.label).width) + 10;
      if (x + w > 280) break;
      this.inlets.push({ ...s, x, w });
      x += w + 3;
    }
  }

  /** The latest messages: letters waiting on the belt in, a stripe of their source's colour; who sent each shows on hover. */
  setRecent(list: { name: string; source: string }[]) {
    this.recent = list.slice(0, 4);
  }

  setSecretary(asks: number) {
    this.secAsks = asks;
  }

  setDrafts(n: number) {
    this.drafts = n;
  }

  select(id: string | null) {
    this.selected = id;
  }

  /**
   * A message came in. `direct`: a task follows its conversation, so it takes the pipe to `target`. Otherwise it drops
   * into the sorter and stays there until decide() says where it went (or `target` already does).
   */
  arrive(item: string, source: string, label: string, direct: boolean, target?: string | null) {
    const inlet = this.inlets.find((s) => s.key === source) ?? this.inlets[0];
    const sx = inlet ? inlet.x + (inlet.w >> 1) : 12;
    const start: [number, number][] = [[sx, 8], [sx, BELT_Y + 6]];
    if (direct && target) {
      this.direct = target;
      this.env(label, [...start, [PIPE_X, BELT_Y + 6], [PIPE_X + 6, BELT_Y + 14], [PIPE_X + 6, LINE_Y + 6]], (e) => this.deliver(e, target), true);
      return;
    }
    this.held.set(item, { label, target, decided: target !== undefined, at: Infinity });
    this.env(label, [...start, [SPX, BELT_Y + 6], [SPX, SORTER_Y + 4]], (e) => {
      e.dead = true;
      const h = this.held.get(item);
      if (h) h.at = this.tick;
    });
  }

  /** Where a message in the sorter went: a task, or nowhere (not work, filtered). */
  decide(item: string, target: string | null) {
    const h = this.held.get(item);
    if (h) {
      h.target = target;
      h.decided = true;
    }
  }

  /** A task's worker drafted a message in the person's name: down to the belt out. */
  reply(task: string) {
    const p = this.pos.get(task) ?? this.pos.get("+");
    if (!p) return;
    const x = p.x + (p.w >> 1);
    this.env("", [[x, p.y + p.h - 4], [x, this.h - 12]], (e) => {
      e.dead = true;
      this.outFlash = 12;
    });
  }

  /** One went out: it leaves along the belt out. */
  sent() {
    this.env("", [[90, this.h - 12], [W + 10, this.h - 12]], undefined, true);
  }

  /** What is at (x, y) in CSS pixels from the canvas's corner. */
  hit(cx: number, cy: number): Hit {
    const s = this.dpr / this.k;
    const x = cx * s;
    const y = cy * s;
    for (const e of this.envs) if (e.label && Math.abs(e.x - x) < 8 && Math.abs(e.y - y) < 6) return { kind: "env", label: e.label };
    for (const [id, p] of this.pos) if (x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h) return id === "+" ? { kind: "more" } : { kind: "task", id };
    for (const i of this.inlets) if (x >= i.x && x < i.x + i.w && y < 14) return { kind: "in", key: i.key };
    if (y >= BELT_Y && y < BELT_Y + 12) {
      const i = Math.floor((x - 10) / 18);
      const r = [...this.recent].reverse()[i];
      if (r && x >= 10) return { kind: "env", label: r.name };
    }
    if (x > 60 && x < 118 && y > SORTER_Y && y < LINE_Y - 4) return { kind: "sec" };
    if (y > this.h - 22) return { kind: "out" };
    return null;
  }

  /** The tasks folded into "+N", by state. */
  hiddenCount() {
    return this.hiddenCells.length;
  }

  // ---------------------------------------------------------------------------------------------------------------

  private layout() {
    const list = this.cells.filter((c) => c.state !== "idle").sort((a, b) => RANK[a.state] - RANK[b.state]);
    const cap = PER_ROW * ROWS;
    this.shown = list.length > cap ? list.slice(0, cap - 1) : list;
    this.hiddenCells = list.slice(this.shown.length);
    this.pos.clear();
    const ids = [...this.shown.map((c) => c.id), ...(this.hiddenCells.length ? ["+"] : [])];
    ids.forEach((id, i) => {
      const r = Math.floor(i / PER_ROW);
      const j = i % PER_ROW;
      this.pos.set(id, { x: 4 + j * (CARD_W + 4), y: CARDS_Y + r * ROW, w: CARD_W, h: CARD_H });
    });
    const rows = Math.max(1, Math.ceil(ids.length / PER_ROW));
    const h = CARDS_Y + rows * ROW + 26;
    if (h !== this.h) {
      this.h = h;
      if (this.width) this.scale(this.width);
    }
  }

  private env(label: string, pts: [number, number][], then?: (e: Env) => void, green?: boolean) {
    this.envs.push({ label, pts, i: 0, x: pts[0][0], y: pts[0][1], then, green });
  }

  /** Along the line to above a task's card (or "+N" when it's folded away), then down into it. */
  private deliver(e: Env, id: string) {
    const p = this.pos.get(id) ?? this.pos.get("+");
    const x = p ? p.x + (p.w >> 1) : SPX;
    e.pts = [[e.x, e.y], [e.x, LINE_Y + 6], [x, LINE_Y + 6], [x, (p?.y ?? LINE_Y) + 6]];
    e.i = 0;
    e.then = (e2) => {
      e2.dead = true;
      if (e2.green) this.direct = "";
      const c = this.cells.find((c) => c.id === id);
      if (c) c.flash = 12;
    };
  }

  private step(n: number) {
    this.tick += n;
    if (this.envs.length) this.belt += n;
    if (this.tick % 48 < n) this.readColors();
    // The sorter lets a letter out once it has spun a while and knows where it goes
    for (const [item, h] of this.held) {
      if (!h.decided || this.tick - h.at < 30) continue;
      this.held.delete(item);
      if (h.target) {
        const target = h.target;
        this.env(h.label, [[SPX, SORTER_Y + 44], [SPX, LINE_Y + 6]], (e) => this.deliver(e, target));
      }
    }
    for (const e of this.envs) {
      const [tx, ty] = e.pts[Math.min(e.i + 1, e.pts.length - 1)];
      const dx = tx - e.x;
      const dy = ty - e.y;
      const d = Math.hypot(dx, dy);
      if (d <= 2.5 * n) {
        e.x = tx;
        e.y = ty;
        if (e.i + 1 >= e.pts.length - 1) {
          const f = e.then;
          e.then = undefined;
          if (f) f(e);
          else e.dead = true;
        } else e.i++;
      } else {
        e.x += (dx / d) * 2.5 * n;
        e.y += (dy / d) * 2.5 * n;
      }
    }
    this.envs = this.envs.filter((e) => !e.dead && e.x < W + 8);
    this.draw();
  }

  private readColors() {
    const cs = getComputedStyle(this.canvas);
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
    this.colors = {
      bg: v("--background", "#121311"),
      card: v("--card", "#1d1f1b"),
      edge: v("--border", "#2e312b"),
      fg: v("--foreground", "#e8e6df"),
      muted: v("--muted-foreground", "#8d8a82"),
      ok: v("--ok", "#5fd068"),
      warn: v("--warn", "#f2c94c"),
      brand: v("--brand", "#6aa7ff"),
      bad: v("--bad", "#e5534b"),
    };
  }

  private stateColor(s: CellState) {
    const c = this.colors;
    return s === "you" ? c.warn : s === "run" ? c.ok : s === "wait" ? c.brand : s === "done" ? "#3fb6a8" : c.muted;
  }

  // ---- drawing, in sprite pixels ----

  private px(x: number, y: number, w: number, h: number, c: string) {
    this.g.fillStyle = c;
    this.g.fillRect(Math.round(x), Math.round(y), w, h);
  }
  private spr(k: Sprite, x: number, y: number) {
    this.g.drawImage(img(k), Math.round(x), Math.round(y));
  }
  private digits(s: string, x: number, y: number, c: string, k = 2) {
    for (const ch of s) {
      const b = GLYPH[ch] ?? GLYPH[" "];
      for (let i = 0; i < 15; i++) if (b[i] === "1") this.px(x + (i % 3) * k, y + Math.floor(i / 3) * k, k, k, c);
      x += 4 * k;
    }
  }
  /** Words, cut with … to fit `maxW`; `align` "center" centres them on x. */
  private words(s: string, x: number, y: number, c: string, maxW: number, size = 10, align: CanvasTextAlign = "left", bold = false) {
    const g = this.g;
    g.font = `${bold ? "600 " : ""}${size}px ${FONT}`;
    g.fillStyle = c;
    g.textBaseline = "top";
    g.textAlign = align;
    let t = s;
    while (t.length > 1 && g.measureText(t).width > maxW) t = t.slice(0, -1);
    if (t !== s) t = t.slice(0, -1) + "…";
    g.fillText(t, x, y);
    g.textAlign = "left";
    return g.measureText(t).width;
  }
  private frame(x: number, y: number, w: number, h: number, c: string) {
    this.px(x, y, w, 1, c);
    this.px(x, y + h - 1, w, 1, c);
    this.px(x, y, 1, h, c);
    this.px(x + w - 1, y, 1, h, c);
  }
  private tileH(k: Sprite, x1: number, x2: number, y: number) {
    const i = img(k);
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x1, y, x2 - x1, i.height);
    g.clip();
    for (let x = x1 - i.width + (this.belt % i.width); x < x2; x += i.width) g.drawImage(i, x, y);
    g.restore();
  }
  private tileV(k: Sprite, x: number, y1: number, y2: number) {
    const i = img(k);
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x, y1, i.width, y2 - y1);
    g.clip();
    for (let y = y1 - i.height + (this.belt % i.height); y < y2; y += i.height) g.drawImage(i, x, y);
    g.restore();
  }
  private pipeH(x1: number, x2: number, y: number) {
    const i = img("pipeH");
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x1, y, x2 - x1, i.height);
    g.clip();
    for (let x = x1; x < x2; x += i.width) g.drawImage(i, x, y);
    g.restore();
  }
  private pipeV(x: number, y1: number, y2: number) {
    const i = img("pipeH");
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x, y1, i.height, y2 - y1);
    g.clip();
    g.translate(x + i.height, 0);
    g.rotate(Math.PI / 2);
    for (let y = y1; y < y2; y += i.width) g.drawImage(i, y, 0);
    g.restore();
  }
  private elbow(x: number, y: number, rot: number) {
    const g = this.g;
    g.save();
    g.translate(x + 6, y + 6);
    g.rotate(rot);
    g.drawImage(img("pipeL"), -6, -6);
    g.restore();
  }
  /** A small arrow head pointing down (dir 0) or left (dir 1). */
  private arrow(x: number, y: number, c: string, dir: 0 | 1) {
    if (dir === 0) {
      this.px(x - 2, y, 5, 1, c);
      this.px(x - 1, y + 1, 3, 1, c);
      this.px(x, y + 2, 1, 1, c);
    } else {
      this.px(x, y - 2, 1, 5, c);
      this.px(x - 1, y - 1, 1, 3, c);
      this.px(x - 2, y, 1, 1, c);
    }
  }
  /** A tag on a pill of colour, its words dark on it. */
  private tag(s: string, x: number, y: number, bg: string, fg: string, maxW = 120) {
    const g = this.g;
    g.font = `600 9px ${FONT}`;
    const w = Math.min(maxW, Math.ceil(g.measureText(s).width) + 8);
    this.px(x, y, w, 11, bg);
    this.words(s, x + 4, y + 1, fg, w - 8, 9, "left", true);
    return w;
  }

  private card(c: Scene["cells"][number], p: Pos) {
    const t = this.tick;
    const col = this.colors;
    const build = Math.min(1, (t - c.born) / 16);
    this.px(p.x, p.y, p.w, Math.max(1, Math.round(p.h * build)), col.card);
    if (build < 1) {
      for (let i = 0; i < 4; i++) this.px(p.x + ((t * 7 + i * 29) % p.w), p.y + Math.round(p.h * build), 2, 1, col.warn);
      return;
    }
    const sc = this.stateColor(c.state);
    const edge = c.flash > 0 && c.flash % 4 < 2 ? col.fg : this.selected === c.id ? col.fg : c.state === "you" && (t >> 3) % 2 ? col.warn : col.edge;
    this.frame(p.x, p.y, p.w, p.h, edge);
    // header: the state's light and the id
    this.px(p.x + 4, p.y + 4, 6, 6, sc);
    this.digits("t" + c.id.replace(/^t/, ""), p.x + 14, p.y + 3, col.fg, 2);
    this.px(p.x + p.w - 14, p.y + 6, 10, 2, c.color); // its repository's colour
    // the robot, and what it works on beside it
    const bob = (c.state === "run" && (t >> 3) % 2) || (c.state === "you" && (t >> 2) % 2) ? -1 : 0;
    const i = img(`s_${c.state}`);
    this.spr(`s_${c.state}`, p.x + 3, p.y + 42 - i.height + bob);
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(p.x + 36, p.y + 15, p.w - 40, 26);
    g.clip();
    const title = c.title;
    g.font = `10px ${FONT}`;
    let a = title;
    while (a.length > 1 && g.measureText(a).width > p.w - 40) a = a.slice(0, -1);
    this.words(a, p.x + 36, p.y + 16, col.muted, p.w - 40);
    if (a.length < title.length) this.words(title.slice(a.length), p.x + 36, p.y + 28, col.muted, p.w - 40);
    g.restore();
    // the bar naming the state
    this.px(p.x + 3, p.y + p.h - 13, p.w - 6, 10, sc);
    this.words(word(c.state), p.x + p.w / 2, p.y + p.h - 13, col.bg, p.w - 10, 9, "center", true);
    if (c.flash > 0) c.flash--;
  }

  private draw() {
    const g = this.g;
    const col = this.colors;
    const t = this.tick;
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, W, this.h);

    // the sources, a sign each: its colour and its name
    g.font = `10px ${FONT}`;
    for (const s of this.inlets) {
      this.px(s.x, 1, s.w, 12, col.card);
      this.frame(s.x, 1, s.w, 12, col.edge);
      this.px(s.x + 1, 2, 3, 10, s.color);
      this.words(s.label, s.x + 6, 2, col.fg, s.w - 8);
    }

    // the belt in, the latest letters waiting on it (who sent each: on hover)
    this.tileH("beltH", 2, PIPE_X, BELT_Y);
    [...this.recent].reverse().forEach((r, i) => {
      const ex = 12 + i * 18;
      this.spr("envelope", ex, BELT_Y + 2);
      this.px(ex + 1, BELT_Y + 2, 10, 1, this.inlets.find((x) => x.key === r.source)?.color ?? col.muted);
    });

    // the following pipe, down the right into the line: arrows in it, and what it is on a tag beside it
    this.elbow(PIPE_X - 2, BELT_Y, 0);
    this.pipeV(PIPE_X + 2, BELT_Y + 12, LINE_Y);
    this.elbow(PIPE_X - 2, LINE_Y, Math.PI / 2);
    for (let y = BELT_Y + 16; y < LINE_Y - 6; y += 12) this.arrow(PIPE_X + 6, y + ((this.belt >> 1) % 12), "#1f5a2a", 0);
    const pipeTag = this.direct ? T(`直达 ${this.direct}`, `Direct · ${this.direct}`) : T("直达", "Direct");
    g.font = `600 9px ${FONT}`;
    const tw = Math.ceil(g.measureText(pipeTag).width) + 8;
    this.tag(pipeTag, PIPE_X - 6 - tw, 56, col.ok, col.bg);

    // the secretary at her sorter, shaking while it holds a letter
    const sorting = [...this.held.values()].some((h) => h.at <= t);
    const shake = sorting && t % 2 ? 1 : 0;
    this.spr("sorter", SPX - 28 + shake, SORTER_Y);
    if (sorting && (t >> 2) % 2) {
      this.px(SPX - 19 + shake, SORTER_Y + 1, 5, 4, col.warn);
      this.px(SPX + 14 + shake, SORTER_Y + 1, 5, 4, col.warn);
    }
    this.spr("secretary", 70, SORTER_Y + 4);
    this.words(T("秘书", "Secretary"), 91, SORTER_Y + 46, col.muted, 56, 9, "center");
    if (this.secAsks) this.tag(T(`等你 ${this.secAsks}`, `${this.secAsks} for you`), 62, SORTER_Y - 2, col.warn, col.bg);
    if (this.selected === "sec") this.frame(64, SORTER_Y + 2, 56, 56, col.fg);
    // the sorter's chute down onto the line
    this.px(SPX - 4, SORTER_Y + 47, 8, LINE_Y - SORTER_Y - 47, "#43473f");
    this.px(SPX - 3, SORTER_Y + 47, 6, LINE_Y - SORTER_Y - 47, "#2a2d27");

    // the belt handing letters out, a funnel down into each card of the first row
    this.tileH("beltH", 4, PIPE_X - 2, LINE_Y);
    for (const p of this.pos.values())
      if (p.y === CARDS_Y) {
        const fx = p.x + (p.w >> 1);
        this.px(fx - 5, LINE_Y + 12, 10, 1, "#6b7068");
        this.px(fx - 4, LINE_Y + 13, 8, 2, "#43473f");
        this.px(fx - 2, LINE_Y + 15, 4, CARDS_Y - LINE_Y - 15, "#43473f");
      }

    // the workers' cards
    for (const c of this.shown) {
      const p = this.pos.get(c.id);
      if (p) this.card(c, p);
    }
    const more = this.pos.get("+");
    if (more) {
      this.px(more.x, more.y, more.w, more.h, col.card);
      this.frame(more.x, more.y, more.w, more.h, col.edge);
      this.digits("+" + this.hiddenCells.length, more.x + 8, more.y + 8, col.fg, 2);
      const counts = (["you", "run", "wait", "done"] as CellState[]).map((s) => [s, this.hiddenCells.filter((c) => c.state === s).length] as const).filter(([, n]) => n);
      counts.slice(0, 3).forEach(([s, n], i) => {
        this.px(more.x + 8, more.y + 26 + i * 9, 5, 5, this.stateColor(s));
        this.words(`${word(s)} ${n}`, more.x + 16, more.y + 24 + i * 9, col.muted, more.w - 20, 9);
      });
    }

    // the belt out: drafts in the person's name, waiting for them; dim while there are none
    const oy = this.h - 20;
    const flash = this.outFlash > 0 && this.outFlash % 4 < 2;
    if (this.outFlash > 0) this.outFlash--;
    g.globalAlpha = this.drafts || flash ? 1 : 0.45;
    this.px(2, oy, 58, 18, col.card);
    this.frame(2, oy, 58, 18, flash || this.selected === "out" ? col.fg : col.edge);
    this.px(3, oy + 1, 3, 16, col.bad);
    this.words(T("待发送", "To send"), 33, oy + 4, col.fg, 50, 10, "center", true);
    this.tileH("beltH", 62, W - 2, oy + 3);
    g.globalAlpha = 1;
    for (let i = 0; i < Math.min(this.drafts, 6); i++) {
      const ex = 70 + i * 22;
      this.spr("envelope", ex, oy + 5);
      this.px(ex + 3, oy + 8, 6, 2, col.bad); // the stamp: for the person to look at
    }
    if (this.drafts > 6) this.words(`+${this.drafts - 6}`, 70 + 6 * 22, oy + 5, col.muted, 30, 9);

    // letters in flight
    for (const e of this.envs) {
      this.spr("envelope", e.x - 6, e.y - 4);
      if (e.green) this.px(e.x - 6, e.y - 5, 12, 1, col.ok);
    }
  }
}
