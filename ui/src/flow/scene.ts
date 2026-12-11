import { PALETTE, SPRITES, type Sprite } from "./sprites";

// The sorting room (pages/part/flow.tsx): a pixel-art picture of where outside messages go. They come in on the belt at
// the top; a message no task follows drops into the secretary's sorter and comes out towards the task it was given
// to; one a task follows takes the green pipe past her, straight down the spine. Each task in progress or in review is
// a robot at a desk; what its worker drafts in the person's name rides down to the OUT tray.
//
// 300 sprite pixels wide and at most 240 high (less when the cells take fewer rows), so it never grows with the task count: cells shrink through three sizes, then the
// least pressing fold into "+N". Drawn at a whole number of device pixels per sprite pixel (scale()), since pixel art
// at a fractional scale smears. Calm unless something moves: the belts only run while a letter is on them, and with
// nothing in flight it draws 6 frames a second for the robots' blinking. The pixel art is code (sprites.ts), not images.

export type CellState = "you" | "run" | "wait" | "idle" | "done";
export type Cell = { id: string; title: string; state: CellState; color: string };
export type Hit = { kind: "task"; id: string } | { kind: "in"; key: string } | { kind: "sec" } | { kind: "out" } | { kind: "more" } | { kind: "env"; label: string } | null;

const W = 300;
const H = 240; // at most: the picture ends below the last row of cells (this.h)
const SPX = 150; // the spine's x
const AREA_Y = 96;
const AREA_H = 210 - AREA_Y;
const RANK: Record<CellState, number> = { you: 0, run: 1, wait: 2, done: 3, idle: 4 };
const TIERS = [
  { kind: "full", per: 1, w: 136, h: 46, row: 50 }, // a robot at its desk, the id, the title
  { kind: "compact", per: 2, w: 66, h: 34, row: 37 }, // a robot, the id
  { kind: "mini", per: 5, w: 26, h: 16, row: 18 }, // a robot's head
] as const;
type Tier = (typeof TIERS)[number];
const cap = (t: Tier) => Math.floor(AREA_H / t.row) * t.per * 2;

// 3 × 5 digits for task ids, drawn at 2 sprite pixels a dot
const GLYPH: Record<string, string> = {
  "0": "111101101101111", "1": "010110010010111", "2": "110001010100111", "3": "110001010001110", "4": "101101111001001",
  "5": "111100110001110", "6": "011100111101111", "7": "111001010010010", "8": "111101111101111", "9": "111101111001110",
  t: "010111010010011", "+": "000010111010000", " ": "000000000000000",
};

