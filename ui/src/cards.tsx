import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X, Activity, Gavel, AlarmClock, BookmarkPlus, Bot, Check, CircleCheck, CornerUpLeft, Eye, FileText, Hourglass, Link2, LoaderCircle, MessageSquare, Pencil, Send, SquareTerminal, Undo2, UserPlus, Users } from "lucide-react";
import * as core from "@gerdr/core";
import { DefaultCard, registerCard, usePanelChange, type CardDone, type CardProps } from "@gerdr/core";
import { run } from "./lib/gerdr";
import { jumpInCode } from "./lib/view";
import { boardFresh, cardState, onCardStates } from "./lib/cardstates";
import { Md } from "./lib/markdown";
import { L } from "./lib/i18n";
import { txt } from "./lib/say";

// Cards the board's panel tools put in a worker's chat (local/board.ts). Gerdr loads this file at start, so they're drawn
// this way wherever the chat is shown: the board's drawer, or the worker's tab in Code.

type Step = { status: string; handedBack?: string; title?: string; kind?: string; reason?: string; rest?: { ref: string; title: string }[]; /** Open, and these other questions of its ask are too */ others?: { ref: string; title: string }[] };

// Where a card stands, without asking: the board's last tasks.list carries every card's state (lib/cardstates.ts),
// so a card in a chat opened from the board draws its real state at once. Before this each card asked on mount and
// drew "still open" until the answer came, then collapsed — a flash on every switch of task (2026-11-19). A card the
// board doesn't know (the chat opened in Code before the board, a task archived) asks itself, starting from the last
// answer it got: in memory for this page, and the final ones (nothing changes them any more) in localStorage.
const seen = new Map<string, unknown>();
const KEPT = "superagent.cardStatus";
const KEPT_MAX = 500;
function kept(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
function keep(key: string, v: unknown) {
  try {
    const all = kept();
    delete all[key]; // re-added last, so the oldest go first when trimming
    all[key] = v;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - KEPT_MAX))) delete all[k];
    localStorage.setItem(KEPT, JSON.stringify(all));
  } catch {}
}
function known<T>(project: string, key: string, final: (v: T) => boolean): T | undefined {
  const k = `${project}\n${key}`;
  let mine = seen.get(k) as T | undefined;
  if (mine === undefined) {
    mine = kept()[k] as T | undefined;
    if (mine !== undefined) seen.set(k, mine);
  }
  return newer(mine, cardState<T>(project, key), final);
}

/**
 * Which of two answers about one card to draw: `next`, unless `cur` is final and `next` isn't. A final state can't
 * change any more, so a pending one arriving after it is stale: the board's tasks.list sent before the user clicked
 * 不发, answered after the card's own outbox.status. Drawing it flipped the card back to 待发送 until the board's next
 * poll (2026-11-20).
 */
function newer<T>(cur: T | undefined, next: T | undefined, final: (v: T) => boolean): T | undefined {
  if (next === undefined) return cur;
  if (cur !== undefined && final(cur) && !final(next)) return cur;
  return next;
}

/**
 * A card's status: what the board knows, else asked with `ask` now, on a change to its panel's data and every `every` ms
 * (at least 2 min) while on screen (skipped while
 * the board is loaded and knows the card). `key` as local/_cardstate.ts cardStates names it; project or key empty:
 * nothing to ask. `final`: a status that can't change any more. → the status, and a function asking again now.
 */
function useCardStatus<T>(project: string | undefined, key: string | null, ask: () => Promise<T>, final: (v: T) => boolean, every: number): [T | undefined, () => Promise<void>] {
  const p = project && key ? project : "";
  const [st, setSt] = useState<T | undefined>(() => (p ? known<T>(p, key!, final) : undefined));
  const finalRef = useRef(final);
  finalRef.current = final;
  const settle = (v: T | undefined) => setSt((cur) => newer(cur, v, finalRef.current));
  const askRef = useRef(ask);
  askRef.current = ask;
  const alive = useRef(true);
  const get = () => {
    if (!p) return Promise.resolve();
    return askRef.current().then(
      (v) => {
        const k = `${p}\n${key}`;
        seen.set(k, newer(seen.get(k) as T | undefined, v, finalRef.current));
        if (finalRef.current(v)) keep(k, v);
        if (alive.current) settle(v);
      },
      () => {},
    );
  };
  // Its task changed (an agent's cancel_human, an answer from the board, an ignore): ask again now. Before this a card
  // with the board not loaded waited for its 30s poll, and a question the worker had just taken back still said 等你
  // under the line saying so (2026-11-25). The board, when loaded, files fresh states on the same signal.
  const changed = usePanelChange("user/data", { panel: p || undefined });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    if (p && !(boardFresh(p, every * 2) && cardState(p, key!) !== undefined)) void get();
  }, [changed]);
  useEffect(() => {
    alive.current = true;
    if (!p) return;
    setSt(known<T>(p, key!, finalRef.current));
    // The board answered for it (its poll runs every few seconds while it's loaded): nothing to ask
    const byBoard = () => boardFresh(p, every * 2) && cardState(p, key!) !== undefined;
    if (!byBoard()) void get();
    // A change to the task comes pushed (changed, above): the timer only catches what didn't come through a function.
    // At `every` it asked tasks.status / waits.status / outbox.status every 20-30 s per card on screen, ~270 runs an
    // hour on one computer (2026-12-01)
    const timer = setInterval(() => !byBoard() && get(), Math.max(every, 120_000));
    const off = onCardStates(() => {
      const v = cardState<T>(p, key!);
      if (v !== undefined && alive.current) settle(v);
    });
    return () => {
      alive.current = false;
      clearInterval(timer);
      off();
    };
  }, [p, key]);
  return [st, get];
}

