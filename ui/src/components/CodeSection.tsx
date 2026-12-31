import * as core from "@gerdr/core";
import clsx from "clsx";
import { DropdownMenu } from "radix-ui";
import { ArrowRight, Ban, Clock, Download, Bot, Hourglass, CheckCircle2, ChevronRight, Circle, CircleDashed, Copy, CornerDownRight, FolderInput, FolderMinus, FolderPlus, LayoutGrid, MessageSquare, MessagesSquare, MoveDown, MoveUp, Pencil, Play, Plus, Settings, Trash2, X } from "lucide-react";
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import { project, run } from "../lib/gerdr";
import { colorOf } from "../lib/repoColor";
import { L } from "../lib/i18n";
import { WholeWindow } from "../lib/portal";
import { useSearchItems } from "../lib/search";
import { AskDialog, NewTaskDialog, runTaskAction, TaskDetail } from "./TaskDetail";
import { trailItem, useTrails } from "./Trail";
import { ImportDialog } from "./ImportDialog";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Command, CommandItem, CommandList, CommandSeparator } from "./ui/command";
import { taskWindow } from "./TaskWindow";
import { ConfirmItem, RowMenu, type RowMenuItem } from "./RowMenu";
import { GroupLetGo, letgoChoices, ModeBadge, ModeIcon, modeItems, modeText, modesOf, type Mode } from "./RunMode";
import { ago, createdFull, openAsks, type Task, useTasks, type Wait } from "../lib/tasks";
import { useLetgoNow } from "../lib/letgoNow";
import { CodeRow, rowLoose, type CodeRowInfo, closeCodeDrawer, newCodeTab, useCodeDirs, useCodeNoun, useCodeStart, useCodeOrder, useCodeOverview, useCodeNumber, openSettings, showInCode, useCodeRowDrop, useCodePage, useCodePaneTag, jumpInCode, useCodeRowMenu, codeSessionMenu, useCodeRows, useCodeSession, useCodeCloseFallback, askCardRef, onOpenTask, usePanelPlace, type CodePaneTag } from "../lib/view";
import { usePanelChange, usePanelVisible, useRefresh, useSessions } from "../lib/visible";
import { listGroups, placed, unspoken, useOwnGroups } from "../lib/groups";
import { movedTo } from "../lib/groupOrder";
import { GroupIcon } from "./GroupIcon";
import { GroupNameDialog } from "./GroupName";

// Code's whole list, drawn by this panel (lib/view.ts, layout.tsx; core CodeView list="replace"): not Code's
// workspaces but where each piece of work stands. The secretary first; then 待办, 进行中, 已完成 — the tasks the
// secretary handed out and the person's own conversations in the same groups (2026-11-24, the person: the groups on
// the left are the board's statuses, not workspaces) — and 其他 for panes that aren't conversations (a terminal, a
// file, a browser page). A row whose conversation has a pane is Code's own row (core CodeRow).
//
// A task's group is its status, which only the person changes (DESIGN.md). Their own conversations have none: one is
// 进行中 while its tab is open and 等你 while its agent waits on them (an approval, an error); closing it ends it.

const AgentIcon = (core as unknown as { AgentIcon?: (p: { agent: string; className?: string }) => React.ReactNode }).AgentIcon;
// The status dot of Code's rows, for ⌘K's task rows (PaletteTask); absent in a Gerdr before 2026-11-26
const { StatusDot, dotStatus } = core as unknown as {
  StatusDot?: (p: { status?: string; unread?: boolean; className?: string }) => React.ReactNode;
  dotStatus?: (s: { status: string; tasks?: { status: string }[] }) => string | undefined;
};
const toast = (core as unknown as { toast?: ((m: string) => unknown) & { error?: (m: string) => unknown } }).toast;
const useUnread = (core as unknown as { useUnread?: (id: string | undefined) => boolean }).useUnread;

/** A row's green dot for a group's title: one per conversation, as the unread set is read one id at a time. */
function UnreadDot({ id }: { id: string }) {
  return useUnread?.(id) ? <span className="size-2 rounded-full bg-ok" /> : null;
}

/** A folded group of rows, open or not, per device. */
function useFold(name: string, init = false): [boolean, () => void] {
  const key = `gerdr-panel-fusion.open.${name}`;
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v == null ? init : v === "1";
    } catch {
      return init;
    }
  });
  const toggle = () =>
    setOpen((v) => {
      try {
        localStorage.setItem(key, v ? "0" : "1");
      } catch {}
      return !v;
    });
  return [open, toggle];
}

/** A status's icon, the board's own (its columns' titles had them): the same four in the groups' titles and in 移到…. */
const STATUS_ICON: Record<Status, React.ReactNode> = {
  todo: <Circle className="size-3.5 shrink-0 text-muted-foreground max-md:size-4" />,
  running: <CircleDashed className="size-3.5 shrink-0 text-brand max-md:size-4" />,
  done: <CheckCircle2 className="size-3.5 shrink-0 text-ok max-md:size-4" />,
};

/**
 * A group's title, laid out as a row is (Code's Row: the icon column, then the text): the status icon sits where the
 * rows' icons do and the name starts where their titles do, so the list reads as one column. The fold arrow follows
 * the name, small, in every group alike (其他, which had no icon, got one: with its arrow in the icon column it folded
 * from the other side than the rest). Before, arrow + icon pushed the name right of the titles under it. Sizes follow
 * Code's rows on a phone (max-md: the drawer's roomier rows).
 * The name is in the full text colour (GROUP_NAME): muted like the rows' second lines, it read as one more line of the
 * row above it. Not bigger or bolder; `count` and the arrow stay muted (the person, 2026-12-23).
 */
const GROUP_NAME = "text-foreground";
function FoldTitle({ open, onClick, icon, label, count, mark, drag, menu, children }: { open: boolean; onClick: () => void; icon: React.ReactNode; label: string; count?: number; /** Its id among the list's sections: the title can be dragged to another place */ drag?: { id: string; on: (id: string) => void }; /** After the name */ mark?: React.ReactNode; /** Its right-click (a phone: long-press) items */ menu?: () => RowMenuItem[]; children?: React.ReactNode }) {
  const arrow = <ChevronRight className={clsx("size-3 shrink-0 transition-transform", open && "rotate-90")} />;
  const title = (
    <button className="flex h-7 w-full items-center gap-2 rounded-md pr-1 pl-1.5 text-[11px] font-medium text-muted-foreground select-none hover:bg-accent/60 hover:text-foreground max-md:h-9" onClick={onClick}>
      <span className="flex size-3.5 shrink-0 items-center justify-center max-md:size-4">{icon}</span>
      <span className="flex min-w-0 items-center gap-1">
        <span className={clsx("min-w-0 truncate", GROUP_NAME)}>{label}</span>
        {count !== undefined && <span className="shrink-0 tabular-nums">{count}</span>}
        {mark}
        {arrow}
      </span>
      <span className="flex-1" />
      {children}
    </button>
  );
  if (!menu) return title;
  return (
    <RowMenu items={menu}>
      <div
        draggable={!!drag}
        // After the event: a change to what is dragged while it starts ends the drag in Chrome
        onDragStart={drag && ((e) => (e.dataTransfer.setData(GROUP_MIME, drag.id), (e.dataTransfer.effectAllowed = "move"), setTimeout(() => drag.on(drag.id))))}
        onDragEnd={drag && (() => drag.on(""))}
        className="rounded-md data-[state=open]:ring-1 data-[state=open]:ring-brand/60 data-[state=open]:ring-inset"
      >
        {title}
      </div>
    </RowMenu>
  );
}
const base = (p?: string) => (p ?? "").replace(/\/+$/, "").split("/").pop() ?? "";

type Main = { id: string; status: string; waiting?: string } | null;
type Sess = { id: string; status: string; agent?: string; title?: string; cwd?: string; updatedAt?: number; turn?: { startedAt?: number }; personSaid?: { at?: number }; tags?: Record<string, string>; reportTo?: string; parent?: string; createdAt?: number; host?: { name: string } };
/** What the functions last answered, for the next mount to start from. */
type SecOpen = { id: string; title: string; session?: string };
/** A draft the secretary holds for the person (local/_secout.ts): ref "sec~o1" is its card's. */
type SecDraft = { ref: string; where: string; text: string; session?: string };
// The secretary as a bot: its intake's key (intakes/secretary.json), its chats' bot tag
const secKey = `${project}:secretary`;
// Gerdr's bot row and conversations (core BotGroup / useBotChats, 2026-12-11); an older Gerdr draws none
const NO_CHATS = { listed: [], recent: [], older: [], working: false };
const BotGroup: ((p: Record<string, unknown>) => any) | undefined = (core as any).BotGroup;
const BotGroups: ((p: { panel: string; exclude?: string[] }) => any) | undefined = (core as any).BotGroups;
const useBotChats: (key: string) => { listed: any[]; recent: any[]; older: any[]; working: boolean } = (core as any).useBotChats ?? (() => NO_CHATS);
const META_CACHE_KEY = `gerdr-panel-superagent.meta.v1.${project}`;
const last: { main: Main; asks: number; secOpen: SecOpen[]; standing: Record<string, "done">; agents: AgentOpt[]; agent: string; worker: string; repos: { path: string; color?: string }[]; runningOrder: "waiting-first" | "recent" } = (() => {
  const def = {
    main: null as Main,
    asks: 0,
    secOpen: [] as SecOpen[],
    standing: {} as Record<string, "done">,
    agents: [] as AgentOpt[],
    agent: "",
    worker: "",
    repos: [] as { path: string; color?: string }[],
    runningOrder: "waiting-first" as "waiting-first" | "recent",
  };
  try {
    const raw = localStorage.getItem(META_CACHE_KEY);
    if (raw) return { ...def, ...JSON.parse(raw) };
  } catch {}
  return def;
})();
const saveMeta = () => {
  try {
    localStorage.setItem(META_CACHE_KEY, JSON.stringify(last));
  } catch {}
};
type Status = "todo" | "running" | "done";
const LABEL: Record<Status, string> = { todo: L("待办", "To do"), running: L("进行中", "In progress"), done: L("已完成", "Done") };
// In the groups' colours too, so a menu's 移到… rows (Code's ⋯, right click, ⌘W's) show the same icons as the groups.
const ICON: Record<"running" | "done", React.ReactNode> = {
  running: <CircleDashed className="text-brand" />,
  done: <CheckCircle2 className="text-ok" />,
};
/** A task row of ours being dragged (rows that are Code's own are dragged by Code: useCodeRowDrop). */
const TASK_MIME = "text/x-gerdr-task";
/** A group's title being dragged to another place in the list. */
const GROUP_MIME = "text/x-gerdr-task-group";
/** What a section does with one: `line`, where it would land; `drop` gets its id from the drag itself, as `line` waits for a render. */
type GroupDrop = { line?: "above" | "below"; drop: (id: string) => void };

/** The list as Fusion draws it, for CodeSection to put where Code's list goes. */
const ListContext = createContext<React.ReactNode>(null);

/**
 * The list, put into Code's frame (layout.tsx gives it to CodeView as `sidebar`). Nothing else: what it shows and
 * everything that goes with it (the tasks, the menus' items, the folders offered) lives in Fusion, which is mounted
 * for as long as the panel is. Code can keep the phone list mounted off screen or unmount it entirely.
 * Registering menus from here instead used to lose 移到… whenever the drawer was closed.
 */
export function CodeSection() {
  return useContext(ListContext);
}

