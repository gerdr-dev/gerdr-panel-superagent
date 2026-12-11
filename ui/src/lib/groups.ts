import { useMemo } from "react";
import type { Task } from "./tasks";
import { useCodeRows } from "./view";
import { useSessions } from "./visible";

type Sess = { lastSeq?: number; title?: string };

/** A conversation nothing was said in yet. */
const silent = (s: Sess) => !s.lastSeq && !s.title;
/** Started here (⌘T, local/blank.ts) rather than handed out. */
const blank = (t: Task) => !!(t as { blank?: boolean }).blank;

/** A task started here whose conversation nothing was said in yet (`s`: its conversation, if known). */
export function unspoken(t: Task, s: Sess | undefined) {
  return blank(t) && !!s && silent(s);
}

/** How many done tasks the list shows: the newest, the rest are archived or soon will be (local/_archive.ts). */
const DONE_SHOWN = 30;

/**
 * The task list's groups (CodeSection): the tasks it lists under 待办 / 进行中 / 待验收 / 已完成, newest first, and counts
 * in their titles. The sorting room's branches say the same numbers (flow.tsx): they counted only what they drew, and
 * 进行中 said 2 beside the list's 15 while 待验收 agreed at 19 (the person, 2026-12-11: "是什么过滤逻辑").
 * `hidden`: left out of 进行中 — an unspoken task while it has no pane.
 */
export function listGroups(all: Task[], hidden: (t: Task) => boolean) {
  const byRecent = (a: Task, b: Task) => b.updatedAt - a.updatedAt;
  return {
    todo: all.filter((t) => t.status === "todo").sort(byRecent),
    running: all.filter((t) => t.status === "running" && !hidden(t)).sort(byRecent),
    review: all.filter((t) => t.status === "review").sort(byRecent),
    done: all
      .filter((t) => t.status === "done")
      .sort((a, b) => (b.doneAt ?? b.updatedAt) - (a.doneAt ?? a.updatedAt))
      .slice(0, DONE_SHOWN),
  };
}

const NO_ROWS: ReturnType<typeof useCodeRows> = [];
const useRows: typeof useCodeRows = useCodeRows ?? (() => NO_ROWS);

/** listGroups away from the list (the sorting room), with the tasks' conversations and the panes on screen it needs. */
export function useListGroups(tasks: Task[] | null | undefined) {
  const rows = useRows();
  const sess = useSessions((s) => !!s.tags?.task);
  // As strings: the lists themselves come anew with every streamed chunk
  const quietKey = sess
    .filter((s) => silent(s as Sess))
    .map((s) => s.id)
    .sort()
    .join(" ");
  const paneKey = rows
    .filter((r) => r.kind === "session" && r.session)
    .map((r) => r.session!)
    .sort()
    .join(" ");
  return useMemo(() => {
    const quiet = new Set(quietKey.split(" "));
    const panes = new Set(paneKey.split(" "));
    return listGroups(tasks ?? [], (t) => blank(t) && !!t.session && quiet.has(t.session) && !panes.has(t.session));
  }, [tasks, quietKey, paneKey]);
}
