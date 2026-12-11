import { toast } from "@gerdr/core";
import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Scene, type Cell, type CellState, type Hit, type Source } from "../../flow/scene";
import { run } from "../../lib/gerdr";
import { L } from "../../lib/i18n";
import { PRESETS } from "../../lib/repoColor";
import { openAsks, useTasks, type Ask, type Task } from "../../lib/tasks";
import { showInCode } from "../../lib/view";
import { usePanelChange, useRefresh } from "../../lib/visible";

// A part (ui.json "parts"): the sorting room. Above, a pixel picture of the secretary, every task in progress or in
// review and where outside messages go (flow/scene.ts); below, what waits on the person, to settle without opening
// each conversation: a worker's question answered, a step marked done, a message drafted in their name sent or not.
// The person (2026-12-11) wanted it calm and short: the picture keeps one height whatever the task count, the list
// scrolls. Clicking a robot narrows the list to that task; double-clicking opens its conversation.

type LogItem = {
  id: string;
  state: string;
  tasks?: string[];
  via?: { task: string; why: "thread" | "wait" }[];
  event: { source: string; who?: string; actor?: string; text?: string; title?: string };
};
type SecOpen = { id: string; title: string; session?: string };
type Draft = { t: Task; o: NonNullable<Task["outbox"]>[number] };

const DECIDED_TO_TASK = new Set(["delivered", "attached", "accepted"]);
const DECIDED_NOWHERE = new Set(["ignored", "stopped", "handedOff"]);

function sourceOf(s: string): Source {
  return /slack/i.test(s) ? "slack" : /meegle|meego|feishu|lark/i.test(s) ? "meegle" : /mail/i.test(s) ? "mail" : "other";
}

/** Where a message went, as far as the log knows: a task, nowhere, or not decided yet (undefined). */
function targetOf(x: LogItem): string | null | undefined {
  if (DECIDED_TO_TASK.has(x.state)) return x.tasks?.[0] ?? null;
  if (DECIDED_NOWHERE.has(x.state)) return null;
  return undefined;
}

function colorOfRepo(repo?: string) {
  if (!repo) return PRESETS[9].hex;
  let h = 0;
  for (const ch of repo) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return PRESETS[Math.abs(h) % (PRESETS.length - 1)].hex;
}

function stateOf(t: Task): CellState {
  if (t.status === "review") return "done";
  if (t.column === "you") return "you";
  const s = t.live?.status;
  if (s === "running" || s === "starting") return "run";
  if (t.waits?.some((w) => !w.user)) return "wait";
  return "idle";
}

const STATE_TEXT: Record<CellState, string> = {
  you: L("等你", "Needs you"),
  run: L("在干活", "Working"),
  wait: L("在等别人", "Waiting on others"),
  idle: L("空着", "Idle"),
  done: L("待验收", "To review"),
};