/** The panel's working part, around CodeView: follows the tasks and the panes, gives Code's menus and pages our items, and draws the list. */
export function Fusion({ children }: { children: React.ReactNode }) {
  const [doneOpen, foldDone] = useFold("done");
  const { tasks, act, doneCount, doneLoaded } = useTasks({ needDone: doneOpen });
  const cur = useCodeSession();
  const switching = useRef(new Set<string>());
  const rows = useCodeRows();
  // Code mode's panes: a Gerdr from 2026-11-26 gives this panel a layout of its own (its tasks' panes, its terminals),
  // and Code's conversations, which 从 Code 导入 offers, are only in Code's. An older one has one layout: the same rows
  const codeRows = useCodeRows("code");
  // From what was last known (see lib/tasks.ts lastTasks: this mounts anew with every opening of a phone's drawer)
  const [main, setMain] = useState<Main>(last.main);
  const [asks, setAsks] = useState(last.asks);
  // What the secretary asks of the person, one by one: its pane's 等你 lists them and jumps to each card
  const [secOpen, setSecOpen] = useState(last.secOpen);
  // Which session is the secretary only changes with the log (pushed); its status is followed live below
  useRefresh(
    () =>
      run<{ main: Main; asks?: { open: SecOpen[]; drafts?: SecDraft[] } }>("superagent.log", { limit: 1 }).then(
        (r) => {
          last.main = r.main;
          // Its drafts to people wait on the person too: listed with its questions, the id being the card's ref
          last.secOpen = [...(r.asks?.open ?? []), ...(r.asks?.drafts ?? []).map((d) => ({ id: d.ref, title: L("待发送：回给 {w}", "To send: reply to {w}", { w: d.where }), session: d.session }))];
          last.asks = last.secOpen.length;
          setMain(last.main);
          setAsks(last.asks);
          setSecOpen(last.secOpen);
          saveMeta();
        },
        () => {},
      ),
    // Pushed (usePanelChange): the timer is only for a write that didn't come through a function
    [usePanelChange("user/data/superagent.json")],
    { fallback: 300_000, poll: 10_000 },
  );
  // This project's chats of the secretary: its conversations as a bot (local/_chats.ts), Gerdr's to list, reuse, close
  // and move to another agent, as every bot's are (the person, 2026-12-11: 「一样的代码，一样的结果」). The key carries
  // this install's project, so another project's chats never show here. chatSet has closed ones too: a question
  // asked in one is still that chat's
  const chatSessions = useSessions((s) => s.tags?.bot === secKey && !s.tags?.botMain) as Sess[];
  const chatSet = new Set(chatSessions.map((c) => c.id));
  const botChats = useBotChats(secKey);
  // The conversations in Code's panes, and the secretary: what each is doing now
  const open = new Set([...rows, ...codeRows].map((r) => r.session).filter(Boolean) as string[]);
  const openKey = [...open].sort().join(",");
  // …and every worker's, pane or not: which agent it is (its row's icon)
  // …and the secretary's chat conversations (local/_chats.ts: DESIGN.md「秘书会话组」), listed under its row
  // …and the helpers its workers started (`gerdr session new --report-to self`): listed under their task's row. They
  // were in no list at all (DESIGN.md: 「不进 Code、不占卡」), and the person, told only "a helper is working on it",
  // had nowhere to see or open it (t251, 2026-11-30: 「看不到帮手是一个不好的用户体验」)
  const workers = new Set((tasks ?? []).filter((t) => t.status !== "dropped").map((t) => t.session).filter(Boolean) as string[]);
  const workerOf = (s: Sess) => (workers.has(s.id) ? "" : s.reportTo && workers.has(s.reportTo) ? s.reportTo : s.parent && workers.has(s.parent) ? s.parent : "");
  const live = useSessions((s) => open.has(s.id) || s.id === main?.id || !!s.tags?.task || chatSet.has(s.id) || !!workerOf(s as Sess)) as Sess[];
  const byId = useMemo(() => Object.fromEntries(live.map((s) => [s.id, s])), [live, openKey]);
  const status = main && main.status !== "gone" ? (byId[main.id]?.status ?? main.status) : "";
  // The panel's own folder (where the secretary lives): a workspace of Code's too once its conversation was opened, never a repository
  const panelDir = (main && byId[main.id]?.cwd)?.replace(/\/+$/, "") ?? "";
  const openMain = () =>
    main && status
      ? showInCode(main.id)
      : run<{ main: string }>("secretary.open", {}).then(
          (r) => showInCode(r.main),
          (e) => toast?.error?.(String(e?.message ?? e)),
        );

  // Where the person's own conversations stand (local/own.ts); a move shows at once, the file follows
  const [standing, setStanding0] = useState<Record<string, "done">>(last.standing);
  const setStanding = (f: Record<string, "done"> | ((cur: Record<string, "done">) => Record<string, "done">)) =>
    setStanding0((cur) => {
      const next = (last.standing = typeof f === "function" ? f(cur) : f);
      saveMeta();
      return next;
    });
  useRefresh(
    () =>
      run<{ standing: Record<string, "done"> }>("own.get").then(
        (r) => setStanding(r.standing),
        () => {},
      ),
    [usePanelChange("user/data/own.json")],
    { fallback: 300_000, poll: 30_000 },
  );
  const moveOwn = (session: string, to: Status) => {
    if (to === "todo") return void toast?.error?.(L("已经开着的对话回不到待办", "A conversation already open can't go back to To do"));
    setStanding((cur) => {
      const next = { ...cur };
      if (to === "running") delete next[session];
      else next[session] = to;
      return next;
    });
    run<{ standing: Record<string, "done"> }>("own.set", { session, status: to }).then(
      (r) => setStanding(r.standing),
      (e) => toast?.error?.(String(e?.message ?? e)),
    );
  };

  // The new-conversation page's quick picks are the repositories in 设置 → 仓库 (the person: that page should take them
  // from here, not from Code's workspaces, which this panel doesn't show; Code mode keeps its own). The same list the
  // secretary picks from, so a conversation started by hand lands where one it dispatched would
  const [repos, setRepos] = useState<{ path: string; color?: string }[]>(last.repos);
  // Which agent the secretary runs as (设置 → 秘书 → agent, settings.router.agent), and the ones there are
  const [agent, setAgent] = useState(last.agent);
  const [agents, setAgents] = useState<AgentOpt[]>(last.agents);
  // 设置 → worker → agent: who a 待办 card with none of its own goes out as (its row's icon, plannedAgent)
  const [workerAgent, setWorkerAgent] = useState(last.worker);
  // 设置 → 任务列表 →「进行中」的排序: 等你的排最前 (the default), or by time alone
  const [runningOrder, setRunningOrder] = useState(last.runningOrder);
  useRefresh(
    () =>
      run<{ settings: { repos: { path: string; color?: string }[]; router: { agent: string }; worker: { agent: string }; runningOrder?: "waiting-first" | "recent" } }>("settings.get").then(
        (r) => (
          setRepos((last.repos = r.settings.repos ?? [])),
          setAgent((last.agent = r.settings.router.agent ?? "")),
          setWorkerAgent((last.worker = r.settings.worker?.agent ?? "")),
          setRunningOrder((last.runningOrder = r.settings.runningOrder === "recent" ? "recent" : "waiting-first")),
          saveMeta()
        ),
        () => {},
      ),
    [usePanelChange("user/settings.json")],
    { fallback: 600_000, poll: 600_000 },
  );
  // The list comes from Gerdr's own config (a few commands): once, not with every change of ours
  useRefresh(
    () =>
      run<AgentOpt[]>("settings.agents").then(
        (a) => setAgents((last.agents = a)),
        () => {},
      ),
    [],
    { fallback: 600_000, poll: 600_000 },
  );
  // The agent a task's row shows: its conversation's; one not sent out yet, the agent 派出去 would start (the card's,
  // else 设置 → worker, else Gerdr's default agent: local/tasks.ts workerOf), so a 待办 row says who it goes to too
  const plannedAgent = (t: Task) =>
    (t.session && byId[t.session]?.agent) || t.agent || (t.status === "todo" && !t.session ? workerAgent || agents.find((a) => a.default)?.id || "claude" : undefined);
  // Who a conversation runs as is fixed when it starts, so a change means a new conversation that carries the old
  // one on (local/_main.ts): started right away when the secretary is idle, and shown in place of the old one when
  // that was the pane in front. Model and effort go back to the new agent's defaults: they are names of the old one's
  const pickAgent = async (id: string) => {
    setAgent((last.agent = id));
    try {
      await run("settings.set", { router: { agent: id, model: "", effort: "" } });
      const r = await run<{ main: string }>("secretary.open", {});
      if (main && cur === main.id && r.main !== main.id) showInCode(r.main, main.id);
    } catch (e: any) {
      toast?.error?.(String(e?.message ?? e));
    }
  };
  useCodeDirs(repos.map((r) => ({ path: r.path, name: base(r.path), ...(r.color ? { color: r.color } : {}) })));
  // What the person starts themselves (Cmd+T, +, ⌘D, a fork) is a task from the start, like the secretary's (local/blank.ts)
  // Started from a group's + (startIn): in that group. A fork or a copy (⌘D) isn't: it comes from its own conversation
  const { own: ownGroups, order: listOrder, change: changeGroups } = useOwnGroups();
  // What was just started here, listed from the moment it's sent: its task and conversation take a second or more to be
  // there, longer on a busy computer, and the list stood still meanwhile (the person, 2026-12-31: 「应该立马出现」)
  const [begun, setBegun] = useState<Begun | null>(null);
  const startIn = useRef("");
  const newFront = rows.some((r) => r.kind === "new" && r.current);
  // The new-task page left without starting: the next one, opened some other way, is no group's
  useEffect(() => {
    if (!newFront) startIn.current = "";
  }, [newFront]);
  useCodeStart(async (o) => {
    const group = newFront && !o.continueFrom && ownGroups.some((g) => g.id === startIn.current) ? startIn.current : "";
    startIn.current = "";
    const { title, ...how } = o;
    const go = async () => (await run<{ session: string }>("blank.run", { ...how, ...(group ? { group } : {}) })).session;
    if (!title) return go();
    const mine: Begun = { title, repo: o.cwd, agent: o.agent, group, pane: rows.find((r) => r.kind === "new" && r.current)?.pane, at: Date.now() };
    setBegun(mine);
    try {
      const session = await go();
      setBegun((b) => (b === mine ? { ...mine, session } : b));
      return session;
    } catch (e) {
      setBegun((b) => (b === mine ? null : b));
      throw e;
    }
  });
  // So Code's page and tab for it say so too, not 新会话 (the person, 2026-11-27: 「Super Agent 里不要新对话，叫新任务」)
  useCodeNoun(L("新任务", "New task"));

  const [activeOpen, foldActive] = useFold("active", true);
  // Open by default (the person, 2026-11-25): a message the secretary just put in 待办 is what to look at next, and a
  // folded group hid it. Folding it still sticks (localStorage)
  const [todoOpen, foldTodo] = useFold("todo", true);
  // Folded by default (the person, 2026-12-23). A key of its own: "other" was open by default, and one opened by hand
  // back then would have stayed open
  const [otherOpen, foldOther] = useFold("others");
  const [chatsOpen, foldChats] = useFold("chats", true);
  const [ownOpen, foldOwn] = useOwnFolds();

  // Tasks by status. A task's worker may have a pane (drawn as Code's own row) or not yet (our row; a click opens it)
  const all = tasks ?? [];
  const taskOf = new Map<string, Task>();
  for (const t of all) if (t.session && t.status !== "dropped") taskOf.set(t.session, t);
  // Each worker's helpers, oldest first (the order they were handed work); a closed one is gone from Gerdr's list
  const helpersOf = new Map<string, Sess[]>();
  for (const s of live) {
    const w = workerOf(s);
    // Listed while it works or waits on someone, as Claude Code shows its subagents (the person, 2026-11-30): one that
    // finished and reported is gone from the list, and comes back when its worker sends it more. Idle ones stayed until
    // their task ended, and two finished a day before read as still at work. The one on screen stays, so its row
    // doesn't vanish under the person reading it
    const working = s.status === "running" || s.status === "starting" || s.status === "waiting";
    if (w && (working || s.id === cur)) helpersOf.set(w, [...(helpersOf.get(w) ?? []), s]);
  }
  for (const list of helpersOf.values()) list.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const helperTask = (id: string) => {
    const s = byId[id];
    const w = s && workerOf(s);
    return w ? taskOf.get(w) : undefined;
  };
  const paneOf = new Map<string, CodeRowInfo>();
  for (const r of rows) if (r.session && r.kind === "session" && !paneOf.has(r.session)) paneOf.set(r.session, r);
  const byRecent = (a: Task, b: Task) => b.updatedAt - a.updatedAt;
  // A task opened here (⌘T) and not spoken to yet is listed only while it's on screen: ⌘W takes it away (Gerdr's
  // hosted close) and ⇧⌘T brings it back as the same task. It was deleted on close, so ⇧⌘T brought back a
  // conversation that was no task any more (2026-11-25)
  const untouched = (t: Task) => unspoken(t, t.session ? (byId[t.session] as { lastSeq?: number; title?: string } | undefined) : undefined);
  // The groups, by the rule the sorting room counts its branches with too (lib/groups.ts)
  // `mine`: the person's own groups, whose tasks are long-running and not counted under a status (DESIGN.md「自建分组」)
  // What was just started stands in for its task until that one is here with its message in it, then gives it its place
  const begunHere = !!begun?.session && all.some((t) => t.session === begun.session) && !!byId[begun.session]?.title;
  useEffect(() => {
    if (!begun) return;
    if (begunHere) return setBegun(null);
    // There, but what was said never came in: its own row says how it stands
    if (!begun.session) return;
    const late = setTimeout(() => setBegun(null), 15_000);
    return () => clearTimeout(late);
  }, [begun, begunHere]);
  const standIn = begun && !begunHere ? begunTask(begun) : undefined;
  const { mine, running, todo, done } = listGroups(
    standIn ? [...all.filter((t) => !t.session || t.session !== begun!.session), standIn] : all,
    (t) => untouched(t) && !paneOf.has(t.session!),
    standIn && begun!.group ? ownGroups.map((g) => (g.id === begun!.group ? { ...g, tasks: [...g.tasks, standIn.id] } : g)) : ownGroups,
  );
  // The let-go group a task is in, and goes by unless it has a choice of its own (local/_letgo.ts letgoGroup): from the
  // kept groups, as a done one isn't drawn in its group
  const goGroup = new Map(ownGroups.filter((g) => g.letgo).flatMap((g) => g.tasks.map((id) => [id, g.name] as const)));
  const groupOf = new Map(mine.flatMap((g) => g.tasks.map((t) => [t.id, g] as const)));
  // 设置 → 任务列表 →「进行中」的排序 (settings.runningOrder): "recent" is by time alone — nothing pulled to the top,
  // not what waits on the person and not what is running (the person, 2026-12-05). "waiting-first" is the default:
  // what waits on the person first (shown even when the group is folded), then the rest, a worker running first.
  // Either way the rows that wait on the person stay amber and the group's title counts them (等你 N).
  const byTime = runningOrder === "recent";
  const youTasks = byTime ? [] : running.filter(needsPerson).sort(byRecent);
  const activeTasks = (byTime ? running : running.filter((t) => !needsPerson(t))).sort(byRecent);

  // The rest of Code's panes: the person's own conversations (and ours no task has: a helper, an old secretary). In
  // the same groups as the tasks and moved the same way, not told apart from them (the person's call): 进行中 until
  // they move one, 等你 while its agent waits on them. What isn't a conversation (a terminal, a file, a browser page)
  // has no standing: 其他. Unless it sits in a conversation's tab (a page a worker opened with `gerdr browser open`):
  // then it is that conversation's, opened with it, not a row of its own (the person, 2026-12-07: 浏览器就应该归属于打开它的任务).
  const isMain = (id?: string) => !!id && (id === main?.id || byId[id]?.tags?.superagent === "main");
  const isChat = (id?: string) => !!id && chatSet.has(id);
  // Before the tasks are known at all (the very first load), a worker's pane is told by its tag and waits for its
  // task rather than show among the person's own and jump groups a second later
  const unknownTask = (id: string) => tasks == null && !!byId[id]?.tags?.task;
  // Code's conversations that aren't ours. Not listed (2026-11-25, the person: the panel shows its own tasks; Code is
  // 「一个可选的一次性导入」): they are what 从 Code 导入 offers, where one becomes a task like any other. Until then they
  // were listed in the groups beside the tasks, alike on the surface only: the secretary knew nothing of them.
  const importable = codeRows.filter((r) => r.kind === "session" && !(r.session && (taskOf.has(r.session) || isMain(r.session) || isChat(r.session) || unknownTask(r.session) || byId[r.session]?.tags?.panel || helperTask(r.session))));
  const own: CodeRowInfo[] = [];
  const needs = (r: CodeRowInfo) => !!r.session && (byId[r.session]?.status === "waiting" || byId[r.session]?.status === "error");
  const stands = (r: CodeRowInfo) => (r.session ? standing[r.session] : undefined);
  const youOwn = own.filter((r) => needs(r) && stands(r) !== "done");
  const activeOwn = own.filter((r) => !stands(r) && !needs(r));
  const doneOwn = own.filter((r) => stands(r) === "done");
  // A tab with no conversation started in it ("新会话") isn't work in progress, and mostly isn't anyone's doing: Code
  // keeps one in every workspace that has nothing else, so with the workspaces not shown they turned up in 进行中 one
  // per empty workspace, and closing one only made Code put it back. Not listed at all, not even the one in front: it
  // is gone as soon as it's left (Code drops an unused new-conversation page), so its row was only the page on screen
  // shown a second time (the person, 2026-12-07: 这行都不显示).
  // …and a conversation that isn't a task while it is the one in front, so the list still says where one is.
  // A page a block on this screen opened (an article from the 内容 block, its entry's page: Gerdr's inBlock) is that
  // block's, which lists it and is its way back, so it isn't listed here a second time; once the block isn't on screen
  // it is 其他 again (the person, 2026-12-11: 不进列表，跟着块走).
  // A 待办's own page (pages/todo/[id].tsx) is that task's row, lit while it's in front, not a stray page in 其他
  const todoOf = (r: CodeRowInfo) => (r.kind === "page" && r.page?.key === project && r.page.path.startsWith("/todo/") ? r.page.path.slice(6) : undefined);
  const todoFront = todoOf(rows.find((r) => r.current && todoOf(r)) ?? ({} as CodeRowInfo));
  const other = rows.filter((r) => !todoOf(r) && ((r.kind !== "session" && r.kind !== "new" && !r.owner && !r.inBlock) || (r.current && importable.includes(r))));
  // 从 Code 导入: this project's workspaces (as repositories) and those conversations
  const [importing, setImporting] = useState(false);
  const wsDirs = [...new Map(codeRows.filter((r) => r.workspace.cwd).map((r) => [r.workspace.cwd!.replace(/\/+$/, ""), r.workspace.name])).entries()];
  const importRepos = wsDirs.filter(([path]) => path !== panelDir).map(([path, name]) => ({ path, name: name || base(path), have: repos.some((x) => x.path.replace(/\/+$/, "") === path) }));
  const importSessions = importable.map((r) => ({
    id: r.session!,
    title: byId[r.session!]?.title ?? "",
    cwd: byId[r.session!]?.cwd ?? r.cwd ?? "",
    agent: byId[r.session!]?.agent ?? "",
    status: byId[r.session!]?.status ?? "",
    updatedAt: byId[r.session!]?.updatedAt,
  }));
  const toImport = importSessions.length + importRepos.filter((r) => !r.have).length;
  // What waits on the person in 进行中, for the group's 等你 N: counted from the running tasks themselves, so it stays
  // right in 按时间 order too (where nothing is pulled to the top). Only that: the group's own number is every running
  // task once — it added this to activeTasks, which hold them too in 按时间 order, and counted them twice there
  const you = running.filter(needsPerson).length + youOwn.length;

  const move = (t: Task, to: Status) => act("setStatus", { id: t.id, status: to }).catch((e) => toast?.error?.(String(e?.message ?? e)));
  // 忽略所有: everything these tasks wait on the person for, set aside as each card's ✕ would (tasks.ignore) and each
  // held reply not sent (outbox.skip). One at a time: an ask's questions are set aside one by one, so answers already
  // given to some of them still reach the worker (a whole-ask ignore would drop them), as the cards do it
  const ignoreAll = async (ts: Task[], sec: SecOpen[] = []) => {
    const ids: string[] = [];
    for (const t of ts)
      for (const a of openAsks(t)) {
        const qs = (a.questions ?? []).filter((q) => !q.answer && !q.dropped && !q.skipped);
        if (a.handBack.kind === "questions" && qs.length) ids.push(...qs.map((q) => `${a.id}#${q.id}`));
        else ids.push(a.id);
      }
    ids.push(...sec.filter((a) => !a.id.includes("~")).map((a) => a.id));
    try {
      for (const id of ids) await act("ignore", { id });
      for (const a of sec) if (a.id.includes("~")) await run("outbox.skip", { ref: a.id });
      for (const t of ts) for (const o of heldOut(t)) await run("outbox.skip", { ref: `${t.id}~${o.id}` });
    } catch (e: any) {
      toast?.error?.(String(e?.message ?? e));
    }
  };
  // In the ordinary colour: red at the head of the menu looked bad (the person, 2026-12-31); only its second click is.
  // Two clicks: it sits right under the items one opens the menu for, and can't be undone (the person, 2026-12-28)
  const ignoreItem = (fn: () => void) => ({ id: "ignore-all", label: L("忽略所有", "Ignore all"), icon: <X />, confirm: L("再点一次确认忽略", "Click again to ignore all"), onSelect: fn });
  // A row dragged onto a group (Code's row: by its conversation; ours: by the task's id), or 移到… in a menu: it takes
  // that status. Only the person moves things (DESIGN.md), and this is them doing it. A task and a conversation of
  // their own move alike; only where it's written differs
  const onMove = (to: Status, row: { session?: string; task?: string }) => {
    const t = row.task ? all.find((x) => x.id === row.task) : row.session ? taskOf.get(row.session) : undefined;
    if (t) {
      // Out of the person's own group: an ordinary task again, under the status it was moved to
      if (groupOf.has(t.id)) toGroup(t, null);
      return void (t.status !== to && move(t, to));
    }
    if (row.session && !isMain(row.session) && !isChat(row.session) && !helperTask(row.session)) moveOwn(row.session, to);
  };
  const groupErr = (e: any) => toast?.error?.(String(e?.message ?? e));
  /** Into a group of the person's own (null: out of it), at place `at` in it counted without the task, else last. */
  const toGroup = (t: Task, group: string | null, at?: number) => {
    void changeGroups("put", { task: t.id, group, ...(at !== undefined ? { at } : {}) }, { groups: placed(ownGroups, t.id, group, at) }).then(() => {
      // Said once it holds: a drop is easily just meant as sorting
      const g = ownGroups.find((x) => x.id === group);
      if (g?.letgo && t.letgo === undefined && !goGroup.has(t.id)) toast?.(L("「{t}」已放行：跟随分组「{g}」", "\"{t}\" is let go, following its group \"{g}\"", { t: t.title, g: g.name }));
    }, groupErr);
  };
  /** A row dropped on a group, or on a row of it (`on`): it takes that row's place, the way it was dragged past it. */
  const dropIn = (group: string, row: { session?: string; task?: string }, on?: string) => {
    const t = row.task ? all.find((x) => x.id === row.task) : row.session ? taskOf.get(row.session) : undefined;
    if (!t || t.id === on) return;
    // Places are in the kept list, which may hold tasks not drawn here now (a done one)
    const ids = ownGroups.find((g) => g.id === group)?.tasks ?? [];
    // Counted with the dragged row where it was: from above it ends up below the row it's dropped on, else above
    toGroup(t, group, on ? ids.indexOf(on) : undefined);
  };
  // Naming a group: a new one (with the task to put in it), or an old one renamed
  const [naming, setNaming] = useState<{ id?: string; name?: string; icon?: string; task?: string } | null>(null);
  const saveGroup = ({ name, icon, letgo }: { name: string; icon: string; letgo: boolean }) => {
    if (!naming) return;
    void (naming.id ? changeGroups("rename", { id: naming.id, name, icon }, { groups: ownGroups.map((g) => (g.id === naming.id ? { ...g, name, icon } : g)) }) : changeGroups("create", { name, icon, ...(letgo ? { letgo } : {}), ...(naming.task ? { task: naming.task } : {}) })).catch(groupErr);
  };
  // On every group's title, so making one doesn't take scrolling down to the line at the list's end
  const newGroupMenu = (): RowMenuItem[] => [{ id: "new", label: L("新建分组…", "New group…"), icon: <FolderPlus />, onSelect: () => setNaming({}) }];
  // Every section moves, the statuses too (lib/groupOrder.ts)
  const moveItems = (id: string): RowMenuItem[] => {
    const at = listOrder.indexOf(id);
    const to = (on: string) => () => void changeGroups("place", { id, on }, { order: movedTo(listOrder, id, on) }).catch(groupErr);
    return [
      ...(at > 0 ? [{ id: "up", label: L("上移", "Move up"), icon: <MoveUp />, onSelect: to(listOrder[at - 1]) }] : []),
      ...(at < listOrder.length - 1 ? [{ id: "down", label: L("下移", "Move down"), icon: <MoveDown />, onSelect: to(listOrder[at + 1]) }] : []),
    ];
  };
  const statusMenu = (s: Status) => () => [...moveItems(s), ...newGroupMenu()];
  // The section whose title is being dragged
  const [dragging, setDragging] = useState("");
  const groupMenu = (g: (typeof mine)[number]): RowMenuItem[] => [
    { id: "rename", label: L("改名字、图标", "Name and icon"), icon: <Pencil />, onSelect: () => setNaming({ id: g.id, name: g.name, icon: g.icon }) },
    {
      id: "letgo",
      label: g.letgo ? L("关掉 Let it go（任务回到跟随策略）", "Turn Let it go off (its tasks follow the policies again)") : L("打开 Let it go（里面的任务放行）", "Turn Let it go on (for the tasks in it)"),
      icon: <ModeIcon mode="letgo" />,
      onSelect: () => void changeGroups("letgo", { id: g.id, on: !g.letgo }, { groups: ownGroups.map((x) => (x.id === g.id ? { ...x, letgo: !g.letgo } : x)) }).catch(groupErr),
    },
    ...moveItems(g.id),
    ...newGroupMenu(),
    // Says where its rows go, so it needs no question first: nothing is lost
    { id: "remove", label: g.tasks.length ? L("删除分组（对话回到进行中）", "Delete group (its conversations go back to In progress)") : L("删除分组", "Delete group"), icon: <Trash2 />, danger: true, onSelect: () => void changeGroups("remove", { id: g.id }, { groups: ownGroups.filter((x) => x.id !== g.id) }).catch(groupErr) },
  ];
  /** 移到分组, in a task's menu: the other groups, a new one, and out of its own (待办 only: the rest have 移到进行中). */
  const groupItems = (t: Task): RowMenuItem => {
    const others = mine.filter((g) => g !== groupOf.get(t.id));
    // No group to pick from: the one line that makes one, not a level unfolded over it
    if (!others.length && !groupOf.has(t.id)) return { id: "group-new", label: L("移到新分组…", "Move to a new group…"), icon: <FolderInput />, onSelect: () => setNaming({ task: t.id }) };
    return {
    id: "group",
    label: L("移到分组", "Move to group"),
    icon: <FolderInput />,
    // Unfolded from the start (the person, 2026-12-30): with 待验收 gone, a group is a usual place to move one to
    open: true,
    children: [
      ...others.map((g) => ({ id: `group-${g.id}`, label: g.name, icon: <GroupIcon icon={g.icon} />, onSelect: () => toGroup(t, g.id) })),
      { id: "group-new", label: L("新建分组…", "New group…"), icon: <FolderPlus />, onSelect: () => setNaming({ task: t.id }) },
      ...(groupOf.has(t.id) && t.status === "todo" ? [{ id: "group-out", label: L("移出分组", "Take out of the group"), icon: <FolderMinus />, onSelect: () => toGroup(t, null) }] : []),
    ],
    };
  };
  // Its settings (let it go, paused: independent), changed the same way from every menu (components/RunMode.tsx)
  const flipMode = (t: Task, m: Mode, on: boolean | null) => void act("edit", { id: t.id, [m]: on }).catch((e) => toast?.error?.(String(e?.message ?? e)));
  // A task's menu items, the same wherever its menu is: Code's (its pane's ⋯, its row's right click) or our own row's
  // when its conversation has no pane. 待办 → 进行中 is handing it out
  // `settings: false`: where it stands only, for the 移到… dialog and the title bar's status menu (the person,
  // 2026-12-22: 「这个菜单，就不要 let it go 和暂停消息了」). Neither unfolds a submenu, so Let it go did nothing there
  const taskItems = (t: Task, { settings = true } = {}) => [
    ...(["running", "done"] as const)
      // One in a group of the person's own is 进行中 in its data, but not listed there: it can be moved there
      .filter((to) => (to !== t.status || groupOf.has(t.id)) && (t.session || to === "running"))
      .map((to) => ({ id: `move-${to}`, label: t.status === "todo" ? L("派出去", "Hand out") : L("移到{s}", "Move to {s}", { s: LABEL[to] }), icon: ICON[to], onSelect: () => (t.status === "todo" ? void move(t, to) : onMove(to, { task: t.id })) })),
    ...(settings ? [groupItems(t)] : []),
    ...(settings ? modeItems(t, (m, on) => flipMode(t, m, on), goGroup.get(t.id)) : []),
    // Its number, which the row no longer shows (TaskLine): read here, a click copies it
    ...(settings ? [{ id: "copy-id", place: "low" as const, label: L("复制任务 ID（{id}）", "Copy task ID ({id})", { id: t.id }), icon: <Copy />, onSelect: () => void runTaskAction(act, t, "copy") }] : []),
    { id: "drop", label: L("放弃任务", "Drop task"), icon: <Ban />, danger: true, place: "end" as const, onSelect: () => void act("drop", { id: t.id }).catch((e) => toast?.error?.(String(e?.message ?? e))) },
  ];
  // A task's items with its conversation's agent: the pane's menus, and our own row's when it has no pane
  const taskMenu = (t: Task, session: string) => {
    const menu = agentMenu(session, byId[session]?.agent, async (id) => {
      const next = (await act("switchAgent", { id: t.id, session, agent: id })) as Task;
      if (!next.session) return;
      showInCode(next.session, session);
      // The old one had no pane here (its tab closed, switched from the list): nothing was replaced, so shown as usual
      showInCode(next.session);
      await act("closeReplaced", { id: t.id });
    });
    // 忽略所有等你 in the row's right-click menu and the pane's ⋯ too: from the list, without opening the task first
    const ignore = openAsks(t).length || heldOut(t).length ? [{ ...ignoreItem(() => void ignoreAll([t])), label: L("忽略所有等你", "Ignore all that needs you") }] : [];
    return [...ignore, ...taskItems(t), ...(menu.children.length ? [menu] : [])];
  };
  // Which agent a conversation runs as (更换 agent), in its menus
  const agentMenu = (session: string, current: string | undefined, select: (id: string) => Promise<void>) => ({
    id: "agent",
    label: L("更换 agent", "Switch agent"),
    icon: <Bot />,
    disabled: switching.current.has(session),
    children: agents
      .filter((a) => a.id !== current)
      .map((a) => ({
        id: `agent-${a.id}`,
        label: L("换成 {name}", "Switch to {name}", { name: a.name }),
        icon: <core.AgentIcon agent={a.id} />,
        onSelect: () => {
          if (switching.current.has(session)) return;
          switching.current.add(session);
          void select(a.id).catch((e) => toast?.error?.(String(e?.message ?? e))).finally(() => switching.current.delete(session));
        },
      })),
  });
  // A 待办 is a page until it's handed out: the task that page is of
  const taskOfPage = (page?: { key: string; path: string }) => (page?.key === project && page.path.startsWith("/todo/") ? all.find((t) => t.id === page.path.slice(6)) : undefined);
  const trailOf = useTrails();
  // Asked for as the title bar is drawn (useCodePaneTag), so it's there when the bar's ⋯ opens: a menu is given at once
  const trailOn = (t: Task, session?: string) =>
    trailItem(
      trailOf(t.id, [t.status, t.router, session, ...(t.sessions ?? [])].join()),
      session,
      (id) => showInCode(id),
      (id) => {
        const x = all.find((y) => y.id === id);
        if (x?.session && x.status !== "todo") showInCode(x.session);
        else openDetail(id);
      },
    );
  const withTrail = (items: ReturnType<typeof taskItems>, t: Task, session?: string) => {
    const trail = trailOn(t, session);
    // After what is done to the task, before its id and giving it up
    const at = items.findIndex((x) => "place" in x && x.place);
    return trail ? [...items.slice(0, at), trail, ...items.slice(at)] : items;
  };
  // The same moves in the pane's ⋯ menu and the row's right-click menu: the only way on a phone (no hover, no drag)
  useCodeRowMenu(({ session, page }) => {
    const todo = taskOfPage(page);
    if (todo) return withTrail(taskItems(todo), todo);
    // The secretary's own conversation: which agent it runs as. Here, in its pane's ⋯ menu, rather than a dropdown on
    // its row in the list, where it took a third of the row for something changed once in a while (the person,
    // 2026-11-24). 设置 → 秘书 has it too, with the model and effort
    if (!session) return [];
    if (isMain(session)) {
      const menu = agentMenu(session, byId[session]?.agent || agent, pickAgent);
      return menu.children.length ? [menu] : [];
    }
    // A chat: Gerdr's own bot items (更换 agent, 关闭这条对话), as on every bot's conversation
    if (isChat(session)) return [];
    const t = taskOf.get(session);
    if (t) return withTrail(taskMenu(t, session), t, session);
    return byId[session]?.tags?.panel || helperTask(session) ? [] : [{ id: "import", label: L("导入为任务…", "Import as task…"), icon: <Download />, onSelect: () => setImporting(true) }];
  });
  // ⌘W on a task alone on screen: Gerdr closes nothing there (a task isn't closed, it moves), so it asks where the
  // task goes now (the person, 2026-11-26: done with it, ⌘W, pick 待验收 / 已完成). On a chat it closes the chat, as
  // its menus' 关闭这条聊天, and the row next to it comes up (it did nothing: only tasks were handled). The secretary's
  // main conversation has nothing to close. Anything else (a helper, another panel's window, one of Code's) is handed
  // back: Gerdr closes it as Code does. Only the tasks and the secretary show no × (2026-12-10, the person: 只有 task 是
  // 特殊逻辑, 其他的 pane 都有 ×); a chat keeps its ×, which closes it here
  const [closing, setClosing] = useState("");
  // One in a group of the person's own is never finished, so there is nothing to ask: it closes as any conversation
  // does, and its row stays in the group
  const closeTasks = tasks == null ? undefined : [...(main ? [main.id] : []), ...[...taskOf].filter(([, t]) => !groupOf.has(t.id)).map(([id]) => id)];
  useCodeCloseFallback(({ session }) => {
    // A chat: Gerdr closes it, as every bot's conversation (out of the list, kept)
    if (session && isChat(session)) return false;
    const t = session ? taskOf.get(session) : undefined;
    if (t && groupOf.has(t.id)) return false;
    if (t) return void (t.status !== "todo" && (closeCodeDrawer(), setClosing(t.id)));
    if (!isMain(session)) return false;
  }, closeTasks);
  // ⌘ held: the secretary's row numbered as the others (it heads the keys' order, see `order`)
  const mainNth = useCodeNumber(main?.id);
  // The policies in effect: the title bar's Let it go tag and the menus follow them (components/RunMode.tsx)
  useLetgoNow();
  // After the pane's title: the task's number and where it stands, in the groups' own icons and colours, and a tap on
  // it moves it. Two tasks side by side had the same title bar, and on a phone (the list in the drawer) an open
  // conversation said nothing of its status. The person's own conversations get it too, without a number
  // A 待办's page has it too, the same bar as the task it becomes (the person, 2026-12-31: 「待办的头，和 task 的头不一致」)
  // Its directory and no ×, as the task it becomes (the person, 2026-12-31); none until a repository is picked
  useCodePage((page) => {
    const t = taskOfPage(page);
    return t ? { dir: t.repo?.trim() || undefined, task: true } : null;
  });
  useCodePaneTag(({ session, pane, page }) => {
    // Being started in this pane, or its task isn't in the list yet: where it will stand, without the moves
    if (standIn && !page && (session ? session === begun!.session : pane === begun!.pane)) {
      const g = ownGroups.find((x) => x.id === begun!.group);
      return { label: g?.name ?? LABEL.running, icon: g ? <GroupIcon icon={g.icon} /> : ICON.running, tone: g ? undefined : "brand" };
    }
    const todo = taskOfPage(page);
    if (!session && !todo) return null;
    // The secretary's: no status (it isn't a task), but what it asks of the person, as on a task (it had none: 等你 2
    // on its row in the list, nothing in its own title bar)
    // A chat's questions are its own (local/_secask.ts records where each was asked): each pane lists those asked there
    const chat = !!session && isChat(session);
    if (session && (isMain(session) || chat)) {
      const mine = secOpen.filter((a) => (chat ? a.session === session : mainAsk(a)));
      const wait: CodePaneTag | null = mine.length
        ? {
            label: mine.length > 1 ? L("等你 {n}", "Needs you {n}", { n: mine.length }) : L("等你", "Needs you"),
            tone: "warn",
            title: L("秘书在等你的事：点一条跳过去", "What the secretary needs from you: click one to jump there"),
            // Each with an arrow: bare titles in the menu didn't read as something that goes anywhere (the person, 2026-11-26)
            items: [...mine.map((a) => ({ id: `sec-${a.id}`, label: a.title, icon: <ArrowRight />, onSelect: () => jumpInCode(session, a.id) })), ignoreItem(() => void ignoreAll([], mine))],
          }
        : null;
      // Which bot it is (the secretary's chats said 聊天 here) is Gerdr's tag now, the same for every bot's conversation
      // (core BotGroups, the person, 2026-12-12): ours is only what the secretary waits on
      return wait;
    }
    const t = todo ?? taskOf.get(session!);
    // A worker's helper: whose it is, and the way back to that worker (it read 不是任务 → 导入为任务…)
    const owner = t ? undefined : helperTask(session!);
    if (owner)
      return {
        label: L("{id} 的 subagent", "{id}'s subagent", { id: owner.id }),
        icon: <CornerDownRight />,
        title: L("{id}「{title}」的 worker 开的 subagent：它回报给那个 worker，任务结束时一起关掉", "A subagent started by the worker of {id} \"{title}\": it reports to that worker and closes with the task", { id: owner.id, title: owner.title }),
        items: [{ id: "worker", label: L("回到 {id} 的对话", "Back to {id}'s conversation", { id: owner.id }), icon: <ArrowRight />, onSelect: () => showInCode(owner.session!) }],
      };
    // Not ours: it says so, and the tap brings it in
    if (!t)
      return byId[session!]?.tags?.panel
        ? null
        : { label: L("不是任务", "Not a task"), title: L("这个对话是 Code 里的，不在这个面板的任务里", "This conversation is Code's, not one of this panel's tasks"), items: [{ id: "import", label: L("导入为任务…", "Import as task…"), icon: <Download />, onSelect: () => setImporting(true) }] };
    const at = t.status as Status;
    // Where it stands and what waits on the person are two tags (the person, 2026-11-25): 等你 read as a status of its
    // own, and tapping it gave the moves, when what one wants from it is the question it means
    const status: CodePaneTag = {
      // The status alone: the task id read as noise in the title bar (the person, 2026-12-16); it stays in the hover
      label: groupOf.get(t.id)?.name ?? LABEL[at],
      icon: groupOf.has(t.id) ? <GroupIcon icon={groupOf.get(t.id)!.icon} /> : at === "todo" ? undefined : ICON[at],
      tone: groupOf.has(t.id) ? undefined : at === "running" ? "brand" : undefined,
      title: L("{id} 在哪个状态：点一下移到别的", "Where {id} is: click to move it", { id: t.id }) + (t.createdAt ? `\n${createdFull(t.createdAt)}` : ""),
      // When it was created heads the menu: the list doesn't show it any more, and a phone has no hover
      items: [...(t.createdAt ? [{ id: "created", label: createdFull(t.createdAt), icon: <Clock />, disabled: true }] : []), ...taskItems(t, { settings: false })],
    };
    // Its switches that are on, said in its title bar as on its row in the list; a tap switches it
    // Each switch that's on, its own tag in the title bar: the icon alone, its words on hover (the person, 2026-12-19:
    // 「详情顶上的标签现在太多了……只留下 icon」); a tap gives the way to switch it off
    // Paused receiving isn't tagged there, only in the menus (恢复接收消息): the person, 2026-12-19
    const flags: CodePaneTag[] = (t.letgo === undefined && goGroup.has(t.id) ? (["letgo"] as Mode[]) : modesOf(t).filter((m) => m !== "paused")).map((m) => ({ label: "", icon: <ModeIcon mode={m} />, tone: m === "letgo" ? "brand" : "warn", title: modeText(m).hint, items: letgoChoices(t, (x, on) => flipMode(t, x, on), goGroup.get(t.id)) }));
    // Not a tag of its own: the bar is full already (the person, 2026-12-31). Only has it ready for the ⋯ (withTrail)
    trailOn(t, session);
    if (at === "todo" || !session) return [status, ...flags];
    // 在等: what its worker waits on outside, each a way to its card. Quieter than 等你 (no colour of its own), and on
    // a phone the hourglass alone: its title bar has no room for a third word (the person, 2026-12-01)
    const groups = waitGroups(t);
    const out: CodePaneTag | null = groups.length
      ? {
          label: groups.length > 1 ? L("在等 {n}", "Waiting {n}", { n: groups.length }) : L("在等", "Waiting"),
          short: groups.length > 1 ? `${groups.length}` : "",
          icon: <Hourglass />,
          title: L("它在等的事：点一条跳到对话里那张卡片", "What it waits on: click one to jump to its card in the conversation"),
          // The time first: a long what is cut at the menu's edge, and when it wakes is what one opens this for
          items: groups.map((g, i) => ({ id: `out-${i}`, label: `${g.at ? L("{t} 叫醒 · ", "wakes {t} · ", { t: hhmm(g.at) }) : ""}${g.what}`, icon: <ArrowRight />, onSelect: () => jumpInCode(session, g.ref) })),
        }
      : null;
    const with_ = (tags: CodePaneTag[]) => ((all) => (all.length === 1 ? all[0] : all))([...tags, ...flags, ...(out ? [out] : [])]);
    const things = waitingOn(t);
    const live = byId[session]?.status;
    // Waiting on an approval or stopped on an error: no card to go to, the conversation itself shows it
    if (!things.length && !needsPerson(t) && !(at === "running" && live === "waiting")) return with_([status]);
    const wait: CodePaneTag = {
      label: things.length > 1 ? L("等你 {n}", "Needs you {n}", { n: things.length }) : L("等你", "Needs you"),
      tone: "warn",
      title: L("在等你的事：点一条跳过去", "What needs you: click one to jump there"),
      items: things.length
        ? [...things.map((x, i) => ({ id: `wait-${i}`, label: x.label, icon: <ArrowRight />, onSelect: () => (x.own ? openAsk(x.own) : jumpInCode(session, x.ref)) })), ignoreItem(() => void ignoreAll([t]))]
        : [{ id: "wait-0", label: (t.live?.status === "error" && t.live.error) || t.live?.waiting || L("等你审批", "Needs your approval"), icon: <ArrowRight />, onSelect: () => showInCode(session) }],
    };
    return with_([status, wait]);
  });
  // No buttons on the rows for moving a task (there was a ✓ at the end of its line): every status is changed from the
  // menus (the pane's ⋯, the row's right click) or by dragging, one way for all. The exception is 待办: a task not
  // handed out has no conversation, so no pane and no menu, and its ▶ is the only way to start it on a phone
  const taskRow = (t: Task, action?: React.ReactNode) => {
    // Not under 已完成: Gerdr keeps every session, so a done task's old helpers would pile up there as history
    const helpers = t.session && t.status === "running" ? helpersOf.get(t.session) : undefined;
    const row = taskRowOnly(t, action);
    return helpers?.length ? (
      <Fragment key={t.id}>
        {row}
        {helpers.map((h) => helperRow(h, t))}
      </Fragment>
    ) : (
      row
    );
  };
  const handOut = (t: Task) => (
    <RowButton title={L("派出去：交给 agent 开始做", "Hand out: give it to an agent to start")} onClick={() => move(t, "running")}>
      <Play className="size-3.5" />
    </RowButton>
  );
  // A worker's helper, indented under its task: Code's own row once it has a pane, ours (a click opens it) before.
  // Not a task: no status of its own, no moves; it closes with its task (helperSessions)
  const helperRow = (h: Sess, t: Task) => {
    const pane = paneOf.get(h.id);
    const where = h.host ? `${h.host.name} · ${base(h.cwd)}` : repoLabel(h.cwd);
    return (
      <div key={h.id} className="relative pl-5 max-md:pl-6" title={`${L("{id} 的 subagent：", "{id}'s subagent: ", { id: t.id })}${h.title || L("（还没有标题）", "(no title yet)")}${h.cwd ? `\n${h.cwd}` : ""}`}>
        <CornerDownRight className="pointer-events-none absolute top-2 left-2 size-3 text-muted-foreground/60 max-md:top-3.5" />
        {pane || rowLoose ? (
          <CodeRow pane={pane?.pane} session={h.id} where={where} current={cur === h.id} splitDrag />
        ) : (
          // The menu's trigger needs an element that takes its props: RowShell doesn't pass them on (TaskRow does the same)
          <RowMenu items={() => codeSessionMenu(h.id)}>
            <div className="rounded-md data-[state=open]:ring-1 data-[state=open]:ring-brand/60 data-[state=open]:ring-inset">
            <RowShell current={cur === h.id} onClick={() => showInCode(h.id)}>
              {h.agent && AgentIcon ? <AgentIcon agent={h.agent} className="size-3.5 shrink-0 max-md:size-4" /> : <Bot className="size-3.5 shrink-0 text-muted-foreground max-md:size-4" />}
              <span className="min-w-0 flex-1 truncate">{h.title || "subagent"}</span>
              <span className="max-w-[40%] shrink-0 truncate text-[11px] text-muted-foreground">{where}</span>
              {StatusDot ? <StatusDot status={dotStatus?.(h as never) ?? h.status} className="mr-1" /> : <span className="mr-1 size-2 shrink-0" />}
            </RowShell>
            </div>
          </RowMenu>
        )}
      </div>
    );
  };
  const taskRowOnly = (t: Task, action?: React.ReactNode) => (
    <TaskRow
      key={t.id}
      t={t}
      pane={t.session ? paneOf.get(t.session) : undefined}
      current={(t.id === BEGUN ? newFront || (!!begun?.session && cur === begun.session) : !!t.session && cur === t.session) || detail === t.id || (t.status === "todo" && todoFront === t.id)}
      action={action}
      agent={plannedAgent(t)}
      running={t.session && byId[t.session] ? busy(t.session) : t.live?.status === "running"}
      where={t.id === BEGUN ? <BegunWhere /> : <TaskWhere t={t} repo={repoLabel(t.repo)} />}
      // No pane (its tab closed): the same menu as a row with one, Gerdr's items (标为已读, 在右侧分屏打开, 重命名会话)
      // before ours. It had only 移到… / 放弃任务, its neighbours a whole menu more (the person, 2026-11-26)
      menu={() => (t.id === BEGUN ? [] : t.session ? [...codeSessionMenu(t.session), ...taskMenu(t, t.session)] : taskItems(t))}
      onDetail={() => t.id !== BEGUN && openDetail(t.id)}
    />
  );
  const ownRow = (r: CodeRowInfo) => <CodeRow key={r.pane} pane={r.pane} where={repoLabel(r.cwd)} />;
  // What a chat's row adds to Gerdr's (core BotChats): what it asks of the person in place of the folder (the panel's,
  // the same for every chat: "" shows none), and 新的聊天 until it has a title
  const chatBadge = (id: string) => {
    const n = chatAsks(id);
    return n > 0 ? <span className="shrink-0 rounded-full bg-warn px-1.5 text-[10px] leading-4 font-semibold text-background tabular-nums">{n > 1 ? L("等你 {n}", "Needs you {n}", { n }) : L("等你", "Needs you")}</span> : "";
  };

  // One order for a group, tasks and the person's own conversations together (they aren't told apart): what's
  // running now first, then by when each last moved, newest first. "Moved" is when its turn started, not its last
  // output (as Code sorts its rows): a row mustn't climb with every line its agent prints. Before this the tasks came first and the person's own followed in Code's
  // order, workspace by workspace, which read as no order at all once the workspaces weren't shown.
  // "Moved" is the latest of three (the person, 2026-12-13: 这一轮开始、这一轮结束、用户最新一个问题，谁更新就在前面):
  // the running turn's start, the last turn's end (an idle conversation's updatedAt is its last event, its turn's end),
  // and the person's newest message — which counts mid-turn too: a message slipped into a running turn (steer) moved
  // nothing before, as the turn had started earlier. None of them is a line of output, so rows still don't creep.
  const at = (id?: string) => {
    const s = id ? byId[id] : undefined;
    if (!s) return 0;
    return Math.max(s.turn?.startedAt ?? s.updatedAt ?? 0, s.personSaid?.at ?? 0);
  };
  const busy = (id?: string) => !!id && byId[id]?.status === "running";
  // Where each of the secretary's questions is seen: in the chat it was asked in, else (asked in the main conversation,
  // or in a chat since closed) in the main one. 秘书's row said 等你 2 for two asked in 练习英语, and its pane had none
  const closedChat = (id: string) => !!chatSessions.find((c) => c.id === id)?.tags?.botClosed;
  const mainAsk = (a: SecOpen) => !a.session || !chatSet.has(a.session) || closedChat(a.session);
  const chatAsks = (id: string) => secOpen.filter((a) => a.session === id).length;
  // The chats as Gerdr lists every bot's (core useBotChats): not closed, running first, quiet a week under 更早
  const chats = botChats.listed as Sess[];
  // A repository's name as the rows show it, in the colour the person gave it (设置 → 仓库)
  const repoLabel = (path?: string) => {
    const name = base(path);
    const color = colorOf(repos, path);
    return color ? <span style={{ color }}>{name}</span> : name;
  };
  // The conversations of the rows, in the order they're drawn (folded groups left out): the keys go by it (useCodeOrder)
  // The secretary first, as it heads the list: ⇧⌘[ / ⇧⌘] stepped over it and ⌘1–9 didn't count it
  const order: string[] = main?.id ? [main.id] : [];
  const listed = (id?: string) => void (id && !order.includes(id) && order.push(id));
  // `timeOnly`: by when each last moved alone, nothing first (设置 → 任务列表 →「进行中」的排序 = 按时间): a running
  // worker no longer climbs above one that just finished its turn
  const ranked = (ts: Task[], rs: CodeRowInfo[], timeOnly?: boolean) =>
    [
      ...ts.map((t) => ({ id: t.session, run: busy(t.session) || t.live?.status === "running", at: Math.max(at(t.session), t.live?.turnStartedAt ?? 0) || t.updatedAt, el: () => taskRow(t) })),
      ...rs.map((r) => ({ id: r.session, run: busy(r.session), at: at(r.session), el: () => ownRow(r) })),
    ].sort((a, b) => (timeOnly ? 0 : Number(b.run) - Number(a.run)) || b.at - a.at);
  const sorted = (ts: Task[], rs: CodeRowInfo[], timeOnly?: boolean) =>
    ranked(ts, rs, timeOnly).map((x) => (listed(x.id), x.el()));
  // A group's title carries the dot its rows have (the person, 2026-11-26: a task moved to 待验收 / 已完成 and spoken
  // to again runs out of sight). Only while folded: open, the rows show their own (the person, 2026-12-01). Amber
  // pulsing while one is working, else green while one is unread ("内部有黄点、绿点，分组上就需要有", same day).
  // Just the dot: a count in words read as noise (2026-11-26)
  // `beside`: a + follows it (进行中). Alone at the end, the dot is in a size-5 box like that +, so it sits in the rows'
  // dot column instead of the title's edge. Beside the + that column is the +'s, and in the box it stood 17px from the
  // + where a bot row's dot (core BotGroup) and the 等你 badge stand 11px: bare there (the person, 2026-12-11: "这里的间距
  // 是多少？是不是有点大")
  const busyHint = (open: boolean, ts: Task[], rs: CodeRowInfo[], beside = false) => {
    if (open) return null;
    const n = ranked(ts, rs).filter((x) => x.run).length;
    if (n > 0)
      return (
        <span
          className={clsx("flex shrink-0 items-center justify-center", !beside && "size-5")}
          title={L("里面有 {n} 个在干活", "{n} working inside", { n })}
        >
          <span className="size-2 animate-pulse rounded-full bg-warn" />
        </span>
      );
    // Only rows that draw the green dot: Code's (a pane). A task whose conversation was closed is a row of ours with
    // no unread dot, and an old finished one still unread lit 已完成 with nothing inside showing why (2026-12-01)
    const ids = [...new Set([...ts.map((t) => t.session), ...rs.map((r) => r.session)].filter((id): id is string => !!id && (rowLoose || paneOf.has(id))))];
    // Each conversation draws its own green dot or nothing; only the first one drawn shows. Empty, the box collapses
    return ids.length > 0 && useUnread ? (
      <span className={clsx("flex shrink-0 items-center justify-center [&>span~span]:hidden", !beside && "has-[span]:size-5")} title={L("里面有未读的", "Unread inside")}>
        {ids.map((id) => (
          <UnreadDot key={id} id={id} />
        ))}
      </span>
    ) : null;
  };

  // A folded group of the person's own says how many of its tasks wait on the person, as 进行中's title does (its 等你
  // rows stay shown when folded, these don't). Not 已完成: see there
  const youHint = (open: boolean, ts: Task[]) => {
    const n = open ? 0 : ts.filter(waitsOn).length;
    return n > 0 ? <span className="rounded-full bg-warn px-1.5 text-[10px] leading-4 font-semibold text-background tabular-nums">{L("等你 {n}", "Needs you {n}", { n })}</span> : null;
  };

  // A task not handed out has no conversation to open: its row opens the board's card for it (TaskDetail), over the
  // whole window. Without it such a task could only be started as it was: no way to read what was asked, set its
  // repository, answer whoever asked, or give it up (lost with the board, 2026-11-25)
  const [detail, setDetail] = useState("");
  // An ask the chat's card can't take (a secret, an expired link): its own panel, from the pane's 等你 (waitingOn)
  const [ask, setAsk] = useState("");
  const openAsk = (id: string) => (closeCodeDrawer(), setDetail(""), setAsk(id));
  const [creating, setCreating] = useState(false);
  const detailTask = detail ? all.find((t) => t.id === detail) : undefined;
  // What the drawer shows: the open task, or while it closes the one it last showed (TaskDetail `open`)
  const lastTask = useRef<Task | undefined>(undefined);
  if (detailTask) lastTask.current = detailTask;
  const shownTask = detailTask ?? lastTask.current;
  const closingTask = closing ? all.find((t) => t.id === closing) : undefined;
  const byTask = useMemo(() => Object.fromEntries(all.map((t) => [t.id, t])), [tasks]);
  // A 待办 opens as a pane of Code drawn as a conversation not started yet (pages/todo/[id].tsx), which becomes its
  // worker's conversation in place once handed out (the person, 2026-12-11: 「派发了之后…无缝进入」). Other tasks with no
  // conversation (finished, given up) keep the card over the window. Through refs: effects below call it from a
  // closure made once.
  const openPage = (core as unknown as { useOpenPage?: () => ((path: string) => void) | null }).useOpenPage?.() ?? null;
  const pageRef = useRef(openPage);
  pageRef.current = openPage;
  const tasksRef = useRef(all);
  tasksRef.current = all;
  const openDetail = (id: string) => {
    closeCodeDrawer();
    const open = pageRef.current;
    if (open && tasksRef.current.find((t) => t.id === id)?.status === "todo") {
      setDetail("");
      open(`/todo/${id}`);
      (core as unknown as { inboxItemShown?: (key: string, id: string) => void }).inboxItemShown?.(project, id);
    } else setDetail(id);
  };
  // A 待办 is a page, never the drawer, on a Gerdr that has pages. A notification or the inbox can come before the
  // page opener is ready (the panel just switched to, its Code not hosted yet) or before the task list has loaded, and
  // openDetail then fell back to setDetail: the old drawer popped up (the person, 2026-12-14). So the drawer stays
  // shut for a 待办 and the task moves to its page once both are there
  const hasPages = !!(core as unknown as { useOpenPage?: unknown }).useOpenPage;
  const todoHeld = hasPages && detailTask?.status === "todo";
  useEffect(() => {
    if (todoHeld && openPage) openDetail(detailTask!.id);
  }, [todoHeld, detailTask?.id, !!openPage]);
  // ⌘K finds any task (finished ones too, not only those listed), and opens it like a click on its row: its worker's
  // conversation, or the card of one not handed out. This lived in the board (BoardPage), which isn't drawn since the
  // panel hosts Code, so ⌘K had lost the tasks (2026-11-26). Same rows as the list, in its order (等你, 进行中 by
  // `ranked`'s key, 待办, then 已完成 newest first) and with its agent icons: they read as the same list. A
  // blank task the list hides (`untouched`, no pane) is left out here too: it showed as a stray "新会话"
  // In 按时间 order (设置 → 任务列表) 进行中 is one group by time alone, as in the list.
  const rank = (t: Task) => (t.status === "running" ? (byTime ? 1 : needsPerson(t) ? 0 : 1) : t.status === "todo" ? 2 : 3);
  const moved = (t: Task) => (t.status === "done" ? (t.doneAt ?? t.updatedAt) : Math.max(at(t.session), t.live?.turnStartedAt ?? 0) || t.updatedAt);
  const going = (t: Task) => busy(t.session) || t.live?.status === "running";
  // The secretary and its chats first (they head the list too): ⌘K found a chat only while its pane was open, as any
  // pane, and never the main conversation or one under 更早
  const askPill = (n: number) => (n > 0 ? { detail: n > 1 ? L("等你 {n}", "Needs you {n}", { n }) : L("等你", "Needs you"), tone: "warn" as const, pill: true } : {});
  const secretaryItems = [
    { id: "secretary", label: L("秘书", "Secretary"), sessionId: main?.id, keywords: "秘书 主对话 secretary", icon: <MessageSquare className="size-4 shrink-0 text-muted-foreground" />, ...askPill(secOpen.filter(mainAsk).length), onSelect: openMain },
    ...chats.map((c) => ({
      id: `chat-${c.id}`,
      label: c.title || L("新的聊天", "New chat"),
      sessionId: c.id,
      keywords: "聊天 秘书 chat secretary",
      icon: c.agent && AgentIcon ? <AgentIcon agent={c.agent} className="size-4 shrink-0" /> : <MessagesSquare className="size-4 shrink-0 text-muted-foreground" />,
      ...(chatAsks(c.id) ? askPill(chatAsks(c.id)) : { detail: L("聊天", "Chat") }),
      at: at(c.id) || undefined,
      onSelect: () => showInCode(c.id),
    })),
  ];
  // The copy in another panel's split (layout.tsx) is a second list of the same tasks: only the panel's own screen
  // gives ⌘K, the inbox and openTask their handler, or each would answer twice and the split's closing took them away
  const inPane = usePanelPlace()?.place === "pane";
  useSearchItems(
    inPane ? [] : [
      ...secretaryItems,
      ...all
      .filter((t) => t.status !== "dropped" && !(t.status === "running" && untouched(t) && !paneOf.has(t.session!)))
      .sort((a, b) => rank(a) - rank(b) || (rank(a) < 2 && !byTime ? Number(going(b)) - Number(going(a)) : 0) || moved(b) - moved(a))
      .map((t) => {
        const you = waitsOn(t);
        const agent = plannedAgent(t);
        return {
          id: t.id,
          label: t.title,
          sessionId: t.status === "todo" ? undefined : t.session,
          detail: you ? L("等你", "Needs you") : (groupOf.get(t.id)?.name ?? LABEL[t.status as Status]),
          ...(you ? { tone: "warn" as const, pill: true } : t.status === "running" ? { tone: "brand" as const } : {}),
          keywords: [t.id, t.repo, t.origin?.title, t.prompt?.slice(0, 300)].filter(Boolean).join(" "),
          icon: agent && AgentIcon ? <AgentIcon agent={agent} className="size-4 shrink-0" /> : undefined,
          content: <PaletteTask t={t} agent={agent} session={t.session ? byId[t.session] : undefined} where={repoLabel(t.repo)} group={groupOf.get(t.id)?.name} at={moved(t)} />,
          onSelect: () => (t.session && t.status !== "todo" ? showInCode(t.session) : openDetail(t.id)),
        };
      }),
    ],
    { heading: L("秘书和任务", "Secretary and tasks") },
  );
  // A 待办 from outside clicked in Gerdr's inbox, its card or its notification (local/_inbox.ts: the item's id is the
  // task's): Gerdr brings this panel up and hands us the id, and the task opens as a click on its row would. Before,
  // Gerdr only showed the panel (and not even the right project's), leaving the person to find the task (2026-11-27).
  // Through the namespace: a Gerdr from before it has no onShowInboxItem
  const allRef = useRef(all);
  allRef.current = all;
  useEffect(
    () =>
      inPane ? undefined : (core as unknown as { onShowInboxItem?: (key: string, fn: (id: string) => void) => () => void }).onShowInboxItem?.(project, (id) => {
        const t = allRef.current.find((x) => x.id === id);
        // After the panel's switch has rendered: the panelShown effect below clears what's open while hidden
        setTimeout(() => (t?.session && t.status !== "todo" ? showInCode(t.session) : openDetail(id)));
      }),
    [],
  );
  // A task opened from outside the list (the sorting room's double-click: lib/view.ts openTask), as a click on its row
  useEffect(
    () =>
      inPane ? undefined : onOpenTask((id) => {
        const t = allRef.current.find((x) => x.id === id);
        if (t?.session && t.status !== "todo") showInCode(t.session);
        else openDetail(id);
      }),
    [],
  );
  // Handed out meanwhile (its ▶, or 派出去 in the card): the card gives way to its worker's conversation
  useEffect(() => {
    if (detailTask?.session && detailTask.status !== "todo") (setDetail(""), showInCode(detailTask.session));
  }, [detailTask?.session, detailTask?.status]);
  const panelShown = usePanelVisible();
  // A 待办 opened here, from the list or ⌘K: Gerdr's card about it (local/_inbox.ts) has done its job and goes, as when
  // the card itself is clicked; it stayed up before (2026-12-04). The item stays until the task leaves 待办.
  // Through the namespace: a Gerdr from before it has no inboxItemShown
  useEffect(() => {
    if (detail && panelShown) (core as unknown as { inboxItemShown?: (key: string, id: string) => void }).inboxItemShown?.(project, detail);
  }, [detail, panelShown]);
  useEffect(() => {
    if (!panelShown) (setDetail(""), setAsk(""), setCreating(false), setImporting(false), setClosing(""), setNaming(null));
  }, [panelShown]);
  const overlays = (
    <WholeWindow>
      {/* The last task shown stays while the drawer closes, so it slides out instead of vanishing */}
      {shownTask && !(hasPages && shownTask.status === "todo") && (
        <TaskDetail t={shownTask} open={!!detailTask} byId={byTask} act={act} onClose={() => setDetail("")} onGo={setDetail} onSession={(id) => (setDetail(""), showInCode(id))} />
      )}
      {ask && <AskDialog id={ask} tasks={all} act={act} onClose={() => setAsk("")} onGo={(id) => (/^a\d/.test(id) ? openAsk(id) : (setAsk(""), setDetail(id)))} />}
      {creating && <NewTaskDialog act={act} onClose={() => setCreating(false)} />}
      {closingTask && <CloseDialog t={closingTask} items={taskItems(closingTask, { settings: false })} onClose={() => setClosing("")} />}
      {naming && <GroupNameDialog name={naming.name} icon={naming.icon} onSave={saveGroup} onClose={() => setNaming(null)} />}
      {importing && <ImportDialog repos={importRepos} sessions={importSessions} onClose={() => setImporting(false)} onDone={() => setImporting(false)} />}
    </WholeWindow>
  );

  // 秘书's row: the main conversation's own while its chats are listed under it (each says its own), the group's
  // all while folded
  const headAsks = chatsOpen ? secOpen.filter(mainAsk).length : asks;
  // Compute the complete order before windowing: keyboard shortcuts, search and the overview include offscreen rows.
  const currentRow = detail || todoFront || (cur && (taskOf.get(cur) ?? helperTask(cur))?.id) || rows.find((r) => r.current)?.pane;
  // A group's title dragged: onto any section, whose place it takes (lib/groupOrder.ts)
  const groupDrop = (on: string): GroupDrop => ({
    line: !dragging || dragging === on ? undefined : listOrder.indexOf(dragging) < listOrder.indexOf(on) ? "below" : "above",
    drop: (id) => {
      setDragging("");
      if (id !== on && listOrder.includes(id)) void changeGroups("place", { id, on }, { order: movedTo(listOrder, id, on) }).catch(groupErr);
    },
  });
  const ownBlock = (g: (typeof mine)[number]) => (
        <OwnGroupBlock
          id={g.id}
          name={g.name}
          icon={g.icon}
          letgo={g.letgo}
          menu={() => groupMenu(g)}
          onDrop={(row) => dropIn(g.id, row)}
          group={groupDrop(g.id)}
          onDrag={setDragging}
          gap={ownOpen(g.id) && g.tasks.length > 0}
          open={ownOpen(g.id)}
          onFold={() => foldOwn(g.id)}
          hint={
            <>
              {busyHint(ownOpen(g.id), g.tasks, [], !inPane)}
              {youHint(ownOpen(g.id), g.tasks)}
            </>
          }
          // In another panel's split there is no Code of ours to open the new-task page in
          onNew={inPane ? undefined : () => (closeCodeDrawer(), (startIn.current = g.id), newCodeTab())}
        >
          {ownOpen(g.id) &&
            taskWindow(
              g.tasks.map((t) => (
                <Drop key={t.id} onDrop={(row) => dropIn(g.id, row, t.id)}>
                  {(listed(t.session), taskRow(t, t.status === "todo" ? handOut(t) : undefined))}
                </Drop>
              )),
              currentRow,
            )}
        </OwnGroupBlock>
  );
  // Functions, called in the list's order: drawing a row also notes it for the keys (listed). Always drawn, empty ones
  // too: each is where a row is dragged to
  const statusBlock: Record<Status, () => React.ReactNode> = {
    todo: () => (
      <Drop gap={todoOpen && todo.length > 0} onDrop={(row) => onMove("todo", row)} group={groupDrop("todo")}>
        <FoldTitle open={todoOpen} onClick={foldTodo} icon={STATUS_ICON.todo} label={LABEL.todo} drag={{ id: "todo", on: setDragging }} menu={statusMenu("todo")} count={todo.length}>
          <span
            role="button"
            className="flex size-5 items-center justify-center rounded-sm hover:bg-muted hover:text-foreground"
            title={L("写下要做什么，先放进待办，或者交给秘书安排（要自己选目录和 agent 直接开始，用 ⌘T 或「进行中」的 +）", "Write down what to do: keep it in To do, or let the secretary arrange it (to pick the folder and agent and start right away, use ⌘T or the + of In progress)")}
            onClick={(e) => (e.stopPropagation(), closeCodeDrawer(), setCreating(true))}
          >
            <Plus className="size-3.5" />
          </span>
        </FoldTitle>
        {todoOpen &&
          taskWindow(
            todo.map((t) => taskRow(t, handOut(t))),
            currentRow,
          )}
      </Drop>
    ),
    running: () => (
      <Drop gap={activeOpen || youTasks.length + youOwn.length > 0} onDrop={(row) => onMove("running", row)} group={groupDrop("running")}>
        {/* The two +s differ by place (the person, 2026-11-27): 进行中's starts a conversation now, the same page as ⌘T
            (a worker spoken to directly), 待办's writes a task down for later or for the secretary. Both opened the task
            dialog for a while, and ⌘T, the only way to pick the worker yourself, had nothing in the list to click */}
        <FoldTitle open={activeOpen} onClick={foldActive} icon={STATUS_ICON.running} label={LABEL.running} drag={{ id: "running", on: setDragging }} menu={statusMenu("running")} count={running.length + youOwn.length + activeOwn.length}>
          {/* What waits on the person is in 进行中, first and in amber, not a group of its own: DESIGN.md, 2026-11-13
              (「不需要 等你 和 进行中。否则就是会跳来跳去…等我的直接提前，黄色」). It was a group here for a day, right under
              the secretary, and read as something of the secretary's rather than work in progress. In 按时间 order they
              are still amber and counted here, just not first (设置 → 任务列表) */}
          {busyHint(activeOpen, activeTasks, activeOwn, true)}
          {/* A tap on it offers 忽略所有: every running task's questions and held replies set aside at once */}
          {you > 0 && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <span
                  role="button"
                  className="rounded-full bg-warn px-1.5 text-[10px] leading-4 font-semibold text-background tabular-nums hover:opacity-80"
                  title={L("点一下可以忽略所有等你的事", "Click to ignore everything that needs you")}
                  onClick={(e) => e.stopPropagation()}
                >
                  {L("等你 {n}", "Needs you {n}", { n: you })}
                </span>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={4} className="pointer-events-auto visible z-50 min-w-40 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md" onClick={(e) => e.stopPropagation()}>
                  <ConfirmItem as={DropdownMenu.Item} item={ignoreItem(() => void ignoreAll(running.filter(needsPerson)))} />
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
          <span
            role="button"
            className="flex size-5 items-center justify-center rounded-sm hover:bg-muted hover:text-foreground"
            title={L("新任务（⌘T）：自己选目录和 agent，直接跟它说，不经过秘书；Code 里已有的对话用最下面的「从 Code 导入」", "New task (⌘T): pick the folder and agent and talk to it directly, without the secretary. For conversations already in Code, use \"Import from Code\" at the bottom")}
            // In another panel's split there is no Code of ours to open a new tab in: the new-task form instead (it
            // started the screen's own kind of conversation there, a 内容 chat)
            onClick={(e) => (e.stopPropagation(), closeCodeDrawer(), (startIn.current = ""), inPane ? setCreating(true) : newCodeTab())}
          >
            <Plus className="size-3.5" />
          </span>
        </FoldTitle>
        {/* Shown with the group folded too: they are the reason to look (in 按时间 order nothing is shown ahead of the
            rest, so the group folded shows nothing) */}
        {taskWindow([
          ...(!byTime ? sorted(youTasks, youOwn) : []),
          ...(activeOpen ? sorted(activeTasks, activeOwn, byTime) : []),
        ], currentRow)}
        {activeOpen && tasks !== null && !you && !activeTasks.length && !activeOwn.length && <div className="py-1 pl-[26px] text-[12px] text-muted-foreground">{L("没有进行中的", "Nothing in progress")}</div>}
      </Drop>
    ),
    done: () => (
        <Drop gap={doneOpen && done.length + doneOwn.length > 0} onDrop={(row) => onMove("done", row)} group={groupDrop("done")}>
          <FoldTitle open={doneOpen} onClick={foldDone} icon={STATUS_ICON.done} label={LABEL.done} drag={{ id: "done", on: setDragging }} menu={statusMenu("done")} count={(!doneLoaded && doneCount !== undefined ? Math.min(doneCount, 30) : done.length) + doneOwn.length}>
            {/* No 等你 here (the person, 2026-12-07): a finished task's question left open is moot, not something to
                go and answer — it lit the folded group for a task nobody needs to look at again */}
            {busyHint(doneOpen, done, doneOwn)}
          </FoldTitle>
          {doneOpen && taskWindow(sorted(done, doneOwn), currentRow)}
        </Drop>
    ),
  };
  const list = (
    <div className="pt-1.5 pb-1" data-fusion-section>
      {/* The secretary is a bot with a main conversation (intakes/secretary.json): its row is Gerdr's BotGroup, as every
          bot's (the person, 2026-12-11: 「一样的代码，一样的结果」) — a click opens the main conversation, the arrow folds
          its chats, the gear opens this panel's settings, + a new chat. Ours on it: the ⌘ number, 等你 N, the tooltip */}
      {botChats.recent.forEach((c: Sess) => chatsOpen && listed(c.id))}
      {BotGroup && (
        <BotGroup
          bot={secKey}
          name={<span className={GROUP_NAME}>{L("秘书", "Secretary")}</span>}
          lead={
            mainNth ? (
              <span className="flex size-3.5 shrink-0 items-center justify-center text-[11px] font-semibold text-foreground tabular-nums max-md:size-4">{mainNth}</span>
            ) : (
              <MessageSquare className="size-3.5 shrink-0 text-muted-foreground max-md:size-4" />
            )
          }
          badge={headAsks > 0 ? <span className="shrink-0 rounded-full bg-warn px-1.5 text-[10px] leading-4 font-semibold text-background tabular-nums">{L("等你 {n}", "Needs you {n}", { n: headAsks })}</span> : undefined}
          title={L("和秘书说话：交给它的事、它怎么判断外面来的消息、派给了谁，都在这段对话里", "Talk to the secretary: what you give it, how it judges messages from outside and whom it handed them to are all in this conversation")}
          show={(id: string) => showInCode(id)}
          onSettings={() => openSettings("settings")}
          row={(id: string) => ({ where: chatBadge(id), untitled: L("新的聊天", "New chat"), current: cur === id })}
          open={chatsOpen}
          onFold={foldChats}
        />
      )}

      {chatsOpen && chats.length > 0 && <div className="h-3" />}

      {/* This panel's other bots (Settings → Bots, placed in this panel), each a group as in every panel: core BotGroups,
          the secretary left out (its row is above). Made in Settings, it showed nowhere (2026-12-11) */}
      {BotGroups && <BotGroups panel={project} exclude={[secKey]} />}

      {/* The statuses, and the person's own groups (local/groups.ts), in the order they were put in. Until then the groups
          first, then 待办 (the person, 2026-11-25: what hasn't been started before what runs by itself) */}
      {listOrder.map((k) => {
        const g = mine.find((x) => x.id === k);
        return <Fragment key={k}>{g ? ownBlock(g) : statusBlock[k as Status]()}</Fragment>;
      })}
      {other.length > 0 && (
        <>
          <FoldTitle open={otherOpen} onClick={foldOther} icon={<LayoutGrid className="size-3.5 shrink-0 text-muted-foreground max-md:size-4" />} label={L("其他", "Other")} menu={newGroupMenu} count={other.length}>
            {busyHint(otherOpen, [], other)}
          </FoldTitle>
          {otherOpen && other.map((r) => (listed(r.session), ownRow(r)))}
        </>
      )}
      {/* Here with the import, the other thing done once in a while, and in words. As an icon on the secretary's row it
          read as something of the secretary's, and was in the way (the person, 2026-12-23) */}
      <button
        className="mt-1 flex h-7 w-full items-center gap-2 rounded-md pr-1 pl-1.5 text-[11px] text-muted-foreground select-none hover:bg-accent/60 hover:text-foreground max-md:h-9"
        title={L("建一个自己的分组：把任务放到一起，单独列成一组", "Make a group of your own: it keeps tasks together, listed as a group")}
        onClick={() => (closeCodeDrawer(), setNaming({}))}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center max-md:size-4">
          <Plus className="size-3.5 max-md:size-4" />
        </span>
        {L("新建分组", "New group")}
      </button>
      {/* Only while Code has something not brought in: a line, no group */}
      {toImport > 0 && (
        <button
          className="flex h-7 w-full items-center gap-2 rounded-md pr-1 pl-1.5 text-[11px] text-muted-foreground select-none hover:bg-accent/60 hover:text-foreground max-md:h-9"
          title={L("这个面板只列自己的任务。Code 里已有的工作空间和对话，选了才带进来：工作空间成为工作目录，对话成为任务", "This panel lists only its own tasks. Workspaces and conversations already in Code come in only when picked: a workspace becomes a working folder, a conversation a task")}
          onClick={() => (closeCodeDrawer(), setImporting(true))}
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center max-md:size-4">
            <Download className="size-3.5 max-md:size-4" />
          </span>
          {L("从 Code / herdr 导入", "Import from Code / herdr")}
          {importSessions.length ? L("（{n} 个对话没导入）", " ({n} not imported)", { n: importSessions.length }) : "…"}
        </button>
      )}
    </div>
  );
  useCodeOrder(order);
  // A phone's overview pages through 等你 and 进行中 only, in the list's order, folded or not (the person, 2026-11-25:
  // 「只放面板里等你和进行中的任务」). Without this it was Code's "active": every agent that ran in the project, done
  // tasks and conversations this list hides included
  const overview = listOrder.flatMap((k) =>
    k === "running"
      ? [...ranked(youTasks, youOwn), ...ranked(activeTasks, activeOwn, byTime)].flatMap((x) => (x.id ? [x.id] : []))
      : (mine.find((g) => g.id === k)?.tasks ?? []).flatMap((t) => (t.session ? [t.session] : [])),
  );
  return (
    <ListContext.Provider value={list}>
      {/* Only once the tasks are known: before that the list is empty, and giving it showed 进行中是空的 over the tiles
          Gerdr remembered from last time (the person, 2026-11-26: after a reload the phone flashed empty, then the tasks) */}
      {tasks && <GiveOverview ids={overview} />}
      {children}
      {overlays}
    </ListContext.Provider>
  );
}

/**
 * A group as a place to drop rows on: Code's own rows (core useCodeRowDrop, lit up by Code) and ours (a task whose
 * conversation has no pane yet: plain HTML drag). The whole group, title included, so a folded one takes drops too.
 */
/** useCodeOverview, in a component of its own so it can wait for the tasks (a hook can't be called conditionally). */
function GiveOverview({ ids }: { ids: string[] }) {
  useCodeOverview(ids);
  return null;
}

/** `gap`: a group showing rows, with room under it so where the next one starts is seen; folded ones stay together. */
function Drop({ gap, group, onDrop, children }: { gap?: boolean; /** A section: takes a dragged group too */ group?: GroupDrop; onDrop: (row: { session?: string; task?: string }) => void; children: React.ReactNode }) {
  // A row with no pane comes with what it carries (CodeRow `drag`: a task's id) from a Gerdr since 2026-12-04, which
  // drags it as Code drags a pane's row; the HTML drop below is for a Gerdr before that
  const ref = useCodeRowDrop((r) => onDrop({ session: r.session, task: r.drag?.type === TASK_MIME ? r.drag.data : undefined }));
  const [over, setOver] = useState(false);
  const [line, setLine] = useState(false);
  return (
    <div
      ref={ref}
      className={clsx("relative rounded-md", gap && "mb-3", over && "bg-brand/10 ring-2 ring-brand")}
      onDragOver={(e) => {
        if (group && e.dataTransfer.types.includes(GROUP_MIME)) return (e.preventDefault(), setLine(true));
        if (!e.dataTransfer.types.includes(TASK_MIME)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && (setOver(false), setLine(false))}
      onDrop={(e) => {
        setOver(false);
        setLine(false);
        if (group && e.dataTransfer.types.includes(GROUP_MIME)) return (e.preventDefault(), group.drop(e.dataTransfer.getData(GROUP_MIME)));
        const task = e.dataTransfer.getData(TASK_MIME);
        // A row of a group of the person's own is a place inside the group's: only the inner one takes it
        if (task) (e.preventDefault(), e.stopPropagation(), onDrop({ task }));
      }}
    >
      {line && group?.line && <div className={clsx("pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-brand", group.line === "below" ? "-bottom-px" : "-top-px")} />}
      {children}
    </div>
  );
}

/** Which of the person's own groups are folded, per device: useFold for a list of them. Open unless folded by hand. */
function useOwnFolds(): [(id: string) => boolean, (id: string) => void] {
  const key = "gerdr-panel-fusion.folded.own";
  const [folded, setFolded] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]");
    } catch {
      return [];
    }
  });
  const toggle = (id: string) =>
    setFolded((v) => {
      const next = v.includes(id) ? v.filter((x) => x !== id) : [...v, id];
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
      return next;
    });
  return [(id) => !folded.includes(id), toggle];
}

