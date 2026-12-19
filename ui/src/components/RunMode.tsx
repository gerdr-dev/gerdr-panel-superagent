import { Check, Circle, FastForward, Pause } from "lucide-react";
import { useEffect, useRef } from "react";
import { L } from "../lib/i18n";
import type { Task } from "../lib/tasks";
import type { RowMenuItem } from "./RowMenu";

// A task's mode, switched and shown in one way (the person, 2026-12-19: 「他们应该是有一个统一的切换方式，有一个统一的
// 显示方式」): normal, let go (its worker goes on without the person looking first: local/_letgo.ts taskOpens) or paused
// (nothing from outside wakes it until resumed: local/_wake.ts). One at a time; stored as Task.letgo / Task.paused,
// changed with tasks.edit (local/tasks.ts edit, which tells the worker).

export type RunMode = "" | "letgo" | "paused";

export const runMode = (t: Pick<Task, "letgo" | "paused">): RunMode => (t.paused ? "paused" : t.letgo ? "letgo" : "");

const TEXT = {
  "": () => ({ label: L("正常", "Normal"), hint: L("要拍板、以你的名义回消息时先问你", "Asks you before deciding or replying as you") }),
  letgo: () => ({ label: L("放手", "Let go"), hint: L("放手去做：worker 自己拍板、直接回消息，不等你过目", "Let go: its worker decides and replies itself, without waiting for you to look") }),
  paused: () => ({ label: L("暂停", "Paused"), hint: L("暂停：外面来的消息、到点的等待都先攒着，恢复后一起给它", "Paused: messages from outside and waits coming due are held, and given to it once resumed") }),
};

export const modeText = (m: RunMode) => TEXT[m]();

/**
 * The let-go mark moves (the person: 「放手状态……应该有一个动态效果」): the arrows drift forward, as something running on
 * its own. With the Web Animations API, not a CSS keyframe: the row is drawn in Code's list, outside the panel's area
 * that its index.css is scoped to. Still for whoever asked the system for less motion.
 */
function Moving({ className }: { className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const a = el.animate(
      [
        { transform: "translateX(-1.5px)", opacity: 0.45 },
        { transform: "translateX(1.5px)", opacity: 1, offset: 0.6 },
        { transform: "translateX(-1.5px)", opacity: 0.45 },
      ],
      { duration: 1100, iterations: Infinity, easing: "ease-in-out" },
    );
    return () => a.cancel();
  }, []);
  return <FastForward ref={ref} className={className} />;
}

/** The mode's icon: moving for let go, still for paused. */
export function ModeIcon({ mode, className }: { mode: RunMode; className?: string }) {
  if (mode === "letgo") return <Moving className={className} />;
  if (mode === "paused") return <Pause className={className} />;
  return <Circle className={className} />;
}

/** The mark on a task's row in the list: nothing when normal. */
export function ModeBadge({ t }: { t: Pick<Task, "letgo" | "paused"> }) {
  const m = runMode(t);
  if (!m) return null;
  return (
    <span title={modeText(m).hint} className={`flex shrink-0 items-center gap-0.5 text-[10.5px] ${m === "letgo" ? "text-brand" : "text-muted-foreground"}`}>
      <ModeIcon mode={m} className="size-3" />
      {modeText(m).label}
    </span>
  );
}

/** The three modes as menu rows, the current one ticked. */
export function modeChoices(t: Task, set: (m: RunMode) => void): RowMenuItem[] {
  const now = runMode(t);
  return (["", "letgo", "paused"] as RunMode[]).map((m) => ({
    id: `mode-${m || "normal"}`,
    label: m === "" && now === "paused" ? L("恢复（正常）", "Resume (normal)") : modeText(m).label,
    icon: m === now ? <Check /> : <ModeIcon mode={m} />,
    disabled: m === now,
    onSelect: () => set(m),
  }));
}

/** The task menu's one row for it: 模式: 正常 ▸ (unfolds the three). */
export function modeMenu(t: Task, set: (m: RunMode) => void): RowMenuItem {
  const now = runMode(t);
  return { id: "mode", label: L("模式：{m}", "Mode: {m}", { m: modeText(now).label }), icon: <ModeIcon mode={now} />, children: modeChoices(t, set) };
}

/** What tasks.edit gets for a mode. */
export const modePatch = (m: RunMode) => (m === "letgo" ? { letgo: true } : m === "paused" ? { paused: true } : { letgo: false, paused: false });
