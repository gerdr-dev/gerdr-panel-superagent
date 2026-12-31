import { Bot, ChevronDown, ChevronRight, CornerDownRight, CornerLeftUp, ExternalLink, GitFork, MessageSquare, Route, Settings2, Split } from "lucide-react";
import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { run } from "../lib/gerdr";
import { L } from "../lib/i18n";
import type { CodeMenuItem } from "../lib/view";

// Two places: the ⋯ menu of a task and of a 待办, an item that unfolds (useTrails, trailItem), and the drawer of a task
// that has no conversation left (Trail).
//
// 链路: where a task came from and every conversation behind it, as a tree of any depth — the event, who handed
// it out, the router, its workers and whatever sessions they started in turn (Gerdr records each session's parent;
// local/tasks.ts tree). In the task's drawer, not the panel's agent's side: it belongs to the task. Picking a
// conversation shows it in the same drawer; in the router's, a way to the settings and rules it went by (设置, 流程), to tune them.

/** id: a session's, or a subagent's "<session>#<toolCallId>" (lib/convo.ts) — picking either shows it in the drawer. */
type Node = { id: string; title: string; agent: string; status: string; role: "router" | "worker" | "helper" | "subagent"; children: Node[] };
type Tree = {
  origin?: { source: string; kind: string; title?: string; url?: string };
  from?: { id: string; title: string };
  splits: { id: string; title: string }[];
  up: { id: string; title: string }[];
  roots: Node[];
};

const ROLE = { router: L("秘书", "Secretary"), worker: "worker", helper: "subagent", subagent: "subagent" };
// The secretary's conversation is one for everything it judges: the name Gerdr gave it from its first turns says
// nothing about this task. What opening it shows instead
const ROUTER = L("派这个任务时的判断", "How this task was dispatched");

function count(n: Node[]): number {
  return n.reduce((k, x) => k + 1 + count(x.children), 0);
}

const summaryOf = (tree: Tree, n: number) =>
  [
    tree.origin && L("来自 {source}", "From {source}", { source: tree.origin.source }),
    tree.up.length > 0 && L("{who} 派的", "Sent by {who}", { who: tree.up[tree.up.length - 1].title || L("上一级", "parent") }),
    tree.from && L("拆自 {id}", "Split from {id}", { id: tree.from.id }),
    n > 0 && L("{n} 个对话", "{n} conversations", { n }),
    tree.splits.length > 0 && L("拆出 {n} 个", "{n} split off", { n: tree.splits.length }),
  ]
    .filter(Boolean)
    .join(" · ");

/** A tree is asked for again this long after the last time, when its title bar is drawn: a helper started since. */
const STALE_MS = 30_000;

/**
 * The trees of the tasks whose title bars are on screen, for 链路 in their ⋯ menu. A menu is data given at once, so a tree is
 * asked for as its bar is first drawn and the bar drawn again once it's here. Kept while it's asked for again. `key`
 * changing (a new conversation, a move) asks at once; not updatedAt, which a working task changes all the time.
 */
export function useTrails(): (task: string, key: string) => Tree | undefined {
  const [, redraw] = useState(0);
  const kept = useRef(new Map<string, { key: string; at: number; tree?: Tree }>());
  return (task, key) => {
    const had = kept.current.get(task);
    if (!had || had.key !== key || Date.now() - had.at > STALE_MS) {
      const now = { key, at: Date.now(), tree: had?.tree };
      kept.current.set(task, now);
      run<Tree>("tasks.tree", { id: task }).then(
        (tree) => {
          const same = JSON.stringify(now.tree) === JSON.stringify(tree);
          now.tree = tree;
          if (!same) redraw((n) => n + 1);
        },
        () => {},
      );
    }
    return kept.current.get(task)?.tree;
  };
}

/** A title in the menu: cut, or one long message makes the whole ⋯ menu as wide as it is. */
const short = (x: string) => (x.length > 26 ? `${x.slice(0, 25)}…` : x);

/**
 * 链路 in the ⋯ menu, the same for a 待办 and a task, folded: the way from the message it came from to every conversation
 * behind it. An icon in the title bar at first, always there on a bar with too much on it (the person, 2026-12-31).
 * Null when there is nowhere to go but the conversation already shown (`current`). Not the subagents inside a
 * conversation: they are in its own chat.
 */
export function trailItem(tree: Tree | undefined, current: string | undefined, onSession: (id: string) => void, onTask: (id: string) => void): CodeMenuItem | null {
  if (!tree) return null;
  const items: CodeMenuItem[] = [];
  const o = tree.origin;
  if (o) items.push({ id: "origin", label: `${L("来源", "Source")} · ${short(o.title || `${o.source}/${o.kind}`)}`, icon: <ExternalLink />, disabled: !o.url, onSelect: () => void window.open(o.url, "_blank", "noreferrer") });
  for (const u of tree.up) items.push({ id: `up-${u.id}`, label: `${L("上一级", "Parent")} · ${short(u.title)}`, icon: <CornerLeftUp />, onSelect: () => onSession(u.id) });
  if (tree.from) items.push({ id: "from", label: `${L("拆自", "Split from")} · ${short(tree.from.title || tree.from.id)}`, icon: <CornerLeftUp />, onSelect: () => onTask(tree.from!.id) });
  const add = (x: Node) => {
    if (x.role === "subagent") return;
    const here = x.id === current;
    items.push({
      id: x.id,
      label: `${ROLE[x.role]}${here ? L("（当前）", " (this one)") : ""} · ${x.role === "router" ? ROUTER : short(x.title)}`,
      icon: x.role === "router" ? <MessageSquare /> : x.role === "worker" ? <Bot /> : <CornerDownRight />,
      disabled: here,
      onSelect: () => onSession(x.id),
    });
    x.children.forEach(add);
  };
  tree.roots.forEach(add);
  for (const x of tree.splits) items.push({ id: `split-${x.id}`, label: `${L("拆出", "Split off")} · ${short(x.title || x.id)}`, icon: <Split />, onSelect: () => onTask(x.id) });
  if (!items.some((x) => x.id !== current)) return null;
  return { id: "trail", label: L("链路", "Trail"), icon: <Route />, count: items.length, children: items };
}

