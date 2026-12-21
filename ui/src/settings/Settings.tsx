import { Bot, Code, FolderGit2, Inbox, ListTodo, MessagesSquare, Palette, X, type LucideIcon } from "lucide-react";
import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { AgentPick, ChoicePick, input, PathPick, useAgents, type AgentChoice } from "../components/pickers";
import { Select } from "../components/ui/select";
import { InfoTip } from "../components/InfoTip";
import { run } from "../lib/gerdr";
import { normalize, type Repo, type Settings, type Who } from "../lib/settings";
import { PRESETS } from "../lib/repoColor";
import { cn } from "../lib/utils";
import { SaveBar } from "../components/SaveBar";
import { useUnsaved } from "../components/unsaved";
import { L } from "../lib/i18n";

// 设置: the values the code acts on (lib/settings.ts says why they're settings and not prose in the skill). Each field
// carries its why as its description, which is what the sentence around a {{variable}} used to do. Stored as this
// person's (user/settings.json), only what differs from the defaults (local/settings.ts).
//
// Drawn like Gerdr's own Settings (ui/src/components/SettingsDialog.tsx there: Section and Row): a title over a rule,
// then rows of label + description on the left and the control on the right. No cards: each group used to be a
// bordered box of its own, which on a phone left a screen of boxes inside the settings sheet (the person, 2026-12-05).
// Each group's title carries an icon, so the groups are told apart at a glance on a phone (same day).