// 设置 → 问题卡片 → 撤回时间, per board. Asked once a minute at most: settings.get is a run on the panel's backend, and
// a chat can hold dozens of cards. Until the answer comes the card uses Gerdr's own default (undefined).
const undoAsked = new Map<string, { at: number; ms?: number; wait?: Promise<number | undefined> }>();
function useUndoMs(board: string | undefined): number | undefined {
  const [ms, setMs] = useState(() => (board ? undoAsked.get(board)?.ms : undefined));
  useEffect(() => {
    if (!board) return;
    let e = undoAsked.get(board);
    if (!e || (!e.wait && Date.now() - e.at > 60000)) {
      const ent: { at: number; ms?: number; wait?: Promise<number | undefined> } = { at: Date.now(), ms: e?.ms };
      ent.wait = run<{ settings: { undoSeconds?: number } }>("settings.get", {}, { project: board }).then(
        (r) => {
          const sec = r.settings?.undoSeconds;
          ent.ms = typeof sec === "number" && sec >= 0 ? sec * 1000 : undefined;
          ent.wait = undefined;
          return ent.ms;
        },
        () => ((ent.wait = undefined), ent.ms),
      );
      undoAsked.set(board, ent);
      e = ent;
    }
    let alive = true;
    if (e.wait) void e.wait.then((v) => alive && setMs(v));
    else setMs(e.ms);
    return () => {
      alive = false;
    };
  }, [board]);
  return ms;
}

// DefaultCard draws a card type's buttons in its kicker's line (`corner`) in a Gerdr from 2026-12-11. An older one has
// no such place: there they're laid over the card's corner, as they were, and a long kicker runs under them
const CORNER = !!(core as { cardCorner?: boolean }).cardCorner;
// From 2026-12-18 it takes `openCorner`, buttons it drops as soon as the card is answered (the ✕)
const OPEN_CORNER = !!(core as { cardOpenCorner?: boolean }).cardOpenCorner;

/** DefaultCard with buttons at the end of its kicker's line: a question's ✕, the sorting room list's ↗. */
export function CornerCard({ corner, ...props }: { card: CardProps["card"]; done?: CardDone; undoMs?: number; corner?: ReactNode; openCorner?: ReactNode; doneCorner?: ReactNode; onSent?: (v: string) => void; sentNote?: ReactNode }) {
  if (CORNER || !corner) return <DefaultCard {...props} corner={corner} />;
  return (
    <div className="relative">
      <DefaultCard {...props} />
      <span className="absolute top-5 right-2.5 flex items-center">{corner}</span>
    </div>
  );
}

/**
 * A step or decision the worker asked the user for (ask_human; an ask on its task, ref a5 or a5#2 — a human task's old
 * id, t206, on cards drawn before 2026-11-19): the built-in card while it waits, so it can be answered right there;
 * once it's done or taken back, the same card settled (green with the answer, or grey), keeping its height. Its state
 * comes from the board's list, else it asks every 30s while on screen.
 */
