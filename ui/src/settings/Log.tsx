import { ExternalLink, Link2Off, Loader2, RotateCcw, Send, X } from "lucide-react";
import clsx from "clsx";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/Button";
import { run } from "../lib/gerdr";
import { ago } from "../lib/tasks";
import { usePanelChange, useRefresh } from "../lib/visible";
import { L } from "../lib/i18n";
import { txt } from "../lib/say";

// 去向: every outside message and where it went (local/superagent.ts log). Answers "what happened to the message I
// sent it?" without reading the main session's chat: handed to a task, judged not work (and why), or let through
// by nobody. What needs a person comes first: ones the main session gave no decision on, then the rest, newest first.
// 对话 is the other half: which task follows which conversation, so where the next message there goes before it comes
// (superagent.threads). That table sent a DM past the secretary to t229 and later to t202, and was shown nowhere (c700).

type Item = {
  id: string;
  at: number;
  state: "filtered" | "delivered" | "pending" | "accepted" | "attached" | "stopped" | "ignored" | "unavailable" | "observed" | "waiting" | "handedOff";
  reason?: string;
  handoff?: { key: string; name: string; summary: string; session?: string; folder?: string };
  inferred?: boolean;
  rule?: string;
  would?: { title?: string; parts: { repo: string; agent?: string; model?: string; title?: string }[] };
  tasks?: string[];
  handBacks?: { task: string; reason: string; at?: number }[];
  via?: { task: string; why: "thread" | "wait" }[];
  linked?: boolean;
  hint?: string;
  event: { id: string; source: string; kind: string; key?: string; place?: string; actor?: string; who?: string; title?: string; text?: string; url?: string };
};

const STATE: Record<Item["state"], { label: string; tone: string }> = {
  pending: { label: L("在判断", "Deciding"), tone: "text-brand" },
  waiting: { label: L("等你", "Needs you"), tone: "text-warn" },
  unavailable: { label: L("没判断成", "Couldn't decide"), tone: "text-warn" },
  observed: { label: L("本来会接", "Would take"), tone: "text-brand" },
  accepted: { label: L("建了任务", "New task"), tone: "text-ok" },
  attached: { label: L("并进任务", "Joined a task"), tone: "text-ok" },
  delivered: { label: L("交给任务", "To a task"), tone: "text-ok" },
  handedOff: { label: L("交给面板", "To a panel"), tone: "text-ok" },
  stopped: { label: L("停了任务", "Stopped a task"), tone: "text-muted-foreground" },
  ignored: { label: L("没接", "Not taken"), tone: "text-muted-foreground" },
  filtered: { label: L("没收", "Filtered"), tone: "text-muted-foreground" },
};