export default function SettingsPage({ onFlow }: { onFlow: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState("");
  const [etag, setEtag] = useState<string | undefined>();
  const [broken, setBroken] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const dirty = !!s && JSON.stringify(s) !== saved;

  const load = () =>
    run<{ settings: Settings; etag?: string; broken: boolean }>("settings.get").then(
      (r) => (setS(r.settings), setSaved(JSON.stringify(r.settings)), setEtag(r.etag), setBroken(r.broken), setErr("")),
      (e) => setErr(String(e.message || e)),
    );
  useEffect(() => {
    void load();
  }, []);

  async function save(): Promise<boolean> {
    if (!s) return false;
    setBusy(true);
    setErr("");
    try {
      const r = await run<{ etag: string }>("settings.save", { settings: s, etag });
      const n = normalize(s);
      setS(n);
      setSaved(JSON.stringify(n));
      setEtag(r.etag);
      setBroken(false);
      return true;
    } catch (e: any) {
      setErr(String(e.message || e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  useUnsaved(dirty && !busy, save);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        if (dirty && !busy) void save();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const put = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => (x ? { ...x, [k]: v } : x));

  return (
    <div className="mx-auto max-w-3xl space-y-9 p-6 max-md:p-3">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">{L("设置", "Settings")}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {L(
            "代码照着做的值：谁来派活、谁来干活、有哪些工作目录。只存在你这里，不会随面板分享出去。怎么做事（怎么交付、review 意见怎么处理、怎么挑工作目录）是你用自己的话写的，在",
            "Values the code follows: who assigns, who works, which working folders. They stay with you and aren't shared with the panel. How to work (delivering, handling review comments, picking folders) is in your own words under",
          )}
          <button className="mx-0.5 text-brand hover:underline" onClick={onFlow}>
            {L("流程", "Workflow")}
          </button>
          {L("里。", ".")}
        </p>
      </header>
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {broken && <p className="text-[13px] text-warn">{L("user/settings.json 不是合法的 JSON，现在用的是默认值。在这里保存一次就会覆盖它。", "user/settings.json isn't valid JSON, so the defaults are in use. Saving here once overwrites it.")}</p>}
      {!s && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">{L("正在加载…", "Loading…")}</p>}

      {s && (
        <>
          <Section icon={Bot} title={L("秘书", "Secretary")} note={L("任务列表最上面那个：接外面的消息、挑工作目录和 agent 派活，不写代码。", "The one at the top of the task list: takes messages from outside, picks a working folder and agent, and assigns. It writes no code.")} more={L("没指定工作目录的任务、外面来的消息，都由它判断接不接、挑工作目录和 agent 再派出去。它要听懂你、写简报，别用太弱的模型。", "Tasks with no working folder and messages from outside: it decides whether to take them, picks a folder and agent, and assigns. It has to understand you and write briefings, so don't give it a weak model.")}>
            <WhoFields who={s.router} onChange={(v) => put("router", v)} />
            <Row label={L("压缩对话：上下文占比", "Compact: context used")} hint={L("到了窗口的这个比例、又闲了下面这么久，把早先的聊天压缩成摘要", "At this share of the window, idle for the time below, earlier chat is compacted into a summary")} more={L("定时任务「压缩秘书的对话」决定多久看一次。", "The schedule “Compact the secretary's conversation” decides how often it checks.")}>
              <NumField unit="%" min={1} max={100} step={5} value={s.compactPercent} onChange={(v) => put("compactPercent", v)} />
            </Row>
            <Row label={L("压缩对话：闲了多久", "Compact: idle for")} hint={L("正在聊的不打断", "A conversation in progress isn't interrupted")} more={L("秘书最后一次说话之后过了这么久才压缩，那时提示缓存也已经凉了。", "Compacts only this long after the secretary last spoke, when the prompt cache has gone cold anyway.")}>
              <NumField unit={L("分钟", "min")} step={5} value={s.compactIdleMinutes} onChange={(v) => put("compactIdleMinutes", v)} />
            </Row>
          </Section>

          <Section icon={MessagesSquare} title={L("聊天会话", "Chats")} note={L("秘书下面的聊天会话用哪个 agent，没单独设过时跟秘书一样。", "The agent for the chats under the secretary; the same as the secretary's unless set.")} more={L("点秘书那行的 + 开聊天，侧栏的实时语音也打到这里。秘书可以用一个 agent 派活，聊天用另一个。已经开着的聊天不变，要换就在它的菜单里「更换 agent」（接着原来的对话聊）。", "The + on the secretary's row starts a chat, and the sidebar's live voice calls go here too. The secretary can assign with one agent and chat with another. Open chats keep theirs; to switch one, use Change agent in its menu (the conversation carries on).")}>
            <WhoFields who={s.chat} onChange={(v) => put("chat", v)} />
          </Section>

          <Section icon={Code} title={L("干活：worker 的默认", "Workers: defaults")} note={L("派出去真正改代码的会话。任务上单独指定的以任务为准。", "The conversations sent out to do the work. What a task sets for itself wins.")} more={L("任务换成别的 agent 时，这里的模型不套用（claude 的模型名对 codex 没意义），用那个 agent 自己的默认。", "When a task switches to another agent, the model here doesn't carry over (a claude model name means nothing to codex): that agent's own default is used.")}>
            <WhoFields who={s.worker} onChange={(v) => put("worker", v)} />
            <Row
              label={L("自动压缩：上下文占比", "Auto-compact: context used")}
              hint={s.workerCompact.percent > 0 ? L("没结束的任务，到了这个比例、又闲了下面这么久，压缩成摘要", "An unfinished task at this share, idle for the time below, is compacted into a summary") : L("0：不自动压缩 worker 的对话", "0: workers' conversations aren't compacted")}
              more={L("定时任务「压缩 worker 的对话」决定多久看一次，摘要留什么在流程 → worker-compact.md。", "The schedule “Compact workers' conversations” decides how often it checks; what the summary keeps is in Workflow → worker-compact.md.")}
            >
              <NumField unit="%" max={100} step={5} value={s.workerCompact.percent} onChange={(v) => put("workerCompact", { ...s.workerCompact, percent: v })} />
            </Row>
            <Row label={L("自动压缩：闲了多久", "Auto-compact: idle for")} hint={L("正在等它下一步的对话不打断", "A conversation waiting on its next step isn't interrupted")}>
              <NumField unit={L("分钟", "min")} step={5} value={s.workerCompact.idleMinutes} onChange={(v) => put("workerCompact", { ...s.workerCompact, idleMinutes: v })} />
            </Row>
          </Section>

          <Section icon={FolderGit2} title={L("工作目录", "Working folders")} note={L("worker 在这里开工。说明写给秘书看，它靠这个挑工作目录。", "Where workers start. The notes are for the secretary, which picks folders by them.")} more={L("可以是仓库，也可以是普通文件夹（「通用」那个给不属于任何仓库的活）。新任务弹窗的工作目录下拉、⌘T 页上的文件夹和秘书都只看这份。空着时，拿最近用过的目录当建议。", "A repository or a plain folder (a “general” one for work that belongs to no repository). The new task dialog's folder list, the folders on the ⌘T page and the secretary all read only this. When empty, recently used folders are suggested.")}>
            <Repos repos={s.repos} onChange={(v) => put("repos", v)} />
          </Section>

          {/* One group for the task-wide one-liners: each used to be a section of its own (icon, title, a paragraph)
              over a single control, which made the page long and wordy (the person, 2026-12-07) */}
          <Section icon={ListTodo} title={L("任务", "Tasks")}>
            <Row
              label={L("「进行中」的排序", "Order of “In progress”")}
              hint={s.runningOrder === "recent" ? L("等你的不再提前，照样标黄", "Ones that need you aren't moved up, still marked yellow") : L("等你的最前，其余在干活的在前，再按时间", "Ones that need you first, then the working ones, then by time")}
              more={s.runningOrder === "recent" ? L("只按时间：最后有动静的排最前。等你的照样标黄，分组标题上照样有「等你 N」。", "By time only: the latest activity first. Ones that need you are still yellow, and the group's title still says “Needs you N”.") : undefined}
            >
              <Select
                className={W_SEL}
                value={s.runningOrder}
                options={[
                  { value: "waiting-first", label: L("等你的排最前", "Needs you first") },
                  { value: "recent", label: L("按时间，最新的在前", "By time, newest first") },
                ]}
                onChange={(v) => put("runningOrder", v as Settings["runningOrder"])}
              />
            </Row>
            <Row label={L("问题卡片的撤回时间", "Undo time on question cards")} hint={s.undoSeconds > 0 ? L("点了选项先等这么久再交给 worker，点错了能撤回", "A picked option waits this long before going to the worker, so a wrong click can be undone") : L("0：点了立刻交出去，不能撤回", "0: goes at once, no undo")} more={L("交出去之后它就照着做了，只能「改答案」。", "Once handed over it acts on it; you can only Change answer.")}>
              <NumField unit={L("秒", "s")} max={30} value={s.undoSeconds} onChange={(v) => put("undoSeconds", v)} />
            </Row>
            <Row label={L("归档", "Archive")} hint={s.archiveDays > 0 ? L("一个需求的任务都结束这么久后，移出任务数据", "A requirement's tasks leave the task data this long after all of them ended") : L("0：不归档", "0: never archive")} more={L("条件是需求里所有任务都结束超过这个天数，而且没有还在进行的任务提到它。归档什么都不删，只是面板和秘书每次不用再读；秘书能搜到，按编号查一个就放回来，它的 worker 又干起活来也会自己回来。", "When every task of a requirement ended more than this many days ago and no running task mentions it. Archiving deletes nothing: the panel and the secretary just stop reading it each time. The secretary can search it, looking one up by id brings it back, and it comes back by itself when its worker gets busy again.")}>
              <NumField unit={L("天", "d")} value={s.archiveDays} onChange={(v) => put("archiveDays", v)} />
            </Row>
          </Section>

          <Section icon={Inbox} title={L("外面来的消息", "Messages from outside")} note={L("触发器收进来、找你的消息（私信、@ 你）。", "Messages for you that triggers take in (DMs, @ you).")} more={L("闲聊、道谢这类秘书不接，只记在「去向」里。像是活的进不进待办、worker 回话要不要先给你过目，在「Let it go」的策略里定。", "Small talk and thanks aren't taken, only logged under Log. Whether likely work goes to To do, and whether workers' replies wait for you to review, is set in Let it go's policies.")}>
            <Row
              label={L("任务对话里的后续", "Follow-ups in a task's conversation")}
              hint={{ worker: L("已有任务的对话里又来的消息，直接交给它的 worker", "New messages in a conversation a task has go straight to its worker"), secretary: L("先给秘书判断：不理、交给这个任务或别的任务", "The secretary decides first: ignore, this task or another") }[s.followUps]}
              more={s.followUps === "worker" ? L("多个任务关联、任务已完成或尚未派出时，先给秘书判断。仅靠等待跟进的对话，等到回复后续收 5 分钟。交回消息立即停止直达，保留未到期的等待。", "The secretary checks shared conversations, finished tasks and unassigned tasks first. A wait alone allows follow-ups for 5 minutes after a reply. Giving a message back stops direct delivery immediately and keeps unexpired waits.") : undefined}
            >
              <Select
                className={W_SEL}
                value={s.followUps}
                options={[
                  { value: "worker", label: L("交给那个 worker", "To that worker") },
                  { value: "secretary", label: L("先给秘书判断", "Secretary first") },
                ]}
                onChange={(v) => put("followUps", v as Settings["followUps"])}
              />
            </Row>
            <Row
              label={L("回复对方", "Reply to the sender")}
              hint={{ accept: L("秘书一接下就回", "As soon as the secretary takes it"), dispatch: L("派出去时才回：没过目之前不替你说话", "Only when assigned: nothing is said for you before you've looked"), never: L("不替你回", "Never reply for you") }[s.ack]}
              more={s.ack === "dispatch" ? L("待办任务的「派出去」上面有个框，预先填好下面的回复内容，可以改，留空就不回。", "Above a to-do task's Assign there is a box filled with the reply below; edit it, or empty it to send nothing.") : undefined}
            >
              <Select
                className={W_SEL}
                value={s.ack}
                options={[
                  { value: "accept", label: L("接下时", "On taking") },
                  { value: "dispatch", label: L("派出去时", "On assigning") },
                  { value: "never", label: L("不回", "Never") },
                ]}
                onChange={(v) => put("ack", v as Settings["ack"])}
              />
            </Row>
            {s.ack === "dispatch" && (
              <Row
                label={L("回复怎么写", "Who writes the reply")}
                hint={s.aiReply ? L("秘书看了消息替你拟一句，派之前在待办里改", "The secretary drafts one from the message; edit it in the to-do before assigning") : L("都用下面这句", "Always the text below")}
              >
                <Select
                  className={W_SEL}
                  value={s.aiReply ? "ai" : "fixed"}
                  options={[
                    { value: "fixed", label: L("固定的话", "Fixed text") },
                    { value: "ai", label: L("秘书拟", "Secretary drafts") },
                  ]}
                  onChange={(v) => put("aiReply", v === "ai")}
                />
              </Row>
            )}
            {s.ack !== "never" && (
              <Row label={s.aiReply && s.ack === "dispatch" ? L("拟不出时回", "Fallback text") : L("回复内容", "Reply text")} hint={L("{id} {title} 会换成任务号和标题；留空就不回", "{id} {title} become the task's id and title; empty sends nothing")}>
                <input className={cn(input, W_TEXT)} value={s.ackText} placeholder={L("留空就不回", "Empty: no reply")} onChange={(e) => put("ackText", e.target.value)} />
              </Row>
            )}
            <Row
              label={L("消息脚注", "Message footer")}
              hint={L("agent 以你的名义发的每条消息末尾都带上这句；{agent} 会换成实际发消息的 agent 名；留空就不带", "Ends every message agents send in your name; {agent} becomes the sending agent's name; empty adds nothing")}
              more={L("worker 和秘书发的消息、你在卡片上点「发送」的草稿、自动回的「收到」都带。你自己在待办里写的回复不带。Slack（我的账号）显示成消息下面的灰色小字，别的渠道是末尾另起一行。", "On messages workers and the secretary send, drafts you send from their card, and the automatic reply. Not on a reply you write yourself in To do. Slack (my account) shows it as small grey text under the message; elsewhere it is a last line of its own.")}
            >
              <input className={cn(input, W_TEXT)} value={s.footer} maxLength={100} placeholder={L("例如：Sent by {agent}", "e.g. Sent by {agent}")} onChange={(e) => put("footer", e.target.value)} />
            </Row>
          </Section>
        </>
      )}
      <SaveBar dirty={dirty} busy={busy} onSave={save} onRevert={() => saved && setS(JSON.parse(saved))} />
    </div>
  );
}

// The controls' widths: fixed on a desktop (a number is short, a menu fits its longest choice), the whole row on a
// phone, where the control sits under its label (Row).
const W_NUM = "w-24 max-md:w-full";
const W_SEL = "w-44 max-md:w-full";
const W_TEXT = "w-64 max-md:w-full";

/**
 * A group of rows: a title with its icon, its description under it, then the rows, each row separated from the one
 * above by space. No rule under the title: three kinds of line (the title's, the rows', each row's own
 * description) stacked on one screen are what made the page read as one block of text (the person, 2026-12-05:
 * 「还是像全部砸在了一起」). What separates the groups is space and the title's weight, not lines. `action` sits at
 * the end of the title line (Let it go's policy name is edited there).
 *
 * `note` is one sentence: what the group is for. The exceptions and the mechanism go in `more`, a bubble on the ⓘ
 * after it (InfoTip): a paragraph above every group, then the rows' own descriptions saying it again, was the
 * other half of the wall of text (2026-12-07).
 */
export function Section({ title, note, more, icon: Icon, action, children }: { title: string; note?: string; more?: string; icon?: LucideIcon; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-semibold">
          {Icon && <Icon className="size-4 shrink-0 text-brand" />}
          <span className="min-w-0">{title}</span>
          {action && <div className="ml-auto flex flex-wrap items-center justify-end gap-1">{action}</div>}
        </div>
        {note && (
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
            {note}
            {more && <InfoTip text={more} className="ml-1 translate-y-[2px]" />}
          </p>
        )}
      </div>
      {/* The rows apart by space alone: a hairline between every two rows was one line too many on a page of short
          rows (the person, 2026-12-07: 「下划线也太多了吧」) */}
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/**
 * One setting: its name and what it does on the left, the control on the right — from `md` up. On a phone the
 * control goes under its label instead: beside it, the label and its description were squeezed into a column of two
 * or three characters (the person, 2026-12-05). `stack` for a control that needs the whole width at any size (a
 * list, a paragraph). `hint` is a short line; the rest goes in `more`, behind an ⓘ (Section says why).
 */
export function Row({ label, hint, more, stack, children }: { label: string; hint?: string; more?: string; stack?: boolean; children: React.ReactNode }) {
  const head = (
    <div className="min-w-0">
      <div className="text-[13px]">{label}</div>
      {hint && (
        <div className="text-[12px] text-muted-foreground">
          {hint}
          {more && <InfoTip text={more} className="ml-1 translate-y-[2px]" />}
        </div>
      )}
    </div>
  );
  if (stack)
    return (
      <div className="space-y-1.5">
        {head}
        {children}
      </div>
    );
  return (
    <div className="flex items-center justify-between gap-4 max-md:flex-col max-md:items-start max-md:gap-2">
      {head}
      <div className="shrink-0 max-md:w-full">{children}</div>
    </div>
  );
}

/**
 * A whole number with its unit inside the field (「3 秒」): the label used to carry the unit in brackets and the
 * description under it repeated the number back (「点完 3 秒后提交」, 2026-12-07). The browser's spin buttons are
 * hidden, as they sat on top of the unit.
 */
function NumField({ value, onChange, unit, min = 0, max, step = 1 }: { value: number; onChange: (v: number) => void; unit: string; min?: number; max?: number; step?: number }) {
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min, Math.round(n)));
  return (
    <label className={cn("relative block", W_NUM)}>
      <input
        className={cn(input, "pr-10 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none")}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value) || min))}
      />
      <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[12px] text-muted-foreground">{unit}</span>
    </label>
  );
}