/** A group of the person's own: its title (right click or a long press: rename, move, delete) and its rows. */
function OwnGroupBlock({ id, group, onDrag, name, icon, letgo, gap, open, onFold, menu, onDrop, hint, onNew, children }: { id: string; group?: GroupDrop; /** Its title is dragged (its id), or let go of ("") */ onDrag: (id: string) => void; name: string; icon?: string; letgo: boolean; gap: boolean; open: boolean; onFold: () => void; menu: () => RowMenuItem[]; onDrop: (row: { session?: string; task?: string }) => void; hint: React.ReactNode; onNew?: () => void; children: React.ReactNode }) {
  return (
    <Drop gap={gap} onDrop={onDrop} group={group}>
      <FoldTitle drag={{ id, on: onDrag }} open={open} onClick={onFold} icon={<GroupIcon icon={icon} className="size-3.5 shrink-0 text-muted-foreground max-md:size-4" />} label={name} mark={letgo && <GroupLetGo />} menu={menu}>
        {hint}
        {onNew && (
          <span
            role="button"
            className="flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-muted hover:text-foreground"
            title={L("在这个分组里开一个新对话", "Start a conversation in this group")}
            onClick={(e) => (e.stopPropagation(), onNew())}
          >
            <Plus className="size-3.5" />
          </span>
        )}
      </FoldTitle>
      {children}
    </Drop>
  );
}

