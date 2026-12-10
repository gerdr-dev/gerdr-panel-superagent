import { Clock, Loader2, Play, RotateCw } from "lucide-react";
import clsx from "clsx";
import { useState } from "react";
import { Button } from "../components/Button";
import { project, run } from "../lib/gerdr";
import { ago } from "../lib/tasks";
import { isSubmitEnter } from "../lib/utils";
import { usePoll } from "../lib/visible";
import { isZh, L } from "../lib/i18n";

// 定时任务: schedules/<id>.json, what this panel does by itself on time (Gerdr runs them with the App closed too).
// The list and its runs come from Gerdr's /api/work/schedules; changing when one runs rewrites its file
// (local/schedules.ts). Run now / pause / resume are Gerdr's, and this machine's only. Whether one is on is a switch
// with its state in words beside it: a "暂停" button alone left people unsure whether a schedule was running at all.
// A schedule can ship off ("paused": true in its file, the daily briefing): the switch turns it on.

type Run = { startedAt: string; ms: number; ok: boolean; error?: string; result?: string; runId?: string };
/**
 * English names for the panel's own schedules (schedules/*.json names are Chinese, and Gerdr reads that file): shown
 * on an English page while the name is still the shipped one (a name with no Chinese is someone's own, kept).
 */
const NAME_EN: Record<string, string> = {
  briefing: "Briefing: the secretary sums up what happened for you",
  chats: "Which chat the sidebar's calls go to: a new one after 6 hours without talk",
  compact: "Compact the secretary's conversation: after an idle hour with a long context, earlier chat becomes a summary",
  inbox: "Fallback: keep the board in step with workers (normally triggers/sessions.json syncs as their status changes)",
  letgo: "Let it go: note which policy is in effect; when it changes, hand what was done without asking you to the secretary for a briefing",
  stuck: "Check for stuck tasks: the secretary reports any",
  tidy: "Tidy mid-term memory: entries whose task ended or that expired go to the secretary to delete or update (it isn't called when there are none)",
  waits: "Wake workers whose wait is up; drop conversations no one waits on",
  "worker-compact": "Compact workers' conversations: ones past the share set in Settings and idle for a while get their earlier part summarized",
};
const nameOf = (s: { id: string; name?: string }) => (!isZh && NAME_EN[s.id] && /[\u4e00-\u9fff]/.test(s.name ?? "") ? NAME_EN[s.id] : s.name || s.id);

type Item = { id: string; fn?: string; prompt?: string; name?: string; every?: string; at?: string; paused?: boolean; running?: boolean; last?: Run; fails?: number; next?: string };

async function api<T>(method: string, path: string): Promise<T> {
  const res = await fetch(path, { method, credentials: "same-origin", headers: { "X-Gerdr": "1", "Content-Type": "application/json" }, body: method === "POST" ? "{}" : undefined });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data;
}