// Permission modes each engine takes, for an agent that hasn't run here yet (Gerdr lists an agent's own once it has)
export const MODES: Record<string, AgentChoice[]> = {
  claude: ["default", "acceptEdits", "plan", "auto"].map((id) => ({ id, name: id })),
  codex: ["ask", "auto", "read-only", "full-access"].map((id) => ({ id, name: id })),
};

function WhoFields({ who, onChange }: { who: Who; onChange: (w: Who) => void }) {
  const agents = useAgents();
  // The agent the menus are for: the one picked, else Gerdr's default agent
  const a = agents.find((x) => x.id === who.agent) ?? (who.agent ? undefined : agents.find((x) => x.default));
  const engine = a?.base ?? a?.id ?? "";
  // The agent's own list (Gerdr reports it once it has run here); the known engines' as a fallback before that
  const modes = a?.modes?.length ? a.modes : (MODES[engine] ?? [...MODES.claude, ...MODES.codex.filter((m) => m.id !== "auto")]);
  // What 默认 is: Gerdr's default for this agent, else the one the agent's own list marks (claude: "默认 · …")
  const named = (list: AgentChoice[] | undefined, id: string | undefined) => {
    const hit = id != null ? list?.find((o) => o.id === id) : undefined;
    return (hit ?? list?.find((o) => /^(默认|Default)/.test(o.description ?? "")))?.name ?? id;
  };
  const w = W_SEL;
  return (
    <>
      <Row label="agent">
        {/* A different agent: its own models and efforts, so the old ones (claude's names mean nothing to codex) go */}
        <AgentPick className={w} value={who.agent} onChange={(agent) => onChange({ ...who, agent, ...(agent !== who.agent ? { model: "", effort: "", mode: "" } : {}) })} />
      </Row>
      <Row label={L("模型", "Model")} hint={a?.models?.length ? L("默认：Gerdr 设置里给这个 agent 定的。", "Default: what Gerdr's settings set for this agent.") : L("这个 agent 在这台电脑上还没跑过，Gerdr 还不知道它有哪些模型：先手写（claude：sonnet、haiku、fable 这类），跑过一次后这里就能选。", "This agent hasn't run on this computer yet, so Gerdr doesn't know its models: type one for now (claude: sonnet, haiku, fable…); after a run you can pick here.")}>
        {a?.models?.length ? (
          <ChoicePick className={w} value={who.model} options={a.models} def={named(a.models, a.defaults?.model)} onChange={(model) => onChange({ ...who, model })} />
        ) : (
          <input className={cn(input, w)} value={who.model} placeholder={L("默认", "Default")} onChange={(e) => onChange({ ...who, model: e.target.value })} />
        )}
      </Row>
      <Row label={L("思考强度", "Effort")}>
        {a?.efforts?.length ? (
          <ChoicePick className={w} value={who.effort} options={a.efforts} def={named(a.efforts, a.defaults?.effort)} onChange={(effort) => onChange({ ...who, effort })} />
        ) : (
          <input className={cn(input, w)} value={who.effort} placeholder={L("默认", "Default")} onChange={(e) => onChange({ ...who, effort: e.target.value })} />
        )}
      </Row>
      <Row label={L("权限模式", "Permission mode")} hint={L("要人批准时会停下来等你，不想它停就选 auto", "It stops for you when something needs approving; pick auto if you don't want it to stop")} more={L("它的会话用这个权限模式开。默认：Gerdr 设置里的（那个默认是全部自动批准时不算）。", "Its conversations open in this mode. Default: Gerdr's setting (not when that default approves everything).")}>
        <ChoicePick className={w} value={who.mode} options={modes} def={a?.defaults?.mode} onChange={(mode) => onChange({ ...who, mode })} />
      </Row>
    </>
  );
}