export type TrailProps = {
  task: string;
  /** Changes when the task does (its updatedAt): the tree is fetched again. */
  version?: number;
  current?: string;
  router?: string;
  onSession: (id: string) => void;
  onTask: (id: string) => void;
  onRules?: () => void;
};

/**
 * `header` draws the drawer's title row with the 链路 toggle in it (null while there's nothing to show): a row of its
 * own took a whole line on a phone for one word. The list opens under that row.
 */
export function Trail({
  header,
  task,
  version,
  current,
  router,
  onSession,
  onTask,
  onRules,
}: TrailProps & { header: (toggle: ReactNode) => ReactNode }) {
  const [tree, setTree] = useState<Tree | null>(null);
  // Closed until clicked, even after switching to another conversation of the task: the user found it in the way
  const [open, setOpen] = useState(false);
  useEffect(() => {
    run<Tree>("tasks.tree", { id: task }).then(setTree, () => setTree(null));
  }, [task, version]);
  const n = tree ? count(tree.roots) : 0;
  if (!tree || (!n && !tree.origin && !tree.from && !tree.splits.length)) return <>{header(null)}</>;
  const summary = summaryOf(tree, n);
  const row = "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12px]";
  const node = (x: Node, depth: number): React.ReactNode => (
    <div key={x.id}>
      <button
        className={clsx(row, x.id === current ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
        style={{ paddingLeft: 6 + depth * 14 }}
        title={x.role === "router" ? ROUTER : x.title}
        onClick={() => onSession(x.id)}
      >
        <span className={clsx("size-1.5 shrink-0 rounded-full", x.status === "running" ? "bg-ok" : x.status === "waiting" || x.status === "error" ? "bg-warn" : "bg-muted-foreground/40")} />
        <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px]">{ROLE[x.role]}</span>
        <span className="min-w-0 flex-1 truncate">{x.role === "router" ? ROUTER : x.title}</span>
        {x.agent && <span className="shrink-0 text-[10px] text-muted-foreground">{x.agent}</span>}
      </button>
      {x.children.map((c) => node(c, depth + 1))}
    </div>
  );
  const toggle = (
    <button
      className={clsx("flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground", open && "bg-accent text-foreground")}
      title={L("链路：{summary}", "Trail: {summary}", { summary })}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <GitFork className="size-3.5" />
      <span className="max-md:hidden">{L("链路", "Trail")}</span>
      {n > 0 && <span className="tabular-nums">{n}</span>}
      {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
    </button>
  );
  const rules = current && router && current === router && onRules;
  return (
    <>
      {header(toggle)}
      {(open || rules) && (
    <div className="shrink-0 border-b px-2.5 py-1">
      {open && <div className="truncate px-1.5 pt-0.5 text-[11px] text-muted-foreground">{summary}</div>}
      {open && (
        <div className="max-h-[200px] space-y-0.5 overflow-y-auto pt-1 pb-1.5">
          {tree.origin &&
            (tree.origin.url ? (
              <a className={clsx(row, "text-muted-foreground hover:bg-accent/60 hover:text-foreground")} href={tree.origin.url} target="_blank" rel="noreferrer" title={tree.origin.title}>
                <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px]">{L("来源", "Source")}</span>
                <span className="min-w-0 flex-1 truncate">{tree.origin.title || `${tree.origin.source}/${tree.origin.kind}`}</span>
                <ExternalLink className="size-3 shrink-0" />
              </a>
            ) : (
              <div className={clsx(row, "text-muted-foreground")}>
                <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px]">{L("来源", "Source")}</span>
                <span className="min-w-0 flex-1 truncate">{tree.origin.title || `${tree.origin.source}/${tree.origin.kind}`}</span>
              </div>
            ))}
          {tree.up.map((u) => (
            <button key={u.id} className={clsx(row, "text-muted-foreground hover:bg-accent/60 hover:text-foreground")} title={L("派出这个任务的对话", "The conversation that sent out this task")} onClick={() => onSession(u.id)}>
              <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px]">{L("上一级", "Parent")}</span>
              <span className="min-w-0 flex-1 truncate">{u.title}</span>
            </button>
          ))}
          {tree.from && (
            <button className={clsx(row, "text-muted-foreground hover:bg-accent/60 hover:text-foreground")} onClick={() => onTask(tree.from!.id)}>
              <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px]">{L("拆自", "Split from")}</span>
              <span className="min-w-0 flex-1 truncate">
                {tree.from.id} {tree.from.title}
              </span>
            </button>
          )}
          {tree.roots.map((r) => node(r, 0))}
          {tree.splits.map((x) => (
            <button key={x.id} className={clsx(row, "text-muted-foreground hover:bg-accent/60 hover:text-foreground")} onClick={() => onTask(x.id)}>
              <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px]">{L("拆出", "Split off")}</span>
              <span className="min-w-0 flex-1 truncate">
                {x.id} {x.title}
              </span>
            </button>
          ))}
        </div>
      )}
      {rules && (
        <button className="mb-1 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={onRules}>
          <Settings2 className="size-3.5" />
          {L("派得不对？改工作目录、模型或派活规则", "Sent wrong? Change the working directory, model or dispatch rules")}
        </button>
      )}
    </div>
      )}
    </>
  );
}