export default function SchedulesPage() {
  const [list, setList] = useState<Item[] | null>(null);
  const [err, setErr] = useState("");
  const load = () =>
    api<{ list: Item[] }>("GET", `/api/work/schedules?project=${encodeURIComponent(project)}`).then(
      (r) => (setList(r.list), setErr("")),
      (e) => setErr(String(e.message || e)),
    );
  usePoll(load, 10_000);
  const op = async (id: string, what: "run" | "pause" | "resume") => {
    try {
      await api("POST", `/api/work/schedules/${encodeURIComponent(id)}/${what}?project=${encodeURIComponent(project)}`);
    } catch (e: any) {
      setErr(String(e.message || e));
    }
    setTimeout(load, 400);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 max-md:p-3">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">{L("定时任务", "Schedules")}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {L("这个面板到点自己做的事（", "What this panel does on its own at set times (")}
          <span className="font-mono">schedules/</span>
          {L("）。Gerdr 后台开着就会跑，App 关着也一样；错过的只补跑一次。", "). They run while Gerdr's background service is on, even with the App closed; a missed run is made up once.")}
        </p>
      </header>
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {!list && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">{L("正在加载…", "Loading…")}</p>}
      {list?.length === 0 && <p className="p-6 text-center text-[13px] text-muted-foreground">{L("还没有定时任务。让秘书加一个，比如「每 5 分钟盯一下我的 MR」。", "No schedules yet. Ask the secretary to add one, e.g. “check my MRs every 5 minutes”.")}</p>}
      <div className="divide-y">
        {list?.map((s) => (
          <Row key={s.id} s={s} onOp={(w) => op(s.id, w)} onSaved={load} />
        ))}
      </div>
    </div>
  );
}

function Row({ s, onOp, onSaved }: { s: Item; onOp: (w: "run" | "pause" | "resume") => void; onSaved: () => void }) {
  const [mode, setMode] = useState<"every" | "at">(s.at ? "at" : "every");
  const [val, setVal] = useState(s.at ?? s.every ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const cur = s.at ?? s.every ?? "";
  const changed = val.trim() !== cur || (mode === "at") !== !!s.at;
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await run("schedules.setTiming", mode === "at" ? { id: s.id, at: val } : { id: s.id, every: val });
      onSaved();
    } catch (e: any) {
      setErr(String(e.message || e));
    } finally {
      setBusy(false);
    }
  };
  const last = s.last;
  return (
    <article className={clsx("space-y-3 py-4", s.paused && "opacity-70")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Toggle on={!s.paused} onChange={(on) => onOp(on ? "resume" : "pause")} />
          <div className="min-w-0">
            <h2 className={clsx("text-[14px] leading-5 font-medium", s.paused && "text-muted-foreground")}>{nameOf(s)}</h2>
            <p className="mt-1 flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
              <State s={s} />
              <span className="truncate font-mono">{s.fn ? L("跑 {fn}", "Runs {fn}", { fn: s.fn }) : L("交给面板 agent：{p}", "To the panel agent: {p}", { p: s.prompt ?? "" })}</span>
            </p>
          </div>
        </div>
        <Button variant="outline" className="shrink-0 max-md:size-8 max-md:px-0" title={L("立即运行", "Run now")} aria-label={L("立即运行", "Run now")} disabled={s.running} onClick={() => onOp("run")}>
          <Play className="size-3.5" />
          <span className="max-md:hidden">{L("立即运行", "Run now")}</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Clock className="size-3.5 text-muted-foreground" />
        <select className="h-8 rounded-md border bg-background px-2 text-[13px]" value={mode} onChange={(e) => (setMode(e.target.value as any), setVal(e.target.value === "at" ? (s.at ?? "09:00") : (s.every ?? "5m")))}>
          <option value="every">{L("每隔", "Every")}</option>
          <option value="at">{L("每天", "Daily at")}</option>
        </select>
        <input className="h-8 w-36 rounded-md border bg-background px-2 font-mono text-[13px] max-md:w-0 max-md:min-w-0 max-md:flex-1" value={val} placeholder={mode === "at" ? "09:00,16:00" : L("30s、5m、1h", "30s, 5m, 1h")} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => isSubmitEnter(e) && changed && save()} />
        {mode === "every" && (
          // One group, so on a phone the presets go to the next line together instead of breaking in two.
          <div className="flex gap-1 max-md:basis-full max-md:pl-5.5">
            {["30s", "1m", "5m", "15m", "1h", "1d"].map((d) => (
              <button key={d} onClick={() => setVal(d)} className={clsx("rounded-sm px-1.5 py-0.5 text-[12px] max-md:px-2.5", d === val ? "bg-brand/15 text-brand" : "text-muted-foreground hover:bg-accent")}>
                {d}
              </button>
            ))}
          </div>
        )}
        {changed && (
          <Button disabled={busy} onClick={save}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : L("保存", "Save")}
          </Button>
        )}
      </div>
      {err && <p className="text-[12px] text-bad">{err}</p>}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-muted-foreground">{L("上次", "Last")}</dt>
        <dd>
          {last ? (
            <span className={clsx(last.ok ? "text-ok" : "text-bad")}>
              {ago(Date.parse(last.startedAt))} · {last.ok ? L("成功", "OK") : L("失败", "Failed")} · {(last.ms / 1000).toFixed(1)}s{s.fails ? L(" · 连续失败 {n} 次", " · failed {n} times in a row", { n: s.fails }) : ""}
            </span>
          ) : (
            <span className="text-muted-foreground">{L("还没跑过", "Hasn't run yet")}</span>
          )}
        </dd>
        {last?.error && (
          <>
            <dt className="text-muted-foreground">{L("出错", "Error")}</dt>
            <dd className="text-bad break-all">{last.error}</dd>
          </>
        )}
        {last?.result && (
          <>
            <dt className="text-muted-foreground">{L("结果", "Result")}</dt>
            <dd className="font-mono text-[11px] break-all text-muted-foreground">{last.result}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{L("下次", "Next")}</dt>
        <dd>{s.paused ? <span className="text-muted-foreground">{L("不会跑，打开左边的开关才按时跑", "Won't run; turn on the switch on the left to run on time")}</span> : s.next ? <NextTime at={s.next} /> : "—"}</dd>
      </dl>
    </article>
  );
}

/** On / off: resume / pause, this machine's only (Gerdr keeps it outside the panel). */
function Toggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      title={on ? L("开着：到点就跑。点一下暂停", "On: runs on time. Click to pause") : L("已暂停：到点也不跑。点一下打开", "Paused: won't run on time. Click to turn on")}
      onClick={() => onChange(!on)}
      className={clsx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-ok" : "bg-muted-foreground/30")}
    >
      <span className={clsx("absolute top-0.5 size-4 rounded-full bg-background shadow transition-[left]", on ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

/** What it is doing, in words: running right now, on (waiting for its time), or paused. */
function State({ s }: { s: Item }) {
  const pill = "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-px text-[11px] font-normal";
  if (s.running)
    return (
      <span className={clsx(pill, "bg-brand/15 text-brand")}>
        <Loader2 className="size-3 animate-spin" />
        {L("正在跑", "Running")}
      </span>
    );
  if (s.paused) return <span className={clsx(pill, "bg-muted text-muted-foreground")}>{L("已暂停", "Paused")}</span>;
  return (
    <span className={clsx(pill, "bg-ok/15 text-ok")}>
      <span className="size-1.5 rounded-full bg-ok" />
      {L("开着", "On")}
    </span>
  );
}

function NextTime({ at }: { at: string }) {
  const ms = Date.parse(at) - Date.now();
  if (ms <= 30_000)
    return (
      <span className="inline-flex items-center gap-1">
        <RotateCw className="size-3" />
        {L("马上", "Any moment")}
      </span>
    );
  const t = new Date(at).toLocaleTimeString(L("zh-CN", "en-US"), { hour: "2-digit", minute: "2-digit" });
  return <span>{L("{t}（{m} 分钟后）", "{t} (in {m} min)", { t, m: Math.round(ms / 60000) })}</span>;
}
