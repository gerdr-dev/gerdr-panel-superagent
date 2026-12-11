import { ArrowUpRight, ChevronLeft, ChevronRight, Pause, Play, SkipBack } from "lucide-react";
import { L } from "../lib/i18n";

// Under the sorting room's tree: the message drawn white in it, in words (who wrote what, where it went), and a time
// line that steps through the picture's hours of messages (8 unless set: 设置 sortingRoom.hours) one at a time, each
// lighting only the way it went. Taken from
// Antigravity's swarm graph (2026-12-11, the person picked it), whose replay walks a board's posts with the one at the
// playhead white and its text below. Live, the card is the newest message and the time line folds into its 回放
// button: it costs the list below a row only while a replay is on.

/** A message, as the card shows it. */
export type Said = { source: string; color: string; who: string; text: string; at: number; where: string; title?: string };

/** How long a replay stays on each message (设置 sortingRoom.replay): normal is long enough for its dot to run the whole
 *  way (even pacing, as there); fast has the dot run faster to fit (Graph.tsx `step`). */
export const STEP: Record<"slow" | "normal" | "fast", number> = { slow: 4000, normal: 2400, fast: 1200 };

const btn =
  "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent";

/** The time line, while a replay is on: k is the message it is at (0-based) of n. */
export function ReplayBar(props: { n: number; k: number; playing: boolean; onStep: (k: number | null) => void; onPlay: () => void; onPause: () => void }) {
  const { n, k } = props;
  return (
    <div className="flex items-center gap-0.5 px-1 pt-1 text-[11px]">
      <button className={btn} title={L("第一条", "First")} disabled={k <= 0} onClick={() => props.onStep(0)}>
        <SkipBack className="size-3" />
      </button>
      <button className={btn} title={L("上一条", "Previous")} disabled={k <= 0} onClick={() => props.onStep(k - 1)}>
        <ChevronLeft className="size-3.5" />
      </button>
      <button className={btn} title={props.playing ? L("暂停", "Pause") : L("播放", "Play")} onClick={props.playing ? props.onPause : props.onPlay}>
        {props.playing ? <Pause className="size-3" /> : <Play className="size-3" />}
      </button>
      <button className={btn} title={L("下一条", "Next")} onClick={() => props.onStep(k + 1 < n ? k + 1 : null)}>
        <ChevronRight className="size-3.5" />
      </button>
      <input
        type="range"
        min={0}
        max={Math.max(0, n - 1)}
        value={k}
        onChange={(e) => props.onStep(+e.target.value)}
        className="mx-1.5 h-1 min-w-0 flex-1 cursor-pointer"
        style={{ accentColor: "var(--foreground)" }}
      />
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {k + 1}/{n}
      </span>
      <button className="ml-1.5 shrink-0 rounded-full border px-1.5 text-muted-foreground hover:text-foreground" onClick={() => props.onStep(null)}>
        {L("回到现在", "Live")}
      </button>
    </div>
  );
}

/** The white message in words. Live it is the newest, with 回放 to start a replay from the first one. */
export function MessageCard(props: { said?: Said; live: boolean; now: number; hours: number; onTo?: () => void; onOpen?: () => void; onReplay?: () => void }) {
  const s = props.said;
  const n = props.hours;
  if (!s) return <p className="px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground">{L("最近 {n} 小时没有消息进来", "No messages in the last {n} hours", { n })}</p>;
  return (
    <div className="mx-1 mt-1 mb-1.5 rounded-md border px-2 py-1">
      <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
        {props.live && <span className="shrink-0 font-medium text-foreground">{L("最新", "Latest")}</span>}
        <span className="size-1.5 shrink-0 rounded-full" style={{ background: s.color }} />
        <span className="min-w-0 shrink truncate">{s.who ? `${s.source} · ${s.who}` : s.source}</span>
        <span className="shrink-0">→</span>
        <button className="min-w-0 shrink truncate text-left enabled:hover:text-foreground" title={s.title} disabled={!props.onTo} onClick={props.onTo}>
          {s.where}
        </button>
        {props.onOpen && (
          <button className="shrink-0 hover:text-foreground" title={L("打开对话", "Open the conversation")} onClick={props.onOpen}>
            <ArrowUpRight className="size-3" />
          </button>
        )}
        <span className="ml-auto shrink-0 pl-1 tabular-nums" title={clock(s.at)}>
          {props.live ? ago(s.at, props.now) : clock(s.at)}
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-[12px]" title={s.text}>
          {s.text || "—"}
        </p>
        {props.onReplay && (
          <button className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground" title={L("从第一条起，一条条看最近 {n} 小时的消息走到了哪", "Step through the last {n} hours' messages from the first", { n })} onClick={props.onReplay}>
            <Play className="size-3" />
            {L("回放", "Replay")}
          </button>
        )}
      </div>
    </div>
  );
}

function clock(t: number) {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** How long ago, in a word or two. */
export function ago(t: number, now: number) {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 1) return L("刚刚", "just now");
  if (m < 60) return L("{n} 分钟前", "{n} min ago", { n: m });
  return L("{n} 小时前", "{n} h ago", { n: Math.round(m / 60) });
}
