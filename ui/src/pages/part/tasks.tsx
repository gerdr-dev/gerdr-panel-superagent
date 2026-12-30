/**
 * 所有任务按状态分组，等你的排前面
 * @title 任务列表
 * @en Tasks — Every task by status, the ones that need you first
 * @order 1
 */
import * as core from "@gerdr/core";
import clsx from "clsx";
import { CheckCircle2, ChevronRight, Circle, CircleDashed, CircleDotDashed, Folder, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { statusLine, TaskLine, waitLine, waitsOn } from "../../components/CodeSection";
import { NewTaskDialog, TaskDetail } from "../../components/TaskDetail";
import { sections } from "../../lib/groupOrder";
import { useListGroups, useOwnGroups } from "../../lib/groups";
import { L } from "../../lib/i18n";
import { type Task, useTasks } from "../../lib/tasks";
import { showInCode, useCodeSession } from "../../lib/view";
import { GroupLetGo } from "../../components/RunMode";

// A part (Gerdr lists every file in pages/part/, shown by the comment heading it): the task list on its own, for a block of a composed panel or a pane (the person,
// 2026-12-16: the panel offered the secretary, 去向 and the sorting room but not the list itself). The panel's own
// screen draws its list inside Code (CodeSection), with Code's rows, menus and drag and drop; away from that host
// those aren't there, so this is the plain reading of it: the same groups and counts (lib/groups.ts), 等你 first in
// 进行中, each row's line as the list says it. A row with a conversation opens it; one not handed out yet opens its card.

const AgentIcon = (core as unknown as { AgentIcon?: (p: { agent: string; className?: string }) => React.ReactNode }).AgentIcon;

type Group = "running" | "review" | "todo" | "done";
const LABEL: Record<Group, string> = { todo: L("待办", "To do"), running: L("进行中", "In progress"), review: L("待验收", "To review"), done: L("已完成", "Done") };
const ICON: Record<Group, React.ReactNode> = {
  todo: <Circle className="size-3.5 text-muted-foreground" />,
  running: <CircleDashed className="size-3.5 text-brand" />,
  review: <CircleDotDashed className="size-3.5 text-ok" />,
  done: <CheckCircle2 className="size-3.5 text-ok" />,
};

/** A group folded or not, per device; its own key so folding here doesn't fold the panel's own list. */
function useFold(name: string): [boolean, () => void] {
  const key = `gerdr-panel-superagent.part-tasks.open.${name}`;
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v == null ? name !== "done" : v === "1";
    } catch {
      return name !== "done";
    }
  });
  return [
    open,
    () =>
      setOpen((v) => {
        try {
          localStorage.setItem(key, v ? "0" : "1");
        } catch {}
        return !v;
      }),
  ];
}

