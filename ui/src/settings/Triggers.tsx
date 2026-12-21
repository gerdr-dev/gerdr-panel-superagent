import { ChevronDown, ChevronRight, Hourglass, Loader2, Package, Puzzle, X, Zap } from "lucide-react";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { Button } from "../components/Button";
import { openSettings, project, run } from "../lib/gerdr";
import { ago } from "../lib/tasks";
import { usePoll } from "../lib/visible";
import { isZh, L } from "../lib/i18n";

// 触发器: which events come in to the Superagent, and who may ask through each (the gate). The choices are whatever Gerdr can deliver now (ctx.events.catalog: what the
// installed add-ons emit, what came lately) — nothing here names Slack or Feishu, so someone without them sees
// neither. Turning one on writes a Gerdr trigger file (triggers/inbox-*.json, local/inbox.ts); its runs come from
// /api/work/triggers.

type Source = { on: string; title?: string; description?: string; addon?: string; canReply?: boolean; seen?: number; scopes?: { key: string; title?: string }[]; enabled: boolean; key?: string; allow?: string[]; deny?: string[]; by?: string };
/** One of the panel's own triggers (triggers/*.json): always on. */
/**
 * English names for the panel's own triggers (triggers/*.json names are Chinese), while the name is the shipped one.
 * A new file in triggers/ needs its line here too, or English users see its Chinese name (mine.json was missed once).
 */
const NAME_EN: Record<string, string> = {
  chats: "When the secretary's chats change, the sidebar's live voice calls carry on the latest one",
  mine: "What you say yourself in a conversation: told to the task that follows it (no new task)",
  sessions: "When a worker stops, asks or fails, the board follows at once and what needs you goes to the inbox",
};
const nameOf = (b: { id: string; name?: string; on: string }) => (!isZh && NAME_EN[b.id] && /[\u4e00-\u9fff]/.test(b.name ?? "") ? NAME_EN[b.id] : b.name || b.on);

type Builtin = { id: string; on: string; name?: string; key?: string; fn?: string; off?: boolean; fixed?: boolean };
/** A trigger wait_for wrote for a conversation a worker waits on (user/triggers/follow-*.json, waits.followed). */
type Followed = { id: string; on: string; key?: string; fn: string; name?: string; where?: string; tasks: { id: string; title: string }[] };

/**
 * Where a trigger's events go, in words: every row says it, as "收进来" alone read as "to the secretary" for all of
 * them (2026-11-24, the user asked what the session-status one was for: it only runs code, no AI). An fn not named
 * here shows as itself.
 */
const DEST = (): Record<string, string> => ({
  "inbox.onEvent": L(
    "秘书判断是不是活、派给谁；已有任务在跟的对话里的后续，按「设置 → 任务对话里的后续」直接给那个 worker 或先给秘书",
    "The secretary decides whether it's work and who takes it; follow-ups in a conversation a task follows go to that worker or to the secretary first, per Settings → Follow-ups in a task's conversation",
  ),
  "waits.onFollowed": L("直接给在等这段对话的 worker，不经过秘书", "Straight to the worker waiting on this conversation, not through the secretary"),
  "waits.onState": L("MR 的状态满足 worker 写的条件时，直接叫醒在等它的 worker，不经过秘书", "Wakes the waiting worker directly when the MR meets the condition it set, not through the secretary"),
  "tasks.sync": L("不经过 AI：面板代码更新任务列表，把等你的事放进收件箱", "No AI: the panel's code updates the task list and puts what needs you in the inbox"),
});

function Dest({ fn }: { fn?: string }) {
  if (!fn) return null;
  return (
    <p className="mt-1 text-[12px] text-muted-foreground">
      → {DEST()[fn] ?? L("调用面板函数", "Calls a panel function")} <span className="font-mono opacity-70">{fn}</span>
    </p>
  );
}

type TriggerInfo = { id: string; on: string; runs: number; last?: { startedAt: string; ok: boolean; error?: string } };

// The add-on store callout, closed on this device
const STORE_TIP = "superagent.triggers.storeTipClosed";

