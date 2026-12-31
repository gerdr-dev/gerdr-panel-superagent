import { useMemo, useRef, useState } from "react";
import { project, run } from "./gerdr";
import { sections } from "./groupOrder";
import type { Task } from "./tasks";
import { useCodeRows } from "./view";
import { usePanelChange, useRefresh, useSessions } from "./visible";

type Sess = { lastSeq?: number; title?: string };

/** A conversation nothing was said in yet. */
const silent = (s: Sess) => !s.lastSeq && !s.title;
/** Started here (⌘T, local/blank.ts) rather than handed out. */
const blank = (t: Task) => !!(t as { blank?: boolean }).blank;

/** A task started here whose conversation isn't there yet: it is written down first, its worker takes up to a second or two. */
const starting = (t: Task) => blank(t) && !t.session;

/**
 * A task started here whose conversation nothing was said in yet (`s`: its conversation, if known), or isn't there yet.
 * The latter was listed as a stand-in, 新任务 / 对话关掉了 with no icon and no folder, until the real row took its place
 * (the person, 2026-12-31). One begun with a message (`begun`) is listed once its conversation is there, not once
 * the message is.
 */
export function unspoken(t: Task, s: Sess | undefined) {
  return starting(t) || (blank(t) && !t.begun && !!s && silent(s));
}

/** A group of the person's own (local/groups.ts), for conversations that go on for good: its tasks' ids, in order. */
export type OwnGroup = { id: string; name: string; tasks: string[]; /** Its tasks are let go while in it */ letgo?: boolean; /** groupIcons.ts */ icon?: string };
/** The groups, and the list's sections in order (groupOrder.ts; an older backend gives none). */
type Kept = { groups: OwnGroup[]; order?: string[] };
const OWN_KEY = `gerdr-panel-superagent.groups.v2.${project}`;
// What was last known, kept across reloads: without it the grouped rows showed under 进行中 for a moment first
let lastOwn: Kept = (() => {
  try {
    return JSON.parse(localStorage.getItem(OWN_KEY) ?? "") as Kept;
  } catch {
    return { groups: [] };
  }
})();

/**
 * The person's own groups, the list's sections in order, and `change`: shows `next` (either of the two) at once and runs groups.<fn>, whose answer (or, failed, the
 * file as it is) replaces it.
 */
export function useOwnGroups() {
  const [kept, set0] = useState(lastOwn);
  const set = (g: Kept) => {
    set0((lastOwn = g));
    try {
      localStorage.setItem(OWN_KEY, JSON.stringify(g));
    } catch {}
  };
  // Changes under way: a read begun before one ends would put the row back where it was
  const pending = useRef(0);
  const read = () =>
    run<Kept>("groups.get").then(
      (r) => void (pending.current || set(r)),
      () => {},
    );
  useRefresh(read, [usePanelChange("user/data/groups.json")], { fallback: 300_000, poll: 30_000 });
  const change = async (fn: string, input: unknown, next?: Partial<Kept>) => {
    pending.current++;
    if (next) set({ ...lastOwn, ...next });
    try {
      const r = await run<Kept>(`groups.${fn}`, input);
      if (--pending.current === 0) set(r);
    } catch (e) {
      pending.current--;
      void read();
      throw e;
    }
  };
  return { own: kept.groups, order: sections(kept.groups, kept.order), change };
}

/** `own` with a task put in `group` (null: in none) at place `at`, as local/groups.ts put does. */
export function placed(own: OwnGroup[], task: string, group: string | null, at?: number): OwnGroup[] {
  return own.map((g) => {
    const tasks = g.tasks.filter((x) => x !== task);
    if (g.id === group) tasks.splice(at ?? tasks.length, 0, task);
    return { ...g, tasks };
  });
}

/** How many done tasks the list shows: the newest, the rest are archived or soon will be (local/_archive.ts). */
const DONE_SHOWN = 30;

/**
 * The task list's groups (CodeSection): the tasks it lists under 待办 / 进行中 / 已完成, newest first, and counts
 * in their titles. The sorting room's branches say the same numbers (flow.tsx): they counted only what they drew, and
 * 进行中 said 2 beside the list's 15 while 待验收 agreed at 19 (the person, 2026-12-11: "是什么过滤逻辑").
 * `hidden`: left out of 进行中 — an unspoken task while it has no pane.
 * `own`: the person's own groups. A 待办 / 进行中 task in one is listed there (`mine`, in the person's order) and
 * not by its status; a done one stays under its status.
 */
export function listGroups(all: Task[], hidden: (t: Task) => boolean, own: OwnGroup[] = []) {
  const byRecent = (a: Task, b: Task) => b.updatedAt - a.updatedAt;
  const byId = new Map(all.map((t) => [t.id, t]));
  const mine = own.map((g) => ({
    id: g.id,
    name: g.name,
    letgo: !!g.letgo,
    icon: g.icon,
    tasks: g.tasks.map((id) => byId.get(id)).filter((t): t is Task => !!t && (t.status === "todo" || (t.status === "running" && !hidden(t)))),
  }));
  const grouped = new Set(mine.flatMap((g) => g.tasks));
  return {
    mine,
    todo: all.filter((t) => t.status === "todo" && !grouped.has(t)).sort(byRecent),
    running: all.filter((t) => t.status === "running" && !hidden(t) && !grouped.has(t)).sort(byRecent),
    done: all
      .filter((t) => t.status === "done")
      .sort((a, b) => (b.doneAt ?? b.updatedAt) - (a.doneAt ?? a.updatedAt))
      .slice(0, DONE_SHOWN),
  };
}

const NO_ROWS: ReturnType<typeof useCodeRows> = [];
const useRows: typeof useCodeRows = useCodeRows ?? (() => NO_ROWS);

/** listGroups away from the list (the sorting room), with the tasks' conversations and the panes on screen it needs. */
export function useListGroups(tasks: Task[] | null | undefined, own?: OwnGroup[]) {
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
    return listGroups(tasks ?? [], (t) => starting(t) || (blank(t) && !t.begun && quiet.has(t.session!) && !panes.has(t.session!)), own);
  }, [tasks, quietKey, paneKey, own]);
}