type AgentOpt = { id: string; name: string; default?: boolean };

function RowShell({
  current,
  onClick,
  title,
  drag,
  children,
}: {
  current?: boolean;
  onClick: () => void;
  title?: string;
  /** A task's id: the row can be dragged onto a group */ drag?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="button"
      title={title}
      onClick={onClick}
      draggable={!!drag}
      onDragStart={drag ? (e) => (e.dataTransfer.setData(TASK_MIME, drag), (e.dataTransfer.effectAllowed = "move")) : undefined}
      className={clsx(
        // Code's Row metrics (UnifiedSidebar): h-7 beside the rail, 44px in a phone's drawer. pr-1 as the groups'
        // titles: the button at this row's end (the secretary's gear) stands over theirs (进行中's +)
        "group relative flex min-h-7 cursor-default items-center gap-2 rounded-md py-0.5 pr-1 pl-1.5 text-[12px] select-none max-md:min-h-11 max-md:py-1.5",
        current ? "bg-accent text-foreground" : "text-foreground/90 hover:bg-accent/60",
      )}
    >
      {children}
    </div>
  );
}

function RowButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      // Its room is always kept (invisible, not hidden) and it's no taller than the line: appearing on hover it made
      // the row grow and the list jump
      className="invisible flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground group-hover/task:visible hover:bg-muted hover:text-foreground [@media(hover:none)]:visible"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