export default function TriggersPage() {
  const [list, setList] = useState<Source[] | null>(null);
  const [own, setOwn] = useState<Builtin[]>([]);
  const [follow, setFollow] = useState<Followed[]>([]);
  const [runs, setRuns] = useState<Record<string, TriggerInfo>>({});
  const [err, setErr] = useState("");
  const [storeTipClosed, setStoreTipClosed] = useState(() => localStorage.getItem(STORE_TIP) === "1");
  const load = () => {
    run<Builtin[]>("inbox.builtin").then(setOwn, () => {});
    run<Followed[]>("waits.followed").then(setFollow, () => {});
    run<Source[]>("inbox.sources").then(
      (l) => (setList(l), setErr("")),
      (e) => setErr(String(e.message || e)),
    );
    fetch(`/api/work/triggers?project=${encodeURIComponent(project)}`, { credentials: "same-origin", headers: { "X-Gerdr": "1" } })
      .then((r) => (r.ok ? r.json() : { list: [] }))
      .then((d: { list: TriggerInfo[] }) => setRuns(Object.fromEntries((d.list ?? []).map((t) => [t.on, t]))), () => {});
  };
  usePoll(load, 15_000);

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 max-md:p-3">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">{L("触发器", "Triggers")}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {L(
            "这个面板收哪些事。每条下面的「→」写着交给谁：秘书、在等的 worker，或只由面板代码处理；每条消息最后去了哪，看「去向」。",
            "What this panel takes in. The “→” under each says who gets it: the secretary, the waiting worker, or only the panel's code; where each message ended up is under Log.",
          )}
        </p>
      </header>
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {/* Sources come from add-ons, and a new user has none: say so up front, with the way to the store. Closed, it
          stays closed on this device (someone who has their add-ons doesn't need it every time) */}
      {!storeTipClosed && (
        <div className="flex items-center gap-3 rounded-lg border border-brand/20 bg-brand/5 px-3.5 py-3">
          <Puzzle className="size-5 shrink-0 text-brand" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium">{L("从扩展商店添加消息来源", "Add message sources from the add-on store")}</p>
            <p className="text-[12px] text-muted-foreground">
              {L("Slack、飞书 / Lark、GitLab MR、Meegle、邮件……装好后出现在下面，勾上就收进来", "Slack, Lark, GitLab MRs, Meegle, email…: once installed they show up below, check one to take it in")}
            </p>
          </div>
          <button type="button" className="shrink-0 text-[13px] font-medium text-brand hover:underline" onClick={() => openSettings("store")}>
            {L("打开商店 →", "Open store →")}
          </button>
          <button
            type="button"
            aria-label={L("关闭", "Close")}
            title={L("关闭", "Close")}
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => (localStorage.setItem(STORE_TIP, "1"), setStoreTipClosed(true))}
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
      {own.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-[15px] font-semibold"><Package className="mr-1.5 inline size-4 text-brand" />{L("面板自带", "Built in")}</h2>
          <div className="divide-y">
            {own.map((b) => (
              <OwnRow key={b.id} b={b} info={runs[b.on]} onSaved={load} />
            ))}
          </div>
        </section>
      )}
      {follow.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-[15px] font-semibold">
            <Hourglass className="mr-1.5 inline size-4 text-brand" />
            {L("任务在等的对话：worker 用 wait_for 等的时候自动加上，不等了自动收掉", "Conversations tasks wait on: added when a worker waits with wait_for, removed when it stops waiting")}
          </h2>
          <div className="divide-y">
            {follow.map((f) => (
              <article key={f.id} className="py-3">
                <h3 className="flex items-center gap-2 text-[14px] font-medium">
                  <Zap className="size-3.5 text-brand" />
                  {f.where || f.name || f.on}
                </h3>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  <span className="font-mono">{f.on}</span>
                  {f.key && <> · {L("只要", "only")} <span className="font-mono">{f.key}</span></>}
                </p>
                {/* Who gets it, by name: "the worker waiting on it" said nothing about which (2026-11-24) */}
                <p className="mt-1 text-[12px] text-muted-foreground">
                  →{" "}
                  {f.tasks.length > 0
                    ? L("发给 {tasks}，不经过秘书", "to {tasks}, not through the secretary", { tasks: f.tasks.map((t) => L("{id}「{title}」", "{id} “{title}”", { id: t.id, title: t.title })).join(L("、", ", ")) })
                    : L("已经没有任务在等，稍后收掉", "No task waits on it any more; removed soon")}{" "}
                  <span className="font-mono opacity-70">{f.fn}</span>
                </p>
              </article>
            ))}
          </div>
        </section>
      )}
      {list && list.length > 0 && <h2 className="text-[15px] font-semibold"><Zap className="mr-1.5 inline size-4 text-brand" />{L("你选的：勾上就收进来", "Your picks: check to take in")}</h2>}
      {!list && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">{L("正在加载…", "Loading…")}</p>}
      {list?.length === 0 && (
        <p className="p-6 text-center text-[13px] text-muted-foreground">
          {L("现在还没有可选的事件。装一个会发事件的插件（比如 Slack、飞书），或者让秘书写一个定时任务去轮询你关心的东西。", "No events to pick yet. Install an add-on that sends events (Slack, Feishu…), or ask the secretary to write a schedule that polls what you care about.")}
        </p>
      )}
      <div className="divide-y">
        {list?.map((s) => (
          <Row key={s.on} s={s} info={runs[s.on]} onSaved={load} />
        ))}
      </div>
    </div>
  );
}

