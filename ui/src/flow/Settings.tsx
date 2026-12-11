import clsx from "clsx";
import { L } from "../lib/i18n";
import { DEFAULTS, type SortingRoom } from "../lib/settings";

// The sorting room's settings, in the dropdown the gear beside its "?" opens (the person, 2026-12-11: "在问号旁边添加
// 一个设置能力把，点击下拉弹窗中可以进行一些常规的设置"). They are 设置 sortingRoom (lib/settings.ts), so the secretary
// changes the same ones with settings.set. A few choices each, as a row of buttons: a value set elsewhere that isn't
// one of them (an agent's 12 hours) shows as one more, picked. No hints under the labels: in a dropdown this narrow
// they wrapped to two lines each, and the labels read as sentences with their choices (画最近 8 小时).

const D = DEFAULTS.sortingRoom;
const SPEED = { slow: L("慢", "Slow"), normal: L("正常", "Normal"), fast: L("快", "Fast") };

/** The choices, with a value set elsewhere put in its place among them. */
const withValue = (xs: number[], v: number) => (xs.includes(v) ? xs : [...xs, v].sort((a, b) => a - b));

function Seg<T extends string | number | boolean>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex shrink-0 rounded-md bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={String(o.v)}
          type="button"
          className={clsx("rounded-sm px-2 py-0.5 leading-4", o.v === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
          onClick={() => o.v !== value && onChange(o.v)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function RoomSettings({ value: v, onChange }: { value: SortingRoom; onChange: (p: Partial<SortingRoom>) => void }) {
  const changed = (Object.keys(D) as (keyof SortingRoom)[]).some((k) => v[k] !== D[k]);
  return (
    <div className="space-y-2 text-[12px]">
      <div className="flex items-center justify-between gap-4 pb-0.5">
        <span className="font-medium">{L("分拣站设置", "Sorting room")}</span>
        {changed && (
          <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => onChange(D)}>
            {L("恢复默认", "Reset")}
          </button>
        )}
      </div>
      <Row label={L("画最近", "Show the last")}>
        <Seg value={v.hours} options={withValue([2, 8, 24], v.hours).map((n) => ({ v: n, label: L("{n} 小时", "{n} h", { n }) }))} onChange={(hours) => onChange({ hours })} />
      </Row>
      <Row label={L("每个分支最多画", "Per branch, at most")}>
        <Seg value={v.rows} options={withValue([5, 8, 12], v.rows).map((n) => ({ v: n, label: L("{n} 个", "{n}", { n }) }))} onChange={(rows) => onChange({ rows })} />
      </Row>
      <Row label={L("空闲的任务", "Idle tasks")}>
        <Seg<SortingRoom["idle"]>
          value={v.idle}
          options={[
            { v: "fold", label: L("折进 +N", "Fold into +N") },
            { v: "draw", label: L("也画出来", "Draw them") },
          ]}
          onChange={(idle) => onChange({ idle })}
        />
      </Row>
      <Row label={L("图例", "Legend")}>
        <Seg<boolean>
          value={v.legend}
          options={[
            { v: true, label: L("显示", "Show") },
            { v: false, label: L("隐藏", "Hide") },
          ]}
          onChange={(legend) => onChange({ legend })}
        />
      </Row>
      <Row label={L("回放速度", "Replay speed")}>
        <Seg<SortingRoom["replay"]>
          value={v.replay}
          options={(["slow", "normal", "fast"] as const).map((k) => ({ v: k, label: SPEED[k] }))}
          onChange={(replay) => onChange({ replay })}
        />
      </Row>
      <p className="text-[11px] text-muted-foreground">{L("空闲：没在干活、没等谁，最近也没有消息去过的任务。", "Idle: tasks with nothing going on and no message lately.")}</p>
    </div>
  );
}