/** What its worker wrote to a chat and holds for the person to send or not (local/outbox.ts). */
const heldOut = (t: Task) => (t.outbox ?? []).filter((o) => o.state === "pending");
/** The task waits on the person: its worker asked or stopped on them (tasks.list `column`), or holds a reply for them to send. */
const needsPerson = (t: Task) => t.column === "you" || heldOut(t).length > 0;
/**
 * The row says 等你 (amber, first): in any status a worker has, not only 进行中. A task the person moved to 待验收 /
 * 已完成 can still ask them something or hold a reply to send, and its row said nothing (the person, 2026-12-01:
 * "待验收，似乎连 等你都不显示了"). The backend's column is the status there, so its asks are read here.
 */
export const waitsOn = (t: Task) => t.status !== "todo" && t.status !== "dropped" && (needsPerson(t) || openAsks(t).length > 0);

/**
 * What its worker waits on outside (wait_for: a reply, a check, a time, another task), one per wait_for — its waits
 * share `since` — with the chat card it shows as (local/waits.ts waitCard's ref) and when it wakes by the clock. The
 * card scrolled away and nothing else said the task was waiting on something (the person, 2026-12-01), unlike 等你.
 * Waits on the person are 等你; helpers have rows of their own.
 */
const OUTSIDE = new Set(["reply", "check", "time", "teammate", "task"]);
function waitGroups(t: Task): { ref: string; what: string; at?: number }[] {
  if (t.status !== "running") return [];
  const by = new Map<number, Wait[]>();
  for (const w of t.waits ?? []) if (!w.user && OUTSIDE.has(w.kind)) by.set(w.since, [...(by.get(w.since) ?? []), w]);
  return [...by.values()].map((ws) => ({ ref: `${t.id}:${ws.map((w) => w.id).join(",")}`, what: ws[0].what, at: ws.find((w) => w.kind === "time")?.at }));
}
const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const wakeAt = (at?: number) => (at ? L(" · {t} 叫醒", " · wakes {t}", { t: hhmm(at) }) : "");
/** The row's line while it waits: the first wait, how many more, and when the clock wakes it. */
export function waitLine(t: Task): string {
  const gs = waitGroups(t);
  if (!gs.length) return "";
  return `${L("在等：", "Waiting: ")}${sameStart(gs[0].what, t.title)}${gs.length > 1 ? L("（共 {n} 件）", " ({n} in all)", { n: gs.length }) : ""}${wakeAt(gs[0].at)}`;
}