export default function TasksPart() {
  const [doneOpen, foldDone] = useFold("done");
  const { tasks, act, doneCount } = useTasks({ needDone: doneOpen });
  const { own } = useOwnGroups();
  const groups = useListGroups(tasks, own);
  const cur = useCodeSession();
  const [detail, setDetail] = useState("");
  const [creating, setCreating] = useState(false);
  const all = tasks ?? [];
  const byId = useMemo(() => Object.fromEntries(all.map((t) => [t.id, t])), [tasks]);
  const detailTask = detail ? byId[detail] : undefined;
  // 等你 first in 进行中, as the panel's list does by default
  const running = useMemo(() => [...groups.running].sort((a, b) => Number(waitsOn(b)) - Number(waitsOn(a))), [groups.running]);
  const lists: Record<Group, Task[]> = { ...groups, running };
  const folds = { running: useFold("running"), review: useFold("review"), todo: useFold("todo"), done: [doneOpen, foldDone] as [boolean, () => void] };
  const open = (t: Task) => (t.session && t.status !== "todo" ? showInCode(t.session) : setDetail(t.id));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-[12px] font-medium">
        <span className="flex-1">{L("任务列表", "Tasks")}</span>
        <button className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground" title={L("新任务", "New task")} onClick={() => setCreating(true)}>
          <Plus className="size-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1.5 py-1.5">
        {!tasks && <div className="p-3 text-[12px] text-muted-foreground">{L("加载中…", "Loading…")}</div>}
        {tasks &&
          sections(own).map((k) => {
            const mine = groups.mine.find((x) => x.id === k);
            if (mine) return <OwnGroupRows key={k} id={k} name={mine.name} letgo={mine.letgo} tasks={mine.tasks} row={(t) => <Row key={t.id} t={t} current={(!!t.session && t.session === cur) || detail === t.id} onOpen={() => open(t)} />} />;
            const g = k as Group;
            const [isOpen, toggle] = folds[g];
            const rows = lists[g];
            const count = g === "done" ? (doneCount ?? rows.length) : rows.length;
            const you = g === "running" ? rows.filter(waitsOn).length : 0;
            return (
              <div key={g} className="pb-1">
                <button className="flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground select-none hover:bg-accent/60 hover:text-foreground" onClick={toggle}>
                  <span className="flex size-3.5 shrink-0 items-center justify-center">{ICON[g]}</span>
                  <span>{LABEL[g]}</span>
                  <ChevronRight className={clsx("size-3 shrink-0 transition-transform", isOpen && "rotate-90")} />
                  <span className="flex-1" />
                  {you > 0 && <span className="rounded-full bg-warn/15 px-1.5 text-[10.5px] text-warn">{L("等你 {n}", "Needs you {n}", { n: you })}</span>}
                  <span className="tabular-nums">{count}</span>
                </button>
                {isOpen && rows.map((t) => <Row key={t.id} t={t} current={(!!t.session && t.session === cur) || detail === t.id} onOpen={() => open(t)} />)}
                {isOpen && !rows.length && <div className="py-1 pl-7 text-[11px] text-muted-foreground">{L("没有", "None")}</div>}
              </div>
            );
          })}
      </div>
      {detailTask && <TaskDetail t={detailTask} byId={byId} act={act} onClose={() => setDetail("")} onGo={setDetail} onSession={(id) => (setDetail(""), showInCode(id))} />}
      {creating && <NewTaskDialog act={act} onClose={() => setCreating(false)} />}
    </div>
  );
}

/** A group of the person's own (lib/groups.ts), in its place among the statuses as in the panel's list. */
function OwnGroupRows({ id, name, letgo, tasks, row }: { id: string; name: string; letgo: boolean; tasks: Task[]; row: (t: Task) => React.ReactNode }) {
  const [open, toggle] = useFold(`own-${id}`);
  const you = tasks.filter(waitsOn).length;
  return (
    <div className="pb-1">
      <button className="flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground select-none hover:bg-accent/60 hover:text-foreground" onClick={toggle}>
        <Folder className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{name}</span>
        {letgo && <GroupLetGo />}
        <ChevronRight className={clsx("size-3 shrink-0 transition-transform", open && "rotate-90")} />
        <span className="flex-1" />
        {you > 0 && <span className="rounded-full bg-warn/15 px-1.5 text-[10.5px] text-warn">{L("等你 {n}", "Needs you {n}", { n: you })}</span>}
        <span className="tabular-nums">{tasks.length}</span>
      </button>
      {open && tasks.map(row)}
    </div>
  );
}

function Row({ t, current, onOpen }: { t: Task; current: boolean; onOpen: () => void }) {
  const you = waitsOn(t);
  const busy = t.live?.status === "running" || t.live?.status === "starting";
  const wait = you || busy ? "" : waitLine(t);
  const line = wait || statusLine(t, busy);
  const agent = t.agent;
  return (
    <div
      role="button"
      data-task-card={t.session ? undefined : ""}
      title={`${t.id} ${t.title}${t.repo ? `\n${t.repo}` : ""}`}
      onClick={onOpen}
      className={clsx("cursor-default rounded-md px-1.5 py-1 select-none", current ? "bg-accent" : "hover:bg-accent/60")}
    >
      <div className="flex min-h-5 items-center gap-2 text-[12px]">
        {agent && AgentIcon ? (
          <AgentIcon agent={agent} className={clsx("size-3.5 shrink-0", t.status === "todo" && !t.session && "opacity-60")} />
        ) : (
          <span className="flex size-3.5 shrink-0 items-center justify-center">
            <span className={clsx("size-2 rounded-full", you ? "bg-warn" : busy ? "animate-pulse bg-ok" : "bg-muted-foreground/40")} />
          </span>
        )}
        <span className={clsx("min-w-0 flex-1 truncate", you && "font-medium")}>{t.title}</span>
      </div>
      <div className="pl-[22px] leading-4">
        <TaskLine t={t} line={line} you={you} busy={busy} waiting={!!wait} />
      </div>
    </div>
  );
}