function Repos({ repos, onChange }: { repos: Repo[]; onChange: (r: Repo[]) => void }) {
  const [add, setAdd] = useState("");
  const at = (i: number, r: Partial<Repo>) => onChange(repos.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const push = () => {
    // A completed folder ends in / (PathPick fills "…/gerdr/" to list what's inside): stored without it, so the
    // same repository isn't added twice and its name shows
    const p = add.trim().replace(/(.)\/+$/, "$1");
    if (p && !repos.some((r) => r.path === p)) onChange([...repos, { path: p }]);
    setAdd("");
  };
  return (
    <div className="space-y-2">
      {!repos.length && <p className="text-[12px] text-muted-foreground">{L("还没有工作目录。", "No working folders yet.")}</p>}
      {/* One list, a rule between the folders (as Gerdr's Skill / MCP pages list theirs), not a box around each */}
      {repos.length > 0 && (
        <div className="divide-y rounded-md border">
          {repos.map((r, i) => (
            // The folder's name leads (the full paths mostly share their start, so a cut-off path showed the same few words
            // on every row); the full path sits under it, wrapped rather than cut
            // The colour in a column of its own, so the name, the path and the note all start on one line under each other
            <div key={r.path} className="flex gap-2.5 p-2.5">
              <RepoColor value={r.color} onChange={(color) => at(i, { color })} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex h-5 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium" style={r.color ? { color: r.color } : undefined} title={r.path}>
                    {r.path.replace(/\/+$/, "").split("/").pop() || r.path}
                  </span>
                  <Button variant="ghost" size="icon" className="-my-1 shrink-0" aria-label={L("去掉 {path}", "Remove {path}", { path: r.path })} onClick={() => onChange(repos.filter((_, j) => j !== i))}>
                    <X className="size-3.5" />
                  </Button>
                </div>
                <p className="-mt-1 break-all font-mono text-[11px] text-muted-foreground">{r.path}</p>
                <NoteField value={r.note ?? ""} onChange={(note) => at(i, { note })} />
              </div>
            </div>
          ))}
        </div>
      )}
      {/* Same height as the field and the folder button beside it (h-8); words only, no icon (the user, 2026-11-27) */}
      <PathPick
        value={add}
        onChange={setAdd}
        onEnter={push}
        placeholder={L("加一个工作目录的绝对路径，或输入名字找最近用过的项目", "Add a working folder's absolute path, or type a name to find a recent project")}
        action={
          <Button variant="outline" className="shrink-0" disabled={!add.trim()} onClick={push}>
            {L("添加", "Add")}
          </Button>
        }
      />
    </div>
  );
}

/**
 * A working directory's note: read as small wrapped text, edited in a textarea that grows with it. It was a one-line
 * input, which on a phone (16px there, so iOS doesn't zoom in on focus) towered over the 13px name and cut every note
 * after a few words (the user, 2026-11-27, a screenshot of 设置 on the phone).
 */
function NoteField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [edit, setEdit] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [edit, value]);
  if (!edit)
    return (
      <button
        type="button"
        title={L("改说明", "Edit note")}
        className="-mx-1.5 block w-[calc(100%+0.75rem)] rounded-md border border-transparent px-1.5 py-0.5 text-left text-[12px] leading-relaxed break-words whitespace-pre-wrap text-muted-foreground hover:bg-accent/60"
        onClick={() => setEdit(true)}
      >
        {value || <span className="italic opacity-70">{L("加一句说明，写给秘书看：比如「行情服务的后端」", "Add a note for the secretary: e.g. “the market data service's backend”")}</span>}
      </button>
    );
  return (
    <textarea
      ref={ref}
      autoFocus
      rows={1}
      // Not the shared `input`: its 16px on phones (against iOS zooming in on focus) made the note huge while edited.
      // The page's viewport has maximum-scale=1 (Gerdr's uisite), which already stops that zoom.
      className="-mx-1.5 block w-[calc(100%+0.75rem)] resize-none rounded-md border bg-background px-1.5 py-0.5 text-[12px] leading-relaxed outline-none focus:ring-2 focus:ring-ring"
      value={value}
      placeholder={L("说明：比如「行情服务的后端」", "Note: e.g. “the market data service's backend”")}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => setEdit(false)}
    />
  );
}

