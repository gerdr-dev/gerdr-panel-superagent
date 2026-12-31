// What the panel still shows of the old board (whose page, BoardPage, and conversation drawer, ChatDrawer, were
// deleted 2026-11-27): a task's detail for one not handed out yet (Drawer: what was asked and by whom, repository and
// agent, 备注, 回复对方, hand it out, give it up), an ask's own panel (AskDrawer: a secret, an expired link) and the
// new-task form, all opened from Code's list (CodeSection).
import { AlertTriangle, ArrowUp, Ban, Bot, Check, CheckCircle2, Circle, CircleDashed, CircleDot, CircleHelp, Copy, ExternalLink, Hand, KeyRound, Loader2, MessageSquare, Pencil, Reply, Send, Undo2, X } from "lucide-react";
import { EditableTitle } from "../components/EditableTitle";
import clsx from "clsx";
import { type KeyboardEvent as ReactKeyEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { Sheet, SheetContent, SheetTitle } from "../components/ui/sheet";
import { type Attachment } from "../components/Attachments";
import { TaskBox, TaskDialog, mentionsOf, uploading, type AgentInfo } from "../components/TaskBox";
import { askSecret, secretNames } from "../lib/bridge";
import { txt } from "../lib/say";
import { Menu, type ChatAction } from "../components/Menu";
import { Trail } from "../components/Trail";
import { RepoBar, useWho, WhoBar } from "../components/WhoBar";
import { ago, createdFull, day, findAsk, since, type Ask, type Task } from "../lib/tasks";
import { run } from "../lib/gerdr";
import { upload } from "../lib/upload";
import * as core from "@gerdr/core";
import { isSubmitEnter } from "../lib/utils";
import { Md } from "../lib/markdown";
import { newCodeTab, openTask, pageRows, showInCode as showInCodeNow } from "../lib/view";
import { L } from "../lib/i18n";
import { usePrStates, type PrState } from "../lib/prstate";

// A task's group is its status and only the user moves it (移到… in its menu, the buttons: 派出去 / 放弃).
// Neither the worker nor its session's state moves it (DESIGN.md「状态只由用户改」, 2026-11-17: a /compact sent a
// task from 待验收 back to 进行中 and back).

type Col = "todo" | "active" | "you" | "done";

// No 等你 column (2026-11-13, the user: "不需要 等你 和 进行中。否则就是会跳来跳去"): a task waiting on the user stays
// in 进行中, first and yellow, instead of jumping between two columns each time it asks and gets an answer
const COLS: { id: Col; title: string; icon: React.ReactNode }[] = [
  { id: "todo", title: L("待办", "To do"), icon: <Circle className="size-3.5 text-muted-foreground" /> },
  { id: "active", title: L("进行中", "In progress"), icon: <CircleDashed className="size-3.5 text-brand" /> },
  { id: "done", title: L("已完成", "Done"), icon: <CheckCircle2 className="size-3.5 text-ok" /> },
];

/** The status a column stands for (tasks.setStatus). */
const STATUS: Record<Col, string> = { todo: "todo", active: "running", you: "running", done: "done" };

/** Moves a task where the user dropped it or picked in its menu; refused moves (back to 待办 once sent out) say why. */
const toastError = (core as unknown as { toast?: { error?: (m: string) => unknown } }).toast?.error;
const toastOk = (core as unknown as { toast?: (m: string) => unknown }).toast;
function moveTo(act: Act, id: string, c: Col) {
  return act("setStatus", { id, status: STATUS[c] }).catch((e: any) => toastError?.(String(e?.message ?? e)));
}

/** Where the user can move a task by hand: alone on the board (a requirement's members are in its card). */
const movable = (t: Task) => !t.in && t.status !== "dropped";

/** Whether task t can go to column c by hand: 待办 only before it was sent out. */
function canMove(t: Task, c: Col) {
  if (!movable(t) || c === boardCol(t)) return false;
  if (c === "todo") return !t.session;
  return true;
}

/** 移到… rows for a task's menu, each with its column's icon. 已完成 is accept (its summary, the worker let go). */
function moveActions(t: Task): ChatAction[] {
  return COLS.filter((c) => canMove(t, c.id)).map((c) =>
    c.id === "done" ? { id: "accept", label: L("移到{col}", "Move to {col}", { col: c.title }), icon: c.icon, confirm: L("确定完成？", "Mark as done?") } : { id: `move:${c.id}`, label: L("移到{col}", "Move to {col}", { col: c.title }), icon: c.icon },
  );
}

/** 放弃 in a task's menu. */
const DROP: ChatAction = { id: "drop", label: L("放弃", "Drop"), kind: "danger", confirm: L("确定放弃？", "Drop this task?"), icon: <Ban className="size-3.5" /> };
const COPY: ChatAction = { id: "copy", label: L("复制 id", "Copy id"), icon: <Copy className="size-3.5" /> };
const RESTORE: ChatAction = { id: "restore", label: L("恢复这个任务", "Restore this task"), icon: <Undo2 className="size-3.5" /> };

/**
 * A task's ⋯ menu: the same rows on its card, its drawer and its worker's chat (2026-11-19: the card had none, and the
 * user wanted the card's to be the drawer's). runTaskAction does each row the same way everywhere.
 */
function taskMenu(t: Task): ChatAction[] {
  if (t.status === "dropped") return [COPY, RESTORE];
  return [COPY, ...moveActions(t), ...(t.status === "done" ? [] : [DROP])];
}

/**
 * Copies text. navigator.clipboard is missing where the page isn't a secure context (Gerdr over plain http on the LAN,
 * some frames): there a hidden textarea and execCommand("copy") still work, inside the click that asked for it.
 */
async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.appendChild(box);
  box.select();
  const ok = document.execCommand("copy");
  box.remove();
  if (!ok) throw new Error("copy refused");
}

/** Does a row of taskMenu (or the chat's 通过); true when it went through. */
export function runTaskAction(act: Act, t: Task, id: string): Promise<boolean> {
  if (id === "copy")
    return copyText(t.id).then(
      () => (toastOk?.(L("已复制 {id}", "Copied {id}", { id: t.id })), true),
      () => (toastError?.(L("复制失败", "Couldn't copy")), false),
    );
  if (id.startsWith("move:")) return moveTo(act, t.id, id.slice(5) as Col).then(() => true);
  return act(id, { id: t.id }).then(
    () => true,
    (e: any) => (toastError?.(String(e?.message ?? e)), false),
  );
}

/** Rows after which an open drawer closes: the task is over, its summary isn't worth flipping to. */
const closes = (id: string) => id === "accept" || id === "drop";

/** taskMenu as a ⋯ button, with its own confirm step. onDone: after a row went through. */
function TaskMenu({ t, act, onDone }: { t: Task; act: Act; onDone?: (id: string) => void }) {
  const [armed, setArmed] = useState("");
  return (
    <Menu
      actions={taskMenu(t)}
      armed={armed}
      onPick={(a) => {
        if (a.confirm && armed !== a.id) return setArmed(a.id);
        setArmed("");
        void runTaskAction(act, t, a.id).then((ok) => ok && onDone?.(a.id));
      }}
      onClose={() => setArmed("")}
    />
  );
}

/** Whether it waits on the user (tasks.ts's column "you"): first in 进行中, and yellow. */
const waitsOnUser = (t: Task) => colOf(t) === "you";

/** The column a card is in on the board: waiting on the user is still 进行中. */
const boardCol = (t: Task): Col => (colOf(t) === "you" ? "active" : colOf(t));

/** The board's column: tasks.ts says you / active / done; "active" is split into not started yet and running. */
function colOf(t: Task): Col {
  // A requirement with members: where the most pressing of them is (any waiting on the user → 等你)
  const c = t.teamColumn ?? t.column;
  if (c === "active" && t.status === "todo") return "todo";
  return c;
}


