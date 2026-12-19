import { Check, Circle, FastForward, Pause } from "lucide-react";
import { L } from "../lib/i18n";
import type { Task } from "../lib/tasks";
import type { RowMenuItem } from "./RowMenu";

// A task's two switches, switched and shown in one way (the person, 2026-12-19: 「他们应该是有一个统一的切换方式，有一个
// 统一的显示方式」): let go (its worker goes on without the person looking first: local/_letgo.ts taskOpens) and paused
// (nothing from outside wakes it until resumed: local/_wake.ts). Independent, both may be on: paused is what comes in,
// let go what goes out (the person: 「它不是互斥的……是能够同时生效的」). Stored as Task.letgo / Task.paused, changed with
// tasks.edit (local/tasks.ts edit, which tells the worker). The let-go mark moved once; the person found it worse than
// a still one.

export type Mode = "letgo" | "paused";

const TEXT: Record<Mode, () => { label: string; hint: string }> = {
  letgo: () => ({ label: L("放手", "Let go"), hint: L("放手去做：worker 自己拍板、直接回消息，不等你过目", "Let go: its worker decides and replies itself, without waiting for you to look") }),
  paused: () => ({ label: L("暂停", "Paused"), hint: L("暂停：外面来的消息、到点的等待都先攒着，恢复后一起给它", "Paused: messages from outside and waits coming due are held, and given to it once resumed") }),
};

/** Its switches that are on, let go first. */
export const modesOf = (t: Pick<Task, "letgo" | "paused">): Mode[] => [...(t.letgo ? ["letgo" as const] : []), ...(t.paused ? ["paused" as const] : [])];

export const modeText = (m: Mode) => TEXT[m]();

/** "放手 · 暂停", "放手", or "正常" when none is on. */
export const modesLabel = (t: Pick<Task, "letgo" | "paused">) => modesOf(t).map((m) => modeText(m).label).join(" · ") || L("正常", "Normal");

export function ModeIcon({ mode, className }: { mode?: Mode; className?: string }) {
  if (mode === "letgo") return <FastForward className={className} />;
  if (mode === "paused") return <Pause className={className} />;
  return <Circle className={className} />;
}

/** The marks on a task's row in the list: one per switch on, nothing when none is. */
export function ModeBadge({ t }: { t: Pick<Task, "letgo" | "paused"> }) {
  return (
    <>
      {modesOf(t).map((m) => (
        <span key={m} title={modeText(m).hint} className={`flex shrink-0 items-center gap-0.5 text-[10.5px] ${m === "letgo" ? "text-brand" : "text-muted-foreground"}`}>
          <ModeIcon mode={m} className="size-3" />
          {modeText(m).label}
        </span>
      ))}
    </>
  );
}

/** Each switch as a menu row, ticked when on; a pick flips it. */
export function modeChoices(t: Task, flip: (m: Mode, on: boolean) => void): RowMenuItem[] {
  return (["letgo", "paused"] as Mode[]).map((m) => {
    const on = !!t[m];
    return {
      id: `mode-${m}`,
      label: on ? (m === "paused" ? L("恢复（取消暂停）", "Resume") : L("收回放手", "Take let-go off")) : m === "paused" ? L("暂停", "Pause") : L("放手去做（不用我过目）", "Let it go (no need for me to look)"),
      icon: on ? <Check /> : <ModeIcon mode={m} />,
      onSelect: () => flip(m, !on),
    };
  });
}

/** The task menu's one row for them: 模式：放手 · 暂停 ▸ (unfolds the switches). */
export function modeMenu(t: Task, flip: (m: Mode, on: boolean) => void): RowMenuItem {
  const on = modesOf(t);
  return { id: "mode", label: L("模式：{m}", "Mode: {m}", { m: modesLabel(t) }), icon: <ModeIcon mode={on[0]} />, children: modeChoices(t, flip) };
}
