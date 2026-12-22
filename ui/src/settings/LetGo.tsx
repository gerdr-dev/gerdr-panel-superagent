import { ArrowDown, ArrowUp, Clock, Plus, ShieldCheck, Trash2 } from "lucide-react";
import clsx from "clsx";
import { Fragment, useEffect, useState } from "react";
import { Button } from "../components/Button";
import { input, useAgents, type AgentOption } from "../components/pickers";
import { SaveBar } from "../components/SaveBar";
import { useUnsaved } from "../components/unsaved";
import { run } from "../lib/gerdr";
import { normalize, type Settings } from "../lib/settings";
import { reloadLetgoNow } from "../lib/letgoNow";
import { ALL_DAYS, ANY_REPO, AUTO_RULE, HOLD_RULE, dayNames, gateText, GATES, messageMode, type Policy, type Window } from "../lib/letgo";
import { Row, MODES, Section } from "./Settings";
import { L, lang } from "../lib/i18n";

// Let it go: policies for what the agents may do without the user (lib/letgo.ts has the rules and why, local/_letgo.ts
// where each acts). Each policy is whole — its repositories first (the person, 2026-11-26: "先选择仓库"), its own times, gates, repositories, people still looked at first, permission
// mode and note — and nothing here is global: when no policy is in effect, nothing is let go. DESIGN.md「Let it go」.

type Status = { text: string; by: "manual" | "time" | "none"; until?: number; manual: { policy: string; until: number } | null; log: { at: number; kind: string; task?: string; text: string }[] };

