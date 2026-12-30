import { Check, FastForward, Inbox, PauseCircle } from "lucide-react";
import { L } from "../lib/i18n";
import { followedPolicy } from "../lib/letgoNow";
import type { Task } from "../lib/tasks";
import type { RowMenuItem } from "./RowMenu";

// A task's two settings, each its own thing (the person, 2026-12-19: 「把两个状态都分开吧。一个是放手，一个是消息接收」;
// under one 模式 row, 暂停 / 恢复 said nothing of what stopped):
// - Let it go (Task.letgo; the person, 2026-12-19: no Chinese name, 「中文也不要叫放手了」), three choices in a
//   submenu: follow the policies (unset), let this task go (true), ask everything for it (false). As an on / off switch
//   it hid the third state, couldn't be put back to following, and never said which policy it followed (the person,
//   2026-12-22: 「到底启用的是什么策略？」). local/_letgo.ts taskOpens has what each does.
// - 消息接收 (Task.paused): paused, nothing from outside wakes it until resumed; held, then given at once (local/_wake.ts).
// A group of the person's own may be let go too (local/groups.ts letgo): its title carries the mark (GroupLetGo), its rows
// don't, and a task in it with nothing set follows it. In the title bar, away from the group's title, the task's tag shows.
// Independent. Changed with tasks.edit (local/tasks.ts edit, which tells the worker). The mark on the row and the tag in
// the title bar show only what was set on the task: let go by itself, not by a policy (the person, 2026-12-22: 「▷▷ 只在
// “本任务放行” 时显示」). A moving let-go mark was tried and dropped (the person found it worse than a still one).

export type Mode = "letgo" | "paused";

const TEXT: Record<Mode, () => { label: string; hint: string }> = {
  letgo: () => ({ label: "Let it go", hint: L("本任务放行：worker 自己拍板、直接发消息，不等你过目", "This task is let go: its worker decides and sends messages itself, without waiting for you to look") }),
  paused: () => ({
    label: L("暂停接收", "Not receiving"),
    hint: L(
      "暂停接收消息：外面来的消息（Slack、MR 里有人接着说）和它自己到点的等待都先攒着，恢复接收后一次给它；你在对话里说的、在卡片上答的照常到",
      "Message receiving paused: messages from outside (someone going on in Slack, an MR) and its own waits coming due are held, and given to it at once when resumed; what you say in its chat or answer on its cards still reaches it",
    ),
  }),
};

type Marked = Pick<Task, "letgo" | "paused" | "repo">;

/** What was set on the task, let go first. */
export const modesOf = (t: Marked): Mode[] => [...(t.letgo === true ? ["letgo" as const] : []), ...(t.paused ? ["paused" as const] : [])];

export const modeText = (m: Mode) => TEXT[m]();

export function ModeIcon({ mode, className }: { mode: Mode; className?: string }) {
  return mode === "letgo" ? <FastForward className={className} /> : <PauseCircle className={className} />;
}

/**
 * The marks on a task's row in the list: one per setting on, nothing when none is. The icon alone, its name and words on
 * hover (the person, 2026-12-21: the words left the status line a few characters; the title bar did the same on 12-19).
 */
export function ModeBadge({ t }: { t: Marked }) {
  return (
    <>
      {modesOf(t).map((m) => (
        <span key={m} title={`${modeText(m).label}\n${modeText(m).hint}`} aria-label={modeText(m).label} className="flex shrink-0 items-center">
          {/* Colour and size on the icon itself, size important: ⌘K's items force every svg in them to 20px and muted
              ([&_[cmdk-item]_svg]:h-5, [&_svg:not([class*='text-'])]), which drew this mark big and grey there */}
          <ModeIcon mode={m} className={`size-3! ${m === "letgo" ? "text-brand" : "text-warn"}`} />
        </span>
      ))}
    </>
  );
}

export const groupLetGoText = () => L("分组里的任务都放行：worker 自己拍板、直接发消息，不等你过目。任务自己单独设过的除外", "Tasks in this group are let go: their workers decide and send messages without waiting for you. One with its own setting keeps it");

/** The mark on the title of a group that is let go. */
export function GroupLetGo() {
  return (
    <span title={`Let it go\n${groupLetGoText()}`} aria-label="Let it go" className="flex shrink-0 items-center">
      <FastForward className="size-3 text-brand" />
    </span>
  );
}

/** A change to a task: paused on / off; letgo true / false, or null to follow the policies again. */
type Flip = (m: Mode, value: boolean | null) => void;

/** Let it go's three choices, the current one ticked. `group`: the let-go group it is in, which comes before the policies. */
export function letgoChoices(t: Marked, flip: Flip, group?: string): RowMenuItem[] {
  const now = t.letgo ?? null;
  const policy = followedPolicy(t.repo);
  const choices: [boolean | null, string, string][] = [
    [null, "follow", group !== undefined ? L("跟随分组「{g}」（放行）", "Follow its group \"{g}\" (let go)", { g: group }) : policy ? L("跟随策略（现在是「{p}」）", "Follow the policy (now \"{p}\")", { p: policy }) : L("跟随策略", "Follow the policy")],
    [true, "go", L("本任务放行：拍板、发消息不问我", "Let this task go: decisions and messages don't wait")],
    [false, "ask", L("本任务都问我", "Ask me everything for this task")],
  ];
  return choices.map(([value, id, label]) => ({
    id: `letgo-${id}`,
    label,
    icon: value === now ? <Check /> : <span className="size-4 shrink-0" />,
    onSelect: () => void (value !== now && flip("letgo", value)),
  }));
}

/** The menu row of one setting: Let it go unfolds its choices, paused flips. */
export function modeItem(t: Marked, m: Mode, flip: Flip, group?: string): RowMenuItem {
  if (m === "letgo") return { id: "mode-letgo", label: "Let it go", icon: <ModeIcon mode={m} />, children: letgoChoices(t, flip, group) };
  const label = t.paused ? L("恢复接收消息", "Resume receiving messages") : L("暂停接收消息", "Pause receiving messages");
  return { id: "mode-paused", label, icon: t.paused ? <Inbox /> : <ModeIcon mode={m} />, onSelect: () => flip(m, !t.paused) };
}

/** Both settings' rows, for a task's menus. */
export const modeItems = (t: Marked, flip: Flip, group?: string) => (["letgo", "paused"] as Mode[]).map((m) => modeItem(t, m, flip, group));
