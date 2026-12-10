import { L } from "./i18n";
// A colour per repository (设置 → 仓库): the person tells their projects apart at a glance in the list (the
// repository's name on a task's row) and on the new-conversation page's folder buttons. Stored as the colour itself
// (#rrggbb), a preset or one they picked: mid tones, readable as text on the dark theme and the light one.
export const PRESETS: { name: string; hex: string }[] = [
  { name: L("红", "Red"), hex: "#e5484d" },
  { name: L("橙", "Orange"), hex: "#f76b15" },
  { name: L("黄", "Yellow"), hex: "#d4a017" },
  { name: L("绿", "Green"), hex: "#30a46c" },
  { name: L("青", "Teal"), hex: "#12a594" },
  { name: L("蓝", "Blue"), hex: "#0090ff" },
  { name: L("靛", "Indigo"), hex: "#6e56cf" },
  { name: L("紫", "Purple"), hex: "#ab4aba" },
  { name: L("粉", "Pink"), hex: "#e93d82" },
  { name: L("灰", "Gray"), hex: "#8b8d98" },
];

export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

const trim = (p: string) => p.replace(/\/+$/, "");

/** The colour of the repository `path` is in (itself or a folder under it, a worktree beside it), if it has one. */
export function colorOf(repos: { path: string; color?: string }[], path?: string): string | undefined {
  if (!path) return undefined;
  const p = trim(path);
  let best: { path: string; color?: string } | undefined;
  for (const r of repos) {
    const rp = trim(r.path);
    // A worktree the panel made before 2026-12-04 is <repo>.worktrees/<task>: still that repository (a worker's own,
    // .claude/worktrees/…, is inside it)
    if ((p === rp || p.startsWith(rp + "/") || p.startsWith(rp + ".worktrees/")) && (!best || rp.length > trim(best.path).length)) best = r;
  }
  return best?.color;
}
