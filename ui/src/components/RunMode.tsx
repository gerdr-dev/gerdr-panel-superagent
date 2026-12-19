import { FastForward, Inbox, PauseCircle, RotateCcw } from "lucide-react";
import { L } from "../lib/i18n";
import type { Task } from "../lib/tasks";
import type { RowMenuItem } from "./RowMenu";

// A task's two switches, each its own thing (the person, 2026-12-19: 「把两个状态都分开吧。一个是放手，一个是消息接收」;
// under one 模式 row, 暂停 / 恢复 said nothing of what stopped):
// - Let it go (Task.letgo; the person, 2026-12-19: no Chinese name, 「中文也不要叫放手了」): its worker goes on without the person looking first (local/_letgo.ts taskOpens).
// - 消息接收 (Task.paused): paused, nothing from outside wakes it until resumed; held, then given at once (local/_wake.ts).
// Independent, both may be on. Changed with tasks.edit (local/tasks.ts edit, which tells the worker). Each has its own
// menu row, its own mark on the row (only when on) and its own tag in the title bar. A moving let-go mark was tried and
// dropped (the person found it worse than a still one).

export type Mode = "letgo" | "paused";

const TEXT: Record<Mode, () => { label: string; hint: string }> = {
  letgo: () => ({ label: "Let it go", hint: L("Let it go：worker 自己拍板、直接回消息，不等你过目", "Let it go: its worker decides and replies itself, without waiting for you to look") }),
  paused: () => ({
    label: L("暂停接收", "Not receiving"),
    hint: L(
      "暂停接收消息：外面来的消息（Slack、MR 里有人接着说）和它自己到点的等待都先攒着，恢复接收后一次给它；你在对话里说的、在卡片上答的照常到",
      "Message receiving paused: messages from outside (someone going on in Slack, an MR) and its own waits coming due are held, and given to it at once when resumed; what you say in its chat or answer on its cards still reaches it",
    ),
  }),
};

/** Its switches that are on, let go first. */
export const modesOf = (t: Pick<Task, "letgo" | "paused">): Mode[] => [...(t.letgo ? ["letgo" as const] : []), ...(t.paused ? ["paused" as const] : [])];

export const modeText = (m: Mode) => TEXT[m]();

export function ModeIcon({ mode, className }: { mode: Mode; className?: string }) {
  return mode === "letgo" ? <FastForward className={className} /> : <PauseCircle className={className} />;
}

/** The marks on a task's row in the list: one per switch on, nothing when none is. */
export function ModeBadge({ t }: { t: Pick<Task, "letgo" | "paused"> }) {
  return (
    <>
      {modesOf(t).map((m) => (
        <span key={m} title={modeText(m).hint} className={`flex shrink-0 items-center gap-0.5 text-[10.5px] ${m === "letgo" ? "text-brand" : "text-warn"}`}>
          <ModeIcon mode={m} className="size-3" />
          {modeText(m).label}
        </span>
      ))}
    </>
  );
}

/** The menu row that flips one switch, worded by what it does now. */
export function modeItem(t: Pick<Task, "letgo" | "paused">, m: Mode, flip: (m: Mode, on: boolean) => void): RowMenuItem {
  const on = !!t[m];
  const label =
    m === "letgo"
      ? on
        ? L("关掉 Let it go（重新让我过目）", "Turn Let it go off (I look again)")
        : L("Let it go（不用我过目）", "Let it go (no need for me to look)")
      : on
        ? L("恢复接收消息", "Resume receiving messages")
        : L("暂停接收消息", "Pause receiving messages");
  return { id: `mode-${m}`, label, icon: m === "paused" && on ? <Inbox /> : m === "letgo" && on ? <RotateCcw /> : <ModeIcon mode={m} />, onSelect: () => flip(m, !on) };
}

/** Both switches' rows, for a task's menus. */
export const modeItems = (t: Pick<Task, "letgo" | "paused">, flip: (m: Mode, on: boolean) => void) => (["letgo", "paused"] as Mode[]).map((m) => modeItem(t, m, flip));
