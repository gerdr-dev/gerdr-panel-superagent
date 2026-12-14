import * as core from "@gerdr/core";
import { useEffect, useMemo } from "react";
import { TodoChat } from "../../components/TaskDetail";
import { L } from "../../lib/i18n";
import { useTasks } from "../../lib/tasks";
import { usePanelPlace } from "../../lib/view";

const useClosePane = (core as unknown as { useClosePane?: () => (() => void) | null }).useClosePane ?? (() => null);
const usePageTitle = (core as unknown as { usePageTitle?: (title: string | undefined) => void }).usePageTitle ?? (() => {});

// A 待办 opened from the list: a pane of Code drawn as a conversation not started yet (TodoChat), which becomes its
// worker's conversation in the same pane once it's handed out.
export default function TodoPage({ params }: { params: { id: string } }) {
  const { tasks, act } = useTasks();
  const where = usePanelPlace();
  const t = tasks?.find((x) => x.id === params.id);
  const byId = useMemo(() => Object.fromEntries((tasks ?? []).map((x) => [x.id, x])), [tasks]);
  usePageTitle(t?.title);
  // Dropped (its ⋯ or the list's right-click) or closed without a worker: the page goes, instead of staying open on a
  // to-do that's no longer one (the person, 2026-12-14). Handed out, it isn't closed: TodoChat puts the worker's
  // conversation in this pane
  const close = useClosePane();
  const gone = !!t && !t.session && (t.status === "dropped" || t.status === "done");
  useEffect(() => {
    if (gone && close) close();
  }, [gone, close]);
  if (!tasks) return null;
  if (!t) return <div className="p-6 text-center text-[12px] text-muted-foreground">{L("找不到这个任务", "This task isn't there")}</div>;
  return <TodoChat key={t.id} t={t} byId={byId} act={act} pane={where?.place === "pane" ? where.id : undefined} />;
}