export default function FlowPart() {
  const { tasks } = useTasks();
  const [log, setLog] = useState<{ items: LogItem[]; sec: SecOpen[] } | null>(null);
  useRefresh(
    () =>
      run<{ items: LogItem[]; asks?: { open: SecOpen[] } }>("superagent.log", { limit: 30 }).then(
        (r) => setLog({ items: r.items, sec: r.asks?.open ?? [] }),
        () => {},
      ),
    [usePanelChange("user/data/superagent.json")],
    { fallback: 120_000, poll: 10_000 },
  );

  const live = useMemo(() => (tasks ?? []).filter((t) => !t.in && (t.status === "running" || t.status === "review")), [tasks]);
  const drafts: Draft[] = useMemo(() => live.flatMap((t) => (t.outbox ?? []).filter((o) => o.state === "pending").map((o) => ({ t, o }))), [live]);
  const asks = useMemo(() => live.flatMap((t) => openAsks(t).map((a) => ({ t, a }))), [live]);
  // Waiting on the person with nothing to answer here (a permission, a worker that stopped and wants their next word)
  const others = useMemo(() => live.filter((t) => t.column === "you" && !openAsks(t).length && !(t.outbox ?? []).some((o) => o.state === "pending")), [live]);

  // ---- the picture ----
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  useEffect(() => {
    const s = new Scene(canvas.current!);
    scene.current = s;
    const ro = new ResizeObserver(([e]) => s.scale(e.contentRect.width));
    ro.observe(box.current!);
    return () => {
      ro.disconnect();
      s.destroy();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    // Idle ones (gray: nothing running, nothing waited on, nothing for the person) aren't drawn: the person found them
    // noise (2026-12-11), and they were most of the picture
    const cells: Cell[] = live.map((t) => ({ id: t.id, title: t.title, state: stateOf(t), color: colorOfRepo(t.repo) })).filter((c) => c.state !== "idle");
    scene.current?.setCells(cells);
    scene.current?.setDrafts(drafts.length);
  }, [live, drafts.length]);
  useEffect(() => {
    scene.current?.setSecretary(log?.sec.length ?? 0);
  }, [log?.sec.length]);

  // New messages ride in; one the secretary was still judging leaves the sorter once the log says where it went.
  // What was there when the part opened is history: not replayed.
  const seen = useRef<Map<string, string | null | undefined> | null>(null);
  useEffect(() => {
    if (!log) return;
    const items = log.items.filter((x) => x.state !== "filtered");
    if (!seen.current) {
      seen.current = new Map(items.map((x) => [x.id, targetOf(x)]));
      return;
    }
    for (const x of [...items].reverse()) {
      const target = targetOf(x);
      if (!seen.current.has(x.id)) {
        const who = x.event.who || x.event.actor || "";
        const label = `${who ? who + L("：", ": ") : ""}${(x.event.text || x.event.title || "").slice(0, 60)}`;
        const direct = !!x.via?.some((v) => v.why === "thread");
        scene.current?.arrive(x.id, sourceOf(x.event.source), label, direct, direct ? x.via!.find((v) => v.why === "thread")!.task : target);
      } else if (seen.current.get(x.id) === undefined && target !== undefined) scene.current?.decide(x.id, target);
      seen.current.set(x.id, target);
    }
  }, [log]);

  // A draft that wasn't there before rides down from its task to the tray
  const seenDrafts = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!tasks) return;
    const ids = drafts.map((d) => `${d.t.id}~${d.o.id}`);
    if (seenDrafts.current) for (const d of drafts) if (!seenDrafts.current.has(`${d.t.id}~${d.o.id}`)) scene.current?.reply(d.t.id);
    seenDrafts.current = new Set(ids);
  }, [drafts, tasks]);

  // ---- choosing what the list below shows ----
  const [tab, setTab] = useState<"you" | "out">("you");
  const [only, setOnly] = useState<string | null>(null); // a task id, or "sec"
  useEffect(() => {
    scene.current?.select(only ?? (tab === "out" ? "out" : null));
  }, [only, tab]);
  const [tip, setTip] = useState<{ x: number; y: number; flip: boolean; text: string; sub?: string } | null>(null);
  const hitAt = (e: React.MouseEvent): Hit => {
    const r = canvas.current!.getBoundingClientRect();
    return scene.current?.hit(e.clientX - r.left, e.clientY - r.top) ?? null;
  };
  const onClick = (e: React.MouseEvent) => {
    const h = hitAt(e);
    if (h?.kind === "task") {
      const next = only === h.id ? null : h.id;
      setOnly(next);
      if (next) setTab(asks.some((x) => x.t.id === next) || others.some((t) => t.id === next) || !drafts.some((d) => d.t.id === next) ? "you" : "out");
    } else if (h?.kind === "sec") (setOnly(only === "sec" ? null : "sec"), setTab("you"));
    else if (h?.kind === "out") (setOnly(null), setTab("out"));
  };
  const onDouble = (e: React.MouseEvent) => {
    const h = hitAt(e);
    const t = h?.kind === "task" ? live.find((t) => t.id === h.id) : undefined;
    if (t?.session) showInCode(t.session);
  };
  const onMove = (e: React.MouseEvent) => {
    const h = hitAt(e);
    const r = box.current!.getBoundingClientRect();
    // Right of the middle it opens to the left of the pointer: the column's edge cut it off (2026-12-11)
    const flip = e.clientX - r.left > r.width / 2;
    const at = { x: flip ? r.right - e.clientX + 12 : e.clientX - r.left + 12, y: e.clientY - r.top + 12, flip };
    if (h?.kind === "task") {
      const t = live.find((t) => t.id === h.id);
      if (t) return setTip({ ...at, text: `${t.id} ${t.title}`, sub: STATE_TEXT[stateOf(t)] });
    }
    if (h?.kind === "env") return setTip({ ...at, text: h.label });
    if (h?.kind === "sec") return setTip({ ...at, text: L("秘书", "Secretary"), sub: L("没有任务跟着的消息先到这里，由它判断派给谁", "Messages no task follows come here first; it decides who takes them") });
    if (h?.kind === "out") return setTip({ ...at, text: L("待发送 {n}", "To send: {n}", { n: drafts.length }), sub: L("worker 以你的名义写的消息，等你过目", "Messages workers wrote in your name, for you to look over") });
    if (h?.kind === "more") return setTip({ ...at, text: L("还有 {n} 个任务", "{n} more tasks", { n: scene.current?.hiddenCount() ?? 0 }), sub: L("不急的：在等别人、待验收", "Not pressing: waiting on others, to review") });
    setTip(null);
  };

  const mine = <T extends { t: Task }>(xs: T[]) => (only && only !== "sec" ? xs.filter((x) => x.t.id === only) : only === "sec" ? [] : xs);
  const youCount = asks.length + others.length + (log?.sec.length ?? 0);
  const shownAsks = mine(asks);
  const shownOthers = only === "sec" ? [] : only ? others.filter((t) => t.id === only) : others;
  const shownSec = !only || only === "sec" ? (log?.sec ?? []) : [];
  const shownDrafts = mine(drafts);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={box} className="relative flex shrink-0 justify-center border-b py-1">
        <canvas ref={canvas} className="cursor-pointer" style={{ imageRendering: "pixelated" }} onClick={onClick} onDoubleClick={onDouble} onMouseMove={onMove} onMouseLeave={() => setTip(null)} />
        {tip && (
          <div className="pointer-events-none absolute z-10 w-max max-w-56 rounded-md border bg-popover px-2 py-1 text-[12px] text-popover-foreground shadow" style={{ [tip.flip ? "right" : "left"]: tip.x, top: tip.y }}>
            <div className="line-clamp-2">{tip.text}</div>
            {tip.sub && <div className="text-muted-foreground">{tip.sub}</div>}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1 px-2 py-1.5 text-[12px]">
        {(
          [
            ["you", L("等你", "Needs you"), youCount, "text-warn"],
            ["out", L("待发送", "To send"), drafts.length, "text-bad"],
          ] as const
        ).map(([k, label, n, tone]) => (
          <button key={k} className={clsx("rounded-full px-2 py-0.5", tab === k ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => setTab(k)}>
            {label}
            {n > 0 && <b className={clsx("ml-1 font-semibold", tone)}>{n}</b>}
          </button>
        ))}
        {only && (
          <button className="ml-auto text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOnly(null)}>
            {only === "sec" ? L("秘书", "Secretary") : only} · {L("全部", "All")}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-y-contain px-2 pb-2">
        {tab === "you" ? (
          <>
            {shownSec.map((s) => (
              <Item key={s.id} id={L("秘书", "Secretary")} onOpen={s.session ? () => showInCode(s.session!) : undefined} onId={() => setOnly("sec")}>
                <div className="text-[12px]">{s.title}</div>
              </Item>
            ))}
            {shownAsks.map(({ t, a }) => (
              <AskItem key={a.id} t={t} a={a} onId={() => setOnly(t.id)} />
            ))}
            {shownOthers.map((t) => (
              <Item key={t.id} id={t.id} title={t.title} onOpen={t.session ? () => showInCode(t.session!) : undefined} onId={() => setOnly(t.id)}>
                <div className="text-[12px] text-muted-foreground">{t.live?.waiting || t.stopWhy || L("等你接着说", "Waiting for your next message")}</div>
              </Item>
            ))}
            {!shownSec.length && !shownAsks.length && !shownOthers.length && <Empty text={L("没有等你定的事", "Nothing waits on you")} />}
          </>
        ) : (
          <>
            {shownDrafts.map((d) => (
              <DraftItem key={`${d.t.id}~${d.o.id}`} d={d} onId={() => setOnly(d.t.id)} onSent={() => scene.current?.sent()} />
            ))}
            {!shownDrafts.length && <Empty text={L("没有等你发的消息", "No messages to send")} />}
          </>
        )}
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-[12px] text-muted-foreground">{text}</p>;
}

function Item({ id, title, onId, onOpen, children }: { id: string; title?: string; onId: () => void; onOpen?: () => void; children: React.ReactNode }) {
  return (
    <div className="rounded-md border bg-card px-2 py-1.5">
      <div className="flex items-baseline gap-1.5 text-[11px] text-muted-foreground">
        <button className="rounded bg-muted px-1 font-mono text-foreground" onClick={onId}>
          {id}
        </button>
        {title && <span className="min-w-0 flex-1 truncate">{title}</span>}
        {onOpen && (
          <button className={clsx("hover:text-foreground", !title && "ml-auto")} title={L("打开对话", "Open the conversation")} onClick={onOpen}>
            <ArrowUpRight className="size-3.5" />
          </button>
        )}
      </div>
      <div className="mt-1">{children}</div>
    </div>
  );
}

const btn = "rounded border px-2 py-0.5 text-left text-[12px] hover:bg-accent disabled:opacity-50";

/** A worker's question: picked, typed or marked done right here (tasks.complete / tasks.answerQuestion). */
function AskItem({ t, a, onId }: { t: Task; a: Ask; onId: () => void }) {
  const [busy, setBusy] = useState(false);
  const call = async (fn: string, input: unknown) => {
    setBusy(true);
    try {
      await run(fn, input);
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const open = t.session ? () => showInCode(t.session!) : undefined;
  const k = a.handBack.kind;
  const qs = (a.questions ?? []).filter((q) => !q.answer && !q.dropped);
  return (
    <Item id={t.id} title={t.title} onId={onId} onOpen={open}>
      <div className="text-[12px] font-medium">{a.title}</div>
      {a.steps && <div className="mt-0.5 line-clamp-3 whitespace-pre-line text-[12px] text-muted-foreground">{a.steps}</div>}
      <div className="mt-1.5 flex flex-col gap-1">
        {k === "choice" && !a.handBack.multi && (a.handBack.options ?? []).map((o, i) => (
          <button key={o} disabled={busy} className={clsx(btn, i === 0 && "border-ok/50")} onClick={() => void call("tasks.complete", { id: a.id, value: o })}>
            {o}
          </button>
        ))}
        {k === "none" && (
          <button disabled={busy} className={clsx(btn, "self-end border-ok/50")} onClick={() => void call("tasks.complete", { id: a.id })}>
            {L("做完了", "Done")}
          </button>
        )}
        {k === "value" && <ValueBox busy={busy} label={a.handBack.label} onSubmit={(v) => void call("tasks.complete", { id: a.id, value: v })} />}
        {k === "questions" &&
          qs.map((q) => (
            <div key={q.id} className="space-y-1">
              <div className="text-[12px]">{q.title}</div>
              {q.kind === "choice" && !q.multi ? (
                (q.options ?? []).map((o) => (
                  <button key={o} disabled={busy} className={clsx(btn, "w-full")} onClick={() => void call("tasks.answerQuestion", { id: a.id, q: q.id, value: o })}>
                    {o}
                  </button>
                ))
              ) : (
                <ValueBox busy={busy} label={q.label} onSubmit={(v) => void call("tasks.answerQuestion", { id: a.id, q: q.id, value: v })} />
              )}
            </div>
          ))}
        {(k === "secret" || (k === "choice" && a.handBack.multi)) && open && (
          <button className={clsx(btn, "self-end")} onClick={open}>
            {L("去对话里答", "Answer in the conversation")}
          </button>
        )}
      </div>
    </Item>
  );
}

function ValueBox({ busy, label, onSubmit }: { busy: boolean; label?: string; onSubmit: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="flex gap-1">
      <input className="min-w-0 flex-1 rounded border bg-background px-1.5 py-0.5 text-[12px]" placeholder={label} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && v.trim() && onSubmit(v.trim())} />
      <button disabled={busy || !v.trim()} className={btn} onClick={() => onSubmit(v.trim())}>
        {L("提交", "Submit")}
      </button>
    </div>
  );
}

/** A message a worker wrote in the person's name: edited, sent (outbox.send) or not (outbox.skip). */
function DraftItem({ d, onId, onSent }: { d: Draft; onId: () => void; onSent: () => void }) {
  const [text, setText] = useState(d.o.text);
  const [busy, setBusy] = useState(false);
  const ref = `${d.t.id}~${d.o.id}`;
  const call = async (fn: "send" | "skip") => {
    setBusy(true);
    try {
      await run(`outbox.${fn}`, fn === "send" ? { ref, text: text !== d.o.text ? text : undefined } : { ref });
      if (fn === "send") onSent();
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Item id={d.t.id} title={d.t.title} onId={onId} onOpen={d.t.session ? () => showInCode(d.t.session!) : undefined}>
      <div className="mb-1 text-[11px] text-muted-foreground">{L("发到 {w}", "To {w}", { w: d.o.where })}</div>
      <textarea className="min-h-14 w-full resize-y rounded border bg-background px-1.5 py-1 text-[12px]" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-1 flex justify-end gap-1">
        <button disabled={busy} className={clsx(btn, "border-transparent text-muted-foreground")} onClick={() => void call("skip")}>
          {L("不发", "Don't send")}
        </button>
        <button disabled={busy || !text.trim()} className={clsx(btn, "border-ok/50")} onClick={() => void call("send")}>
          {L("发送", "Send")}
        </button>
      </div>
    </Item>
  );
}