type Pos = { x: number; y: number; w: number; h: number; left: boolean };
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
  private tier: Tier = TIERS[0];
  private shown: Scene["cells"] = [];
  private hidden = 0;
  private pos = new Map<string, Pos>();
  private envs: Env[] = [];
  private held = new Map<string, Held>(); // letters in the sorter, by log item
  private secAsks = 0;
  private inlets: { key: string; label: string; color: string; x: number; w: number }[] = [];
  private drafts = 0;
  private outFlash = 0;
  private selected: string | null = null;
  private colors: Record<string, string> = {};
  private raf = 0;
  private last = 0;
  private dpr = 1;
  private k = 1; // device pixels per sprite pixel
  private h = H; // the picture's height now: down to the OUT tray under the last row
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
    this.canvas.width = W * this.k;
    this.width = width;
    this.canvas.height = this.h * this.k;
    this.canvas.style.width = `${(W * this.k) / this.dpr}px`;
    this.canvas.style.height = `${(this.h * this.k) / this.dpr}px`;
    this.draw();
  }

  /** The tasks to show; a task not seen before gets its desk built (not on the first call: those were there already). */
  setCells(cells: Cell[]) {
    const old = new Map(this.cells.map((c) => [c.id, c]));
    this.cells = cells.map((c) => ({ ...c, born: old.get(c.id)?.born ?? (this.first ? -99 : this.tick), flash: old.get(c.id)?.flash ?? 0 }));
    this.first = false;
    this.layout();
  }

  /** The sources messages come in from, left to right along the belt's start; each sign as wide as its name. */
  setSources(list: { key: string; label: string; color: string }[]) {
    const g = this.g;
    g.font = "10px -apple-system, system-ui, 'PingFang SC', sans-serif";
    let x = 2;
    this.inlets = [];
    for (const s of list) {
      const w = Math.ceil(g.measureText(s.label).width) + 10;
      if (x + w > 280) break;
      this.inlets.push({ ...s, x, w });
      x += w + 3;
    }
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
    const start: [number, number][] = [[sx, 8], [sx, 21]]; // out of its source's sign onto the belt
    if (direct && target) {
      this.env(label, [...start, [292, 21], [292, 84], [SPX, 84]], (e) => this.deliver(e, target), true);
      return;
    }
    this.held.set(item, { label, target, decided: target !== undefined, at: Infinity });
    this.env(label, [...start, [SPX, 21], [SPX, 36]], (e) => {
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

  /** A task's worker drafted a message in the person's name: down to the OUT tray. */
  reply(task: string) {
    const d = this.door(task);
    if (!d) return;
    this.env("", [...[...d].reverse(), [SPX, this.h - 18]], (e) => {
      e.dead = true;
      this.outFlash = 12;
    });
  }

  /** One went out: it leaves the tray. */
  sent() {
    this.env("", [[SPX + 14, this.h - 14], [W + 10, this.h - 14]], undefined, true);
  }

  /** What is at (x, y) in CSS pixels from the canvas's corner. */
  hit(cx: number, cy: number): Hit {
    const s = this.dpr / this.k;
    const x = cx * s;
    const y = cy * s;
    for (const e of this.envs) if (e.label && Math.abs(e.x - x) < 8 && Math.abs(e.y - y) < 6) return { kind: "env", label: e.label };
    for (const [id, p] of this.pos) if (x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h) return id === "+" ? { kind: "more" } : { kind: "task", id };
    for (const s of this.inlets) if (x >= s.x && x < s.x + s.w && y < 14) return { kind: "in", key: s.key };
    if (x > 60 && x < 116 && y > 34 && y < 80) return { kind: "sec" };
    if (x > SPX - 20 && x < SPX + 34 && y > this.h - 30) return { kind: "out" };
    return null;
  }

  hiddenCount() {
    return this.hidden;
  }

  // ---------------------------------------------------------------------------------------------------------------

  private layout() {
    const list = [...this.cells].sort((a, b) => RANK[a.state] - RANK[b.state]);
    this.tier = TIERS.find((t) => cap(t) >= list.length) ?? TIERS[2];
    const c = cap(this.tier);
    this.shown = list.length > c ? list.slice(0, c - 1) : list;
    this.hidden = list.length - this.shown.length;
    this.pos.clear();
    const t = this.tier;
    // Fewer rows than room for (23 tasks: 3 rows of heads) leave no empty floor: the tray follows the last row
    const rows = Math.max(1, Math.ceil((this.shown.length + (this.hidden ? 1 : 0)) / (t.per * 2)));
    const h = Math.min(H, AREA_Y + rows * t.row + 32);
    if (h !== this.h) {
      this.h = h;
      if (this.width) this.scale(this.width);
    }
    [...this.shown.map((s) => s.id), ...(this.hidden ? ["+"] : [])].forEach((id, i) => {
      const perRow = t.per * 2;
      const r = Math.floor(i / perRow);
      const k = i % perRow;
      const left = k < t.per;
      const j = left ? t.per - 1 - (k % t.per) : k - t.per;
      this.pos.set(id, { x: left ? SPX - 8 - (j + 1) * (t.w + 1) : SPX + 9 + j * (t.w + 1), y: AREA_Y + r * t.row, w: t.w, h: t.h, left });
    });
  }

  private env(label: string, pts: [number, number][], then?: (e: Env) => void, green?: boolean) {
    this.envs.push({ label, pts, i: 0, x: pts[0][0], y: pts[0][1], then, green });
  }

  /** The path from the spine into a task's cell (into "+N" when it's folded away). */
  private door(id: string): [number, number][] | null {
    const p = this.pos.get(id) ?? this.pos.get("+");
    if (!p) return null;
    if (this.tier.kind === "full") {
      const y = p.y + p.h - 8;
      return [[SPX, y], [p.left ? p.x + p.w - 4 : p.x + 4, y]];
    }
    const cx = p.x + (p.w >> 1);
    return [[SPX, p.y - 2], [cx, p.y - 2], [cx, p.y + 8]];
  }

  private deliver(e: Env, id: string) {
    const d = this.door(id);
    e.pts = [[e.x, e.y], ...(d ?? [[SPX, this.h - 28] as [number, number]])];
    e.i = 0;
    e.then = (e2) => {
      e2.dead = true;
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
        this.env(h.label, [[SPX, 76], [SPX, 86]], (e) => this.deliver(e, target));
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
    return s === "you" ? c.warn : s === "run" || s === "done" ? c.ok : s === "wait" ? c.brand : c.muted;
  }

  // ---- drawing, in sprite pixels ----

  private px(x: number, y: number, w: number, h: number, c: string) {
    this.g.fillStyle = c;
    this.g.fillRect(Math.round(x), Math.round(y), w, h);
  }
  private spr(k: Sprite, x: number, y: number) {
    const i = img(k);
    this.g.drawImage(i, Math.round(x), Math.round(y));
  }
  private text(s: string, x: number, y: number, c: string, k = 2) {
    for (const ch of s) {
      const b = GLYPH[ch] ?? GLYPH[" "];
      for (let i = 0; i < 15; i++) if (b[i] === "1") this.px(x + (i % 3) * k, y + Math.floor(i / 3) * k, k, k, c);
      x += 4 * k;
    }
  }
  private label(s: string, x: number, y: number, c: string, maxW: number) {
    const g = this.g;
    g.font = "11px -apple-system, system-ui, 'PingFang SC', sans-serif";
    g.fillStyle = c;
    g.textBaseline = "top";
    let t = s;
    while (t.length > 1 && g.measureText(t).width > maxW) t = t.slice(0, -1);
    if (t !== s) t = t.slice(0, -1) + "…";
    g.fillText(t, x, y);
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
  private pipe(x1: number, x2: number, y: number) {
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
    const i = img("pipeL");
    const g = this.g;
    g.save();
    g.translate(x + 6, y + 6);
    g.rotate(rot);
    g.drawImage(i, -6, -6);
    g.restore();
  }
  private rail(x1: number, x2: number, y: number) {
    const lo = Math.min(x1, x2);
    const hi = Math.max(x1, x2);
    this.px(lo, y, hi - lo, 2, this.colors.edge);
    for (let x = lo; x < hi; x++) if ((((x - this.belt) % 5) + 5) % 5 === 0) this.px(x, y, 1, 1, this.colors.muted);
  }

  private cell(c: Scene["cells"][number], p: Pos) {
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
    const bob = (c.state === "run" && (t >> 3) % 2) || (c.state === "you" && (t >> 2) % 2) ? -1 : 0;
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(p.x + 1, p.y + 1, p.w - 2, p.h - 2);
    g.clip();
    const num = c.id.replace(/^t/, "");
    if (this.tier.kind === "full") {
      const i = img(`w_${c.state}`);
      this.spr(`w_${c.state}`, p.x + 3, p.y + p.h - 2 - i.height + bob);
      this.text("t" + num, p.x + 54, p.y + 6, col.fg);
      this.px(p.x + 54, p.y + 20, 22, 2, c.color);
      this.label(c.title, p.x + 54, p.y + 25, col.muted, p.w - 58);
      const ix = p.x + 54 + (num.length + 1) * 8 + 4;
      this.px(ix, p.y + 9, 5, 5, sc);
    } else if (this.tier.kind === "compact") {
      const i = img(`s_${c.state}`);
      this.spr(`s_${c.state}`, p.x + 2, p.y + p.h - 2 - i.height + bob);
      this.text(num.slice(-3), p.x + 35, p.y + 6, col.fg);
      this.px(p.x + 35, p.y + 19, 22, 2, c.color);
      this.px(p.x + 35, p.y + 24, 5, 5, sc);
    } else {
      this.spr(`h_${c.state}`, p.x + 3, p.y + 3 + bob);
      this.px(p.x + 19, p.y + 5, 4, 4, sc);
      this.px(p.x + 3, p.y + 13, 14, 1, c.color);
    }
    g.restore();
    if (c.flash > 0) c.flash--;
  }

  private draw() {
    const g = this.g;
    const col = this.colors;
    const t = this.tick;
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, W, this.h);
    // Where messages come in: a sign per source the person actually has (setSources), its colour and its name in
    // words. Tiny icons for Slack / Meegle / mail couldn't be told apart, and one mailbox for all hid where things come
    // from (the person, 2026-12-11: 所有实际的入口)
    g.font = "10px -apple-system, system-ui, 'PingFang SC', sans-serif";
    g.textBaseline = "middle";
    for (const s of this.inlets) {
      this.px(s.x, 1, s.w, 12, col.card);
      this.frame(s.x, 1, s.w, 12, col.edge);
      this.px(s.x + 1, 2, 3, 10, s.color);
      g.fillStyle = col.fg;
      g.fillText(s.label, s.x + 6, 7.5);
    }
    // the belt in, and the following pipe round the secretary
    this.tileH("beltH", 0, 286, 15);
    this.elbow(284, 16, 0);
    this.pipeV(286, 28, 80);
    this.elbow(284, 78, Math.PI / 2);
    this.pipe(156, 284, 80);
    this.tileV("beltV", SPX - 6, 76, this.h - 28);
    // the sorter, shaking while it holds a letter, and the secretary
    const sorting = [...this.held.values()].some((h) => h.at <= t);
    const shake = sorting && t % 2 ? 1 : 0;
    this.spr("sorter", SPX - 28 + shake, 28);
    if (sorting && (t >> 2) % 2) {
      this.px(SPX - 19 + shake, 29, 5, 4, col.warn);
      this.px(SPX + 14 + shake, 29, 5, 4, col.warn);
    }
    this.spr("secretary", 72, 36);
    if (this.secAsks) {
      this.px(62, 37, 12, 14, (t >> 3) % 2 ? col.warn : col.edge);
      this.text(String(Math.min(9, this.secAsks)), 65, 39, col.bg);
    }
    if (this.selected === "sec") this.frame(60, 34, 56, 45, col.fg);
    // rails to the cells, then the cells
    const ps = [...this.pos.values()];
    if (this.tier.kind === "full") for (const p of ps) this.rail(p.left ? p.x + p.w : SPX + 6, p.left ? SPX - 6 : p.x, p.y + p.h - 8);
    else
      for (const y of new Set(ps.map((p) => p.y))) {
        const row = ps.filter((p) => p.y === y);
        if (row.some((p) => p.left)) this.rail(Math.min(...row.map((p) => p.x)), SPX - 6, y - 2);
        if (row.some((p) => !p.left)) this.rail(SPX + 6, Math.max(...row.map((p) => p.x + p.w)), y - 2);
      }
    for (const c of this.shown) {
      const p = this.pos.get(c.id);
      if (p) this.cell(c, p);
    }
    const more = this.pos.get("+");
    if (more) {
      this.px(more.x, more.y, more.w, more.h, col.card);
      this.frame(more.x, more.y, more.w, more.h, col.edge);
      const s = "+" + this.hidden;
      const k = this.tier.kind === "mini" ? 1 : 2;
      this.text(s, more.x + ((more.w - s.length * 4 * k) >> 1), more.y + ((more.h - 5 * k) >> 1), col.muted, k);
    }
    // the OUT tray
    this.spr("outbox", SPX - 17, this.h - 26);
    if (this.outFlash > 0) {
      if (this.outFlash % 4 < 2) this.frame(SPX - 19, this.h - 28, 38, 28, col.fg);
      this.outFlash--;
    } else if (this.selected === "out") this.frame(SPX - 19, this.h - 28, 38, 28, col.fg);
    if (this.drafts) {
      this.px(SPX + 20, this.h - 21, 12, 14, col.bad);
      this.text(String(Math.min(9, this.drafts)), SPX + 23, this.h - 19, "#fff");
    }
    for (const e of this.envs) {
      this.spr("envelope", e.x - 6, e.y - 4);
      if (e.green) this.px(e.x - 6, e.y - 5, 12, 1, col.ok);
    }
  }
}