export function TaskStep({ card, session, corner }: CardProps & { /** Buttons of the list it is shown in (↗), before its ✕ */ corner?: ReactNode }) {
  const id = String(card.ref ?? "");
  // Which board it belongs to: one person can have this panel in several projects, each with its own a4. Not the page's
  // project — this runs in Gerdr's own page. Older cards only carried it in their answer button (choose.project);
  // one with neither isn't asked about at all rather than asked of the wrong board.
  const c = card as { project?: string; choose?: { project?: string } };
  const board = c.project ?? c.choose?.project;
  const undoMs = useUndoMs(board);
  const [st, refresh] = useCardStatus<Step>(board, id ? `step:${id}` : null, () => run<Step>("tasks.status", { id }, { project: board }), (v) => (v.status === "done" && !v.rest?.length) || v.status === "dropped", 30000);
  // Changing an answer already sent: the built-in card again, its pick going to tasks.reanswer (with its few seconds
  // of undo too). The card's own undo only covers the seconds before a pick is sent.
  const [changing, setChanging] = useState<string | false>(false); // the answer it had when the change was opened
  // When it was opened, for the change card's ref: by the old answer alone, changing back to an answer changed from
  // before found that earlier pick (sent) under the same ref and drew the card answered at once
  const [opened, setOpened] = useState(0);
  // Not known yet, or not found (asked before the ask was written): ask again soon, a few times, not on the 30 s poll
  const tries = useRef(0);
  const unknown = !st || st.status === "missing";
  useEffect(() => {
    if (!board || !id || !unknown || tries.current >= 5) return;
    const timer = setTimeout(() => {
      tries.current++;
      void refresh();
    }, 3000);
    return () => clearTimeout(timer);
  }, [board, id, unknown, st]);
  // The new answer arrived (a poll after tasks.reanswer): back to the settled card, showing it
  useEffect(() => {
    if (changing !== false && st?.handedBack !== changing) setChanging(false);
  }, [st?.handedBack]);
  // The secretary's own questions (sN, answered through secretary.answer) aren't changed here: it already acted on the answer
  const changeable = st?.status === "done" && (st.kind === "choice" || st.kind === "value") && !!card.choose && !!board && card.choose.fn !== "secretary.answer";
  // A question of several whose answer goes nowhere yet (others of its ask still open, or this one answered and held
  // for them): no undo countdown, nothing has been sent to take back; changing it is just answering again (the user,
  // 2026-12-18: "本来就不会立即提交的，就不要倒计时")
  const waitsFor = card.choose?.fn === "tasks.answerQuestion" ? (st?.status === "todo" ? st.others : st?.rest) : undefined;
  const held = !!waitsFor?.length;
  // The one rule (the user, 2026-12-18): a pick that goes to the agent gets the countdown, one that doesn't (held for
  // the ask's other questions) gets none. So the last question of several, which sends them all, counts down too
  const ms = held ? 0 : undoMs;
  // What a pick made here shows until its state comes back: the line the settled card will have, so it changes once
  const sentNote = held ? <Held rest={waitsFor!} session={session} /> : L("已处理", "Handled");
  // Its 改答案: at the end of the kicker's line, the place its 不改了 takes while changing
  const change = changeable && (
    <button className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground" title={held ? L("还没提交，直接改", "Not sent yet: just change it") : L("答错了？改成别的，worker 会收到新旧两个答案", "Answered wrong? Change it; the worker gets both the old and new answer")} onClick={() => (setOpened(Date.now()), setChanging(st!.handedBack ?? ""))}>
      <Pencil className="size-3" />
      {L("改答案", "Change answer")}
    </button>
  );
  if (changing && changeable) {
    // A question of several is changed the way it's answered; an older single ask through tasks.reanswer
    const choose = { ...card.choose!, fn: card.choose!.fn === "tasks.answerQuestion" ? card.choose!.fn : "tasks.reanswer", project: board! };
    const never = (
      <button className="rounded-sm px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setChanging(false)}>
        {L("不改了", "Never mind")}
      </button>
    );
    // Its own ref: the first answer's pick (sent) is kept under the card's ref, and would show here as already made.
    // Its kicker is the card's own and 不改了 sits in the kicker's line, gone on the click: a "改答案 · 现在是…" kicker
    // and a 不改了 under the card both stayed until the new state came, the card changing twice (the user, 2026-12-18)
    const props = {
      card: { ...card, ref: `${id}:change:${opened}`, choose },
      undoMs: ms,
      sentNote,
      // Back to the settled card once it went out, after its new state came. Waiting for the answer to differ
      // (the effect above) left the card stuck here when the same answer was picked again (2026-12-18). An older
      // Gerdr doesn't call it: the effect still does
      onSent: () => void refresh().finally(() => setChanging(false)),
    };
    if (OPEN_CORNER) return <CornerCard {...props} corner={corner} openCorner={never} doneCorner={change} />;
    return (
      <div>
        <CornerCard {...props} corner={corner} />
        <div className="mb-1.5">{never}</div>
      </div>
    );
  }
  if (st?.status === "done" || st?.status === "dropped") {
    const done = st.status === "done";
    // The whole card, settled: the answer picked and green, or grey when taken back — never a one-line record instead,
    // whose change of height moved the chat being read (2026-11-19)
    // 改答案 in the kicker's line where the card has room for it there, the same place its 不改了 takes (the user,
    // 2026-12-18: "change answer 也放顶上"); an older Gerdr keeps it at the end of the status line
    return (
      <CornerCard
        card={card}
        undoMs={ms}
        corner={
          OPEN_CORNER && change ? (
            <>
              {corner}
              {change}
            </>
          ) : (
            corner
          )
        }
        done={{
          value: done ? st.handedBack : undefined,
          dropped: !done,
          // Answered, but its ask has other questions open: held until they're answered, the worker not told yet
          note: done && st.rest?.length ? <Held rest={st.rest} session={session} /> : done ? L("已处理", "Handled") : /^(你|You )/.test(txt(st.reason)) ? txt(st.reason) : st.reason ? L("已撤回：{reason}", "Withdrawn: {reason}", { reason: txt(st.reason) }) : L("已撤回", "Withdrawn"),
          action: OPEN_CORNER ? undefined : change,
        }}
      />
    );
  }
  // Still open: an ✕ in its corner ignores it (tasks.ignore, 2026-11-19) — mostly a question gone moot that the agent
  // never took back. Nobody is woken; the agent hears at the start of its next turn. Shown while its state isn't known
  // yet too: it was shown only once the status said "todo", and a card whose first ask failed or came back "missing"
  // (asked a moment too early) waited 30 s or more without one — "the ✕ is often missing until I reload" (t150,
  // 2026-11-27). An ✕ on a card already settled elsewhere just brings its real state (the ignore fails, it asks again).
  // In the kicker's line (DefaultCard corner), not laid over the card: over it, it sat on a kicker longer than 等你
  return (
    <CornerCard
      card={card}
      undoMs={ms}
      sentNote={sentNote}
      // Through openCorner where the card takes it: there it goes on the click; in corner it stayed until the status
      // came back, a beat after the rest of the card had answered (the user, 2026-12-18)
      {...(() => {
        const x = board && id && (!st || st.status === "todo" || st.status === "missing") && <IgnoreButton id={id} board={board} onDone={refresh} />;
        return OPEN_CORNER ? { corner, openCorner: x } : { corner: <>{corner}{x}</> };
      })()}
    />
  );
}

/**
 * The note of a question answered while others of its ask aren't: nothing went to the worker yet. Each one left is a
 * link to its card in this chat (core jumpInCode loads older parts until it's found), so it can be answered there. Those
 * are questions of an ask with several, all in the ask's one task-steps card: its ref is the ask's id (lib/view askCardRef).
 */
