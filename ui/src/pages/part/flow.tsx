import { DefaultCard, type CardProps } from "@gerdr/core";
import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { TaskOutgoing, TaskStep, TaskSteps } from "../../cards";
import { Scene, type Cell, type CellState, type Hit } from "../../flow/scene";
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
type SecOpen = { id: string; title: string; session?: string; kind?: "choice" | "value" | "none"; steps?: string; options?: string[]; multi?: boolean; label?: string };
type Draft = { t: Task; o: NonNullable<Task["outbox"]>[number] };

const DECIDED_TO_TASK = new Set(["delivered", "attached", "accepted"]);
const DECIDED_NOWHERE = new Set(["ignored", "stopped", "handedOff"]);

/** Where a message went, as far as the log knows: a task, nowhere, or not decided yet (undefined). */
/** A source's platform: a bot's and the person's own (slack, slack-me) are one way in. */
const PLATFORMS: { re: RegExp; key: string; label: string; color: string }[] = [
  { re: /^slack/i, key: "slack", label: "Slack", color: "#e01e5a" },
  { re: /^(feishu|lark)/i, key: "feishu", label: L("飞书", "Feishu"), color: "#3370ff" },
  { re: /mail/i, key: "mail", label: L("邮件", "Mail"), color: "#8b97ae" },
  { re: /^(meegle|meego)/i, key: "meegle", label: "Meegle", color: "#d4a017" },
];
function platformOf(source: string) {
  const name = source.split("/")[0];
  return PLATFORMS.find((p) => p.re.test(name)) ?? { key: name, label: name, color: "#8b8d98" };
}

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
  const [log, setLog] = useState<{ items: LogItem[]; sec: SecOpen[]; project?: string } | null>(null);
  useRefresh(
    () =>
      run<{ items: LogItem[]; asks?: { open: SecOpen[]; project?: string } }>("superagent.log", { limit: 30 }).then(
        (r) => setLog({ items: r.items, sec: r.asks?.open ?? [], project: r.asks?.project }),
        () => {},
      ),
    [usePanelChange("user/data/superagent.json")],
    { fallback: 120_000, poll: 10_000 },
  );

  // The ways in: sources turned on (设置 → 触发器), and any a message came from lately (some reach the panel by
  // other routes than its own triggers, slack-me among them)
  const [subs, setSubs] = useState<{ on: string; title?: string; enabled: boolean }[]>([]);
  useEffect(() => {
    run<{ on: string; title?: string; enabled: boolean }[]>("inbox.sources").then(setSubs, () => {});
  }, []);
  const inlets = useMemo(() => {
    const seen = new Map<string, { key: string; label: string; color: string; ons: string[] }>();
    for (const on of [...subs.filter((x) => x.enabled).map((x) => x.on), ...(log?.items ?? []).map((x) => x.event.source)]) {
      const p = platformOf(on);
      const e = seen.get(p.key) ?? { key: p.key, label: p.label, color: p.color, ons: [] };
      if (!e.ons.includes(on)) e.ons.push(on);
      seen.set(p.key, e);
    }
    return [...seen.values()];
  }, [subs, log]);
  const inletsNow = useRef(inlets);
  inletsNow.current = inlets;
  useEffect(() => {
    scene.current?.setSources(inlets);
  }, [inlets]);

  // The board the cards answer to (its project key, as the chat's cards carry it): what the panel's functions say
  const board = log?.project ?? "";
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
    s.setSources(inletsNow.current); // known before the scene was: the effect above ran with none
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
  // The latest messages, as letters waiting on the belt in
  useEffect(() => {
    const recent = (log?.items ?? []).filter((x) => x.state !== "filtered").map((x) => ({ name: x.event.who || x.event.actor || x.event.title || "", source: platformOf(x.event.source).key }));
    scene.current?.setRecent(recent.slice(0, 4));
  }, [log]);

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
        scene.current?.arrive(x.id, platformOf(x.event.source).key, label, direct, direct ? x.via!.find((v) => v.why === "thread")!.task : target);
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
    // …and one that was waiting and went out (from the card below, or anywhere) leaves the tray
    if (seenDrafts.current)
      for (const t of live) for (const o of t.outbox ?? []) if (o.state === "sent" && seenDrafts.current.has(`${t.id}~${o.id}`)) scene.current?.sent();
    seenDrafts.current = new Set(ids);
  }, [drafts, tasks, live]);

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
    if (h?.kind === "in") {
      const e = inlets.find((x) => x.key === h.key);
      const titles = (e?.ons ?? []).map((on) => subs.find((x) => x.on === on)?.title || on);
      const n = (log?.items ?? []).filter((x) => platformOf(x.event.source).key === h.key).length;
      return setTip({ ...at, text: titles.join(L("、", ", ")), sub: n ? L("最近 {n} 条消息从这里进来", "{n} recent messages came in here", { n }) : L("最近没有消息", "Nothing lately") });
    }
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
      <div className="flow-cards min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-y-contain px-2 pb-2">
        {!board ? null : tab === "you" ? (
          <>
            {shownSec.map((s) => (
              <Entry key={s.id} session={s.session} body={s.steps}>
                {(body) => <TaskStep card={secCard(s, board, body)} session={s.session ?? ""} />}
              </Entry>
            ))}
            {shownAsks.map(({ t, a }) => (
              <Entry key={a.id} session={t.session} body={a.questions ? undefined : a.steps}>
                {(body) => (a.questions ? <TaskSteps card={questionsCard(a, board, kickerOf(t))} session={t.session ?? ""} /> : <TaskStep card={askCard(a, board, kickerOf(t), body)} session={t.session ?? ""} />)}
              </Entry>
            ))}
            {shownOthers.map((t) => (
              <Entry key={t.id} session={t.session}>
                {() => <DefaultCard card={{ type: "flow-other", kicker: kickerOf(t), title: t.live?.waiting || t.stopWhy || L("等你接着说", "Waiting for your next message"), tone: "warn" }} />}
              </Entry>
            ))}
            {!shownSec.length && !shownAsks.length && !shownOthers.length && <Empty text={L("没有等你定的事", "Nothing waits on you")} />}
          </>
        ) : (
          <>
            {shownDrafts.map((d) => (
              <Entry key={`${d.t.id}~${d.o.id}`} session={d.t.session}>
                {() => <TaskOutgoing card={{ type: "task-outgoing", ref: `${d.t.id}~${d.o.id}`, project: board, task: d.t.id, where: d.o.where, text: d.o.text } as unknown as Card} session={d.t.session ?? ""} />}
              </Entry>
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

/**
 * One thing in the list: the very card its worker's chat shows (cards.tsx), so it looks and answers the same here as
 * there (undo, ✕ to ignore, the settled state), with ↗ to its conversation beside the ✕. Its kicker names the task
 * instead of 等你, which the tab already says. A long explanation shows its first paragraph until 展开说明: in a side
 * column a whole one pushed the options a screen down. The person (2026-12-11) found hand-made cards, and then a row
 * of ours over the real card, out of place.
 */
function Entry({ session, body, children }: { session?: string; body?: string; children: (body?: string) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const short = brief(body);
  const cut = !!body && short !== body.trim();
  return (
    <div className="relative">
      {children(open || !cut ? body : short)}
      {session && (
        <button className="absolute top-1 right-9 flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground" title={L("打开对话", "Open the conversation")} onClick={() => showInCode(session)}>
          <ArrowUpRight className="size-3.5" />
        </button>
      )}
      {cut && (
        <button className="px-2.5 pt-0.5 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)}>
          {open ? L("收起说明", "Less") : L("展开说明", "Show all")}
        </button>
      )}
    </div>
  );
}

/** The first paragraph of an explanation, at most 80 characters: the person wanted less text here (2026-12-11). */
function brief(s?: string) {
  if (!s) return s;
  const first = s.trim().split(/\n\s*\n/)[0];
  return first.length > 80 ? first.slice(0, 80) + "…" : first;
}

const kickerOf = (t: Task) => `${t.id} · ${t.title}`;

// The cards ask_human puts in a chat, built here from the ask the same way (local/board.ts ask_human, questionCard;
// local/_secask.ts for the secretary's). Keep them in step: a card that differs is the complaint this fixed.
type Card = CardProps["card"];

function askCard(a: Ask, board: string, kicker: string, steps?: string): Card {
  const k = a.handBack.kind;
  if (k === "choice")
    return { type: "task-step", ref: a.id, project: board, kicker, title: a.title, body: steps || undefined, tone: "info", choose: { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: a.handBack.options, multi: a.handBack.multi, other: true } } as Card;
  const back = k === "value" ? "\n\n" + L("做完要交回：", "Hand back when done: ") + (a.handBack.label || L("一个值", "a value")) : "";
  return {
    type: "task-step",
    ref: a.id,
    project: board,
    kicker,
    title: a.title,
    body: `${steps ?? ""}${back}` || undefined,
    tone: "warn",
    choose:
      k === "secret"
        ? undefined
        : k === "value"
          ? { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: [], other: true }
          : { project: board, fn: "tasks.complete", input: { id: a.id }, field: "value", options: [L("做完了", "Done")], other: false },
  } as Card;
}

function questionsCard(a: Ask, board: string, kicker: string): Card {
  const steps = (a.questions ?? []).map((q) => ({
    type: "task-step",
    ref: `${a.id}#${q.id}`,
    project: board,
    kicker,
    title: q.title,
    body: [q.steps, q.kind === "value" && q.label ? L("要交回：", "To hand back: ") + q.label : ""].filter(Boolean).join("\n\n") || undefined,
    tone: "info",
    choose: { project: board, fn: "tasks.answerQuestion", input: { id: a.id, q: q.id }, field: "value", options: q.options ?? [], multi: q.multi, other: true },
  }));
  return { type: "task-steps", ref: a.id, project: board, title: steps.map((c) => c.title).join(" / "), steps } as unknown as Card;
}

function secCard(a: SecOpen, board: string, steps?: string): Card {
  const k = a.kind ?? (a.options?.length ? "choice" : "value");
  const choose =
    k === "choice"
      ? { project: board, fn: "secretary.answer", input: { id: a.id }, field: "value", options: a.options, multi: a.multi, other: true }
      : k === "value"
        ? { project: board, fn: "secretary.answer", input: { id: a.id }, field: "value", options: [], other: true }
        : { project: board, fn: "secretary.answer", input: { id: a.id }, field: "value", options: [L("做完了", "Done")], other: false };
  return { type: "task-step", ref: a.id, project: board, kicker: L("秘书", "Secretary"), title: a.title, body: steps || undefined, tone: k === "none" ? "warn" : "info", choose } as Card;
}