/**
 * Each thing in a task that waits on the person, with the card it is in the chat (a tool result's gerdrCard.ref, as
 * the board's drawer jumps to): a question of an ask with several is one each, a reply held to send is one.
 */
function waitingOn(t: Task): { label: string; ref: string; own?: string }[] {
  const out: { label: string; ref: string; own?: string }[] = [];
  for (const a of openAsks(t)) {
    const qs = (a.questions ?? []).filter((q) => !q.answer && !q.dropped && !q.skipped);
    if (a.handBack.kind === "questions" && qs.length) for (const q of qs) out.push({ label: q.title, ref: askCardRef(a, q.id) });
    // A secret is stored, and an expired link redone, in the ask's own panel (AskDialog), not in the chat's card
    else out.push({ label: a.title, ref: a.id, ...(a.handBack.kind === "secret" || (!!a.expiresAt && a.expiresAt < Date.now()) ? { own: a.id } : {}) });
  }
  for (const o of heldOut(t)) out.push({ label: L("待发给 {to}", "To send to {to}", { to: o.where.split(" · ").pop() ?? "" }), ref: `${t.id}~${o.id}` });
  return out;
}

/** `text` without `title` at its start (and the punctuation that joined them); all of it when it doesn't start so. */
function sameStart(text: string, title: string): string {
  const a = text.trim();
  const b = title.trim();
  if (!b || !a.startsWith(b)) return a;
  return a.slice(b.length).replace(/^[\s:：,，、。.\-—–|/·]+/, "");
}