/**
 * A repository's colour (lib/repoColor.ts): a dot that opens the presets, a custom one (the system's colour picker)
 * and none. In the list it colours the repository's name on a task's row; on the new-conversation page, its folder.
 */
function RepoColor({ value, onChange }: { value?: string; onChange: (c: string | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", off, true);
    return () => document.removeEventListener("pointerdown", off, true);
  }, [open]);
  const dot = "size-5 shrink-0 rounded-full border";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        title={L("颜色：列表里这个工作目录的名字、⌘T 页上它的文件夹按钮用它", "Color: for this folder's name in the list and its folder button on the ⌘T page")}
        className={clsx(dot, "flex items-center justify-center", !value && "border-dashed text-muted-foreground")}
        style={value ? { background: value, borderColor: value } : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {!value && <Palette className="size-3" />}
      </button>
      {open && (
        <div className="absolute top-7 left-0 z-20 w-56 space-y-2 rounded-lg border bg-popover p-2 shadow-lg">
          <div className="grid grid-cols-5 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.hex}
                type="button"
                title={p.name}
                className={clsx(dot, value === p.hex && "ring-2 ring-foreground ring-offset-1 ring-offset-popover")}
                style={{ background: p.hex, borderColor: p.hex }}
                onClick={() => (onChange(p.hex), setOpen(false))}
              />
            ))}
          </div>
          {/* Lined up with the swatches above: no inset of its own, a hover that changes the text only */}
          <div className="flex items-center gap-2 text-[12px]">
            <label className="flex flex-1 cursor-pointer items-center gap-2 py-1 text-muted-foreground hover:text-foreground">
              {/* The system's picker: any colour, kept as #rrggbb */}
              <input type="color" className="size-5 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0" value={value ?? "#8b8d98"} onChange={(e) => onChange(e.target.value)} />
              {L("自定义", "Custom")}
            </label>
            {value && (
              <button type="button" className="py-1 text-muted-foreground hover:text-foreground" onClick={() => (onChange(undefined), setOpen(false))}>
                {L("不要颜色", "No color")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
