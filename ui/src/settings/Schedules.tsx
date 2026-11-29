import { Clock, Loader2, Play, RotateCw } from "lucide-react";
import clsx from "clsx";
import { useState } from "react";
import { Button } from "../components/Button";
import { project, run } from "../lib/gerdr";
import { since } from "../lib/tasks";
import { isSubmitEnter } from "../lib/utils";
import { usePoll } from "../lib/visible";

// 定时任务: schedules/<id>.json, what this panel does by itself on time (Gerdr runs them with the App closed too).
// The list and its runs come from Gerdr's /api/work/schedules; changing when one runs rewrites its file
// (local/schedules.ts). Run now / pause / resume are Gerdr's, and this machine's only. Whether one is on is a switch
// with its state in words beside it: a "暂停" button alone left people unsure whether a schedule was running at all.
// A schedule can ship off ("paused": true in its file, the daily briefing): the switch turns it on.

type Run = { startedAt: string; ms: number; ok: boolean; error?: string; result?: string; runId?: string };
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
    <div className="mx-auto max-w-4xl space-y-4 p-6 max-md:p-3">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">定时任务</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          这个面板到点自己做的事（<span className="font-mono">schedules/</span>）。Gerdr 后台开着就会跑，App 关着也一样；错过的只补跑一次。
        </p>
      </header>
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {!list && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">正在加载…</p>}
      {list?.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-[13px] text-muted-foreground">还没有定时任务。让秘书加一个，比如「每 5 分钟盯一下我的 MR」。</p>}
      <div className="space-y-3">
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
    <article className={clsx("space-y-3 rounded-xl border p-4 max-md:p-3", s.paused ? "border-dashed bg-muted/30" : "bg-card")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Toggle on={!s.paused} onChange={(on) => onOp(on ? "resume" : "pause")} />
          <div className="min-w-0">
            <h2 className={clsx("text-[14px] leading-5 font-medium", s.paused && "text-muted-foreground")}>{s.name || s.id}</h2>
            <p className="mt-1 flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
              <State s={s} />
              <span className="truncate font-mono">{s.fn ? `跑 ${s.fn}` : `交给面板 agent：${s.prompt}`}</span>
            </p>
          </div>
        </div>
        <Button variant="outline" className="shrink-0 max-md:size-8 max-md:px-0" title="立即运行" aria-label="立即运行" disabled={s.running} onClick={() => onOp("run")}>
          <Play className="size-3.5" />
          <span className="max-md:hidden">立即运行</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Clock className="size-3.5 text-muted-foreground" />
        <select className="h-8 rounded-md border bg-background px-2 text-[13px]" value={mode} onChange={(e) => (setMode(e.target.value as any), setVal(e.target.value === "at" ? (s.at ?? "09:00") : (s.every ?? "5m")))}>
          <option value="every">每隔</option>
          <option value="at">每天</option>
        </select>
        <input className="h-8 w-36 rounded-md border bg-background px-2 font-mono text-[13px] max-md:w-0 max-md:min-w-0 max-md:flex-1" value={val} placeholder={mode === "at" ? "09:00,16:00" : "30s、5m、1h"} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => isSubmitEnter(e) && changed && save()} />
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
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : "保存"}
          </Button>
        )}
      </div>
      {err && <p className="text-[12px] text-bad">{err}</p>}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-muted-foreground">上次</dt>
        <dd>
          {last ? (
            <span className={clsx(last.ok ? "text-ok" : "text-bad")}>
              {since(Date.parse(last.startedAt))}前 · {last.ok ? "成功" : "失败"} · {(last.ms / 1000).toFixed(1)}s{s.fails ? ` · 连续失败 ${s.fails} 次` : ""}
            </span>
          ) : (
            <span className="text-muted-foreground">还没跑过</span>
          )}
        </dd>
        {last?.error && (
          <>
            <dt className="text-muted-foreground">出错</dt>
            <dd className="text-bad break-all">{last.error}</dd>
          </>
        )}
        {last?.result && (
          <>
            <dt className="text-muted-foreground">结果</dt>
            <dd className="font-mono text-[11px] break-all text-muted-foreground">{last.result}</dd>
          </>
        )}
        <dt className="text-muted-foreground">下次</dt>
        <dd>{s.paused ? <span className="text-muted-foreground">不会跑，打开左边的开关才按时跑</span> : s.next ? <NextTime at={s.next} /> : "—"}</dd>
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
      title={on ? "开着：到点就跑。点一下暂停" : "已暂停：到点也不跑。点一下打开"}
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
        正在跑
      </span>
    );
  if (s.paused) return <span className={clsx(pill, "bg-muted text-muted-foreground")}>已暂停</span>;
  return (
    <span className={clsx(pill, "bg-ok/15 text-ok")}>
      <span className="size-1.5 rounded-full bg-ok" />
      开着
    </span>
  );
}

function NextTime({ at }: { at: string }) {
  const ms = Date.parse(at) - Date.now();
  if (ms <= 30_000)
    return (
      <span className="inline-flex items-center gap-1">
        <RotateCw className="size-3" />
        马上
      </span>
    );
  const t = new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  return <span>{t}（{Math.round(ms / 60000)} 分钟后）</span>;
}