/** A box that takes the focus as it mounts (the drawer opening, or switching to another task), caret at the end. */
function focusOnOpen(el: HTMLTextAreaElement | null) {
  if (!el || matchMedia("(hover: none)").matches) return;
  requestAnimationFrame(() => {
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

/** 派出去's shortcut, said on the button (it works in the drawer's boxes: the note, the prompt, the reply; AgentCard startKey). */
const START_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘↵" : "Ctrl+↵";
function StartKey() {
  return <span className="ml-0.5 text-[12px] max-md:hidden">{START_KEY}</span>;
}

/** Opens a conversation in the drawer, from anywhere on the page (set by BoardPage). */
let openChat: (session: string, task?: string) => void = () => {};

/** Everything about one task and what you can do with it, in a panel on the right (full screen on a phone). */
function Drawer({ t, byId, act, onClose, onGo, open = true }: { t: Task; byId: Record<string, Task>; act: Act; onClose: () => void; onGo: (id: string) => void; open?: boolean }) {
  const done = t.status === "done" || t.status === "dropped";
  return (
    // Not modal, like the chat drawer: another task's card stays clickable and switches the drawer to it; a click on
    // the board elsewhere closes it
    <Sheet open={open} modal={false} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="w-full gap-0 sm:max-w-[520px]"
        onInteractOutside={(e) => {
          const el = e.target as Element | null;
          // Over Code (this panel: TaskDetail below) a click anywhere outside closes it, but not one on another 待办 row
          // (CodeSection's TaskRow, data-task-card): that switches it to the row's task, where closing first left it
          // shut (2026-11-25). Its own menus and dialogs, opened over it, aren't outside either
          if (closeOutside) return void (el?.closest?.("[data-radix-popper-content-wrapper],[role=menu],[role=listbox],[role=dialog],[data-task-card]") && e.preventDefault());
          if (!el?.closest?.("[data-gerdr-mount]") || el.closest("[data-task-card]")) e.preventDefault();
        }}
      >
        <SheetTitle className="sr-only">{t.title}</SheetTitle>
        {(() => {
          const header = (toggle: React.ReactNode) => (
            <div className="flex items-center gap-2 border-b px-4 py-2.5 text-[12px] text-muted-foreground">
              <Bot className="size-3.5" />
              <span className="font-mono">{t.id}</span>
              <span className="shrink-0">· {(waitsOnUser(t) ? L("等你", "Needs you") : COLS.find((c) => c.id === boardCol(t))?.title)}</span>
              <EditableTitle value={t.title} onSave={(title) => renameTask(act, t, title)} className="text-[13px] font-medium text-foreground" />
              {toggle}
              <TaskMenu t={t} act={act} onDone={(id) => closes(id) && onClose()} />
              <Button variant="ghost" size="icon" aria-label={L("关闭", "Close")} onClick={onClose}>
                <X className="size-4" />
              </Button>
            </div>
          );
          return <Trail header={header} task={t.id} version={t.updatedAt} onSession={(id) => openChat(id, t.id)} onTask={onGo} />;
        })()}
        {done ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4"><DoneDetail t={t} act={act} /></div>
        ) : (
          // Scrolls itself, its steps pinned below
          <div className="flex min-h-0 flex-1 flex-col"><AgentCard key={t.id} t={t} byId={byId} act={act} /></div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** Something a worker asked of the user, in a panel of its own (AskCard): the task it is for in the title row. */
function AskDrawer({ a, by, act, onClose, onGo }: { a: Ask; by: Task; act: Act; onClose: () => void; onGo: (id: string) => void }) {
  return (
    <Sheet open modal={false} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="w-full gap-0 sm:max-w-[520px]"
        onInteractOutside={(e) => {
          const el = e.target as Element | null;
          // Over Code (this panel: TaskDetail below) a click anywhere outside closes it: there is no board under it
          // whose other cards should stay clickable with it open. Its own menus and dialogs, opened over it, aren't outside
          if (closeOutside) return void (el?.closest?.("[data-radix-popper-content-wrapper],[role=menu],[role=listbox],[role=dialog]") && e.preventDefault());
          if (!el?.closest?.("[data-gerdr-mount]") || el.closest("[data-task-card]")) e.preventDefault();
        }}
      >
        <SheetTitle className="sr-only">{a.title}</SheetTitle>
        <div className="flex items-center gap-2 border-b px-4 py-2.5 text-[12px] text-muted-foreground">
          {a.handBack.kind === "choice" || a.handBack.kind === "questions" ? <CircleHelp className="size-3.5" /> : <Hand className="size-3.5" />}
          <span className="shrink-0">{a.status === "open" ? L("等你", "Needs you") : a.status === "done" ? L("已处理", "Handled") : L("已撤回", "Withdrawn")}</span>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-mono">{by.id}</span> {by.title}
          </span>
          <Button variant="ghost" size="icon" aria-label={L("关闭", "Close")} onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <AskCard key={a.id} a={a} by={by} act={act} onGo={onGo} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

type Act = (fn: string, input: unknown) => Promise<unknown>;

/**
 * Renames a task (tasks.edit: its folder follows) and the conversations working on it, so the chat's title, the
 * card and the folder say the same.
 */
async function renameTask(act: Act, t: Task, title: string) {
  await act("edit", { id: t.id, title });
  for (const id of new Set([t.session, ...(t.sessions ?? [])].filter(Boolean) as string[]))
    await fetch(`/api/sessions/${encodeURIComponent(id)}/rename`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-Gerdr": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ Title: title }),
    }).catch(() => {});
}

/** A button that runs an action, shows it running and its error. */
function useAction(act: Act) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const go = async (key: string, fn: string, input: unknown) => {
    setBusy(key);
    setErr("");
    try {
      await act(fn, input);
      return true;
    } catch (e: any) {
      setErr(String(e.message || e));
      return false;
    } finally {
      setBusy("");
    }
  };
  return { busy, err, go };
}

function Card({ children }: { children: React.ReactNode }) {
  return <article className="space-y-3">{children}</article>;
}

function Meta({ t, byId, extra, compact }: { t: Task; byId: Record<string, Task>; extra?: React.ReactNode; compact?: boolean }) {
  const blockers = blockersOf(t, byId);
  return (
    // compact (TodoChat's top line): one line on a phone, the date left out there
    <div className={clsx("flex items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground", compact ? "flex-wrap max-md:flex-nowrap max-md:overflow-hidden max-md:whitespace-nowrap" : "flex-wrap")}>
      <span className="font-mono">{t.id}</span>
      {t.repo && <span>· {t.repo.split("/").pop()}</span>}
      {(t.agent || t.model) && <span>· {[t.agent, t.model].filter(Boolean).join(" / ")}</span>}
        {t.from && <span>· {L("拆自", "Split from")} {t.from}</span>}
      {t.createdAt ? <span className={clsx(compact && "max-md:hidden")}>· {createdFull(t.createdAt)}</span> : null}
      {extra}
      {blockers.map((b) => (
        <Blocker key={b.id} b={b} />
      ))}
    </div>
  );
}

const blockersOf = (t: Task, byId: Record<string, Task>) => (t.blockedBy ?? []).map((b) => byId[b]).filter((b) => b && b.status !== "done" && b.status !== "dropped");

function Blocker({ b }: { b: Task }) {
  return (
    <span className="rounded-sm bg-warn/10 px-1.5 py-0.5 text-[11px] text-warn">
      {L("等", "Waits on")} {b.id} {b.title}
    </span>
  );
}

/** What a 待办 waits on before it can start, at the top of its page: the one thing its title bar doesn't say. */
function Blockers({ t, byId }: { t: Task; byId: Record<string, Task> }) {
  const list = blockersOf(t, byId);
  return list.length ? (
    <div className="flex flex-wrap gap-1">
      {list.map((b) => (
        <Blocker key={b.id} b={b} />
      ))}
    </div>
  ) : null;
}

// Gerdr's file viewer for local paths (newer Gerdr only)
const openPath = (core as unknown as { openPath?: (path: string) => Promise<void> }).openPath;

/** The path a link to a file on this computer names (file:// or a bare absolute / ~ path), else null. */
function localPath(url: string) {
  if (url.startsWith("file://")) {
    try {
      return decodeURIComponent(new URL(url).pathname);
    } catch {
      return null;
    }
  }
  return url.startsWith("/") || url.startsWith("~/") ? url : null;
}

const PR_STATE: Record<PrState["state"], { text: string; tone: string }> = {
  open: { text: L("待合并", "Open"), tone: "bg-brand/10 text-brand" },
  draft: { text: L("草稿", "Draft"), tone: "bg-muted text-muted-foreground" },
  merged: { text: L("已合并", "Merged"), tone: "bg-ok/10 text-ok" },
  closed: { text: L("已关闭", "Closed"), tone: "bg-muted text-muted-foreground line-through" },
};
const CHECKS: Record<NonNullable<PrState["checks"]>, { text: string; tone: string }> = {
  fail: { text: L("流水线挂了", "Checks failed"), tone: "text-bad" },
  running: { text: L("流水线在跑", "Checks running"), tone: "text-warn" },
  pass: { text: L("流水线通过", "Checks passed"), tone: "text-ok" },
};

/**
 * Where a PR / MR link stands (local/prstate.ts): open / draft / merged / closed, and while it is still open what holds
 * it up (a failed or running pipeline, a conflict) or that it was approved. After it ends only the end counts.
 */
function PrBadge({ s }: { s: PrState }) {
  const open = s.state === "open" || s.state === "draft";
  const tags = [
    open && s.checks && CHECKS[s.checks],
    open && s.conflict && { text: L("有冲突", "Conflicts"), tone: "text-bad" },
    open && s.approved && { text: L("已批准", "Approved"), tone: "text-ok" },
  ].filter(Boolean) as { text: string; tone: string }[];
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[11px]">
      <span className={clsx("rounded-sm px-1.5 py-px", PR_STATE[s.state].tone)}>{PR_STATE[s.state].text}</span>
      {tags.map((g) => (
        <span key={g.text} className={g.tone}>
          {g.text}
        </span>
      ))}
    </span>
  );
}

/** 产物: what the task's steps produced, oldest first, all kept so the way it went can be followed back. */
function Links({ t }: { t: Task }) {
  const prs = usePrStates((t.links ?? []).map((l) => l.url));
  if (!t.links?.length) return null;
  const when = (ms: number) => new Date(ms).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <section className="space-y-1.5">
      <h4 className="text-[11px] font-medium text-muted-foreground">{L("产物", "Outputs")} · {t.links.length}</h4>
      <ol className="space-y-1 border-l pl-3">
        {t.links.map((l, i) => (
          <li key={l.url} className="relative flex items-baseline gap-2 text-[12px]">
            <span className={clsx("absolute top-1.5 -left-[16.5px] size-2 rounded-full border-2 border-background", i === t.links!.length - 1 ? "bg-brand" : "bg-muted-foreground/50")} />
            <a
              href={l.url}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                // A file on this computer (a rendered video): a file:// link opens nothing from Gerdr's page, and nothing
                // at all on a phone, so open it in Gerdr's viewer. A Gerdr without openPath keeps the plain link.
                const path = localPath(l.url);
                if (path && openPath) {
                  e.preventDefault();
                  void openPath(path);
                }
              }}
              className="inline-flex min-w-0 items-center gap-1 hover:underline"
            >
              <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{l.label}</span>
            </a>
            {prs[l.url] && <PrBadge s={prs[l.url]} />}
            {l.at && <span className="ml-auto shrink-0 text-[11px] text-muted-foreground tabular-nums">{when(l.at)}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Sent out and not finished (进行中), as in local/_store.ts going. */
const going = (t: Task) => t.status === "running";

/** What its worker waits on outside (wait_for): a reply, a time to look again. */
function outside(t: Task) {
  return (t.waits ?? []).filter((w) => w.kind === "reply" || w.kind === "check" || w.kind === "time");
}

const assigningText = () => L("Superagent 正在派发任务", "Superagent is assigning the task");

function liveText(t: Task) {
  const l = t.live;
  if (!l) return t.status === "todo" ? (t.routing ? assigningText() : L("还没派出去", "Not assigned yet")) : t.session ? `${L("会话已关闭", "Conversation closed")} · ${ago(t.updatedAt)}` : "";
  if (l.status === "running") return `${L("在跑", "Running")} · ${since(l.turnStartedAt)}`;
  if (l.status === "waiting") return `${L("等审批 / 回答", "Awaiting approval / answer")} · ${since(l.waitingSince)}`;
  if (l.status === "error") return L("出错：{e}", "Error: {e}", { e: l.error ?? "" });
  // Its turn is over but a session it handed work to is still going: waiting on that, not stopped
  if (t.helpers?.length) return `${L("等它的 subagent", "Waiting on its subagent")} · ${ago(l.updatedAt)}`;
  // Its turn is over but subagents / background commands it started still run: its own work going on
  const bg = (t.waits ?? []).filter((w) => w.kind === "agent").length;
  if (bg) return `${L("{n} 个后台任务在跑", "{n} background tasks running", { n: bg })} · ${ago(l.updatedAt)}`;
  // It said what it waits on outside (wait_for): a reply in a conversation it follows, and / or a time to look again
  const out = going(t) ? outside(t) : [];
  if (out.length) {
    const at = out.find((w) => w.kind === "time")?.at;
    return at && at > Date.now() && !out.some((w) => w.kind === "reply") ? L("等外面 · {m} 分钟后回来看", "Waiting outside · back in {m} min", { m: Math.max(1, Math.round((at - Date.now()) / 60000)) }) : `${L("等回复", "Awaiting reply")} · ${ago(out[0].since)}`;
  }
  return `${L("停下", "Stopped")} · ${ago(l.updatedAt)}`;
}

/** A title as a new task gets one from what to do (local/tasks.ts firstLine): its first line, cut short. */
function firstLine(text: string) {
  const line = text.trim().split("\n")[0].trim();
  return [...line].length > 40 ? [...line].slice(0, 40).join("") + "…" : line;
}

function AgentCard({ t, byId, act }: { t: Task; byId: Record<string, Task>; act: Act }) {
  const { busy, err, go } = useAction(act);
  // A task not sent out yet is still the user's words: its text is an input box right away (no 编辑 to press), the way
  // it was written (新任务 asks only what to do; the title is its first line, here too). Saved when the box is left,
  // and before 派出去
  const editable = t.status === "todo" && !t.routing && !t.session && !t.reroute;
  const [draft, setDraft] = useState(t.prompt ?? t.title);
  // What its message's sender hears when it's sent out (设置 → 回复对方: 派出去时): the 回复对方 words, to change or empty
  const [reply, setReply] = useState(t.replyDraft ?? "");
  // A card from outside (a message someone sent): its text is their words, kept as they came; the user's own go in
  // 我的备注 (remark), sent to the worker after them (2026-11-16, the user: "这不是我写的，这是作为来源方")
  const quoted = !!t.origin && !t.assigned;
  const [remark, setRemark] = useState(t.remark ?? "");
  const [open, setOpen] = useState(false);
  // Whether the quote is cut: measured, not guessed from its lines (a phone wraps 6 lines into 12, and 展开全部 never
  // showed, user report 2026-11-16)
  const quote = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = quote.current;
    if (!el) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [t.prompt, open]);
  const dirty = editable && !quoted && draft.trim() !== (t.prompt ?? t.title).trim();
  const remarkDirty = editable && quoted && remark.trim() !== (t.remark ?? "").trim();
  // Pressing 派出去 while typing in a box blurs it, and the blur saves: one save in flight, shared, so the button's
  // own save() waits for it instead of saving twice. The button must not go disabled for that save (busy "edit"):
  // disabled between mousedown and mouseup swallows the click, and 派出去 took two presses (user report, 2026-11-23).
  const saving = useRef<Promise<boolean> | null>(null);
  const save = () => {
    if (saving.current) return saving.current;
    const run = async () => {
      if (remarkDirty) return !!(await go("edit", "edit", { id: t.id, remark: remark.trim() }));
      const prompt = draft.trim();
      if (!dirty || !prompt) return true;
      return !!(await go("edit", "edit", { id: t.id, title: firstLine(prompt) || t.title, prompt }));
    };
    const p = run().finally(() => {
      saving.current = null;
    });
    saving.current = p;
    return p;
  };
  const stepBusy = busy !== "" && busy !== "edit";
  const l = t.live;
  const stale = l?.status === "running" && l.turnStartedAt && Date.now() - l.turnStartedAt > 40 * 60000;
  const tone = l?.status === "waiting" || l?.status === "error" || stale ? "text-warn" : l?.status === "running" ? "text-ok" : "text-muted-foreground";
  // The steps (派出去 / 让秘书重排) pinned under the scrolling card, like a chat's composer; 放弃 and 标为完成
  // are in the title row's ⋯ (Drawer)
  const foot = t.status === "todo" && !t.routing && t.assigned?.state !== "ask";
  // 派出去, from the button or from Ctrl/⌘+Enter in the drawer's boxes (the note, the prompt, the reply): plain Enter
  // stays a new line there, as they're notes you write several lines in
  const canStart = foot && t.status === "todo" && !t.reroute && !stepBusy && (!editable || !!t.assigned || quoted || !!draft.trim());
  const start = async () => (await save()) && go("start", "start", { id: t.id, ...(t.canReply ? { reply } : {}) });
  const startKey = (e: ReactKeyEvent) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (canStart) void start();
  };
  return (
    <>
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
    <Card>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-[16px] font-medium">{t.title}</h3>
        {t.session && (
          <Button variant="ghost" className="text-[12px]" onClick={() => openChat(t.session!, t.id)}>
            <MessageSquare className="size-3.5" />
            {L("对话", "Chat")}
          </Button>
        )}
      </div>
      <Meta t={t} byId={byId} extra={liveText(t) ? <span className={clsx("inline-flex items-center gap-1", tone)}><CircleDot className="size-3" />{liveText(t)}{stale ? L("（很久没结束）", " (running a long time)") : ""}</span> : undefined} />
      {l?.status === "waiting" && l.waiting && <p className="rounded-md bg-warn/10 px-3 py-2 text-[12px] text-warn">{L("在等：", "Waiting on: ")}{l.waiting}{L("（去会话里处理）", " (handle it in the conversation)")}</p>}
      {t.summary && <Md>{t.summary}</Md>}
      <Links t={t} />
      {editable && quoted ? (
        <>
          <div className="rounded-md border-l-2 border-muted-foreground/30 bg-muted/40 px-3 py-2">
            {/* Markdown, as the sender wrote it (Meegle / Slack text has **bold** and - lists). Cut by height, not
                line-clamp: line-clamp only cuts one block of text, and Markdown is several (paragraphs, lists) */}
            <div ref={quote} className={clsx("text-muted-foreground", !open && "max-h-48 overflow-hidden")}>
              <Md className={txt}>{t.prompt ?? t.title}</Md>
            </div>
            {(cut || open) && (
              <button className="mt-1 text-[12px] text-brand hover:underline" onClick={() => setOpen(!open)}>
                {open ? L("收起", "Show less") : L("展开全部", "Show all")}
              </button>
            )}
          </div>
          <label className="block space-y-1.5">
            <span className="block text-[12px] text-muted-foreground">
              {L("我的备注", "My notes")}<span className="opacity-70">{L(" · 派出去时附在上面这段后面交给 worker", " · added after the text above when handed to the worker")}</span>
            </span>
            <textarea
              rows={3}
              // Focused when the drawer opens, the caret after what's there: what you do with a 待办 first is say how
              // you want it done (the person, 2026-12-07). Not on a touch screen, where it would pop the keyboard up
              ref={focusOnOpen}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              onBlur={() => void save()}
              onKeyDown={startKey}
              placeholder={L("你的判断、重点、约束（比如：先只出方案，别改代码）", "Your take, focus, constraints (e.g. propose a plan first, don't change code)")}
              className={box}
            />
          </label>
        </>
      ) : editable ? (
        <textarea
          rows={10}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={startKey}
          placeholder={L("要 agent 做什么", "What should the agent do")}
          className={box}
        />
      ) : (
        t.prompt && (
          <details className="text-[12px] text-muted-foreground" open={!t.summary}>
            <summary className="cursor-pointer">{L("派活时的说明", "Brief at assignment")}</summary>
            <p className="mt-1 whitespace-pre-wrap">{t.prompt}</p>
            {t.remark && <p className="mt-2 whitespace-pre-wrap">{L("我的备注：", "My notes: ")}{t.remark}</p>}
          </details>
        )
      )}
      {t.assigned?.state === "ask" && <AssignBox t={t} act={act} save={save} />}
      {t.assigned && t.assigned.state !== "ask" && !t.session && <ReplyBox t={t} act={act} />}
      {t.canReply && !t.routing && (
        <label className="block space-y-1.5 pt-1">
          <span className="block text-[12px] text-muted-foreground">
            {L("派出去时回复", "When assigned, reply to")}{t.origin?.title ? <span title={t.origin.title}> {t.origin.title.split(/[:：]/)[0].slice(0, 40)} </span> : L("对方", " the sender")}<span className="opacity-70">{L(" · 留空就不回", " · leave empty to not reply")}</span>
          </span>
          <textarea
            rows={2}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={startKey}
            placeholder={L("派出去时发给发消息的人", "Sent to the person who wrote, when assigned")}
            className={box}
          />
        </label>
      )}
      {err && <p role="alert" className="text-[12px] text-bad">{err}</p>}
    </Card>
    </div>
    {foot && (
      <div className="shrink-0 space-y-2 border-t bg-muted/30 px-4 py-3">
        {/* Where and as whom it goes out, changed like the chat's composer (2026-12-04): saved on the card at once */}
        {!t.reroute && !t.routing && (
          <div className="-ml-1.5 flex flex-wrap items-center gap-1">
            <RepoBar repo={t.repo ?? ""} onChange={(patch) => void go("edit", "edit", { id: t.id, ...patch })} />
            <WhoBar t={t} onChange={(patch) => void go("edit", "edit", { id: t.id, ...patch })} />
          </div>
        )}
        {t.reroute && t.status === "todo" ? (
          <p className="flex items-center gap-1.5 text-[12px] text-brand">
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
            <span className="min-w-0 flex-1 truncate" title={t.reroute.feedback}>{L("秘书在按你的意见重排：", "The secretary is reassigning per your feedback: ")}{t.reroute.feedback}</span>
            {t.reroute.router && (
              <button className="shrink-0 hover:underline" onClick={() => openChat(t.reroute!.router!)}>
                {L("看它的对话", "See its conversation")}
              </button>
            )}
          </p>
        ) : editable && !t.assigned ? (
          // 让秘书重排 is the drawer's composer: where you'd talk to the worker once it's out, you talk to the
          // secretary about the card before it is (2026-11-16: a button opening a box mid-drawer felt odd)
          <div className="flex items-end gap-2">
            <Composer busy={busy === "reroute"} placeholder={L("哪里不对？跟秘书说，它来重排", "What's wrong? Tell the secretary and it will reassign")} onSend={(feedback) => go("reroute", "reroute", { id: t.id, feedback })} before={save} />
            <Button className="h-9 shrink-0" disabled={stepBusy || (!quoted && !draft.trim())} title={L("在上面的输入框里按 Ctrl/⌘+Enter 也能派出去", "Ctrl/⌘+Enter in the box above also assigns it")} onClick={() => void start()}>
              {busy === "start" && <Loader2 className="size-3.5 animate-spin" />}{L("派出去", "Assign")}
              <StartKey />
            </Button>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button className="h-9" disabled={stepBusy} title={L("在上面的输入框里按 Ctrl/⌘+Enter 也能派出去", "Ctrl/⌘+Enter in the box above also assigns it")} onClick={() => void start()}>
              {busy === "start" && <Loader2 className="size-3.5 animate-spin" />}{L("派出去", "Assign")}
              <StartKey />
            </Button>
          </div>
        )}
      </div>
    )}
    </>
  );
}

// One size for what's read and typed in the drawer (the quote, the boxes, the composer), as Gerdr's own composer: 13px,
// 15px on a phone, 16px on an iPhone only (below 16 WebKit zooms into a focused box). A flat 16px on every phone next
// to 13px text read as mismatched (user report, 2026-11-16).
const txt = "text-[13px] max-md:text-[15px] max-md:supports-[-webkit-touch-callout:none]:text-[16px]";
const box = `w-full resize-y rounded-md border bg-background px-3 py-2 ${txt} leading-relaxed outline-none focus:ring-2 focus:ring-ring`;

/**
 * A one-line box that grows as you write, with its send button inside (the chat's composer, small): Enter sends,
 * Shift+Enter a new line. Cleared once sent.
 */
function Composer({ placeholder, busy, onSend, before }: { placeholder: string; busy: boolean; onSend: (text: string) => Promise<boolean>; before?: () => Promise<boolean> }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // scrollHeight leaves out the border (box-sizing: border-box): without it the box is 2px short and shows a scrollbar
    el.style.height = "auto";
    const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(full, 160)}px`;
    el.style.overflowY = full > 160 ? "auto" : "hidden";
  }, [text]);
  const send = async () => {
    const v = text.trim();
    if (!v || busy) return;
    if (before && !(await before())) return;
    if (await onSend(v)) setText("");
  };
  return (
    <div className="relative min-w-0 flex-1">
      <textarea
        ref={ref}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!isSubmitEnter(e)) return;
          e.preventDefault();
          void send();
        }}
        placeholder={placeholder}
        className={`block max-h-40 min-h-9 w-full resize-none rounded-md border bg-background py-2 pr-10 pl-3 ${txt} leading-5 outline-none focus:ring-2 focus:ring-ring`}
      />
      <button
        aria-label={L("发出", "Send")}
        disabled={!text.trim() || busy}
        onClick={() => void send()}
        className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-md bg-foreground text-background transition-opacity disabled:opacity-25"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowUp className="size-3.5" />}
      </button>
    </div>
  );
}

/**
 * Work someone asked of the user, not agreed yet (local/assign.ts): an agent does it (sent out at once, with the
 * agent and repository it suggested, else the secretary picks), they arrange it themselves, or they say no.
 */
function AssignBox({ t, act, save }: { t: Task; act: Act; save: () => Promise<boolean> }) {
  const { busy, err, go } = useAction(act);
  const [no, setNo] = useState(false);
  const [why, setWhy] = useState("");
  return (
    <div className="space-y-2 rounded-md border border-warn/40 bg-warn/5 p-3">
      <p className="text-[13px]">
        {t.assigned?.by ?? L("有人", "Someone")} {L("请你做这件事", "asked you to do this")}{t.origin?.url ? <a className="ml-1 text-brand hover:underline" href={t.origin.url} target="_blank" rel="noreferrer">{L("原文", "Original")}</a> : null}{L("。同意之前什么都不会跑；上面的说明可以先改。", ". Nothing runs until you agree; you can edit the brief above first.")}
      </p>
      {no ? (
        <div className="flex gap-2">
          <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder={L("为什么不做（会告诉对方）", "Why not (they'll be told)")} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]" />
          <Button disabled={!why.trim() || !!busy} onClick={() => go("decline", "decline", { id: t.id, reason: why })}>
            {busy === "decline" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}{L("拒绝", "Decline")}
          </Button>
          <Button variant="ghost" size="icon" aria-label={L("取消", "Cancel")} onClick={() => setNo(false)}>
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={!!busy} onClick={() => setNo(true)}>
            {L("拒绝", "Decline")}
          </Button>
          <Button variant="outline" disabled={!!busy} title={L("变成你自己的任务：你来安排，可以再拆成几个交给 agent", "Make it your own task: you plan it, and can split it among agents")} onClick={async () => (await save()) && go("self", "agree", { id: t.id, how: "self" })}>
            {busy === "self" ? <Loader2 className="size-3.5 animate-spin" /> : <Hand className="size-3.5" />}{L("同意，我自己安排", "Agree, I'll plan it")}
          </Button>
          <Button disabled={!!busy} title={t.repo ? L("交给 agent，在 {repo} 里做", "Hand to an agent, working in {repo}", { repo: t.repo.split("/").pop() ?? "" }) : L("交给 agent；工作目录由秘书挑", "Hand to an agent; the secretary picks the folder")} onClick={async () => (await save()) && go("agent", "agree", { id: t.id, how: "agent" })}>
            {busy === "agent" ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}{L("同意，交给 agent 做", "Agree, hand to an agent")}
          </Button>
        </div>
      )}
      {err && <p role="alert" className="text-[12px] text-bad">{err}</p>}
    </div>
  );
}

/**
 * Answering whoever asked for this task (local/assign.ts replyOrigin): 回复 says something, 回复并交付 hands it over
 * for them to accept — only a person delivers, after looking at the work themselves.
 */
function ReplyBox({ t, act }: { t: Task; act: Act }) {
  const { busy, err, go } = useAction(act);
  const draft = t.assigned?.draft ?? "";
  const [text, setText] = useState(draft);
  // The worker's delivery note (reply_requester) fills an empty box, also when it comes while the card is open
  useEffect(() => {
    if (draft) setText((x) => x.trim() ? x : draft);
  }, [draft]);
  const delivered = t.assigned?.state === "delivered" || t.assigned?.state === "done";
  const send = async (deliver: boolean) => (await go(deliver ? "deliver" : "say", "replyOrigin", { id: t.id, text, deliver })) && setText("");
  return (
    <div className="space-y-1.5">
      <p className="text-[12px] text-muted-foreground">
        {delivered
          ? L("已交付给 {who}，等对方验收；还可以接着回复", "Delivered to {who}, awaiting their review; you can still reply", { who: t.assigned?.by ?? L("发起人", "the requester") })
          : draft && text === draft
            ? L("agent 写好了交付说明，交付时一起发给 {who}（可以先改）", "The agent wrote delivery notes, sent to {who} on delivery (you can edit them)", { who: t.assigned?.by ?? L("发起人", "the requester") })
            : L("回复 {who}；看过 worker 的结果、觉得完成了，点「标为已交付」（不用写字）", "Reply to {who}; once the worker's result looks done, click “Mark delivered” (no text needed)", { who: t.assigned?.by ?? L("发起人", "the requester") })}
      </p>
      <textarea
        rows={draft && text === draft ? 6 : 2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={L("写给 {who} 的话", "Message to {who}", { who: t.assigned?.by ?? L("发起人", "the requester") })}
        className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]"
      />
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={!text.trim() || !!busy} onClick={() => send(false)}>
          {busy === "say" ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}{L("回复", "Reply")}
        </Button>
        {!delivered && (
          <Button disabled={!!busy} title={L("完成了：交给发起人验收。框里有字就一起发过去", "Done: hand it to the requester to review. Text in the box goes along")} onClick={() => send(true)}>
            {busy === "deliver" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            {text.trim() ? L("回复并交付", "Reply and deliver") : L("标为已交付", "Mark delivered")}
          </Button>
        )}
      </div>
      {err && <p role="alert" className="text-[12px] text-bad">{err}</p>}
    </div>
  );
}

/**
 * Something a worker asked of the user (an ask), in its own drawer: a step to do (with what to hand back: a value, a
 * secret through Gerdr's password box), a decision, several questions. Opened from the task's 等你 line when the chat's
 * card can't do it (a secret, an expired link to redo), or by a link (?open=a5). Answered or taken back: its record.
 */
function AskCard({ a: t, by, act, onGo }: { a: Ask; by: Task; act: Act; onGo: (id: string) => void }) {
  const { busy, err, go } = useAction(act);
  const [value, setValue] = useState("");
  const [secretAsked, setSecretAsked] = useState(false);
  const [saved, setSaved] = useState(false);
  const kind = t.handBack.kind;
  // A secret can only be handed back once it exists (or, on an old Gerdr, once the user says they ran the command)
  useEffect(() => {
    if (kind === "secret" && t.handBack.name) secretNames().then((n) => setSaved(n.includes(t.handBack.name!)), () => {});
  }, [kind, t.handBack.name, secretAsked]);
  const complete = (v?: string) => go("complete", "complete", { id: t.id, value: v ?? (kind === "value" || kind === "choice" ? value : undefined) });
  if (kind === "questions") return <Questions a={t} by={by} act={act} onGo={onGo} />;
  if (t.status !== "open")
    return (
      <Card>
        <BackToChat by={by} onGo={onGo} />
        <h3 className="text-[14px] font-medium">{t.title}</h3>
        {t.steps && <Steps text={t.steps} />}
        <p className="text-[12px] whitespace-pre-wrap text-muted-foreground">
          {t.status === "done" ? (kind === "secret" ? L("已存好密钥", "Secret saved") : t.handedBack ? L("已处理：{v}", "Handled: {v}", { v: t.handedBack }) : L("已处理", "Handled")) : t.dropReason ? L("已撤回：{r}", "Withdrawn: {r}", { r: t.dropReason }) : L("已撤回", "Withdrawn")}
        </p>
      </Card>
    );
  if (kind === "choice") return <Decision a={t} by={by} busy={busy} err={err} onPick={complete} onDrop={() => go("drop", "dropAsk", { id: t.id })} onGo={onGo} />;
  return (
    <Card>
      <BackToChat by={by} onGo={onGo} />
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-[14px] font-medium">
          {t.urgent && <AlertTriangle className="mr-1 inline size-3.5 text-warn" />}
          {t.title}
        </h3>
        {t.expiresAt ? <Expiry at={t.expiresAt} className="shrink-0 text-[12px]" /> : t.minutes ? <span className="shrink-0 text-[12px] text-muted-foreground">{L("约 {n} 分钟", "~{n} min", { n: t.minutes })}</span> : null}
      </div>
      <p className="text-[11px] text-muted-foreground">{by.id} {by.title} {L("在等这一步", "is waiting on this step")}</p>
      {t.steps && <Steps text={t.steps} />}
      {t.verify && <p className="text-[12px] text-muted-foreground">{L("做完后 agent 会核验：", "The agent will verify afterwards: ")}{t.verify}</p>}
      <div className="space-y-2">
        {kind === "value" && (
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={L("交回：{what}（不要填密码）", "Hand back: {what} (no passwords)", { what: t.handBack.label || L("一个值", "a value") })} className="h-8 w-full rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]" />
        )}
        {kind === "secrets" && <p className="text-[12px] text-muted-foreground">{t.handBack.secrets?.fields.every((f) => f.held) ? L("在对话里的卡片上点同意。", "Agree on the card in the chat.") : L("密钥在对话里的卡片上填。", "Fill in the secrets on the card in the chat.")}</p>}
        {kind === "secret" && (
          <div className="space-y-1 rounded-md bg-muted px-3 py-2 text-[12px] text-muted-foreground">
            <p>
              {L("要交回的是密钥「", "This hands back the secret “")}{t.handBack.label || t.handBack.name}{L("」，存成 ", "”, saved as ")}<span className="font-mono">{t.handBack.name}</span>{L("，页面和 agent 都看不到值。", "; neither the page nor the agent sees its value.")}
            </p>
            {secretAsked && (
              <p>
                {L("没弹出输入框（Gerdr 还是旧版）的话，在终端运行 ", "No input box popped up (an older Gerdr)? Run ")}<span className="font-mono">gerdr work secret set {t.handBack.name}</span>{L(" 再点「完成」。", " in a terminal, then click “Done”.")}
              </p>
            )}
          </div>
        )}
        {err && <p role="alert" className="text-[12px] text-bad">{err}</p>}
        {t.expiresAt && t.expiresAt < Date.now() && (
          <div className="flex items-center justify-between gap-2 rounded-md bg-warn/10 px-3 py-2 text-[12px] text-warn">
            <span>{L("链接 / 验证码已经过期了。", "The link / code has expired.")}</span>
            <Button variant="outline" disabled={!!busy} onClick={() => go("redo", "redo", { id: t.id })}>
              {busy === "redo" ? <Loader2 className="size-3.5 animate-spin" /> : null}{L("让它重新生成", "Have it regenerate")}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <DropButton busy={!!busy} onDrop={() => go("drop", "dropAsk", { id: t.id })} />
          {kind === "secret" && (
            <Button
              variant="outline"
              disabled={!!busy || !t.handBack.name}
              onClick={async () => {
                setSecretAsked(true);
                if (await askSecret(t.handBack.name!, { label: t.handBack.label || t.title, note: t.steps })) await complete();
              }}
            >
              <KeyRound className="size-3.5" />
              {L("输入密钥", "Enter secret")}
            </Button>
          )}
          {kind !== "secrets" && (kind !== "secret" || saved || secretAsked) && (
            <Button disabled={!!busy || (kind === "value" && !value.trim())} onClick={() => complete()}>
              {busy === "complete" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {kind === "secret" && !saved ? L("已存好，完成", "Saved, done") : L("完成", "Done")}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

/**
 * Several things one worker needs decided or given, as one item: it can't go on until all are answered, so they're
 * answered here together; each answer is kept as it's given, and the worker hears them all once the last is in. An
 * answer can be changed (before the last one nobody has acted on it; after, the worker is told what changed).
 */
function Questions({ a: t, by, act, onGo }: { a: Ask; by: Task; act: Act; onGo: (id: string) => void }) {
  const { busy, err, go } = useAction(act);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const qs = (t.questions ?? []).filter((q) => !q.dropped);
  const left = qs.filter((q) => !q.answer).length;
  const answer = async (q: { id: string }, v: string) => {
    if (await go(`q${q.id}`, "answerQuestion", { id: t.id, q: q.id, value: v })) {
      setDraft((d) => ({ ...d, [q.id]: "" }));
      setEditing((e) => ({ ...e, [q.id]: false }));
    }
  };
  return (
    <Card>
      <BackToChat by={by} onGo={onGo} />
      <h3 className="text-[14px] font-medium">{t.title}</h3>
      <p className="text-[12px] text-muted-foreground">{left ? L("还有 {n} 个要你答；都答完 worker 一次收到全部答案", "{n} left to answer; the worker gets all answers at once when done", { n: left }) : L("都答了", "All answered")}</p>
      <ol className="space-y-3">
        {qs.map((q, i) => {
          const open = !q.answer || editing[q.id];
          return (
            <li key={q.id} className={clsx("space-y-2 rounded-lg border p-3", !q.answer && "border-warn/50")}>
              <p className="text-[13px] font-medium">
                {i + 1}. {q.title}
              </p>
              {q.steps && <Steps text={q.steps} />}
              {!open ? (
                <div className="flex items-center gap-2 text-[12px]">
                  <Check className="size-3.5 shrink-0 text-ok" />
                  <span className="min-w-0 flex-1 whitespace-pre-wrap">{q.answer}</span>
                  <button className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => setEditing((e) => ({ ...e, [q.id]: true }))}>
                    {L("改答案", "Change")}
                  </button>
                </div>
              ) : q.kind === "choice" && q.multi ? (
                <MultiPick options={q.options ?? []} placeholder={q.placeholder} answer={q.answer} busy={busy === `q${q.id}`} disabled={!!busy} onSubmit={(v) => answer(q, v)}>
                  {q.answer && (
                    <Button variant="ghost" onClick={() => setEditing((e) => ({ ...e, [q.id]: false }))}>
                      {L("不改", "Keep")}
                    </Button>
                  )}
                </MultiPick>
              ) : (
                <div className="space-y-1.5">
                  {q.kind === "choice" &&
                    (q.options ?? []).map((o) => (
                      <button
                        key={o}
                        disabled={!!busy}
                        className={clsx("block w-full rounded-md border px-3 py-2 text-left text-[13px] hover:bg-accent", q.answer === o && "border-ok")}
                        onClick={() => answer(q, o)}
                      >
                        {o}
                      </button>
                    ))}
                  <div className="flex gap-2">
                    {/* A textarea: an answer can be a few sentences. Enter sends, Shift+Enter is a new line, an input
                        method's Enter (picking a word) sends nothing */}
                    <textarea
                      rows={1}
                      value={draft[q.id] ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, [q.id]: e.target.value }))}
                      placeholder={q.placeholder ? q.placeholder : q.kind === "choice" ? L("其他，自己写…（Shift+Enter 换行）", "Other, write your own… (Shift+Enter for a new line)") : L("交回：{what}（不要填密码）", "Hand back: {what} (no passwords)", { what: q.label || L("一个值", "a value") })}
                      className="field-sizing-content max-h-40 min-h-8 min-w-0 flex-1 resize-none rounded-md border bg-background px-2 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]"
                      onKeyDown={(e) => {
                        if (!isSubmitEnter(e)) return;
                        e.preventDefault();
                        if (draft[q.id]?.trim()) answer(q, draft[q.id]);
                      }}
                    />
                    <Button disabled={!!busy || !draft[q.id]?.trim()} onClick={() => answer(q, draft[q.id])}>
                      {busy === `q${q.id}` ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                      {q.answer ? L("改成这个", "Change to this") : L("答", "Answer")}
                    </Button>
                    {q.answer && (
                      <Button variant="ghost" onClick={() => setEditing((e) => ({ ...e, [q.id]: false }))}>
                        {L("不改", "Keep")}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {err && <p role="alert" className="text-[12px] text-bad">{err}</p>}
      {t.status === "open" && (
        <div className="flex justify-end">
          <DropButton busy={!!busy} onDrop={() => go("drop", "dropAsk", { id: t.id })} />
        </div>
      )}
    </Card>
  );
}

/** The task whose worker asked this: a way back to its conversation, for the context. */
function BackToChat({ by, onGo }: { by: Task; onGo: (id: string) => void }) {
  if (!by.session) return null;
  return (
    <button onClick={() => onGo(by.id)} className="inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
      <MessageSquare className="size-3.5 shrink-0" />
      <span className="truncate">{L("回到 {id} 的对话：", "Back to {id}'s conversation: ", { id: by.id })}{by.title}</span>
    </button>
  );
}

/**
 * A decision a worker left on the board (ask_human with options): no hurry, no chat waiting on it. Picking an option,
 * or writing one's own, sends it to the worker, which carries on.
 */
function Decision({ a: t, by, busy, err, onPick, onDrop, onGo }: { a: Ask; by: Task; busy: string; err: string; onPick: (v: string) => void; onDrop: () => void; onGo: (id: string) => void }) {
  const [own, setOwn] = useState("");
  return (
    <Card>
      <BackToChat by={by} onGo={onGo} />
      <h3 className="text-[16px] font-medium">{t.title}</h3>
      <p className="text-[11px] text-muted-foreground">{by.id} {by.title} {L("在等这个决定", "is waiting on this decision")}</p>
      {t.steps && <Steps text={t.steps} />}
      {t.handBack.multi ? (
        <MultiPick options={t.handBack.options ?? []} busy={busy === "complete"} disabled={!!busy} onSubmit={onPick} />
      ) : (
        <div className="space-y-1.5">
          {(t.handBack.options ?? []).map((o, i) => (
            <button key={i} disabled={!!busy} onClick={() => onPick(o)} className="flex w-full gap-2 rounded-lg border p-2.5 text-left text-[13px] hover:border-ring hover:bg-accent disabled:opacity-50">
              <span className="shrink-0 font-mono text-muted-foreground">{i + 1}</span>
              <span className="whitespace-pre-wrap">{o}</span>
            </button>
          ))}
          <div className="flex gap-2">
            <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder={L("其他，自己写…", "Other, write your own…")} onKeyDown={(e) => isSubmitEnter(e) && own.trim() && onPick(own.trim())} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]" />
            <Button disabled={!own.trim() || !!busy} onClick={() => onPick(own.trim())}>
              {busy === "complete" ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}{L("就这样定", "Go with this")}
            </Button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="text-[12px] text-bad">{err}</p>}
      <div className="flex justify-end">
        <DropButton busy={!!busy} onDrop={onDrop} />
      </div>
    </Card>
  );
}

/**
 * A decision where several options may be picked (ask_human multi): a click ticks, the button sends the ticked ones
 * (in the options' order) and anything written, one per line — the same shape the chat card sends. A click that
 * answered at once is what made the user lose a multiple choice to its first pick (t32, 2026-11-05).
 */
function MultiPick({ options, placeholder, answer, busy, disabled, onSubmit, children }: { options: string[]; placeholder?: string; answer?: string; busy: boolean; disabled: boolean; onSubmit: (v: string) => void; children?: React.ReactNode }) {
  const was = answer ? answer.split("\n") : [];
  const [on, setOn] = useState(() => options.filter((o) => was.includes(o)));
  const [own, setOwn] = useState(() => was.filter((x) => !options.includes(x)).join(L("；", "; ")));
  const picked = [...options.filter((o) => on.includes(o)), ...(own.trim() ? [own.trim()] : [])];
  const submit = () => picked.length && onSubmit(picked.join("\n"));
  return (
    <div className="space-y-1.5">
      {options.map((o, i) => {
        const ticked = on.includes(o);
        return (
          <button
            key={i}
            disabled={disabled}
            aria-pressed={ticked}
            onClick={() => setOn((x) => (ticked ? x.filter((y) => y !== o) : [...x, o]))}
            className={clsx("flex w-full gap-2 rounded-lg border p-2.5 text-left text-[13px] hover:border-ring hover:bg-accent disabled:opacity-50", ticked && "border-ok bg-ok/10")}
          >
            <span className={clsx("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border", ticked && "border-ok bg-ok text-background")}>{ticked && <Check className="size-3" />}</span>
            <span className="whitespace-pre-wrap">{o}</span>
          </button>
        );
      })}
      <div className="flex gap-2">
        <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder={placeholder || L("其他，自己写…（可以和上面的一起交）", "Other, write your own… (can go with the ones above)")} onKeyDown={(e) => isSubmitEnter(e) && submit()} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]" />
        <Button disabled={!picked.length || disabled} onClick={submit}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
          {picked.length ? L("交这 {n} 项", "Submit {n}", { n: picked.length }) : L("先勾选", "Pick some first")}
        </Button>
        {children}
      </div>
    </div>
  );
}

/** What an ask / question says, in the chat's Markdown (links, local videos and images shown, code). */
function Steps({ text }: { text: string }) {
  return <Md className="rounded-md bg-muted/60 px-3 py-2">{text}</Md>;
}

function DoneDetail({ t: card, act }: { t: Task; act?: Act }) {
  // The board's copy of a finished task is slim (local/tasks.ts slim: no notes, the brief cut): the whole task when opened
  const [full, setFull] = useState<Task | null>(null);
  useEffect(() => {
    let on = true;
    run<Task>("tasks.get", { id: card.id }).then(
      (x) => on && setFull(x),
      () => {},
    );
    return () => {
      on = false;
    };
  }, [card.id, card.updatedAt]);
  const t = full?.id === card.id ? { ...card, notes: full.notes, prompt: full.prompt } : card;
  return (
    <div className="space-y-3">
      <h3 className={clsx("text-[16px] font-medium", t.status === "dropped" && "text-muted-foreground line-through")}>{t.title}</h3>
      <div className="flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
        {t.repo && <span>{t.repo.split("/").pop()}</span>}
        {(t.agent || t.model) && <span>· {[t.agent, t.model].filter(Boolean).join(" / ")}</span>}
        {t.from && <span>· {L("拆自", "Split from")} {t.from}</span>}
        {t.createdAt ? <span>· {createdFull(t.createdAt)}</span> : null}
        <span>· {t.status === "dropped" ? L("放弃于", "Dropped") : L("完成于", "Done")} {day(t.doneAt ?? t.updatedAt)}</span>
      </div>
      {t.summary && <Md>{t.summary}</Md>}
      <Links t={t} />
      {t.notes?.map((n) => (
        <p key={n.at} className="text-[12px] whitespace-pre-wrap text-muted-foreground">
          {txt(n.text)}
        </p>
      ))}
      {t.prompt && (
        <details className="text-[12px] text-muted-foreground">
          <summary className="cursor-pointer">{L("派活时的说明", "Brief at assignment")}</summary>
          <p className="mt-1 whitespace-pre-wrap">{t.prompt}</p>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {t.session && (
          <Button variant="outline" className="text-[12px]" onClick={() => openChat(t.session!, t.id)}>
            <MessageSquare className="size-3.5" />
            {L("打开对话", "Open conversation")}
          </Button>
        )}
        {t.status === "dropped" && act && (
          <Button variant="outline" className="text-[12px]" title={L("撤销放弃：回到放弃前的样子", "Undo the drop: back to how it was")} onClick={() => void act("restore", { id: t.id })}>
            <Undo2 className="size-3.5" />
            {L("恢复这个任务", "Restore this task")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** How long what an ask needs still works (a sign-in link): re-drawn every 30 s; past it, "已过期". */
function Expiry({ at, className }: { at: number; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const left = Math.round((at - Date.now()) / 60_000);
  return <span className={clsx(left <= 0 ? "text-bad" : left <= 5 ? "text-warn" : "text-muted-foreground", className)}>{left <= 0 ? L("已过期", "Expired") : L("还剩 {n} 分钟", "{n} min left", { n: left })}</span>;
}

/**
 * 不用了 on an ask: the worker is told it isn't needed (tasks.dropAsk). Two clicks instead of window.confirm (the
 * browser's own box, unthemed and in English); arms for 3 seconds.
 */
function DropButton({ busy, onDrop }: { busy: boolean; onDrop: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <Button variant="ghost" className={clsx("text-[12px]", armed ? "text-bad" : "text-muted-foreground")} title={L("不用做了：告诉它换个做法", "Not needed: tell it to try another way")} disabled={busy} onClick={() => (armed ? onDrop() : setArmed(true))}>
      {armed ? L("确定不用了？", "Sure, not needed?") : L("不用了", "Not needed")}
    </Button>
  );
}

const input = "h-9 w-full rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]";

function NewTask({ onClose, act }: { onClose: () => void; act: Act }) {
  const [f, setF] = useState({ prompt: "", repo: "", agent: "", model: "", effort: "", mode: "" });
  const [files, setFiles] = useState<Attachment[]>([]);
  const { busy, err, go } = useAction(act);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  useEffect(() => {
    run<AgentInfo[]>("tasks.agents").then(setAgents, () => {});
  }, []);
  const mentions = mentionsOf(f.prompt, agents);
  const submit = async (start: boolean) => {
    // Every task is for an agent; 只记下 keeps it in 待办 (the user's own to-do too) until they send it out
    const body = { prompt: f.prompt, repo: f.repo, agent: f.agent || undefined, model: f.model || undefined, effort: f.effort || undefined, mode: f.mode || undefined, mentions: mentions.length ? mentions.map((a) => a.id) : undefined, start, attachments: files.filter((a) => a.path).map((a) => ({ path: a.path, name: a.name, mime: a.mime })) };
    if (await go(start ? "start" : "add", "add", body)) onClose();
  };
  const ok = !uploading(files) && (f.prompt.trim() || files.length);
  return (
    <TaskDialog title={L("新任务", "New task")} onClose={onClose} busy={!!busy} err={err}>
        <>
            <TaskBox
              agents={agents}
              value={f.prompt}
              onChange={(prompt) => setF({ ...f, prompt })}
              files={files}
              onFiles={setFiles}
              onSubmit={() => ok && !busy && void submit(true)}
              className={clsx(input, "h-40 resize-y py-2 leading-relaxed")}
              placeholder={L("要它做什么：目标、范围、做完的标准（截图可以直接粘贴；输入 @ 点名 agent；回车派出，Shift+回车换行）", "What to do: goal, scope, what done looks like (paste screenshots; type @ to name an agent; Enter assigns, Shift+Enter for a new line)")}
              below={
                mentions.length > 0 && (
                  <p className="text-[12px] text-muted-foreground">
                    {L("交给", "To")} {mentions.map((a) => a.name).join(L("、", ", "))}
                    {mentions.length > 1 ? L("：由派活的对话安排怎么分、谁用什么模型", ": the assigning conversation decides who does what, with which model") : ""}
                  </p>
                )
              }
            />
            {/* Where and as whom, as the chat's composer picks them (2026-12-04: three bare text fields were hard to use) */}
            <div className="-ml-1.5 flex flex-wrap items-center gap-1">
              <RepoBar repo={f.repo} onChange={(patch) => setF({ ...f, ...patch })} />
              <WhoBar t={f} onChange={(patch) => setF({ ...f, ...patch })} />
            </div>
          </>
        <div className="flex items-center justify-end gap-2">
          {/* The way past the secretary, for someone who came here wanting to talk to a worker themselves */}
          <button
            className="mr-auto text-[12px] text-muted-foreground hover:text-foreground"
            title={L("不经过秘书：自己选目录和 agent，直接跟它说", "Skip the secretary: pick the folder and agent yourself and talk to it")}
            onClick={() => (onClose(), newCodeTab())}
          >
            {L("直接开始", "Start directly")} ⌘T
          </button>
          <Button variant="outline" disabled={!ok || !!busy} title={L("放进待办，先不派出去", "Put it in To do without assigning")} onClick={() => submit(false)}>
            {L("只记下", "Just note it")}
          </Button>
          <Button disabled={!ok || !!busy} onClick={() => submit(true)}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            {L("创建并派出", "Create and assign")}
          </Button>
        </div>
    </TaskDialog>
  );
}


// The bubble's words, read or edited, at one size: the chat's own message size (Gerdr's --gerdr-font), as the worker's
// chat will draw them. 16px on an iPhone, both ways: below it WebKit zooms into the box being edited. Set on the
// bubble, not only on Md: Gerdr's .gerdr-md has an unlayered `font-size: 1em` that beats the class, so the read bubble
// took the column's text-sm while the edit box had this (the person, 2026-12-14). Its line height is .gerdr-md's 1.7
const bubbleSize = "text-[length:var(--gerdr-font,14px)] max-md:supports-[-webkit-touch-callout:none]:text-[16px]";

// A sent bubble, as the worker's chat draws the person's message. `is-user` is the class Gerdr's chat styles hang the
// Markdown in it on (quotes, list marks, code, tables in the bubble's own colour): without it a quote stayed the grey
// of a page, unreadable on the blue until the chat took the pane (the person, 2026-12-28)
const sentBubble = "is-user bg-brand text-white dark:bg-brand/70 [&_a]:underline";

/**
 * A brief cut where each follow-up starts: a paragraph opening "补充…" / "Addendum…" or "<who> 接着说：" / "<who> went
 * on:" (local/_main.ts followUp; the same as superagent.ts FOLLOW_UP).
 */
function splitFollowUps(text: string): string[] {
  return text
    .split(/\n\s*\n(?=补充[（(：:]|[^\n]{0,60}?接着说[：:]|Addendum[ (:]|[^\n]{0,60}?went on:)/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/**
 * A bubble's words, cut at a height with 展开全部 when longer; measured, not guessed from its lines. Sent: all of them,
 * as the worker's chat draws them, or the bubble jumps to its full height when that chat takes the pane.
 */
function Folded({ text, sent }: { text: string; sent: boolean }) {
  const [unfolded, setOpen] = useState(false);
  const open = unfolded || sent;
  const quote = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = quote.current;
    if (!el) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <>
      <div ref={quote} className={clsx(!open && "max-h-72 overflow-hidden")}>
        <Md chat user className={bubbleSize}>
          {text}
        </Md>
      </div>
      {!sent && (cut || open) && (
        <button className="mt-1 text-[12px] text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen(!open)}>
          {open ? L("收起", "Show less") : L("展开全部", "Show all")}
        </button>
      )}
    </>
  );
}

/** Gerdr's chat composer for a page with no conversation yet (core DraftComposer); absent on a Gerdr before it. */
type DraftContent = ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string } | { type: "resource_link"; uri: string; name: string })[];
const gc = core as unknown as {
  DraftComposer?: (p: {
    id: string;
    submit: (c: DraftContent) => Promise<void>;
    agent?: string;
    cwd?: string;
    placeholder?: string;
    bar?: React.ReactNode;
    actions?: React.ReactNode;
    top?: React.ReactNode;
    sendLabel?: string;
    initialText?: string;
    handle?: (h: { focus(): void } | null) => void;
  }) => React.ReactNode;
  useDraftText?: (id: string) => string;
  setDraftText?: (id: string, text: string) => void;
};
const DraftComposer = gc.DraftComposer;
const useDraftText = gc.useDraftText ?? ((_id: string) => "");
const setDraftText = (id: string, text: string) => gc.setDraftText?.(id, text);
/** The words of what the composer sent: its text, without the "[Image #n]" labels it puts before each image. */
const noteOf = (c: DraftContent) =>
  c
    .filter((b): b is { type: "text"; text: string } => b.type === "text" && !/^\[Image #\d+\]$/.test(b.text))
    .map((b) => b.text)
    .join("\n");
/** Its images and files as the task's attachments: inline images uploaded to Gerdr's machine, files by their path. */
async function filesOf(c: DraftContent) {
  const out: { path: string; name: string; mime?: string }[] = [];
  let n = 0;
  for (const b of c) {
    if (b.type === "resource_link") {
      const path = b.uri.replace(/^file:\/\//, "");
      out.push({ path, name: b.name || path.slice(path.lastIndexOf("/") + 1) });
    } else if (b.type === "image") {
      const bytes = Uint8Array.from(atob(b.data), (ch) => ch.charCodeAt(0));
      const name = `image-${++n}.${b.mimeType.split("/")[1] || "png"}`;
      out.push({ path: await upload(new File([bytes], name, { type: b.mimeType })), name, mime: b.mimeType });
    }
  }
  return out;
}

/** Gerdr's showInCodeView with `inPane` (a Gerdr before it ignores the option and opens the conversation as usual). */
const putInPane = (session: string, pane?: string) =>
  (core as unknown as { showInCodeView?: (s: string, r?: string, o?: { inPane?: string }) => void }).showInCodeView?.(session, undefined, pane ? { inPane: pane } : undefined);

/**
 * Gerdr's startInPane: the pane is the worker's conversation from the moment it is handed out, its first message said,
 * and the real one takes over in it. This page drew that itself before (`sent`, for a Gerdr without it): the swap to
 * the real chat showed an empty "loading" one, then the words laid out a little differently (the person, 2026-12-30).
 */
const startInPane = (core as unknown as {
  startInPane?: (
    pane: string,
    o: { text: string; cwd: string; title?: string; files?: { path: string; name: string; mime?: string }[]; agent?: string; mode?: string; model?: string; effort?: string },
    start: () => Promise<string | undefined>,
  ) => Promise<boolean>;
}).startInPane;

/**
 * A 待办 as a conversation not started yet, in a pane of Code (pages/todo/[id].tsx): what it's about as the first
 * message's bubble, and under it the chat's composer (folder, mode, model; Enter assigns). Assigned, the pane becomes
 * its worker's conversation in the same spot, whose first message is that bubble with the composer's words after it
 * (local/tasks.ts start: prompt + remark). The person, 2026-12-11: 「派发了之后，就进入到 worker 界面，无缝进入」 — the
 * drawer over the window closed and a pane opened elsewhere, which read as being taken somewhere else.
 */
export function TodoChat({ t, byId, act, pane }: { t: Task; byId: Record<string, Task>; act: Act; pane?: string }) {
  openChat = (session) => showInCodeNow(session);
  const { busy, err, go } = useAction(act);
  const touch = matchMedia("(hover: none)").matches;
  // Handed out (here, by its ▶ in the list, or by the secretary): this pane becomes its worker's conversation
  useEffect(() => {
    if (t.session && t.status !== "todo") putInPane(t.session, pane);
  }, [t.session, t.status]);
  const editable = t.status === "todo" && !t.routing && !t.session && !t.reroute;
  // What it's about is the bubble, whoever wrote it; the box under it is the person's notes (remark), sent after it
  // (local/tasks.ts start: prompt + remarkOf). The person's own words were the box itself once, as a new
  // conversation's composer holds its first message: a long one filled half a phone with a box and left the page
  // above it empty (the person, 2026-12-12). A sender's words stay as they came; the person's own can be edited in
  // the bubble (编辑)
  const quoted = !!t.origin && !t.assigned;
  const brief = t.prompt ?? t.title;
  const canEdit = editable && !quoted;
  const [text, setText] = useState(t.remark ?? "");
  // Gerdr's own chat composer (core DraftComposer): images, paste, the add-ons (voice), drafts, ⌘S, as in a chat (the
  // person, 2026-12-14). Its words live in Gerdr's drafts under the pane's id, not in `text`; the textarea below is for
  // a Gerdr without it
  const draftKey = pane ?? `todo:${t.id}`;
  const draftText = useDraftText(draftKey);
  const who = useWho(t);
  const boxText = DraftComposer ? draftText : text;
  const composerHandle = useRef<{ focus(): void } | null>(null);
  // The bubble being edited: its words, or null
  const [edit, setEdit] = useState<string | null>(null);
  const [reply, setReply] = useState(t.replyDraft ?? "");
  // 派出去时发 (ReplyArea): off sends no reply on assigning, the words kept for switching it back on
  const [replyOn, setReplyOn] = useState(!!(t.replyDraft ?? "").trim());
  // The secretary may redraft the reply while the page is open (settings aiReply): taken in until the person types
  const typed = useRef(false);
  useEffect(() => {
    if (typed.current || t.replyDraft === undefined) return;
    setReply(t.replyDraft);
    setReplyOn(!!t.replyDraft.trim());
  }, [t.replyDraft]);
  // What was sent, drawn as the bubble until the worker's conversation takes the pane
  const [sent, setSent] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Focused once, as the page opens: a ref made anew each render refocused it on every render, taking the caret from
  // the bubble being edited and the reply box (each keystroke there renders)
  const composerRef = useCallback((el: HTMLTextAreaElement | null) => {
    box.current = el;
    focusOnOpen(el);
  }, []);
  const grow = (el: HTMLTextAreaElement | null, share: number) => {
    if (!el) return;
    el.style.height = "auto";
    const max = Math.round(window.innerHeight * share);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  };
  useLayoutEffect(() => grow(box.current, 0.3), [text]);
  const editBox = useRef<HTMLTextAreaElement>(null);
  // The composer acts like the chat's (Gerdr's ChatView): focused when this pane gets the keyboard, a click on the
  // page's empty space puts the caret there (the person, 2026-12-14). A key typed with no box focused doesn't go to it:
  // that stole Space from the page and its players, and the person had it removed from both (2026-12-25). Not on a touch screen, where focusing pops the keyboard up. A Gerdr from before usePaneFocused: none of it
  const focused = (core as unknown as { usePaneFocused?: () => boolean }).usePaneFocused?.() ?? false;
  const typing = () => {
    const a = document.activeElement as HTMLElement | null;
    return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || !!a.closest("[role=dialog],[role=menu]"));
  };
  const toComposer = () => {
    if (touch) return;
    if (composerHandle.current) return composerHandle.current.focus();
    const el = box.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  };
  useEffect(() => {
    if (!focused || touch) return;
    if (!typing()) toComposer();
    const refocus = () => !typing() && toComposer();
    window.addEventListener("gerdr:refocus", refocus);
    return () => window.removeEventListener("gerdr:refocus", refocus);
  }, [focused]);
  const clickToType = (e: React.MouseEvent) => {
    if (e.button !== 0 || touch) return;
    if ((e.target as HTMLElement).closest("button,a,input,textarea,select,summary,label,video,audio,img,[role=button],[role=menuitem],[role=switch],[contenteditable=true]")) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return; // selecting text to copy
    toComposer();
  };
  // Focused as editing starts, the caret at the end
  const editRef = useCallback((el: HTMLTextAreaElement | null) => {
    editBox.current = el;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useLayoutEffect(() => grow(editBox.current, 0.6), [edit]);
  const remarkDirty = editable && boxText.trim() !== (t.remark ?? "").trim();
  const briefDirty = canEdit && edit !== null && !!edit.trim() && edit.trim() !== brief.trim();
  const saving = useRef<Promise<boolean> | null>(null);
  // note: the words to keep as the notes (the composer's, as sent: it has emptied itself by then); files: added to the
  // task's attachments
  const save = (note = boxText, files: { path: string; name: string; mime?: string }[] = []) => {
    if (saving.current && !files.length && note === boxText) return saving.current;
    const v = note.trim();
    const e = edit?.trim() ?? "";
    const noteDirty = editable && v !== (t.remark ?? "").trim();
    const p = (async () => {
      if (!noteDirty && !briefDirty && !files.length) return true;
      return !!(await go("edit", "edit", {
        id: t.id,
        ...(noteDirty ? { remark: v } : {}),
        ...(briefDirty ? { title: firstLine(e) || t.title, prompt: e } : {}),
        ...(files.length ? { attachments: [...(t.attachments ?? []), ...files] } : {}),
      }));
    })().finally(() => (saving.current = null));
    saving.current = p;
    return p;
  };
  const doneEditing = async () => {
    if (await save()) setEdit(null);
  };
  // Closed with words not saved yet (⌘W, the pane's ×: a focused box taken out of the page gets no blur): saved as it
  // goes, so ⇧⌘T or opening it again finds them. Not after it was handed out (sent): they went with it
  const last = useRef({ text: boxText, edit, remarkDirty, briefDirty, sent, id: t.id, title: t.title });
  last.current = { text: boxText, edit, remarkDirty, briefDirty, sent, id: t.id, title: t.title };
  useEffect(
    () => () => {
      const x = last.current;
      if (x.sent !== null || (!x.remarkDirty && !x.briefDirty)) return;
      const e = x.edit?.trim() ?? "";
      void act("edit", { id: x.id, ...(x.remarkDirty ? { remark: x.text.trim() } : {}), ...(x.briefDirty ? { title: firstLine(e) || x.title, prompt: e } : {}) }).catch(() => {});
    },
    [],
  );
  const foot = t.status === "todo" && !t.routing && t.assigned?.state !== "ask";
  const stepBusy = busy !== "" && busy !== "edit";
  const canStart = foot && !t.reroute && !stepBusy && sent === null && (edit === null || !!edit.trim());
  // content: what the chat composer sent (DraftComposer), its words and images; a throw puts them back in the box
  const start = async (content?: DraftContent) => {
    const fromBox = content !== undefined;
    if (!canStart) {
      if (fromBox) throw new Error(L("现在还不能派出去", "It can't be assigned yet"));
      return;
    }
    const note = (fromBox ? noteOf(content) : boxText).trim();
    const files = fromBox ? await filesOf(content) : [];
    if (!(await save(note, files))) {
      if (fromBox) throw new Error(L("没存上，再试一次", "Couldn't save, try again"));
      return;
    }
    // As the worker's first message will read (local/tasks.ts start: the brief, then remarkOf)
    const said = (edit?.trim() || brief) + (note ? `\n\n${L("## 我的备注", "## My note")}\n${note}` : "");
    const call = () => act("start", { id: t.id, ...(t.canReply ? { reply: replyOn ? reply : "" } : {}) });
    // With no repository the secretary finds one first, which takes a while: this page says so until there is a worker
    if (startInPane && pane && t.repo?.trim()) {
      // This page goes now: what it saves as it does (below) went with the task already
      last.current = { ...last.current, sent: said };
      try {
        await startInPane(
          pane,
          { text: said, cwd: t.repo.trim(), title: t.title, files: [...(t.attachments ?? []), ...files], ...who },
          async () => ((await call()) as { session?: string } | null)?.session,
        );
      } catch (e: any) {
        // The page is back, a new one, its box the one the words were sent from: thrown, the composer puts them back
        // there (before what was typed in the chat meanwhile) and says why
        if (fromBox) throw e;
        toastError?.(String(e?.message ?? e));
      }
      return;
    }
    setSent(said);
    setEdit(null);
    setText("");
    let out: unknown;
    try {
      out = await call();
    } catch (e: any) {
      setSent(null);
      if (!fromBox) setText(note);
      else setDraftText(draftKey, note);
      toastError?.(String(e?.message ?? e));
      return;
    }
    // Straight from the answer when it has the worker; otherwise the effect above, once the task list has it
    const session = (out as { session?: string } | null)?.session;
    if (session) putInPane(session, pane);
  };
  const reroute = async () => {
    const v = boxText.trim();
    if (!v || stepBusy) return;
    if (await go("reroute", "reroute", { id: t.id, feedback: v })) {
      setText("");
      setDraftText(draftKey, "");
      if (t.remark) void act("edit", { id: t.id, remark: "" });
    }
  };
  const bubbleText = sent ?? brief;
  // What came in after it was written down (local/_main.ts followUp: "<who> 接着说：…"; the secretary's own
  // "补充：…") is appended to the brief, so a long first message folded them all away under 展开全部 and the bubble
  // read as only the first message (the person, 2026-12-14). Each its own bubble, as messages sent one after another
  const parts = sent !== null ? [bubbleText] : splitFollowUps(bubbleText);
  // tasks.start routes a missing repo through Superagent. Show that even before routing reaches the list,
  // otherwise the first frame incorrectly announces a worker. Keep one status until the chat takes over.
  const progress = t.status !== "todo" ? null
    : t.reroute ? L("秘书在按你的意见重排：", "The secretary is reassigning per your feedback: ") + t.reroute.feedback
    : t.routing || (sent !== null && !t.repo?.trim()) ? assigningText()
    : sent !== null ? L("正在启动 worker", "Starting the worker")
    : null;
  // Who gets the reply: the sender as the event named them; an older card has only the message's title
  const replyTo = t.origin?.who || (t.origin?.title ? t.origin.title.split(/[:：]/)[0].slice(0, 40) : L("对方", "the sender"));
  const replyOpen = sent === null && !t.routing && !!(t.canReply || t.canMessage);
  // Inside the composer, a strip over its box: the reply goes out with what the composer sends (the person,
  // 2026-12-14). In the column only when there is no composer
  const inComposer = foot && !progress;
  const replyBox = replyOpen && (
    <ReplyArea
      t={t}
      act={act}
      to={replyTo}
      bare={inComposer}
      text={reply}
      setText={(v) => ((typed.current = true), setReply(v))}
      on={replyOn}
      setOn={setReplyOn}
      onSent={() => ((typed.current = true), setReply(""), setReplyOn(false))}
    />
  );
  // The composer's bottom row: where and as whom it goes out, saved on the card at once
  const composerBar = (
    <>
      <RepoBar repo={t.repo ?? ""} onChange={(patch) => void go("edit", "edit", { id: t.id, ...patch })} />
      <WhoBar t={t} onChange={(patch) => void go("edit", "edit", { id: t.id, ...patch })} />
    </>
  );
  const rerouteButton = editable && !t.assigned && (
    <Button
      variant="ghost"
      className="shrink-0 text-[12px] text-muted-foreground"
      disabled={!boxText.trim() || stepBusy || sent !== null}
      title={L("把框里的话交给秘书，它按你的意见重排（换仓库、拆开、换人）", "Hand the box's words to the secretary to reassign (another repository, split, someone else)")}
      onClick={() => void reroute()}
    >
      {busy === "reroute" ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5 md:hidden" />}
      <span className="max-md:sr-only">{L("让秘书重排", "Ask secretary to reassign")}</span>
    </Button>
  );
  const header = (toggle: React.ReactNode) => (
    // One line over the chat's column, so the bubble sits where the worker's chat will draw its first message
    <div className="flex items-center gap-2 px-3 py-1.5">
      <div className="min-w-0 flex-1">
        <Meta compact t={t} byId={byId} extra={progress ? null : <span>· {liveText(t)}</span>} />
      </div>
      {toggle}
      <TaskMenu t={t} act={act} />
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Status and menu (链路 in it) are in the pane's title bar, as a task's (CodeSection useCodePaneTag). A row of ours here
          made two bars with a ⋯ each, unlike a task's one (the person, 2026-12-31). An older Gerdr has only this one */}
      {!pageRows && <Trail header={header} task={t.id} version={t.updatedAt} onSession={(id) => openChat(id, t.id)} onTask={(id) => openTask(id)} />}
      <div className="min-h-0 flex-1 overflow-y-auto" onClick={clickToType}>
        <div className="mx-auto w-full max-w-[800px] space-y-4 px-4 pt-6 pb-6 text-sm">
          {pageRows && <Blockers t={t} byId={byId} />}
          {bubbleText && (
            // Its column as the chat's messages have it (95% of the page, the bubble 80% of that): the same lines, in place
            <div className="ml-auto flex w-full max-w-[95%] flex-col items-end gap-1">
              {/* Grey while it hasn't gone out, told apart from the person's sent messages (the person, 2026-12-12); the
                  chat's own colour once sent, as the worker's conversation will draw it. Not half transparent meanwhile:
                  dimming, then the chat's full one in its place, read as a flash (the person, 2026-12-24) */}
              <div className={clsx("min-w-0 rounded-[22px] px-4 py-2.5 leading-[1.5] [overflow-wrap:anywhere]", bubbleSize, "transition-colors duration-300", sent !== null ? sentBubble : "bg-muted text-foreground [&_a]:text-brand [&_a]:underline", edit !== null ? "w-[max(80%,280px)] max-w-full" : "w-fit max-w-[max(80%,280px)]")}>
                {edit !== null ? (
                  <textarea
                    ref={editRef}
                    value={edit}
                    onChange={(e) => setEdit(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") return void (e.preventDefault(), setEdit(null));
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return void (e.preventDefault(), void doneEditing());
                    }}
                    className={`block w-full resize-none bg-transparent ${bubbleSize} leading-[1.7] text-foreground outline-none`}
                  />
                ) : (
                  <Folded text={parts[0]} sent={sent !== null} />
                )}
              </div>
              {edit === null &&
                parts.slice(1).map((x, i) => (
                  <div key={i} className={clsx("mt-1 min-w-0 rounded-[22px] px-4 py-2.5 leading-[1.5] [overflow-wrap:anywhere]", bubbleSize, sent !== null ? sentBubble : "bg-muted text-foreground [&_a]:text-brand [&_a]:underline", "w-fit max-w-[max(80%,280px)]")}>
                    <Folded text={x} sent={sent !== null} />
                  </div>
                ))}
              {canEdit && sent === null && (
                <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                  {edit !== null ? (
                    <>
                      <button className="rounded-md px-2 py-1 hover:bg-muted hover:text-foreground" onClick={() => setEdit(null)}>
                        {L("取消", "Cancel")}
                      </button>
                      <button className="rounded-md px-2 py-1 text-foreground hover:bg-muted" disabled={!edit.trim() || busy === "edit"} onClick={() => void doneEditing()}>
                        {busy === "edit" ? <Loader2 className="inline size-3.5 animate-spin" /> : L("完成", "Done")}
                      </button>
                    </>
                  ) : (
                    <button className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground" onClick={() => setEdit(brief)}>
                      <Pencil className="size-3.5" />
                      {L("编辑", "Edit")}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {progress && (
            <p role="status" className="flex h-5 items-center gap-2 text-[13px] text-brand">
              <core.PixelLoader />
              <span className="min-w-0 flex-1 truncate" title={t.reroute?.feedback}>
                {progress}
              </span>
              {t.reroute?.router && (
                <button className="shrink-0 hover:underline" onClick={() => openChat(t.reroute!.router!)}>
                  {L("看它的对话", "See its conversation")}
                </button>
              )}
            </p>
          )}
          {t.summary && <Md>{t.summary}</Md>}
          <Links t={t} />
          {t.assigned?.state === "ask" && <AssignBox t={t} act={act} save={save} />}
          {t.assigned && t.assigned.state !== "ask" && !t.session && <ReplyBox t={t} act={act} />}
          {!replyOpen && <SentReplies t={t} />}
          {!inComposer && replyBox}
          {err && (
            <p role="alert" className="text-[12px] text-bad">
              {err}
            </p>
          )}
        </div>
      </div>
      {foot && !progress && (
        <div className="mx-auto w-full max-w-[800px] shrink-0 px-3 pb-3">
          {DraftComposer ? (
            <DraftComposer
              id={draftKey}
              handle={(h) => (composerHandle.current = h)}
              initialText={t.remark}
              agent={t.agent}
              cwd={t.repo}
              submit={(c) => start(c)}
              sendLabel={L("派出去", "Assign")}
              // The to-do's own text is what goes out; a note of the person's is optional (2026-12-14: an empty box
              // couldn't assign). Needs a Gerdr whose DraftComposer takes emptyOk; an older one ignores it
              emptyOk={canStart}
              placeholder={touch ? L("补充你的判断和约束", "Your take and constraints") : L("补充你的判断和约束（接在上面这段后面），回车派出去", "Your take and constraints (sent after the text above); Enter assigns")}
              top={replyBox || undefined}
              bar={composerBar}
              actions={rerouteButton}
            />
          ) : (
          <div className="gerdr-composer rounded-2xl">
            {replyBox}
            <textarea
              ref={composerRef}
              // Gerdr's mark for a pane's composer: its own copy-on-select puts the caret back here after a selection is
              // copied, as in a chat (lib/copysel.ts looks for textarea[data-composer] in the pane). Empty, not the pane
              // id: ⌘S's stash keys Gerdr's own drafts by that id, which this box doesn't keep its words in
              data-composer=""
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => void save()}
              onKeyDown={(e) => {
                if (touch || !isSubmitEnter(e)) return;
                e.preventDefault();
                void start();
              }}
              placeholder={
                touch
                  ? L("补充你的判断和约束", "Your take and constraints")
                  : L("补充你的判断和约束（接在上面这段后面），回车派出去", "Your take and constraints (sent after the text above); Enter assigns")
              }
              className={`block w-full resize-none bg-transparent px-4 pt-3 pb-1 ${txt} leading-relaxed outline-none`}
            />
            <div className="flex items-center gap-1 px-2 pb-2">
              {/* On a phone the chips keep their width (cut, "Auto" read "A") and the row scrolls sideways */}
              <div className="flex min-w-0 flex-1 items-center gap-1 max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&_*]:shrink-0">
                {composerBar}
              </div>
              {rerouteButton}
              <button
                aria-label={L("派出去", "Assign")}
                title={L("派出去（回车）", "Assign (Enter)")}
                disabled={!canStart}
                onClick={() => void start()}
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity disabled:opacity-25"
              >
                <ArrowUp className="size-4" />
              </button>
            </div>
          </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Answering whoever a 待办 came from, under their message: the replies already sent (tasks.reply), then one box for
 * the next. The box's words go either now (the send button: seen, no task needed, a word owed) or with 派出去 (the
 * switch, when 设置 → 回复对方 is 派出去时). In the column, not the composer: on a phone the composer has no room for a
 * second box (the person, 2026-12-14), and a "Reply" button beside 派出去 read as "send it now".
 */
function ReplyArea({ t, act, to, bare, text, setText, on, setOn, onSent }: { t: Task; act: Act; to: string; bare: boolean; text: string; setText: (v: string) => void; on: boolean; setOn: (on: boolean) => void; onSent: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const grow = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };
  const sendNow = async () => {
    const v = text.trim();
    if (!v || busy) return;
    setBusy(true);
    setErr("");
    try {
      await act("reply", { id: t.id, text: v });
      onSent();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={bare ? "border-b border-border/60" : "rounded-2xl border border-border/60 bg-muted/30"}>
      <div className="flex items-center gap-2 px-4 pt-2.5 text-[12px] text-muted-foreground">
        <Reply className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate" title={t.origin?.title}>
          {L("回复 {who}", "Reply to {who}", { who: to })}
        </span>
        <SentTip t={t} />
        {t.replyByAi && !!text.trim() && t.replyDraft === text && (
          <span className="shrink-0 rounded-full bg-brand/10 px-1.5 text-[11px] text-brand">{L("秘书拟", "Drafted")}</span>
        )}
        <span className="flex-1" />
        {t.canReply && (
          <button type="button" role="switch" aria-checked={on} onClick={() => setOn(!on)} className="flex shrink-0 items-center gap-1.5 rounded-md py-0.5 hover:text-foreground" title={on ? L("派出去时把这句发给对方。点一下关掉", "Sent to them when assigned. Click to turn off") : L("派出去时不回复。点一下打开", "Nothing is sent when assigned. Click to turn on")}>
            {L("派出去时发", "Send on assign")}
            <span className={clsx("relative h-4 w-7 rounded-full transition-colors", on ? "bg-brand" : "bg-muted-foreground/30")}>
              <span className={clsx("absolute top-0.5 size-3 rounded-full bg-background shadow transition-[left]", on ? "left-3.5" : "left-0.5")} />
            </span>
          </button>
        )}
      </div>
      <div className="flex items-end gap-2 px-4 pt-1 pb-2.5">
        <textarea
          ref={grow}
          rows={1}
          value={text}
          onChange={(e) => (setText(e.target.value), grow(e.target))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && t.canMessage) (e.preventDefault(), void sendNow());
          }}
          placeholder={t.canReply ? L("回给对方的话", "What to say to them") : L("直接回对方一句，不用派任务", "Answer them now, no task needed")}
          className={clsx("block min-w-0 flex-1 resize-none bg-transparent leading-relaxed outline-none", txt, t.canReply && !on && "text-muted-foreground")}
        />
        {t.canMessage && (
          <button
            type="button"
            disabled={!text.trim() || busy}
            onClick={() => void sendNow()}
            title={L("现在就发给 {who}（⌘/Ctrl+Enter），不派任务", "Send to {who} now (⌘/Ctrl+Enter), no task", { who: to })}
            className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-border/60 bg-background px-2.5 text-[12px] text-foreground transition-opacity hover:bg-muted disabled:opacity-40"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            {L("现在发", "Send now")}
          </button>
        )}
      </div>
      {err && (
        <p role="alert" className="px-4 pb-2 text-[12px] text-bad">
          {err}
        </p>
      )}
    </div>
  );
}

/**
 * How many replies went out from the reply strip, the replies themselves in a bubble on hover (a tap on a touch
 * screen): where to look back at what was sent, without a list taking the page (the person, 2026-12-14).
 */
function SentTip({ t }: { t: Task }) {
  const mine = (t.outbox ?? []).filter((o) => o.mine);
  const [open, setOpen] = useState(false);
  if (!mine.length) return null;
  return (
    <span className="group relative shrink-0" onMouseLeave={() => setOpen(false)}>
      <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-1 rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground hover:text-foreground">
        <Check className="size-3" />
        {L("已回复 {n}", "Replied {n}", { n: mine.length })}
      </button>
      <div
        className={clsx(
          "absolute bottom-full left-0 z-50 mb-1.5 w-72 max-w-[80vw] space-y-2 rounded-lg border bg-popover p-2.5 text-popover-foreground shadow-md",
          open ? "block" : "hidden group-hover:block",
        )}
      >
        {mine.map((o) => (
          <div key={o.id} className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">{L("{at} 发给 {who}", "To {who} · {at}", { who: o.where, at: ago(o.doneAt ?? o.at) })}</div>
            <div className="text-[13px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{o.text}</div>
          </div>
        ))}
      </div>
    </span>
  );
}

/** The person's own replies from the to-do page (tasks.reply), under the sender's message like messages sent. */
function SentReplies({ t }: { t: Task }) {
  const mine = (t.outbox ?? []).filter((o) => o.mine);
  if (!mine.length) return null;
  return (
    <div className="space-y-2">
      {mine.map((o) => (
        <div key={o.id} className="flex flex-col items-end gap-0.5">
          <div className={clsx("w-fit max-w-[max(80%,280px)] rounded-[22px] bg-muted px-4 py-2 leading-[1.5] whitespace-pre-wrap [overflow-wrap:anywhere]", txt)}>{o.text}</div>
          <span className="px-2 text-[11px] text-muted-foreground">
            <Reply className="mr-1 inline size-3 -translate-y-px" />
            {L("已回复 {who} · {at}", "Replied to {who} · {at}", { who: o.where, at: ago(o.doneAt ?? o.at) })}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The task drawer closes on a click outside it (set by TaskDetail: the drawer is over Code, not over the board). */
let closeOutside = false;

/** A task's detail, as the board's card opened: for a task with no conversation yet (待办). `onSession`: a conversation it links to was picked. */
/** `open` false: closing. Kept mounted meanwhile, so the sheet slides out; unmounted at once it just vanished (2026-12-07). */
export function TaskDetail({ t, byId, act, onClose, onGo, onSession, open = true }: { t: Task; byId: Record<string, Task>; act: Act; onClose: () => void; onGo: (id: string) => void; onSession: (session: string) => void; open?: boolean }) {
  openChat = (session) => onSession(session);
  closeOutside = true;
  return <Drawer t={t} byId={byId} act={act} onClose={onClose} onGo={onGo} open={open} />;
}

/**
 * An ask's own panel (AskDrawer), over Code: for what the chat's card can't take, a secret to store through Gerdr's
 * password box or an expired link to redo. The board opened it from the task's 等你 line; with the board gone the
 * pane's 等你 opens it (CodeSection), or a secret had nowhere to be handed back (2026-11-25). `onGo`: a task or an
 * ask it links to was picked.
 */
export function AskDialog({ id, tasks, act, onClose, onGo }: { id: string; tasks: Task[]; act: Act; onClose: () => void; onGo: (id: string) => void }) {
  closeOutside = true;
  const f = findAsk(tasks, id);
  return f ? <AskDrawer a={f.a} by={f.t} act={act} onClose={onClose} onGo={onGo} /> : null;
}

/** The new-task form (what to do, repository, agent, attachments; kept in 待办 or handed out at once). */
export function NewTaskDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  return <NewTask act={act} onClose={onClose} />;
}