/** A conversation just started from the new-task page, until its task is in the list. `session`: once there is one. */
type Begun = { title: string; repo: string; agent: string; group: string; pane?: string; session?: string; at: number };
const BEGUN = "begun";
/** Its row's task: drawn as the real one will be, at work on what was said. */
const begunTask = (b: Begun): Task => ({ id: BEGUN, title: b.title, status: "running", repo: b.repo, agent: b.agent, createdAt: b.at, updatedAt: b.at, live: { status: "running", turnStartedAt: b.at, updatedAt: b.at } }) as Task;

/** The end of its title line, as Code's row of a conversation whose turn just began. */
function BegunWhere() {
  return (
    <span className="flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
      · 0s
      {StatusDot && <StatusDot status="running" />}
    </span>
  );
}

/** What the row says under its title, as plain text: workers write Markdown (**bold**, `code`, [links](…)) and the
 * row is one truncated line of plain text, where the markers showed as literal ** and backticks (the person, t304) */
export function lineOf(t: Task): string {
  return plainLine(rawLineOf(t));
}

/**
 * The row's status line with something for when there is nothing to quote yet: a worker that has only run commands so
 * far left the line blank, which read as a bug (the person, 2026-12-24). At work: that it is; else what was asked.
 */
export function statusLine(t: Task, busy: boolean): string {
  // Before lineOf: the board's copy lags the session, and would still say why it stood still (还没开始，等你说第一句)
  if (busy && !waitsOn(t) && !t.latest?.trim() && !t.summary?.trim()) return L("正在处理…", "Working on it…");
  const line = lineOf(t);
  if (line) return line;
  if (t.status === "todo") return L("还没派出去", "Not handed out yet");
  // A chat the person opened themselves has a stand-in for a prompt (local/blank.ts), written for its agent
  if (t.blank) return "";
  for (const l of (t.prompt ?? "").split("\n")) {
    const asked = plainLine(l);
    if (asked) return asked;
  }
  return "";
}