export default function LetGoPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState("");
  const [etag, setEtag] = useState<string | undefined>();
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const dirty = !!s && JSON.stringify(s) !== saved;

  // The task list's Let it go marks follow what's in effect: fetched again with it (lib/letgoNow.ts)
  const status = () => (reloadLetgoNow(), run<Status>("letgo.status").then(setSt, () => {}));
  useEffect(() => {
    run<{ settings: Settings; etag?: string }>("settings.get").then(
      (r) => (setS(r.settings), setSaved(JSON.stringify(r.settings)), setEtag(r.etag), setErr("")),
      (e) => setErr(String(e.message || e)),
    );
    void status();
  }, []);

  async function save(): Promise<boolean> {
    if (!s) return false;
    setBusy(true);
    setErr("");
    try {
      const r = await run<{ etag: string }>("settings.save", { settings: s, etag });
      const n = normalize(s);
      setS(n);
      setSaved(JSON.stringify(n));
      setEtag(r.etag);
      void status();
      return true;
    } catch (e: any) {
      setErr(String(e.message || e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  useUnsaved(dirty && !busy, save);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        if (dirty && !busy) void save();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const policies = s?.letgo.policies ?? [];
  const setPolicies = (ps: Policy[]) => setS((x) => (x ? { ...x, letgo: { ...x.letgo, policies: ps } } : x));
  const move = (i: number, d: number) => {
    const ps = [...policies];
    [ps[i], ps[i + d]] = [ps[i + d], ps[i]];
    setPolicies(ps);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-9 p-6 max-md:p-3">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">Let it go</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {L(
            "秘书和 worker 什么时候可以不问你自己往下做。每套策略先选管哪些工作目录，再定在哪些时间生效、各环节放不放开、哪些人仍要你过目、worker 用什么权限模式、给它们的说明。几套可以同时生效、各管各的工作目录（比如 a 全天全放行，其余的只在白天放开一部分）；同一个工作目录被几套管着时，排在上面的为准。没有策略管着的工作目录按默认策略走（没改过时：派活和拍板都问你，发消息按「自动」）。没问你就做了的事都会记下来，策略一换秘书给你写一份简报。",
            "When the secretary and workers may go on without asking you. Each policy first picks the working folders it covers, then when it is in effect, which steps it lets go, who you still review messages to, the workers' permission mode and a note for them. Several can be in effect at once, each over its own folders (say, everything let go for a all day, part of it for the rest only by day); where several cover one folder, the higher one wins. A folder no policy covers goes by the default policy (untouched, work and decisions wait for you, and messages are on Auto). What's done without asking you is logged, and when the policy changes the secretary writes you a briefing.",
          )}
        </p>
      </header>
      {err && <p role="alert" className="text-[13px] text-bad">{err}</p>}
      {!s && !err && <p className="p-8 text-center text-[13px] text-muted-foreground">{L("正在加载…", "Loading…")}</p>}

      {s && (
        <>
          <Now st={st} policies={policies} onChange={setSt} onError={setErr} />
          <PolicyCard
            fallback
            p={s.letgo.default}
            repos={[]}
            first
            last
            onUp={() => {}}
            onDown={() => {}}
            onChange={(np) => setS((x) => (x ? { ...x, letgo: { ...x.letgo, default: np } } : x))}
            onRemove={() => {}}
          />
          {policies.map((p, i) => (
            <PolicyCard
              key={p.id}
              p={p}
              repos={s.repos.map((r) => r.path)}
              first={i === 0}
              last={i === policies.length - 1}
              onUp={() => move(i, -1)}
              onDown={() => move(i, 1)}
              onChange={(np) => setPolicies(policies.map((x, j) => (j === i ? np : x)))}
              onRemove={() => setPolicies(policies.filter((_, j) => j !== i))}
            />
          ))}
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() =>
                setPolicies([
                  ...policies,
                  { id: newId(policies), name: L("策略 {n}", "Policy {n}", { n: policies.length + 1 }), times: [{ days: [1, 2, 3, 4, 5], from: "09:00", to: "19:00" }], gates: [], repos: [], scope: "", confirm: [], mode: { claude: "", codex: "" }, note: "", review: false, messageNote: "" },
                ])
              }
            >
              <Plus className="size-3.5" />
              {L("加一套策略", "Add a policy")}
            </Button>
            {policies.length > 1 && <span className="text-[12px] text-muted-foreground">{L("同一个工作目录被几套同时管着时，排在上面的为准。", "Where several policies cover one working folder, the higher one wins.")}</span>}
          </div>
        </>
      )}      <SaveBar dirty={dirty} busy={busy} onSave={save} onRevert={() => saved && setS(JSON.parse(saved))} />
    </div>
  );
}

/** "14:05", with the day when it isn't today's: last night's "21:15" read at noon looked like a time still to come. */
function when(at: number) {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return time;
  return `${days === 1 ? L("昨天", "Yesterday") : `${d.getMonth() + 1}/${d.getDate()}`} ${time}`;
}

const newId = (ps: Policy[]) => {
  for (let i = ps.length + 1; ; i++) if (!ps.some((p) => p.id === `p${i}`)) return `p${i}`;
};

const name = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;
const sel = "h-8 rounded-md border bg-background px-2 text-[13px]";

/** Which policy is in effect now, and picking one by hand until a time (letgo.set). */
function Now({ st, policies, onChange, onError }: { st: Status | null; policies: Policy[]; onChange: (s: Status) => void; onError: (e: string) => void }) {
  const [pick, setPick] = useState("");
  const [until, setUntil] = useState("09:00");
  const call = (input: object) => run<Status>("letgo.set", input).then(onChange, (e) => onError(String(e.message || e)));
  return (
    <Section icon={Clock} title={L("现在", "Now")}>
      {/* Beside its label, not a Row: a short status pushed to the far edge left the line between them empty */}
      <p className="text-[13px]">
        <span className="mr-2 text-muted-foreground">{L("现在生效的", "In effect now")}</span>
        {st?.text ?? "…"}
      </p>
      {/* Under the status it changes, not up in the heading's corner (the person, 2026-12-22: 「做在下面」) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px]">{L("临时换成", "Switch to")}</span>
          <select className={sel} value={pick} onChange={(e) => setPick(e.target.value)} aria-label={L("临时换成哪套策略", "Switch to which policy for now")}>
            <option value="">{L("默认策略", "Default policy")}</option>
            {policies.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {/* A time already past today means tomorrow's (letgo.set takes the next one): said, not left to guess */}
          <span className="text-[13px]">{until <= new Date().toTimeString().slice(0, 5) ? L("到明天", "until tomorrow") : L("到", "until")}</span>
          <input type="time" className={sel} value={until} onChange={(e) => setUntil(e.target.value)} aria-label={L("临时换到几点", "Until when")} />
          <Button variant="outline" onClick={() => void call({ policy: pick, until })}>
            {L("切换", "Switch")}
          </Button>
          {st?.manual && (
            <Button variant="ghost" onClick={() => void call({ clear: true })}>
              {L("回到按时间", "Back to the schedule")}
            </Button>
          )}
        </div>
        <p className="text-[12px] text-muted-foreground">{L("到点之前只按你选的那套走，别的策略暂停，到点自动回到按时间。点了就生效，不用保存。", "Until that time only your choice holds and other policies pause, then it goes back to the schedule. Takes effect at once, no need to save.")}</p>
      </div>
      {!!st?.log.length && (
        <div className="space-y-0.5">
          <p className="text-[12px] text-muted-foreground">{L("这段时间没问你就做了的：", "Done without asking you in this period:")}</p>
          {st.log.slice(-12).map((d, i) => (
            <p key={i} className="truncate text-[12px]" title={d.text}>
              <span className="text-muted-foreground">{when(d.at)}</span> {d.task ? `${d.task} · ` : ""}
              {d.text}
            </p>
          ))}
        </div>
      )}
    </Section>
  );
}

/** `fallback`: the default policy's card, without what it has none of (name, order, folders, times, permission mode). */
function PolicyCard(props: { p: Policy; fallback?: boolean; repos: string[]; first: boolean; last: boolean; onUp: () => void; onDown: () => void; onChange: (p: Policy) => void; onRemove: () => void }) {
  const { p, fallback, repos, onChange } = props;
  const any = p.repos.includes(ANY_REPO);
  const toggle = (r: string) => onChange({ ...p, repos: p.repos.includes(r) ? p.repos.filter((x) => x !== r) : [...p.repos, r] });
  // A repository ticked here but gone from 设置 → 仓库 still shows, to untick
  const all = [...repos, ...p.repos.filter((r) => r !== ANY_REPO && !repos.includes(r))];
  const [confirm, setConfirm] = useState(p.confirm.join("\n"));
  useEffect(() => setConfirm(p.confirm.join("\n")), [p.confirm.join("\n")]);
  const agents = useAgents();
  // Each agent's own modes (Gerdr reports them once it has run here); a known engine's list before that
  const modesOf = (a: AgentOption) => (a.modes?.length ? a.modes : (MODES[a.base ?? a.id] ?? []));
  return (
    <Section
      icon={ShieldCheck}
      title={fallback ? L("默认策略", "Default policy") : L("策略", "Policy")}
      note={
        fallback
          ? L("没有生效的策略管着的工作目录按这套走，秘书自己发消息也按它。一直有效，不分时间。任务菜单的 Let it go 里选了「本任务放行」或「本任务都问我」的，按任务的来。", "Folders no policy in effect covers go by this one, and so do the secretary's own messages. Always on, at any time. A task set to be let go, or to ask everything, in its menu's Let it go goes by that instead.")
          : L("几套策略各管各的工作目录；同一个工作目录被几套管着时，排在上面的为准。", "Each policy covers its own working folders; where several cover one, the higher one wins.")
      }
      action={
        fallback ? undefined : <>
          <input className={clsx(input, "w-40 font-medium")} value={p.name} aria-label={L("策略的名字", "Policy name")} onChange={(e) => onChange({ ...p, name: e.target.value })} />
          <Button variant="ghost" size="icon" disabled={props.first} aria-label={L("往上挪", "Move up")} title={L("往上挪（同一个工作目录被几套同时管着时，上面的为准）", "Move up (where several policies cover one working folder, the higher one wins)")} onClick={props.onUp}>
            <ArrowUp className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon" disabled={props.last} aria-label={L("往下挪", "Move down")} onClick={props.onDown}>
            <ArrowDown className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon" aria-label={L("删掉策略 {name}", "Delete policy {name}", { name: p.name })} onClick={props.onRemove}>
            <Trash2 className="size-3.5" />
          </Button>
        </>
      }
    >
      {!fallback && <Row
        label={L("管哪些工作目录", "Working folders it covers")}
        stack
        hint={p.repos.length ? L("下面的环节和权限模式只管这些工作目录。别的工作目录归别的策略管，都不管的按默认策略走。「秘书拿不准时」是派活前的事，不看工作目录。", "The steps and permission modes below apply to these working folders only. Others belong to other policies; one no policy covers goes by the default policy. “When the secretary isn't sure” happens before assigning, so it ignores folders.") : L("先选这套策略管哪些工作目录：还没选时它什么都不管。", "First pick the working folders this policy covers: until then it covers nothing.")}
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <label className="flex items-center gap-1.5 text-[13px] font-medium">
            <input type="checkbox" checked={any} onChange={() => onChange({ ...p, repos: any ? p.repos.filter((r) => r !== ANY_REPO) : [...p.repos, ANY_REPO] })} />
            {L("所有工作目录", "All working folders")}
          </label>
          {all.map((r) => (
            <label key={r} className={clsx("flex items-center gap-1.5 text-[13px]", (any || !repos.includes(r)) && "text-muted-foreground", !repos.includes(r) && "line-through")} title={r}>
              <input type="checkbox" disabled={any} checked={any || p.repos.includes(r)} onChange={() => toggle(r)} />
              {name(r)}
            </label>
          ))}
        </div>
      </Row>}

      {!fallback && <Row label={L("生效时间", "When")} stack hint={L("结束早于开始就是跨过午夜（19:00–09:00 到第二天早上）；结束填 24:00 是到当天结束。没有时间段的策略只在上面临时换成它时生效。", "An end before the start crosses midnight (19:00–09:00 runs to the next morning); 24:00 is the end of the day. A policy with no time range is in effect only when switched to above.")}>
        <div className="space-y-1.5">
          {p.times.map((w, i) => (
            <WindowRow key={i} w={w} onChange={(nw) => onChange({ ...p, times: p.times.map((x, j) => (j === i ? nw : x)) })} onRemove={() => onChange({ ...p, times: p.times.filter((_, j) => j !== i) })} />
          ))}
          <Button variant="ghost" onClick={() => onChange({ ...p, times: [...p.times, { days: ALL_DAYS, from: "19:00", to: "09:00" }] })}>
            <Plus className="size-3.5" />
            {L("加一个时间段", "Add a time range")}
          </Button>
        </div>
      </Row>}

      {!fallback && <Row
        label={L("管哪些活", "Work it covers")}
        stack
        hint={L(
          "留空 = 这些工作目录里所有活都按下面的开关走。填了条件后，秘书先按这条判断：符合的才走下面的自动放行；不符合的放进待办等你过目，worker 也会照常问你。",
          "Empty: all work in these folders follows the steps below. When filled, the secretary judges by it first: only matching work is let go below; the rest goes to To do for you, and its worker asks you as usual.",
        )}
      >
        <textarea
          className={clsx(input, "h-16 py-1.5")}
          value={p.scope}
          placeholder={L("留空表示全部；例：只处理影响范围小的小 bug、简单问答；新功能和复杂需求进待办让我过目", "Empty = all work; e.g. only small low-impact bug fixes and simple questions; new features and complex work go to To do")}
          onChange={(e) => onChange({ ...p, scope: e.target.value })}
        />
      </Row>}

      <Row
        label={fallback ? L("放开哪些动作", "Steps to let go") : L("命中后放开哪些动作", "Steps to let go")}
        stack
        hint={
          fallback
            ? L("没放开的照旧问你。", "Closed steps still ask you.")
            : L("只有同时满足上面的工作目录、时间和「管哪些活」，这些放行才生效；没放开的照旧问你。", "Only applies when work matches the folders, time, and “Work it covers” above; closed steps still ask you.")
        }
      >
        <div className="space-y-1.5">
          {GATES.map((g) => (
            <Fragment key={g}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="text-muted-foreground">{gateText(lang)[g].label}</span>
              <div className="inline-flex rounded-md border p-0.5">
                {(g === "message" ? (["review", "closed", "open"] as const) : (["closed", "open"] as const)).map((c) => {
                  const on = c === (p.gates.includes(g) ? "open" : g === "message" && p.review ? "review" : "closed");
                  return (
                    <button
                      key={c}
                      onClick={() => onChange({ ...p, gates: GATES.filter((x) => (x === g ? c === "open" : p.gates.includes(x))), ...(g === "message" ? { review: c === "review" } : {}) })}
                      className={clsx("rounded-sm px-2.5 py-1 text-[12px]", on ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground")}
                    >
                      {fallback && g === "unsure" && c === "open" ? L("自己定", "Decide itself") : gateText(lang)[g][c]}
                    </button>
                  );
                })}
              </div>
            </div>
            {g === "message" && <MessageHow p={p} onChange={onChange} />}
            </Fragment>
          ))}
        </div>
      </Row>

      <Row label={L("仍要你过目的人", "People you still review")} stack hint={L("一行一个：Slack 成员 id、显示名（包含就算）、或者对话 / 频道 id。不管发消息选哪一档，给他们的消息都出卡片等你发。", "One per line: a Slack member id, a display name (contains counts), or a conversation / channel id. Whatever the message choice, messages to them wait on a card for you to send.")}>
        <textarea
          className={clsx(input, "h-16 py-1.5")}
          value={confirm}
          placeholder={L("比如你的 leader\nU01ABCDEF", "e.g. your lead\nU01ABCDEF")}
          onChange={(e) => setConfirm(e.target.value)}
          onBlur={() => onChange({ ...p, confirm: confirm.split(/\n|,|，/).map((x) => x.trim()).filter(Boolean) })}
        />
      </Row>

      {!fallback && <Row label={L("worker 权限模式", "Worker permission mode")} stack hint={L("这套策略生效时、在它管的工作目录里新开的 worker 用的模式（已经在跑的不变）。每个 agent 列的是它自己的模式；跟设置走 = 「设置 → 干活」或 Gerdr 给它定的。角色没单独选时用它底子引擎那一行的。", "The mode for workers started in its folders while this policy is in effect (running ones keep theirs). Each agent lists its own modes; Follow settings = Settings → Workers, or what Gerdr set for it. A role without its own pick uses its underlying engine's row.")}>
        <div className="space-y-1.5">
          {agents.map((a) => {
            const v = p.mode[a.id] ?? "";
            const set = (m: string) => onChange({ ...p, mode: Object.fromEntries(Object.entries({ ...p.mode, [a.id]: m }).filter(([, x]) => x)) as Record<string, string> });
            const list = modesOf(a);
            return (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="truncate text-[12px] text-muted-foreground" title={a.id}>
                  {a.name}
                </span>
                {list.length ? (
                  <div className="inline-flex flex-wrap rounded-md border p-0.5">
                    {[{ id: "", name: L("跟设置走", "Follow settings") }, ...list.filter((m) => m.id), ...(v && !list.some((m) => m.id === v) ? [{ id: v, name: v }] : [])].map((m) => (
                      <button key={m.id} title={m.name !== m.id && m.id ? m.id : undefined} onClick={() => set(m.id)} className={clsx("rounded-sm px-2.5 py-1 text-[12px]", v === m.id ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground")}>
                        {m.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <input className={clsx(input, "w-48")} value={v} placeholder={L("跟设置走（这个 agent 还没跑过，手写模式 id）", "Follow settings (this agent hasn't run yet: type a mode id)")} onChange={(e) => set(e.target.value.trim())} />
                )}
              </div>
            );
          })}
          {!agents.length && <p className="text-[12px] text-muted-foreground">{L("正在读有哪些 agent…", "Reading the agents…")}</p>}
        </div>
      </Row>}

      {!fallback && <Row label={L("红线与说明", "Red lines & notes")} stack hint={L(
          "放行后干活时的规矩：哪些操作必须停下来问你（如改生产环境、动线上数据、付钱），以及拿不准时怎么定（如选改动最小的）。只在上面已放开的动作里起收窄作用，不会突破关着的开关。",
          "Rules once let go: red lines that still stop and ask you (deploying to production, touching live data, paying) and how to decide when unsure (pick the smallest change). Only narrows the steps opened above; never overrides a closed step.",
        )}>
        <textarea
          className={clsx(input, "h-24 py-1.5")}
          value={p.note}
          placeholder={L("例：生产环境的改动（数据库、服务）依然停下来让我批；拿不准方案时选改动最小的。", "E.g. stop and ask me before any production change (database, services); when unsure, pick the smallest change.")}
          onChange={(e) => onChange({ ...p, note: e.target.value })}
        />
      </Row>}
    </Section>
  );
}

/** What the chosen message mode does; in auto, the criteria and the person's own additions to them. */
function MessageHow({ p, onChange }: { p: Policy; onChange: (p: Policy) => void }) {
  const mode = messageMode(p);
  return (
    <div className="space-y-1.5 text-[12px] text-muted-foreground">
      <p>
        {mode === "review"
          ? L("每条都出卡片，你点了才发；你在对话里让它发的也一样。", "Every message is a card you click to send, even ones you told the agent to send.")
          : mode === "send"
            ? L("直接以你的名义发出去。{rule}", "Sent as you at once. {rule}", { rule: HOLD_RULE[lang] })
            : L("AI 看内容决定，发给谁都一样。{rule}", "The agent decides by what it says, whoever it's for. {rule}", { rule: AUTO_RULE[lang] })}
      </p>
      {mode === "auto" && (
        <textarea
          className={clsx(input, "h-16 py-1.5 text-foreground")}
          value={p.messageNote}
          aria-label={L("你对「自动」的补充", "Your additions for Auto")}
          placeholder={L("你的补充（和上面冲突时以你的为准），例：发给 leader 的先给我看；回复客服群的直接发", "Your additions (they win over the above), e.g. show me anything to my lead first; reply to the support channel directly")}
          onChange={(e) => onChange({ ...p, messageNote: e.target.value })}
        />
      )}
    </div>
  );
}

function WindowRow({ w, onChange, onRemove }: { w: Window; onChange: (w: Window) => void; onRemove: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-md border p-0.5">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <button
            key={d}
            onClick={() => onChange({ ...w, days: w.days.includes(d) ? w.days.filter((x) => x !== d) : [...w.days, d].sort() })}
            className={clsx("size-7 rounded-sm text-[12px]", w.days.includes(d) ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground")}
          >
            {dayNames(lang)[d]}
          </button>
        ))}
      </div>
      <input type="time" className={sel} value={w.from} onChange={(e) => onChange({ ...w, from: e.target.value })} />
      <span className="text-muted-foreground">–</span>
      {/* A text field, not type=time: 24:00 (to the end of the day) is a valid end the time picker can't hold */}
      <input className={clsx(sel, "w-20 font-mono", !/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(w.to) && "border-bad")} title={L("HH:MM，24:00 是到当天结束；格式不对的时间段保存时会被丢掉", "HH:MM, 24:00 is the end of the day; a malformed range is dropped on save")} value={w.to} placeholder="HH:MM" onChange={(e) => onChange({ ...w, to: e.target.value.trim() })} />
      <Button variant="ghost" size="icon" aria-label={L("删掉这个时间段", "Delete this time range")} onClick={onRemove}>
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}