export default function Log({ onTask }: { onTask: (id: string) => void }) {
  const [view, setView] = useState<"items" | "threads">("items");
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 max-md:p-3">
      <header className="space-y-1">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">{L("去向", "Log")}</h1>
          <div className="flex rounded-md border p-0.5 text-[12px]">
            {(
              [
                ["items", L("消息", "Messages")],
                ["threads", L("对话", "Conversations")],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={clsx("rounded px-2 py-0.5", view === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => setView(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="text-[13px] text-muted-foreground">
          {view === "items" ? (
            <>
              {L(
                "外面来的每条消息去了哪。已有任务的对话里的后续直接交给那个任务；其余的由 Superagent 判断是不是活、派给谁。你自己在任务列表里建的任务不在这里。",
                "Where each message from outside went. Follow-ups in a conversation a task already has go straight to that task; Superagent decides on the rest: is it work, and who takes it. Tasks you create in the list yourself aren't here.",
              )}
            </>
          ) : (
            <>{L("哪段对话有任务跟着、那里下一条消息会给谁。跟着的任务会直接收到那里的消息，不经过秘书；跟错了点「解绑」，之后那里的消息先给秘书判断。", "Which conversations a task follows, and who gets the next message there. A following task gets its messages directly, not through the secretary; if it's the wrong one, Unlink it and later messages there go to the secretary first.")}</>
          )}
        </p>
      </header>
      {view === "items" ? <Items onTask={onTask} /> : <Threads onTask={onTask} />}
    </div>
  );
}

function Items({ onTask }: { onTask: (id: string) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState("");
  const load = () =>
    run<{ items: Item[] }>("superagent.log", {}).then(
      (r) => (setItems(r.items), setErr("")),
      (e) => setErr(String(e.message || e)),
    );
  useRefresh(load, [usePanelChange("user/data")], { poll: 10_000 });
  const top = (x: Item) => x.state === "waiting" || x.state === "unavailable";
  const first = (items ?? []).filter(top);
  const rest = (items ?? []).filter((x) => !top(x));
  return (
    <>
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {!items && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">{L("正在加载…", "Loading…")}</p>}
      {items?.length === 0 && <p className="p-6 text-center text-[13px] text-muted-foreground">{L("还没有消息进来。在「触发器」里选要收哪些。", "No messages yet. Pick what to take in under Triggers.")}</p>}
      <div className="divide-y">
        {[...first, ...rest].map((x) => (
          <Row key={x.id} x={x} onTask={onTask} onRetried={load} />
        ))}
      </div>
    </>
  );
}

function Row({ x, onTask, onRetried }: { x: Item; onTask: (id: string) => void; onRetried: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // 重新判断 opens a box first: the user usually disagrees with the last decision and wants to say how
  const [asking, setAsking] = useState(false);
  const [hint, setHint] = useState("");
  const st = STATE[x.state] ?? { label: x.state, tone: "" };
  const e = x.event;
  const again = !x.inferred && (x.state === "ignored" || x.state === "filtered" || x.state === "unavailable");
  const close = x.state === "pending" || x.state === "unavailable" || x.state === "waiting";
  const call = async (fn: string, input: unknown) => {
    setBusy(true);
    setErr("");
    try {
      await run(fn, input);
      setAsking(false);
      setHint("");
      onRetried();
    } catch (er: any) {
      setErr(String(er.message || er));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="space-y-1 py-3">
      {/* Wraps as whole pieces on a phone: without it each span squeezed into a column of one or two characters. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] whitespace-nowrap text-muted-foreground">
        {/* Who wrote it first, as bright as the text: the user scans this list by person */}
        {(e.who || e.actor) && <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{e.who || e.actor}</span>}
        <span className={clsx("font-medium", st.tone)}>{st.label}</span>
        {x.tasks?.map((t) => (
          <button key={t} className="rounded-sm bg-muted px-1 font-mono text-[11px] text-foreground hover:bg-accent" onClick={() => onTask(t)}>
            {t}
          </button>
        ))}
        <span className="min-w-0 truncate font-mono">
          {e.source}/{e.kind}
        </span>
        {x.inferred && <span className="rounded-sm bg-muted px-1 text-[10px]">{L("不是找你的", "Not for you")}</span>}
        <span className="ml-auto shrink-0">{ago(x.at)}</span>
        {e.url && (
          <a href={e.url} target="_blank" rel="noreferrer" className="hover:text-foreground" title={L("打开原消息", "Open the message")}>
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
      <Clamped text={e.text || e.title || ""} />
      {x.rule && <p className="text-[12px] text-muted-foreground">{L("按规则：", "By rule: ")}{x.rule}</p>}
      {x.would && x.state === "observed" && (
        <p className="text-[12px] text-muted-foreground">
          {L("会建「{title}」，派到 {to}", "Would create “{title}”, assigned to {to}", {
            title: x.would.title || L("（标题取第一行）", "(title from the first line)"),
            to: x.would.parts.map((p) => [p.repo.split("/").pop(), p.agent, p.model].filter(Boolean).join(" / ")).join(L("、", ", ")),
          })}
        </p>
      )}
      {x.via?.length || x.handBacks?.length ? (
        <Path x={x} onTask={onTask} />
      ) : (
        <>
          {x.reason && <p className="text-[12px] text-muted-foreground">{x.state === "pending" ? "" : x.state === "waiting" ? L("秘书问你：", "The secretary asks you: ") : L("理由：", "Why: ")}{txt(x.reason)}</p>}
          {x.state === "handedOff" && x.handoff && (
            <p className="text-[12px] text-muted-foreground">
              {L("交给 {to}：{what}", "Handed to {to}: {what}", { to: x.handoff.name, what: x.handoff.summary })}
            </p>
          )}
          {x.state === "attached" && !x.reason && <p className="text-[12px] text-muted-foreground">{L("理由：没写（那时并进还不要求写理由）", "Why: not given (joining didn't ask for one then)")}</p>}
          {x.state === "attached" && x.linked && <p className="text-[12px] text-muted-foreground">{L("这段对话之后的消息直接给 {tasks}（看「对话」）", "Later messages in this conversation go straight to {tasks} (see Conversations)", { tasks: x.tasks?.join(L("、", ", ")) ?? "" })}</p>}
        </>
      )}
      {x.hint && <p className="text-[12px] text-muted-foreground">{L("你的意见：", "Your note: ")}{x.hint}</p>}
      {asking && (
        <div className="space-y-2 pt-1">
          <textarea
            autoFocus
            rows={2}
            value={hint}
            onChange={(e) => setHint(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) call("superagent.retry", { ids: [x.id], hint });
              if (e.key === "Escape") setAsking(false);
            }}
            placeholder={L("给 Superagent 的意见，可不填（比如：这是活，导入到 xx 表，派给 yy 工作目录）", "A note for Superagent, optional (e.g. this is work, put it in the xx table, assign it to the yy folder)")}
            className="w-full rounded-md border bg-background px-2 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]"
          />
          <div className="flex items-center gap-2">
            <Button disabled={busy} onClick={() => call("superagent.retry", { ids: [x.id], hint })}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              {L("重新判断", "Decide again")}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              {L("取消", "Cancel")}
            </Button>
            {err && <span className="text-[12px] text-bad">{err}</span>}
          </div>
        </div>
      )}
      {!asking && (again || close || err) && (
        <div className="flex items-center gap-2">
          {again && (
            <Button variant="outline" disabled={busy} onClick={() => setAsking(true)} title={L("交给 Superagent 重新判断，可以附一句意见", "Have Superagent decide again, with a note if you like")}>
              <RotateCcw className="size-3.5" />
              {L("重新判断", "Decide again")}
            </Button>
          )}
          {close && (
            <Button variant="ghost" disabled={busy} onClick={() => call("superagent.dismiss", { ids: [x.id] })} title={L("不用 Superagent 处理了：记成没接，之后还能重新判断", "No need for Superagent: marked as not taken, can still be decided again later")}>
              <X className="size-3.5" />
              {L("关掉", "Dismiss")}
            </Button>
          )}
          {err && <span className="text-[12px] text-bad">{err}</span>}
        </div>
      )}
    </article>
  );
}

/**
 * The message, three lines at most until clicked: long requirements (a Meegle item's nodes and status) were cut off
 * with no way to read the rest here. Only clickable when something is actually hidden.
 */
function Clamped({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setCut(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  return (
    <div>
      <p
        ref={ref}
        className={clsx("text-[13px] break-words whitespace-pre-wrap", !open && "line-clamp-3", (cut || open) && "cursor-pointer")}
        onClick={() => (cut || open) && !window.getSelection()?.toString() && setOpen(!open)}
      >
        {text}
      </p>
      {(cut || open) && (
        <button className="text-[12px] text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)}>
          {open ? L("收起", "Show less") : L("展开全部", "Show all")}
        </button>
      )}
    </div>
  );
}

function TaskChip({ id, onTask }: { id: string; onTask: (id: string) => void }) {
  return (
    <button className="rounded-sm bg-muted px-1 font-mono text-[11px] text-foreground hover:bg-accent" onClick={() => onTask(id)}>
      {id}
    </button>
  );
}

/**
 * How a message got where it is, one hop per line: where it was said → the task(s) it went straight to and why →
 * who gave it back and why → what the secretary then decided. These were separate lines the user had to put together
 * (c700: a DM went straight to t229, came back, and the secretary attached it to t202).
 */
function Path({ x, onTask }: { x: Item; onTask: (id: string) => void }) {
  const e = x.event;
  const hops: { key: string; body: ReactNode }[] = [];
  // Where it was said only matters when it went on from there: a plain straight delivery is one line
  if (x.handBacks?.length) hops.push({ key: "from", body: <>{L("来自 ", "From ")}{[e.source, e.place, e.who || e.actor].filter(Boolean).join(" · ")}</> });
  // Older items kept no via: a hand-back still means it went straight to that task first (only those can be given back)
  const via = x.via ?? x.handBacks?.map((h) => ({ task: h.task, why: undefined })) ?? [];
  for (const v of via)
    hops.push({
      key: `via-${v.task}`,
      body: (
        <>
          {L("直接给 ", "Straight to ")}
          <TaskChip id={v.task} onTask={onTask} />
          {L("：", ": ")}
          {v.why === "wait"
            ? L("它在等这段对话里的回复", "it's waiting for a reply in this conversation")
            : v.why === "thread"
              ? L("它跟着这段对话（从这里建的，或之前并进过）", "it follows this conversation (created from here, or joined before)")
              : L("它跟着这段对话，或在等那里的回复（那时还没记是哪种）", "it follows this conversation or waits for a reply there (which wasn't recorded then)")}
          {L("，不经过秘书", ", not through the secretary")}
        </>
      ),
    });
  for (const h of x.handBacks ?? [])
    hops.push({
      key: `back-${h.task}`,
      body: (
        <>
          <TaskChip id={h.task} onTask={onTask} /> {L("交回", "gave it back")}
          {h.at ? L("（{t}）", " ({t})", { t: ago(h.at) }) : ""}
          {L("：", ": ")}
          {txt(h.reason)}
        </>
      ),
    });
  const st = STATE[x.state] ?? { label: x.state, tone: "" };
  if (x.state !== "delivered" || x.handBacks?.length) {
    const said = x.state === "pending" ? "" : txt(x.reason) || (x.state === "attached" ? L("没写理由（那时并进还不要求写）", "no reason given (joining didn't ask for one then)") : "");
    hops.push({
      key: "sec",
      body: (
        <>
          {L("秘书：", "Secretary: ")}<span className={clsx("font-medium", st.tone)}>{st.label}</span>
          {x.state !== "delivered" && x.tasks?.map((t) => <span key={t}> <TaskChip id={t} onTask={onTask} /></span>)}
          {said && <>{x.state === "waiting" ? L("，问你：", ", asks you: ") : L("，理由：", ", why: ")}{said}</>}
          {x.state === "handedOff" && x.handoff && <>{L("；交给 {to}：{what}", "; handed to {to}: {what}", { to: x.handoff.name, what: x.handoff.summary })}</>}
          {x.state === "attached" && x.linked && <>{L("；这段对话之后的消息直接给它", "; later messages in this conversation go straight to it")}</>}
        </>
      ),
    });
  }
  return (
    <ol className="space-y-0.5 border-l-2 border-border pl-2.5 text-[12px] text-muted-foreground">
      {hops.map((h) => (
        <li key={h.key} className="break-words">
          {h.body}
        </li>
      ))}
    </ol>
  );
}

type Conv = {
  source: string;
  key: string;
  place: string;
  url?: string;
  lastAt?: number;
  last?: string;
  names?: string[];
  tasks: { id: string; title: string; status: string; why: "thread" | "wait" }[];
  straight: boolean;
  to: string[];
  why: string;
};

/** 对话: superagent.threads, one card per conversation some task follows, with where its next message goes. */
function Threads({ onTask }: { onTask: (id: string) => void }) {
  const [list, setList] = useState<Conv[] | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const load = () =>
    run<{ conversations: Conv[] }>("superagent.threads", {}).then(
      (r) => (setList(r.conversations), setErr("")),
      (e) => setErr(String(e.message || e)),
    );
  useRefresh(load, [usePanelChange("user/data")], { poll: 10_000 });
  const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((c) => {
    const hay = [c.place, c.key, c.last, ...(c.names ?? []), ...c.tasks.flatMap((t) => [t.id, t.title])].join(" ").toLowerCase();
    return ws.every((w) => hay.includes(w));
  });
  return (
    <>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={L("按人名、地方、任务找", "Search by person, place or task")}
        className="w-full rounded-md border bg-background px-2 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]"
      />
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {!list && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">{L("正在加载…", "Loading…")}</p>}
      {list?.length === 0 && <p className="p-6 text-center text-[13px] text-muted-foreground">{L("还没有任务跟着哪段对话。", "No task follows a conversation yet.")}</p>}
      <div className="divide-y">
        {shown.map((c) => (
          <ConvRow key={`${c.source}\u0000${c.key}`} c={c} onTask={onTask} onChanged={load} />
        ))}
      </div>
    </>
  );
}

const ENDED = new Set(["done", "dropped"]);

function ConvRow({ c, onTask, onChanged }: { c: Conv; onTask: (id: string) => void; onChanged: () => void }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const unfollow = async (task: string) => {
    setBusy(task);
    setErr("");
    try {
      const r = await run<{ note: string }>("superagent.unfollow", { task, source: c.source, key: c.key });
      setNote(r.note);
      onChanged();
    } catch (er: any) {
      setErr(String(er.message || er));
    } finally {
      setBusy("");
    }
  };
  return (
    <article className="space-y-1.5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{c.place}</span>
        <span className="ml-auto shrink-0">{c.lastAt ? ago(c.lastAt) : ""}</span>
        {c.url && (
          <a href={c.url} target="_blank" rel="noreferrer" className="hover:text-foreground" title={L("打开这段对话", "Open this conversation")}>
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
      {c.last && <p className="truncate text-[13px]">{c.last}</p>}
      <p className="text-[12px]">
        {L("下一条消息：", "Next message: ")}
        {c.straight ? (
          <span className="text-ok">
            {L("直接给 ", "straight to ")}
            {c.to.map((t) => <TaskChip key={t} id={t} onTask={onTask} />)}
            {L("，不经过秘书", ", not through the secretary")}
          </span>
        ) : (
          <span className="text-muted-foreground">{L("先给秘书判断（{why}）", "to the secretary first ({why})", { why: c.why })}</span>
        )}
      </p>
      <ul className="space-y-1">
        {c.tasks.map((t) => (
          <li key={t.id} className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <TaskChip id={t.id} onTask={onTask} />
            <span className={clsx("min-w-0 flex-1 truncate", ENDED.has(t.status) ? "" : "text-foreground")}>{t.title}</span>
            <span className="shrink-0">{t.why === "wait" ? L("在等这里的回复", "waiting for a reply here") : L("跟着", "following")}</span>
            {t.why === "thread" && (
              <Button variant="ghost" disabled={!!busy} onClick={() => unfollow(t.id)} title={L("这个任务不再跟着这段对话：之后那里的消息先给秘书判断", "This task stops following the conversation: later messages there go to the secretary first")}>
                {busy === t.id ? <Loader2 className="size-3.5 animate-spin" /> : <Link2Off className="size-3.5" />}
                {L("解绑", "Unlink")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {note && <p className="text-[12px] text-muted-foreground">{note}</p>}
      {err && <p className="text-[12px] text-bad">{err}</p>}
    </article>
  );
}