/** One line of Markdown without its markup: emphasis and code markers, link targets, a heading / list / quote lead. */
function plainLine(s: string): string {
  return s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1$2")
    // What a cut-off line left unpaired
    .replace(/\*\*|~~|`/g, "")
    .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+)/, "")
    .trim();
}

/** What the row says under its title: what it waits on the person for, else the newest line of its worker. */
function rawLineOf(t: Task): string {
  // A reply its worker wrote to someone outside, held for the person to send or not: theirs to act on first (they
  // are waited for outside), and nothing said so in the list — the row looked like any task at work
  const out = heldOut(t);
  // Who it is for, alone: `where` is "slack-me · 私聊 · 青阳 (Yang Jing)", and the source and kind of chat say nothing
  // the person acts on. No 等你 in front either: 待发 already says it's theirs to do
  if (out.length) return `${L("待发给 {to}", "To send to {to}", { to: out[0].where.split(" · ").pop() ?? "" })}${out.length > 1 ? L(" 等 {n} 条", " and {n} more", { n: out.length - 1 }) : ""}`;
  if (t.column === "you" || openAsks(t).length) {
    // What waits on the person, counted as they would: an ask with several questions is that many things to
    // answer, not one (a card), and a step to do isn't a question. The worker's own title for the card isn't used
    // for the count: it said 「3 个问题要你定」 for one card while a second card asked for a step — four things, which
    // the line gave as 「3 个问题…（共 2 件）」. Then the first of them, by its own words
    const asks = openAsks(t);
    if (asks.length) {
      const open = (a: (typeof asks)[number]) => (a.questions ?? []).filter((q) => !q.answer && !q.dropped && !q.skipped);
      // One word for all of it, the group's own (等你): whether it's a question to answer, a step to do or a value to
      // hand over is what the title says, and three labels for "it needs you" were three things to decode
      const things = asks.flatMap((a) => (a.handBack.kind === "questions" && open(a).length ? open(a).map((q) => q.title) : [a.title]));
      const first = sameStart(things[0], t.title);
      const head = things.length > 1 ? L("等你 {n}", "Needs you {n}", { n: things.length }) : L("等你", "Needs you");
      return first ? L("{head}：{first}", "{head}: {first}", { head, first }) : head;
    }
    if (t.live?.status === "waiting") return t.live.waiting || L("等你审批", "Needs your approval");
    if (t.live?.status === "error") return t.live.error || L("出错了", "Error");
    if (t.stopWhy) return t.stopWhy;
  }
  return (t.latest || t.summary || (t.status === "todo" ? t.prompt : "") || (t.status === "running" ? t.stopWhy : "") || "").split("\n")[0];
}

/**
 * The row's second line on a phone (Code's row draws `where` there, with the time it last moved): its folder, then
 * the task's switches (放手 / 暂停). They sat on the third line, before the status sentence, and cut it
 * short while the second line held only the folder (the person, 2026-12-19). On a desktop `where` ends the title's
 * line, where there's no room: the marks stay on the line under it (TaskLine).
 */
function TaskWhere({ t, repo }: { t: Task; repo: React.ReactNode }) {
  // Folder on the left, the marks at the right end, just before the time Code's row puts after `where`
  // (the person, 2026-12-19: 「两个状态居右……放在时间的左边」)
  return (
    <span className="flex w-full min-w-0 items-center gap-1.5" title={t.createdAt ? createdFull(t.createdAt) : undefined}>
      <span className="min-w-0 truncate">{repo}</span>
      {modesOf(t).length > 0 && (
        <span className="ml-auto flex shrink-0 items-center gap-1.5 md:hidden">
          <ModeBadge t={t} />
        </span>
      )}
    </span>
  );
}

/**
 * A task row's second line: what it waits on the person for, or its worker's newest line.
 * `split`: a phone shows the marks on the line above (TaskWhere), this one only the status sentence.
 */
export function TaskLine({ t, line, you, busy, waiting, split }: { t: Task; line: string; you: boolean; busy: boolean; waiting?: boolean; split?: boolean }) {
  // No task number here: it led the line from 2026-11-25, and the person had it taken off (2026-12-23), into the row's
  // right-click menu (复制任务 id, taskItems). ⌘K still finds a task by it, for the places that name tasks by number
  // While its worker runs the line shimmers like 思考中 (as it did on the board's cards); one waiting on the person
  // stays amber. The line keeps the idle rows' muted colour and a copy of it in the foreground colour lies on top,
  // masked to the moving band only: dimming a foreground line with the mask (as .gerdr-shimmer does) left it brighter
  // than the idle rows beside it (the person, 2026-11-25). The band is Gerdr's .gerdr-shimmer (@gerdr/chat) with its
  // mask swapped for one that hides everything off the band; not our .shimmer: this line is drawn in Code's list,
  // outside the panel's area, and the panel's index.css is scoped to that area (uisite scopeCSS), so it never reached it
  // Never empty, so a task with nothing to say yet keeps its row's height
  const words = line || "\u00a0";
  const sweep = busy && !you;
  // When it was created, at the line's end (the person, 2026-12-04: tasks had no creation time anywhere). Here rather
  // than on the title row, whose end is Code's (the folder, the status dot); kept whole while the line truncates
  // When it was created: not on the row any more (the person, 2026-12-19: two times stacked on a phone's row read as
  // one; 「不要显示创建时间了」). On hover here, and in its title bar's status menu (useCodePaneTag)
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={t.createdAt ? createdFull(t.createdAt) : undefined}>
      <span className={clsx("block min-w-0 flex-1 truncate text-[11px]", you ? "text-warn" : waiting ? "text-brand" : "text-muted-foreground", sweep && "relative")}>
        {words}
        {sweep && (
          <span
            aria-hidden
            className="gerdr-shimmer pointer-events-none absolute inset-0 truncate"
            style={{ "--gerdr-shimmer-mask": "linear-gradient(90deg, transparent calc(50% - 40px), #000 50%, transparent calc(50% + 40px))" } as React.CSSProperties}
          >
            {words}
          </span>
        )}
      </span>
      {/* Its switches (let go / paused): seen from the list, not only in the open conversation's title bar (the person,
          2026-12-19: 「我怎么看到一个任务到底没有放手」) */}
      {modesOf(t).length > 0 && (
        <span className={clsx("flex shrink-0 items-center gap-1.5", split && "max-md:hidden")}>
          <ModeBadge t={t} />
        </span>
      )}
    </span>
  );
}

/**
 * A task in ⌘K, drawn as its row in the list (TaskRow: Code's row when it has a pane, ours when not): the agent's
 * icon, title, repository and status dot, its line under it. The person: the palette's rows should be the
 * list's rows (2026-11-26); a plain title with a status word didn't read as the same task. Its group in the list
 * (待验收…) at the line's end, since here they're all in one list.
 */
function PaletteTask({ t, agent, session, where, group: own, at }: { t: Task; agent?: string; session?: Sess; where: React.ReactNode; /** The person's own group it is in */ group?: string; /** When it last moved: what ⌘K sorts by */ at?: number }) {
  const you = waitsOn(t);
  const busy = session ? session.status === "running" : t.live?.status === "running";
  const line = statusLine(t, busy);
  const group = you ? "" : (own ?? LABEL[t.status as Status]);
  // Gerdr's StatusDot draws an idle session as a transparent 8px dot: only put it in when it shows something, or it
  // left a blank gap at the row's end (the person, 2026-12-21)
  const st = session ? (dotStatus?.(session) ?? session.status) : undefined;
  const dot = StatusDot && st && ["waiting", "running", "error", "background", "starting"].includes(st) ? st : undefined;
  // Two lines, each ending at the row's edge on its own: the repository above, the status below. The title line used to
  // keep a blank slot for the status dot, so the repository stopped short of the status word and the edge zigzagged;
  // the dot now sits by the word. Not a grid with a shared right column: that column took the repository's width, so
  // a row with no status word (等你) left a wide gap after its line's ▷▷ (the person, 2026-12-21).
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-2">
        {agent && AgentIcon ? (
          <AgentIcon agent={agent} className="size-4 shrink-0" />
        ) : (
          <span className="flex size-4 shrink-0 items-center justify-center">
            <span className={clsx("size-2 rounded-full", you ? "bg-warn" : busy ? "animate-pulse bg-ok" : "bg-muted-foreground/40")} />
          </span>
        )}
        <span className={clsx("min-w-0 flex-1 truncate", you && "font-medium")}>{t.title}</span>
        {t.repo && <span className="max-w-[30%] shrink-0 truncate text-[11px] text-muted-foreground">{where}</span>}
        {/* the dot at the title line's end, as in the list beside it (the person, 2026-12-21) */}
        {dot && StatusDot && <StatusDot status={dot} />}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 pl-6">
        <span className="min-w-0 flex-1">
          <TaskLine t={t} line={line} you={you} busy={busy && !you} />
        </span>
        {group && <span className={clsx("max-w-[40%] shrink-0 truncate text-[11px]", own ? "text-muted-foreground" : t.status === "running" ? "text-brand" : "text-muted-foreground")}>{group}</span>}
        {/* When it last moved, not when it was created: found by a word, tasks months apart looked alike (the person,
            2026-12-24). At this line's end in every row, so the title line keeps its repository and dot at the edge */}
        {!!at && <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{ago(at, false, true)}</span>}
      </span>
    </span>
  );
}

/**
 * A task: Code's own row when its worker's conversation has a pane (so it's closed, renamed, split, dragged like any
 * row), ours when it hasn't been opened yet (a click opens it). Under it, what Code's row can't say: what it waits
 * on the person for, or its worker's newest line, and the one move that makes sense from where it stands.
 */
function TaskRow({
  t,
  pane,
  current,
  action,
  agent,
  running,
  where,
  menu,
  onDetail,
}: {
  t: Task;
  pane?: CodeRowInfo;
  current: boolean;
  action?: React.ReactNode;
  agent?: string;
  /** Its worker's turn is running: Gerdr's own session status (t.live, read by the panel's backend, lags it) */
  running: boolean;
  where: React.ReactNode;
  menu: () => RowMenuItem[];
  onDetail: () => void;
}) {
  const you = waitsOn(t);
  const busy = running;
  // Its turn over and waiting on something outside: that, rather than what it said last (等你 and a running turn first)
  const wait = you || busy ? "" : waitLine(t);
  const line = wait || statusLine(t, busy);
  // ⌘N's number while ⌘ is held, in the icon's place (as Code's rows; CodeRow numbers itself)
  const nth = useCodeNumber(t.session);
  // 待办 not handed out: the icon is the agent it would go to, not one that has it, so it's drawn faint (the person, 2026-12-07)
  const planned = t.status === "todo" && !t.session;
  const text = <TaskLine t={t} line={line} you={you} busy={busy} waiting={!!wait} split />;
  // Its conversation has a pane: Code's own row with our line inside it (core CodeRow `below`), so the whole of it is
  // one item — hovered, clicked, right-clicked and dragged as one. The line used to be a box of ours under Code's
  // row, patched to look like part of it: the menu and the drag still only took on the title
  // Code's row whether or not its conversation has a pane, and for a task with none yet (待办) too: one row for all,
  // with Code's status and unread dots. Ours (below, for a Gerdr whose CodeRow takes a pane only) had neither, so a
  // group lit green for a row that showed nothing (2026-12-01). group/task: the ▶ shows on hover
  if (pane || rowLoose)
    return (
      // data-task-card: a 待办 not handed out opens in TaskDetail's drawer, and a click on another one switches the
      // drawer to it instead of counting as a click outside that closes it (TaskDetail.tsx Drawer). It was only on our
      // own row below, so once Code's row drew 待办 too, clicking b while a was open just closed a (2026-12-07)
      <div className="group/task" data-task-card={t.session ? undefined : ""}>
        <CodeRow
          pane={pane?.pane}
          session={t.session}
          where={where}
          // Fallback time for tasks without a conversation yet (待办); conversation rows use their session's updatedAt
          time={t.id === BEGUN ? undefined : t.updatedAt || t.createdAt}
          // The time it last moved ends the status line (phone and desktop)
          timeBelow
          below={
            action ? (
              <span className="flex items-center gap-1">
                <span className="min-w-0 flex-1">{text}</span>
                {action}
              </span>
            ) : (
              text
            )
          }
          current={current}
          label={t.title}
          icon={agent && AgentIcon ? <AgentIcon agent={agent} className={clsx("size-3.5 shrink-0 max-md:size-4", planned && "opacity-60")} /> : <span className="size-2 rounded-full bg-muted-foreground/40" />}
          onPick={t.session ? undefined : onDetail}
          menu={t.session ? undefined : menu}
          drag={pane || t.id === BEGUN ? undefined : { type: TASK_MIME, data: t.id }}
        />
      </div>
    );
  return (
    // No pane (not handed out, or its conversation isn't open), in a Gerdr before CodeRow took those: a row of ours, the line included in the one block
    <RowMenu items={menu}>
      <div
        className={clsx(
          "group/task rounded-md [&>div:first-child]:bg-transparent [&>div:first-child]:hover:bg-transparent",
          current ? "bg-accent" : "hover:bg-accent/60",
          "data-[state=open]:ring-1 data-[state=open]:ring-brand/60 data-[state=open]:ring-inset",
        )}
        title={`${t.id} ${t.title}${t.repo ? `\n${t.repo}` : ""}`}
        // A task not handed out opens in TaskDetail's drawer: a click on another such row switches the drawer to it
        // instead of counting as a click outside that closes it (TaskDetail.tsx Drawer)
        data-task-card={t.session ? undefined : ""}
      >
        <RowShell current={current} drag={t.id} onClick={() => (t.session ? showInCode(t.session) : onDetail())}>
          {/* The agent's icon, as on Code's rows: with a dot here instead, the same kind of task had an icon or a dot by
              whether its conversation happened to be open in a pane, which says nothing to the person. A dot only
              while no agent has it yet (待办, not handed out) */}
          {nth ? (
            <span className="flex size-3.5 shrink-0 items-center justify-center text-[11px] font-semibold text-foreground tabular-nums max-md:size-4">{nth}</span>
          ) : agent && AgentIcon ? (
            <AgentIcon agent={agent} className={clsx("size-3.5 shrink-0 max-md:size-4", planned && "opacity-60")} />
          ) : (
            <span className="flex size-3.5 shrink-0 items-center justify-center max-md:size-4">
              <span className={clsx("size-2 rounded-full", you ? "bg-warn" : busy ? "animate-pulse bg-ok" : "bg-muted-foreground/40")} />
            </span>
          )}
          <span className={clsx("min-w-0 flex-1 truncate", you && "font-medium")}>{t.title}</span>
          {t.repo && <span className="max-w-[40%] shrink-0 truncate text-[11px] text-muted-foreground">{where}</span>}
          {/* Code's row ends in its status dot's column (kept even when there is no dot) and 4px more of padding:
              without the same here the folder's name stood 20px further right than on the rows beside it */}
          <span className="mr-1 size-2 shrink-0" />
        </RowShell>
        {
          // Starts where the titles do: the row's left padding + its icon + the gap (28px; a phone's icon is 16px: 30px)
          // -mt / pb: it belongs to the row above. That row ends in padding (6px in a phone's drawer) and the next one
          // starts with as much, so at the row's own distance the line sat nearer the row under it than its own
          // The pull-up is for a phone's roomier row (it ends in 6px of padding); a desktop's row has none to make up for
          <div className="flex cursor-default items-center gap-1 pr-2 pb-1 pl-7 leading-4 max-md:-mt-1.5 max-md:pb-1.5 max-md:pl-[30px]" onClick={() => (t.session ? showInCode(t.session) : onDetail())}>
            <span className="min-w-0 flex-1">{text}</span>
            {action}
          </div>
        }
      </div>
    </RowMenu>
  );
}

/**
 * ⌘W's question on a task alone on screen: where it goes now. Its menu's own moves, as menu rows rather than
 * buttons (three outlined bold buttons read as three equal big decisions, the first one ringed): the statuses by
 * their names and the list's own icons and colours, since the title already says "move"; 放弃任务 apart below a
 * line, so the destructive one isn't a peer of the moves. A cmdk list like ⌘K's, so ↑ / ↓ (wrapping), hover and Enter
 * work as there; 1–9 picks without the mouse, Esc leaves it where it is.
 */
function CloseDialog({ t, items, onClose }: { t: Task; items: RowMenuItem[]; onClose: () => void }) {
  const pick = (i: number) => {
    const it = items[i];
    if (!it) return;
    onClose();
    it.onSelect?.();
  };
  const row = (it: (typeof items)[number], i: number) => (
    <CommandItem
      key={it.id}
      value={it.id}
      className={clsx("h-9 gap-2.5 rounded-md px-2.5 text-[13px] [&_svg]:size-4", it.danger ? "text-bad data-[selected=true]:text-bad [&_svg]:text-bad" : "text-foreground")}
      onSelect={() => pick(i)}
    >
      <span className="flex">{it.icon}</span>
      <span className="flex-1 truncate">{it.label.replace(/^(移到|Move to )/, "")}</span>
      <kbd className="font-mono text-[11px] text-muted-foreground">{i + 1}</kbd>
    </CommandItem>
  );
  const moves = items.filter((x) => !x.danger);
  const rest = items.filter((x) => x.danger);
  const list = useRef<HTMLDivElement>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className="flex w-full flex-col gap-0 p-2 sm:max-w-xs"
        // No input box: cmdk reads the keys on its own root, so that is what takes the focus, not the dialog's first button (×).
        // Once a row is picked cmdk moves it to the list, so both draw no outline: the picked row is the focus mark
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          list.current?.focus();
        }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
          e.preventDefault();
          pick(Number(e.key) - 1);
        }}
      >
        {/* Whole-pixel line heights: the title's inherited 1.5 × 13px (19.5) put the rows on a quarter pixel once the dialog
            was centred, and a row repainted when it was picked drew its text a pixel off the first paint, so ↑ / ↓ made
            the labels jump (the person's recording, 2026-12-07). */}
        <div className="px-2.5 pt-1.5 pb-2 pr-8">
          <DialogTitle className="text-[13px] leading-5 font-medium">{L("移到…", "Move to…")}</DialogTitle>
          <p className="mt-0.5 truncate text-[12px] leading-[18px] text-muted-foreground" title={t.title}>
            {t.id} · {t.title || L("（无标题）", "(untitled)")}
          </p>
        </div>
        <Command ref={list} loop className="bg-transparent outline-none">
          <CommandList className="max-h-none outline-none">
            {moves.map((it) => row(it, items.indexOf(it)))}
            {rest.length > 0 && <CommandSeparator className="mx-2.5 my-1" />}
            {rest.map((it) => row(it, items.indexOf(it)))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