function Held({ rest, session }: { rest: { ref: string; title: string }[]; session: string }) {
  // One line, the rest faded out (each question's full text on hover): a long question title wrapped to three or four
  // lines and made the settled card much taller than the open one (user, 2026-12-16)
  return (
    <span className="block truncate">
      {L("回答后一起提交：", "Sent together once these are answered: ")}
      {rest.map((q) => (
        <button key={q.ref} className="mx-0.5 inline text-left underline underline-offset-2 hover:text-foreground" title={L("{t}\n点击跳到这个问题", "{t}\nClick to jump to this question", { t: q.title })} onClick={() => jumpInCode(session, q.ref.split("#")[0])}>
          {L("「{t}」", "\"{t}\"", { t: q.title })}
        </button>
      ))}
    </span>
  );
}

/** The ✕ on an open question card: greyed while it goes, the card settling (grey, 你忽略了) once its state comes back. */
function IgnoreButton({ id, board, onDone }: { id: string; board: string; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      title={L("忽略：尽快通知 Agent，空闲时随下条消息送达", "Ignore: the agent is told soon, with its next message when idle")}
      aria-label={L("忽略", "Ignore")}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        // Failed (most often: it was settled meanwhile): its real state, which draws the card settled
        run("tasks.ignore", { id }, { project: board }).then(onDone, () => (setBusy(false), void onDone()));
      }}
      className="flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground disabled:opacity-40"
    >
      <X className="size-3.5" />
    </button>
  );
}

registerCard("task-step", TaskStep);

/**
 * Several questions asked in one ask_human (a `questions` array): a tool result carries one card, so this one holds a
 * task-step card per question, each answered, settled and ignored on its own as if asked one by one.
 */
export function TaskSteps({ card, session, corner }: CardProps & { /** On the first question's card */ corner?: ReactNode }) {
  const steps = ((card as { steps?: unknown }).steps ?? []) as CardProps["card"][];
  return (
    <div className="flex flex-col">
      {steps.map((c, i) => (
        <TaskStep key={String(c.ref ?? i)} card={c} session={session} corner={i ? undefined : corner} />
      ))}
    </div>
  );
}
registerCard("task-steps", TaskSteps);

/**
 * A one-line record in the chat. It sits between the chat's own folded tool rows ("ran 2 commands"), so it takes their
 * measures (@gerdr/chat GroupHeader: 14px icon, 13px text, no indent): smaller and indented, its icon stood out of
 * their column (the user, 2026-12-22).
 */
function QuietLine({ icon: Icon, children }: { icon: typeof Activity; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-[3px] text-[13px] text-muted-foreground">
      <Icon className="mt-[3px] size-3.5 shrink-0" />
      <span className="min-w-0 line-clamp-2">{children}</span>
    </div>
  );
}

/** A step / question the worker took back (cancel_human): a quiet line in its chat, with why. */
function TaskTakenBack({ card }: CardProps) {
  return (
    <QuietLine icon={Undo2}>
      {card.title}
      {card.body ? `${L("：", ": ")}${card.body}` : ""}
    </QuietLine>
  );
}

registerCard("task-taken-back", TaskTakenBack);

/** What a worker's tool changed on the board (local/_cards.ts eventCard). */
type Event = { kind?: string; level?: "card" | "line"; kicker?: string; title?: string; body?: string; /** reply: sent with the words */ files?: string[]; links?: { label?: string; url: string }[]; /** unix ms, when it happened */ at?: number; project?: string; task?: string; /** decided: which decision on the task (Task.decided[].at) */ decision?: number };

type Decided = { state: "ok" | "missing"; at?: number; title?: string; why?: string; options?: string[]; pick?: string; overturned?: string };

/**
 * A decision its worker made for the user under Let it go, drawn with the same card (DefaultCard / CornerCard) as a
 * question the user answered (TaskStep): settled with the worker's pick, 改答案 in the kicker's line to change it (with
 * "other" input and the same undo countdown, sending tasks.overturn). Cards made before they carried `decision` are
 * found by their title.
 */
function DecidedCard({ e }: { e: Event }) {
  const key = e.task ? `decided:${e.task}:${e.decision ?? e.title}` : null;
  const which = e.decision ? { at: e.decision } : { text: e.title };
  const undoMs = useUndoMs(e.project);
  const [st, get] = useCardStatus<Decided>(e.project, key, () => run<Decided>("tasks.decision", { task: e.task, ...which }, { project: e.project }), () => false, 120_000);
  const [changing, setChanging] = useState<string | false>(false);
  const [opened, setOpened] = useState(0);
  const now = st?.overturned ?? st?.pick;
  useEffect(() => {
    if (changing !== false && now !== changing) setChanging(false);
  }, [now]);
  const cleanBody = e.body ? e.body.replace(/\n?(可选的：|Options: )[^\n]*$/, "") : undefined;
  if (!st || st.state !== "ok" || !st.options?.length) {
    return (
      <CornerCard
        card={{
          type: "task-event",
          kicker: e.kicker,
          title: e.title ?? "",
          body: cleanBody || undefined,
          tone: "ok",
        }}
      />
    );
  }
  const baseCard: CardProps["card"] = {
    type: "task-event",
    ref: `${e.task}:${st.at ?? e.decision ?? e.title}`,
    kicker: e.kicker,
    title: st.title ?? e.title ?? "",
    body: st.why ?? (cleanBody || undefined),
    tone: "info",
    choose: {
      project: e.project!,
      fn: "tasks.overturn",
      input: { task: e.task, ...which },
      field: "pick",
      options: st.options,
      other: true,
    },
  };
  const change = (
    <button
      className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
      title={L("改选成别的，worker 会按新的重做", "Change it: the worker redoes by your pick")}
      onClick={() => (setOpened(Date.now()), setChanging(now ?? ""))}
    >
      <Pencil className="size-3" />
      {L("改答案", "Change answer")}
    </button>
  );
  if (changing !== false) {
    const never = (
      <button className="rounded-sm px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setChanging(false)}>
        {L("不改了", "Never mind")}
      </button>
    );
    const props = {
      card: { ...baseCard, ref: `${baseCard.ref}:change:${opened}` },
      undoMs,
      sentNote: L("已处理", "Handled"),
      onSent: () => void get().finally(() => setChanging(false)),
    };
    if (OPEN_CORNER) return <CornerCard {...props} openCorner={never} doneCorner={change} />;
    return (
      <div>
        <CornerCard {...props} />
        <div className="mb-1.5">{never}</div>
      </div>
    );
  }
  return (
    <CornerCard
      card={baseCard}
      undoMs={undoMs}
      corner={OPEN_CORNER ? change : undefined}
      done={{
        value: now,
        note: st.overturned ? L("你改过了：worker 原来选的是「{p}」", "You changed it: the worker had picked \"{p}\"", { p: st.pick ?? "" }) : L("worker 替你定了", "Worker decided for you"),
        action: OPEN_CORNER ? undefined : change,
      }}
    />
  );
}

