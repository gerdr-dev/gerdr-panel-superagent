// The sorting room's pixel art, as code (the person, 2026-12-11: the pixels are drawn by code, not images): each
// sprite is rows of letters, each letter a colour from the palette it is drawn with, "." for nothing. A robot's
// letters are resolved per task (its repository's colour, its state's eyes), so one drawing serves every worker.
// sprite() turns rows + palette into a data URL once and caches it; the graph shows them with pixelated scaling.

export type Pal = Record<string, string>;

// A worker: a little robot facing us, antenna up, a dark visor with its eyes. c / C / d are its body colour, light
// and shade (the task's repository colour), e its eyes and a its antenna light (its state).
const ROBOT = [
  "......a......",
  "......g......",
  "..ooooooooo..",
  ".oCCCCCCCCCo.",
  ".oCwvvvvvvco.",
  "gocvEEvEEvcog",
  "gocvEEvEEvcog",
  ".ocvvvvvvvco.",
  ".odcccccccdo.",
  "..ooooooooo..",
  "...oCCCCCo...",
  "..doccgccod..",
  "...odddddo...",
  "....oo.oo....",
];

// Eyes per state, replacing the EE blocks: open (working), wide and bright (needs you), half shut (waiting on
// someone else; idle, in gray), happy arcs (done, to review)
const EYES: Record<string, string[]> = {
  run: ["vEEvEEv", "vEEvEEv"],
  you: ["vEEvEEv", "vEEvEEv"],
  wait: ["vvvvvvv", "vEEvEEv"],
  idle: ["vvvvvvv", "vEEvEEv"],
  done: ["vEvvvEv", "EvEvEvE"],
};

export function robotRows(state: string): string[] {
  const e = EYES[state] ?? EYES.run;
  return ROBOT.map((r, y) => (y === 5 || y === 6 ? r.slice(0, 3) + e[y - 5] + r.slice(10) : r));
}

// The secretary: a girl with a side bun and a red bow, white collar, navy vest and a red tie (as in the concept the
// person picked), head and shoulders.
export const SECRETARY = [
  "RR.RR...........",
  "RRrRR..kkkkk....",
  ".RkR.kkHHHHHkk..",
  "..kkHHHHHHHHHHk.",
  ".kHHHjjjHHHHHHHk",
  ".kHHHHHHHHHHjHHk",
  ".kHHHHHHHHHHHHHk",
  ".kHHSSHSSSSHSSHk",
  ".kHSSSSSSSSSSSHk",
  ".kHSSESSSSSESSHk",
  ".kHSSESSSSSESSHk",
  ".kHSpSSSSSSSpSHk",
  "..kHSSSSmSSSSHk.",
  "..kHkSSSSSSSkHk.",
  "...kkWWNTNWWkk..",
  "..kNNWNNTNNWNNk.",
  ".kNNNNNNTNNNNNNk",
];

export const SECRETARY_PAL: Pal = {
  k: "#2a1712",
  H: "#8a4a2a",
  j: "#b7743f",
  r: "#a82c38",
  R: "#ef5361",
  S: "#ffd9bb",
  E: "#2a1712",
  p: "#ff9e9e",
  m: "#c4505a",
  W: "#f1f1f1",
  N: "#30427a",
  T: "#ef5361",
};

// Overlays beside a robot's head: what its state is waiting for
export const BANG = ["oo", "Yo", "Yo", "Yo", "oo", "Yo"]; // needs you
export const DOTS = ["B.B.B"]; // waiting on someone
export const CHECK = ["....T", "...T.", "T.T..", ".T..."]; // done

const cache = new Map<string, string>();

/** A sprite as a data URL, drawn once per rows + palette. */
export function sprite(rows: string[], pal: Pal): string {
  const key = rows.join("/") + JSON.stringify(pal);
  let url = cache.get(key);
  if (url) return url;
  const c = document.createElement("canvas");
  c.width = rows[0].length;
  c.height = rows.length;
  const g = c.getContext("2d")!;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const col = pal[row[x]];
      if (!col) continue;
      g.fillStyle = col;
      g.fillRect(x, y, 1, 1);
    }
  });
  url = c.toDataURL();
  cache.set(key, url);
  return url;
}

/** A colour mixed towards another: t = 0 is a, 1 is b. Hex in, hex out. */
export function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

export const EYE: Record<string, string> = { run: "#7ee787", you: "#ffd33d", wait: "#79b8ff", idle: "#8b93a6", done: "#56d4c0" };

/** A worker's palette: its repository's colour for the body, its state's colour for the eyes and antenna. */
export function robotPal(color: string, state: string): Pal {
  const e = EYE[state] ?? EYE.run;
  return { o: mix(color, "#000000", 0.62), g: "#9aa3b2", w: "#3a4256", c: color, C: mix(color, "#ffffff", 0.35), d: mix(color, "#000000", 0.3), v: "#1b1f29", E: e, a: e, h: mix(e, "#ffffff", 0.3) };
}