/** One of the panel's own triggers (triggers/*.json): on unless this person switched it off. */
function OwnRow({ b, info, onSaved }: { b: Builtin; info?: TriggerInfo; onSaved: () => void }) {
  const last = info?.last;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toggle = async (on: boolean) => {
    setBusy(true);
    setErr("");
    try {
      await run("inbox.setBuiltin", { id: b.id, on });
      onSaved();
    } catch (e: any) {
      setErr(String(e.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={clsx("space-y-2 py-3", b.off && "opacity-70")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[14px] font-medium">
            <Zap className={clsx("size-3.5", b.off ? "text-muted-foreground" : "text-brand")} />
            {nameOf(b)}
          </h3>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            <span className="font-mono">{b.on}</span>
            {b.key && <> · {L("只要", "only")} <span className="font-mono">{b.key}</span></>}
            {info && (
              <span className={clsx(last && !last.ok && "text-bad")}>
                {" "}· {L("收过 {n} 条", "{n} taken in", { n: info.runs })}{last ? ` · ${L("上次", "last")} ${ago(Date.parse(last.startedAt))}${last.ok ? "" : L("失败：{e}", " failed: {e}", { e: last.error ?? "" })}` : ""}
              </span>
            )}
          </p>
          <Dest fn={b.fn} />
        </div>
        {b.fixed ? (
          // The board's own machinery (local/inbox.ts switchable): always on, nothing to choose
          <span className="shrink-0 text-[12px] text-muted-foreground">{L("一直开着", "Always on")}</span>
        ) : (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[13px]">
            {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
            <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={!b.off} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
            {L("收进来", "Take in")}
          </label>
        )}
      </div>
      {err && <p className="text-[12px] text-bad">{err}</p>}
    </article>
  );
}

/**
 * One source's filters, as a labelled form rather than a row of inputs with their help as labels (2026-12-04: "乱糟糟的，
 * 不好用", and the person couldn't tell how to take only one mailbox). A source that reports scopes (the email add-on:
 * its mailboxes) gets them as choices, saved on click; the raw key pattern is under 高级 for the rest.
 */
function Row({ s, info, onSaved }: { s: Source; info?: TriggerInfo; onSaved: () => void }) {
  const keyNow = s.key ?? "";
  const allowNow = (s.allow ?? []).join(", ");
  const denyNow = (s.deny ?? []).join(", ");
  const [key, setKey] = useState(keyNow);
  const [allow, setAllow] = useState(allowNow);
  const [deny, setDeny] = useState(denyNow);
  const [adv, setAdv] = useState(!!keyNow && !s.scopes?.some((x) => x.key === keyNow));
  // A scope just clicked, until the reload brings it back as saved: shown as chosen at once, and not an unsaved
  // edit (without it the 保存 / 还原 row flashed in and out on every click, 2026-12-04)
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (picked !== null && picked === keyNow) setPicked(null);
  }, [keyNow, picked]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (enabled: boolean, v: { key: string; allow: string; deny: string } = { key, allow, deny }) => {
    setBusy(true);
    setErr("");
    try {
      await run("inbox.setSource", { on: s.on, enabled, title: s.title, ...v });
      onSaved();
      return true;
    } catch (e: any) {
      setErr(String(e.message || e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  // A scope picked saves at once, with the other filters as saved (not what is half typed in them)
  const pick = (k: string) => {
    setKey(k);
    setPicked(k);
    save(true, { key: k, allow: allowNow, deny: denyNow }).then((ok) => {
      if (!ok) (setPicked(null), setKey(keyNow));
    });
  };
  const shownKey = picked ?? keyNow;
  const dirty = key !== shownKey || allow !== allowNow || deny !== denyNow;
  const last = info?.last;
  const input = "h-8 w-full rounded-md border bg-background px-2 font-mono text-[12px]";
  return (
    <article className="space-y-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[14px] font-medium">
            <Zap className={clsx("size-3.5", s.enabled ? "text-brand" : "text-muted-foreground")} />
            {s.title || s.on}
            {s.canReply && <span className="rounded-sm bg-muted px-1.5 text-[11px] font-normal text-muted-foreground">{L("能回复", "Can reply")}</span>}
          </h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            <span className="font-mono">{s.on}</span>
            {s.addon && <> · {L("插件", "add-on")} {s.addon}</>}
            {s.seen ? <> · {L("最近一条", "latest")} {ago(s.seen)}</> : null}
            {s.enabled && info && (
              <span className={clsx(last && !last.ok && "text-bad")}>
                {" "}· {L("收过 {n} 条", "{n} taken in", { n: info.runs })}{last ? ` · ${L("上次", "last")} ${ago(Date.parse(last.startedAt))}${last.ok ? "" : L("失败：{e}", " failed: {e}", { e: last.error ?? "" })}` : ""}
              </span>
            )}
          </p>
          {s.description && <p className="mt-1 text-[12px] text-muted-foreground">{s.description}</p>}
          {/* Every source picked here goes through inbox.onEvent (local/inbox.ts setSource) */}
          <Dest fn="inbox.onEvent" />
        </div>
        {s.by ? (
          // Taken by one of the panel's own triggers already: a second one would take each event twice
          // Capped and wrapped: a long trigger name took the row's width and squeezed the description into a column
          <span className="w-56 shrink-0 text-right text-[12px] text-muted-foreground max-md:w-32">{L("已由「{by}」收着", "Taken in by “{by}”", { by: s.by })}</span>
        ) : (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[13px]">
            {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
            <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={s.enabled} disabled={busy} onChange={(e) => save(e.target.checked)} />
            {L("收进来", "Take in")}
          </label>
        )}
      </div>
      {s.enabled && (
        <div className="grid grid-cols-[7rem_1fr] items-start gap-x-3 gap-y-3 text-[12px] max-md:grid-cols-1 max-md:gap-y-1.5">
          {!!s.scopes?.length && (
            <>
              <span className="pt-1.5 font-medium">{L("只收哪个", "Only")}</span>
              <div className="flex flex-wrap gap-1.5">
                {[{ key: "", title: L("全部", "All") }, ...s.scopes].map((sc) => (
                  <button
                    key={sc.key}
                    type="button"
                    onClick={() => shownKey !== sc.key && pick(sc.key)}
                    className={clsx(
                      "h-7 rounded-md border px-2.5 text-[12px]",
                      shownKey === sc.key ? "border-brand bg-brand/10 text-brand" : "bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {sc.title || sc.key}
                  </button>
                ))}
              </div>
            </>
          )}
          <span className="pt-1.5 font-medium">{L("只收这些人", "Only from")}</span>
          <div>
            <input className={input} value={allow} placeholder={L("空着 = 都收", "Empty = everyone")} onChange={(e) => setAllow(e.target.value)} />
            <p className="mt-1 text-muted-foreground">{L("发送人的 ID、名字或邮箱，逗号分隔", "Senders' IDs, names or emails, comma-separated")}</p>
          </div>
          <span className="pt-1.5 font-medium">{L("不收这些人", "Not from")}</span>
          <div>
            <input className={input} value={deny} placeholder={L("空着 = 不排除", "Empty = no one excluded")} onChange={(e) => setDeny(e.target.value)} />
            <p className="mt-1 text-muted-foreground">{L("在「只收」之后再排除，比如群发机器人", "Excluded after “Only from”, e.g. broadcast bots")}</p>
          </div>
          <button type="button" className="col-span-full flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => setAdv(!adv)}>
            {adv ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {L("高级：按 key 过滤", "Advanced: filter by key")}
            {!adv && keyNow ? L("（现在：{k}）", " (now: {k})", { k: keyNow }) : ""}
          </button>
          {adv && (
            <>
              <span className="pt-1.5 font-medium">key</span>
              <div>
                <input className={input} value={key} placeholder={L("空着 = 全部", "Empty = all")} onChange={(e) => setKey(e.target.value)} />
                <p className="mt-1 text-muted-foreground">{L("事件说的是哪个东西（一个频道、一段对话、一个邮箱…），可用 *", "What the event is about (a channel, a conversation, a mailbox…); * works")}</p>
              </div>
            </>
          )}
          {dirty && (
            <div className="col-span-full flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => (setKey(keyNow), setAllow(allowNow), setDeny(denyNow))}>
                {L("还原", "Revert")}
              </Button>
              <Button disabled={busy} onClick={() => save(true)}>
                {L("保存", "Save")}
              </Button>
            </div>
          )}
        </div>
      )}
      {err && <p className="text-[12px] text-bad">{err}</p>}
    </article>
  );
}