const EVENT_ICON: Record<string, typeof Activity> = {
  reply: Send,
  progress: Activity,
  working: FileText,
  review: Eye,
  done: CircleCheck,
  join: UserPlus,
  tell: Send,
  handBack: CornerUpLeft,
  remember: BookmarkPlus,
  decided: Gavel,
};

// The left edge says how much it matters: done green, review yellow (the user's turn), the rest the brand's
// reply: a message that went out, green like a sent draft card (the user, 2026-12-02)
const EDGE: Record<string, string> = { done: "border-l-ok", review: "border-l-warn", reply: "border-l-ok" };
const ICON_TONE: Record<string, string> = { done: "text-ok", review: "text-warn", reply: "text-ok" };

/**
 * Every change a worker's tool made on the board, in its chat too: the user may be reading the chat, not the board, and
 * a folded "called task_update" row said nothing of what changed. Loud as it matters (eventCard's level): a result, a
 * teammate pulled in or a line for the feed is a card; bookkeeping (summary updated, a message to a teammate, a memory
 * kept) is one quiet line. A record, not something waiting: no pulse, no state to poll.
 */
function TaskEvent({ card }: CardProps) {
  const e = card as Event;
  const kind = e.kind ?? "progress";
  if (kind === "decided" && e.task) return <DecidedCard e={e} />;
  const Icon = EVENT_ICON[kind] ?? Activity;
  if (e.level === "line")
    return (
      <QuietLine icon={Icon}>
        {/* Memory cards made before 2026-12-22 say 记住了 in their heading, odd over a line that deleted one */}
        <span className="text-foreground/80">{kind === "remember" ? e.kicker?.replace(/^(记住了|Remembered)/, L("记忆", "Memory")) : e.kicker}</span>
        {e.title ? L("：{t}", ": {t}", { t: e.title }) : ""}
        {e.body ? L("（{b}）", " ({b})", { b: e.body }) : ""}
      </QuietLine>
    );
  return (
    <div className={`my-1.5 rounded-lg border border-l-2 bg-card px-3 py-2 ${EDGE[kind] ?? "border-l-brand"}`}>
      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <Icon className={`size-3.5 shrink-0 ${ICON_TONE[kind] ?? ""}`} />
        {/* Sent cards made before 2026-12-02 say 已发送给 in their heading, which the last row now says */}
        <span>{kind === "reply" ? e.kicker?.replace(/^已发送给 /, L("发给 ", "To ")) : e.kicker}</span>
      </div>
      {e.title &&
        (kind === "reply" ? (
          // A message the worker sent itself: drawn like a draft card the user sent (TaskOutgoing), its words in the
          // same frame and the time in the buttons' row, so the two read as one thing (2026-12-02)
          <>
            <div className="mt-1.5 rounded-md border bg-background px-2 py-1.5 text-[length:var(--gerdr-font,14px)] leading-relaxed text-muted-foreground">
              <Md chat>{replyMd(e.title, /slack/i.test(e.kicker ?? ""))}</Md>
            </div>
            <MsgFiles files={e.files} />
            {/* Why it went without the user's click (board.ts sentWhy), where a draft card says why it waited */}
            {e.body && <p className="mt-1.5 text-[12px] text-muted-foreground">{e.body}</p>}
            <div className="mt-1.5 flex items-center gap-2 border border-transparent py-1 text-[12px] text-muted-foreground">
              <span className="text-ok">{[L("已发送", "Sent"), e.at ? new Date(e.at).toTimeString().slice(0, 5) : ""].filter(Boolean).join(" · ")}</span>
            </div>
          </>
        ) : (
          <p className="mt-1 whitespace-pre-wrap text-[13px]">{e.title}</p>
        ))}
      {e.body && kind !== "reply" && <p className="mt-1 whitespace-pre-wrap text-[12px] text-muted-foreground">{e.body}</p>}
      {e.links && (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
          {e.links.map((l) => (
            <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">
              <Link2 className="size-3 shrink-0" />
              {l.label || l.url}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

registerCard("task-event", TaskEvent);
/** One thing that wakes it (local/_waits.ts wakeItem). */
type Wake = { kind: string; text: string; code?: string };
const WAKE_ICON: Record<string, typeof Hourglass> = { reply: MessageSquare, check: SquareTerminal, time: AlarmClock, teammate: Users, session: Bot };

type Wait = { state: "waiting" | "ended" | "gone"; body?: string; wakes?: Wake[]; how?: string; at?: number; woke?: { how: string; at: number }; check?: { at: number; code: number; out: string } };

/**
 * A worker ending its turn to wait on someone / something outside (wait_for, local/waits.ts). Without it the chat just
 * stopped after "I'll wait", and the user couldn't tell whether anything was still going on. While the wait is on: what
 * it waits for and what will wake it, with a pulse; once over, the same card green with how it ended. Asked again when the board's data changes.
 */
function TaskWait({ card }: CardProps) {
  // waits: the task's waits it stands for (local/_waits.ts); cards made before those had ids carry since (+ kind "mr")
  const c = card as { project?: string; task?: string; waits?: string[]; since?: number; title?: string; body?: string; wakes?: Wake[]; kind?: string; url?: string };
  // Keyed by its since: one wait_for's waits share it (local/_cardstate.ts); every card has it, old ones too
  const [st, get] = useCardStatus<Wait>(
    c.project,
    c.task && c.since ? `wait:${c.task}:${c.since}` : null,
    () => run<Wait>("waits.status", { id: c.task, waits: c.waits, since: c.since, kind: c.kind }, { project: c.project }),
    (v) => v.state !== "waiting",
    20000,
  );
  // Redrawn every 20s for "等了 n 分钟", even when the status didn't change
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 20000);
    return () => clearInterval(timer);
  }, []);
  const on = !st || st.state === "waiting";
  // ✕: the user closes the wait themselves (local/waits.ts stop), the worker told in its turn or with its next message
  const [stopping, setStopping] = useState(false);
  const [err, setErr] = useState("");
  const stop = async () => {
    setStopping(true);
    setErr("");
    try {
      await run("waits.stop", { id: c.task, waits: c.waits, since: c.since }, { project: c.project });
      await get();
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setStopping(false);
    }
  };
  // Cards and boards from before wakeItem only have the prose, its parts joined by "；": one row each
  const body = st?.body ?? c.body;
  const wakes: Wake[] = st?.wakes ?? (st?.body ? undefined : c.wakes) ?? (body ? body.split("；").map((text) => ({ kind: text.includes("回来看") ? "time" : "", text })) : []);
  const mins = c.since ? Math.max(0, Math.round((Date.now() - c.since) / 60000)) : 0;
  const waited = mins < 1 ? L("刚开始", "Just started") : mins < 60 ? L("等了 {m} 分钟", "Waited {m} min", { m: mins }) : L("等了 {h} 小时 {m} 分", "Waited {h} h {m} min", { h: Math.floor(mins / 60), m: mins % 60 });
  return (
    // Over: the same card, green, its last line saying how — not a one-line record, whose change of height moved the
    // chat being read (2026-11-19)
    <div className={`my-1.5 space-y-1 rounded-lg border border-l-2 bg-card px-3 py-2 ${on ? "border-l-brand" : "border-l-ok"}`}>
      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {on ? (
          <span className="relative flex size-2 shrink-0">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-brand" />
          </span>
        ) : (
          <Check className="size-3.5 shrink-0 text-ok" />
        )}
        <span>
          {on ? L("在等", "Waiting") : L("等完了", "Done waiting")} · {c.task}
        </span>
        <span className="ml-auto shrink-0">{on ? waited : st?.at ? new Date(st.at).toTimeString().slice(0, 5) : ""}</span>
        {on && st && c.task && (
          <button className="-my-1 -mr-1.5 shrink-0 rounded-md p-1 hover:bg-accent hover:text-foreground disabled:opacity-50" title={L("不等了：关掉这个等待，通知 worker，空闲时随下条消息送达", "Stop waiting: close this wait; the worker is told with its next message when idle")} disabled={stopping} onClick={stop}>
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {err && <p className="text-[12px] text-bad">{err}</p>}
      <p className={`text-[13px] font-medium ${on ? "" : "text-muted-foreground"}`}>
        {c.url ? (
          <a href={c.url} target="_blank" rel="noreferrer" className="hover:underline">
            {c.title}
          </a>
        ) : (
          c.title
        )}
      </p>
      {wakes.length > 0 && (
        <div className="space-y-0.5 text-[12px] text-muted-foreground">
          <p>{wakes.length > 1 ? L("哪个先到都会叫醒它：", "Whichever comes first wakes it:") : L("叫醒它：", "Wakes it:")}</p>
          <ul className="space-y-0.5">
            {wakes.map((w, i) => {
              const Icon = WAKE_ICON[w.kind] ?? Hourglass;
              return (
                <li key={i} className="flex items-start gap-1.5">
                  <Icon className="mt-0.5 size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {w.text}
                    {w.code && (
                      <code title={w.code} className="mt-0.5 block truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                        {w.code}
                      </code>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {st?.check && (
        <p className="line-clamp-2 font-mono text-[11px] text-muted-foreground">
          {L("{time} 查：{out}", "{time} check: {out}", { time: new Date(st.check.at).toTimeString().slice(0, 5), out: st.check.out || `exit ${st.check.code}` })}
        </p>
      )}
      {st?.woke && (
        <p className="text-[12px] text-muted-foreground">
          {L("上次叫醒：{how} · {time}", "Last woken: {how} · {time}", { how: txt(st.woke.how), time: new Date(st.woke.at).toTimeString().slice(0, 5) })}
        </p>
      )}
      {/* While on, no hint line: the same sentence on every card told the user nothing (2026-12-04) */}
      {!on && (
        // `how` can be a whole MR condition (onState's title): one line, cut
        <p className="truncate text-[11px] text-ok" title={txt(st?.how)}>
          {txt(st?.how) || L("不等了", "Stopped waiting")}
        </p>
      )}
    </div>
  );
}

registerCard("task-wait", TaskWait);

/**
 * A reply's words as Markdown, for reading them in the card. A reply is written line by line for a chat, where every
 * line break shows; Markdown would join them into one paragraph, so each kept line ends in a hard break. Slack text
 * is Slack's own mrkdwn: *bold* (Markdown's italic), ~strike~ and • bullets, turned into their Markdown forms.
 * Only for showing: what is sent stays as written.
 */
function replyMd(text: string, slack: boolean): string {
  let fence = false;
  // Code lines (the fences too) are left alone: no hard breaks, no mrkdwn
  const code: boolean[] = [];
  const lines = text.split("\n").map((l, i) => {
    const edge = /^\s*```/.test(l);
    code[i] = fence || edge;
    if (edge) fence = !fence;
    if (code[i] || !slack) return l;
    return l
      .replace(/^(\s*)[•◦▪]\s*/, (_, ind: string) => `${"  ".repeat(Math.ceil(ind.length / 2))}- `)
      .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?![*\w])/g, "$1**$2**")
      .replace(/(^|[^~\w])~(?!\s)([^~\n]+?)~(?![~\w])/g, "$1~~$2~~");
  });
  return lines.map((l, i) => (code[i] || !l.trim() || !lines[i + 1]?.trim() || code[i + 1] ? l : `${l}  `)).join("\n");
}

/** The files a message goes with: images, videos and PDFs shown as the chat shows them, any other a path to open. */
function MsgFiles({ files }: { files?: string[] }) {
  if (!files?.length) return null;
  const media = files.filter((f) => /\.(png|jpe?g|gif|webp|svg|avif|bmp|mp4|webm|mov|mp3|wav|m4a|pdf)$/i.test(f));
  const rest = files.filter((f) => !media.includes(f));
  const name = (f: string) => f.split(/[\\/]/).pop()!.replace(/[[\]\\]/g, "\\$&");
  return (
    <div className="mt-1.5">
      <Md>{[media.map((f) => `![${name(f)}](<${f}>)`).join("\n"), rest.map((f) => `- [${name(f)}](<${f}>)`).join("\n")].filter(Boolean).join("\n\n")}</Md>
    </div>
  );
}

type Out = {
  state: "pending" | "sent" | "skipped" | "withdrawn" | "missing";
  text?: string;
  files?: string[];
  where?: string;
  doneAt?: number;
  edited?: boolean;
  reason?: string;
  footer?: string;
  /** Why it waited for the user's click instead of going at once */
  why?: string;
  /** Where it is in the chat (the add-on's receipt): opened from the row */
  link?: string;
  /** Sent, but the add-on hadn't said it went out when the wait ended: still asked about */
  unconfirmed?: boolean;
  /** Why the last try didn't go out (still pending) */
  failed?: string;
};

/**
 * Words a worker wrote to the people in a chat its task follows, held for the user (local/outbox.ts, 设置 → 回话
 * "review"): 发送 / 不发, the words editable first. Nothing waits on it and the worker isn't told which; once chosen,
 * the same card, read-only, coloured by how it ended. Asked again every 30s while on screen, since the board's card
 * can answer it too.
 */
export function TaskOutgoing({ card, corner }: CardProps & { /** Buttons of the list it is shown in (↗), at its heading's end */ corner?: ReactNode }) {
  const c = card as { ref?: string; project?: string; task?: string; where?: string; text?: string; files?: string[]; why?: string };
  const [st, get] = useCardStatus<Out>(
    c.project,
    c.ref ? `out:${c.ref}` : null,
    () => run<Out>("outbox.status", { ref: c.ref }, { project: c.project }),
    // Sent but not confirmed yet is asked about still: outbox.status looks again, and it may come back to send again
    (v) => v.state !== "pending" && !v.unconfirmed,
    30000,
  );
  // While it waits the words are an input box right away (no 编辑 to press first: the user asked for it, 2026-11-26),
  // filled with what the worker wrote, to change before sending. Once it ended they're drawn as Markdown (Slack's
  // *bold* and • lists read as they did in Slack)
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const text = st?.text ?? c.text ?? "";
  const where = st?.where ?? c.where ?? "";
  const why = st?.why ?? c.why;
  const value = draft ?? text;
  const edited = draft != null && draft !== text;
  // Grows with the text, so a long reply is read whole without scrolling inside the box
  // The box's last height, which the frame showing the words after it ended takes, so the card stays as tall once sent
  // (the user's rule, 2026-12-02: a card is the same height before and after the click). Measured 141.5px before and
  // 137.6px after: the box, inline, left a line's descent under it (hence `block`), and the frame's Markdown ran 1.6px
  // taller than the box's plain text (hence its height, not a minimum; longer words scroll inside)
  const boxH = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
    boxH.current = el.offsetHeight;
  }, [value, st?.state]);
  const act = async (fn: "send" | "skip") => {
    setBusy(fn);
    setErr("");
    try {
      await run(`outbox.${fn}`, fn === "send" ? { ref: c.ref, text: value } : { ref: c.ref }, { project: c.project });
      // The edit stays: until get() answers, st still holds the worker's words and state "pending", so clearing the
      // draft here flashed the original text back into the box for a moment after 发送 (2026-12-10). Once sent, the
      // draft is the very text that went out.
      await get();
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setBusy("");
    }
  };
  // Sent, let go or gone: the same card, its colour and last row changed. It used to collapse into one line, and the
  // chat moved under the reader every time it did (2026-11-19)
  const over = !!st && st.state !== "pending";
  const sent = st?.state === "sent";
  const edge = !over ? "border-l-warn" : sent ? "border-l-ok" : "border-l-muted-foreground/40";
  const head = !over
    ? L("待发送", "To send")
    : st!.state === "missing"
      ? L("这条待发送的消息不在了", "This message to send is gone")
      : sent
        ? L("已发送给", "Sent to")
        : st!.state === "withdrawn"
          ? String(c.ref).startsWith("sec~")
            ? L("秘书撤回了", "The secretary withdrew it")
            : L("worker 撤回了", "The worker withdrew it")
          : L("没发", "Not sent");
  return (
    <div className={`my-1.5 space-y-1.5 rounded-lg border border-l-2 bg-card px-3 py-2 ${edge}`}>
      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        {!over ? <MessageSquare className="size-3.5 shrink-0 text-warn" /> : sent ? <Send className="size-3.5 shrink-0 text-ok" /> : <Undo2 className="size-3.5 shrink-0" />}
        {/* Once it ended, only whom it was for: how it ended is the last row's (sent and when, not sent, why) */}
        <span className="min-w-0 flex-1 truncate">{!over ? `${head} · ${L("回给 {where}", "reply to {where}", { where })}${c.task ? ` · ${c.task}` : ""}` : st!.state === "missing" ? head : L("发给 {where}", "To {where}", { where })}</span>
        {corner && <span className="-my-1 -mr-1 flex shrink-0 items-center">{corner}</span>}
      </div>
      {!over ? (
        <textarea
          ref={box}
          rows={2}
          className="block w-full resize-none overflow-hidden rounded-md border bg-background px-2 py-1.5 text-[length:var(--gerdr-font,14px)] leading-relaxed outline-none focus:ring-1 focus:ring-brand"
          value={value}
          disabled={!!busy}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // ⌘/Ctrl+Enter sends, like the chat's own box with a modifier; a plain Enter is a new line
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && value.trim() && !busy) {
              e.preventDefault();
              void act("send");
            }
          }}
        />
      ) : (
        // The same frame as the box, so the text doesn't move when the card ends
        <div
          className={`rounded-md border bg-background px-2 py-1.5 text-[length:var(--gerdr-font,14px)] leading-relaxed ${over ? "text-muted-foreground" : ""} ${over && !sent ? "line-through" : ""}`}
          style={boxH.current ? { height: boxH.current, overflowY: "auto" } : undefined}
        >
          <Md chat>{replyMd(value, /slack/i.test(where))}</Md>
        </div>
      )}
      <MsgFiles files={st?.files ?? c.files} />
      {/* Kept once it ended too: the card stays as tall as before the click */}
      {why && <p className="text-[12px] text-muted-foreground">{why}</p>}
      {over ? (
        // The buttons' row, at their height (py-1 and a border, as the buttons have): where it ended instead
        <div className="flex items-center gap-2 border border-transparent py-1 text-[12px] text-muted-foreground">
          {/* How it ended and when, on the left (the user, 2026-12-02); who it went to is in the heading, as on a message
              the worker sent itself (TaskEvent "reply", which ends with the same row) */}
          <span className={sent ? (st!.unconfirmed ? "text-warn" : "text-ok") : ""}>
            {[
              st!.state === "missing"
                ? L("找不到了", "Not found")
                : sent
                  ? st!.unconfirmed
                    ? L("已交出，还没确认发到对方那里", "Handed over, not confirmed there yet")
                    : st!.edited
                      ? L("改过后发了", "Sent after editing")
                      : L("已发送", "Sent")
                  : st!.state === "withdrawn"
                    ? L("过时了，没发：{reason}", "Out of date, not sent: {reason}", { reason: st!.reason ?? "" })
                    : L("没发", "Not sent"),
              st!.doneAt ? new Date(st!.doneAt).toTimeString().slice(0, 5) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {sent && st!.link && (
            <a className="inline-flex items-center gap-1 hover:text-foreground" href={st!.link} target="_blank" rel="noreferrer">
              <Link2 className="size-3" />
              {L("打开", "Open")}
            </a>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <button className="inline-flex items-center gap-1 rounded-md border border-transparent bg-brand px-2.5 py-1 font-medium text-background disabled:opacity-50" disabled={!!busy || !value.trim()} onClick={() => act("send")}>
            {/* Waits until the add-on says it's in the chat (outbox.send): a slow network shows here, not as "sent" */}
            {busy === "send" ? <LoaderCircle className="size-3 animate-spin" /> : <Send className="size-3" />}
            {busy === "send" ? L("发送中…", "Sending…") : st?.failed ? L("重新发送", "Send again") : edited ? L("发送改好的", "Send edited") : L("发送", "Send")}
          </button>
          <button className="rounded-md border px-2.5 py-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50" disabled={!!busy} onClick={() => act("skip")}>
            {L("不发", "Don't send")}
          </button>
          {edited && (
            <button className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-accent hover:text-foreground" disabled={!!busy} onClick={() => setDraft(null)}>
              <Undo2 className="size-3" />
              {L("恢复原文", "Restore original")}
            </button>
          )}
          <span className="ml-auto min-w-0 truncate text-muted-foreground/70">
            {/* What goes out under the words (设置 → 消息脚注), since the box only has the words */}
            {st?.footer && `${L("末尾带「{f}」", "Ends with “{f}”", { f: st.footer })} · `}
            {L("⌘↵ 发送", "⌘↵ to send")}
          </span>
          {(err || st?.failed) && <span className="w-full text-bad">{err || L("上次没发出去：{why}", "The last try didn't go out: {why}", { why: st!.failed! })}</span>}
        </div>
      )}
    </div>
  );
}

registerCard("task-outgoing", TaskOutgoing);
