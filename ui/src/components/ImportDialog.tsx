import clsx from "clsx";
import { Check, Folder, Minus } from "lucide-react";
import { useEffect, useState } from "react";
import * as core from "@gerdr/core";
import { run } from "../lib/gerdr";
import { Button } from "./Button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { L } from "../lib/i18n";

const AgentIcon = (core as unknown as { AgentIcon?: (p: { agent: string; className?: string }) => React.ReactNode }).AgentIcon;
const toast = (core as unknown as { toast?: ((m: string) => unknown) & { error?: (m: string) => unknown } }).toast;

export type ImportRepo = { path: string; name: string; have: boolean };
export type ImportSession = { id: string; title: string; cwd: string; agent: string; status: string; updatedAt?: number };
type HerdrPane = { pane: string; workspace: string; tab: string; agent: string; cwd: string; title: string; status: string; existing?: string; skip?: string };

const base = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
function ago(ms?: number) {
  if (!ms) return "";
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? L("刚刚", "just now") : m < 60 ? L("{n} 分钟前", "{n} min ago", { n: m }) : m < 1440 ? L("{n} 小时前", "{n} h ago", { n: Math.round(m / 60) }) : L("{n} 天前", "{n} d ago", { n: Math.round(m / 1440) });
}

/**
 * 从 Code 导入: what Code has in this project, to pick from. The workspaces become repositories (设置 → 仓库: what the
 * secretary picks from and the new-conversation page offers), ticked to begin with; conversations become tasks, each
 * carried on by a worker of ours (local/import.ts), unticked to begin with: every one starts an agent. Once: the panel
 * doesn't follow Code after this. herdr's agent panes the same way (the person, 2026-12-18): their chat comes along as
 * text, so nothing has to be quit in herdr first.
 */
export function ImportDialog({ repos, sessions, onClose, onDone }: { repos: ImportRepo[]; sessions: ImportSession[]; onClose: () => void; onDone: () => void }) {
  const [pickRepos, setPickRepos] = useState(() => new Set(repos.filter((r) => !r.have).map((r) => r.path)));
  const [pick, setPick] = useState(() => new Set<string>());
  const [pickHerdr, setPickHerdr] = useState(() => new Set<string>());
  // herdr's panes: asked for when the dialog opens (herdr's own CLI, a second or so); none and a reason when there's no herdr
  const [herdr, setHerdr] = useState<{ panes: HerdrPane[]; why?: string } | null>(null);
  useEffect(() => {
    run<{ panes: HerdrPane[]; why?: string }>("import.herdr").then(setHerdr, (e) => setHerdr({ panes: [], why: String(e?.message ?? e) }));
  }, []);
  const blocked = (s: ImportSession) => (inFlight.has(s.id) ? L("在后台导入…", "Importing in the background…") : s.status === "running" || s.status === "starting" ? L("在跑，停下后再导", "Running: import it once it stops") : s.status === "waiting" ? L("在等你，先去处理", "Waiting on you: deal with it first") : "");
  const free = sessions.filter((s) => !blocked(s));
  const paneBlocked = (p: HerdrPane) => (inFlight.has(p.pane) ? L("在后台导入…", "Importing in the background…") : p.skip || "");
  const freePanes = (herdr?.panes ?? []).filter((p) => !paneBlocked(p));
  const toggle = (set: Set<string>, put: (s: Set<string>) => void, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    put(next);
  };
  // The dialog closes at once and the import goes on in the background: each conversation starts an agent (seconds
  // each, a Codex one more), and done one after another in a modal the person could do nothing else meanwhile.
  const go = () => {
    void importInBackground([...pickRepos], [...pick], [...pickHerdr], sessions, herdr?.panes ?? []);
    onDone();
  };
  const n = pickRepos.size + pick.size + pickHerdr.size;
  const convs = pick.size + pickHerdr.size;
  const picked = [pickRepos.size && L("{n} 个工作目录", "{n} working directories", { n: pickRepos.size }), convs && L("{n} 个对话", "{n} conversations", { n: convs })].filter(Boolean).join(L("、", ", "));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="flex max-h-[85vh] flex-col gap-3 p-5 sm:max-w-xl">
        <DialogTitle className="text-[15px]">{L("从 Code / herdr 导入", "Import from Code / herdr")}</DialogTitle>
        <p className="text-[12px] text-muted-foreground">{L("这个面板只列它自己的任务。Code 和 herdr 里已有的，选了才带进来，只做这一次；之后在那边新开的，不会自己出现在这里。", "This panel lists only its own tasks. What's already in Code or herdr comes in only if you pick it, this once; what you open there later won't show up here by itself.")}</p>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <Section title={L("工作目录", "Working directories")} hint={L("这个项目的工作空间，加进「设置 → 工作目录」：秘书从里面挑，⌘T 页也列它们", "This project's workspaces, added to Settings → Working directories: the secretary picks from them, and the ⌘T page lists them too")} none={L("没有工作空间", "No workspaces")}>
            {repos.map((r) => (
              <Line key={r.path} on={r.have || pickRepos.has(r.path)} disabled={r.have} onClick={() => toggle(pickRepos, setPickRepos, r.path)} title={r.path}>
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                {/* The path even when it's already there: two workspaces often share a folder name (work, ui…) */}
                <span className="max-w-[55%] shrink-0 truncate font-mono text-[11px] text-muted-foreground" style={{ direction: "rtl" }}>{"\u200e" + r.path}</span>
                {r.have && <span className="shrink-0 text-[11px] text-muted-foreground">{L("已有", "Added")}</span>}
              </Line>
            ))}
          </Section>
          <Section
            title={L("Code 里的对话", "Code conversations")}
            hint={L("变成任务：有编号，秘书知道它，能盯 MR、能等你。每个会起一个 agent 接着原来的聊，原来那个对话关掉（记录还在）", "Become tasks: numbered, known to the secretary, able to watch MRs and wait on you. Each starts an agent that continues the old chat; the old conversation closes (its history stays)")}
            none={L("Code 里没有别的对话", "No other conversations in Code")}
            all={free.length > 1 ? { picked: free.filter((x) => pick.has(x.id)).length, of: free.length, set: (on) => setPick(on ? new Set(free.map((x) => x.id)) : new Set()) } : undefined}
          >
            {sessions.map((s) => {
              const why = blocked(s);
              return (
                <Line key={s.id} on={pick.has(s.id)} disabled={!!why} onClick={() => toggle(pick, setPick, s.id)} title={s.cwd}>
                  {AgentIcon ? <AgentIcon agent={s.agent} className="size-3.5 shrink-0" /> : null}
                  <span className="min-w-0 flex-1 truncate">{s.title || base(s.cwd)}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{why || `${base(s.cwd)} · ${ago(s.updatedAt)}`}</span>
                </Line>
              );
            })}
          </Section>
          <Section
            title={L("herdr 里的对话", "herdr conversations")}
            hint={L("同样变成任务，之前的聊天以文字带过去；herdr 里那个不用关，也不受影响", "Become tasks too, the chat so far carried over as text; the one in herdr needn't be closed and is left as it is")}
            none={herdr == null ? L("在读 herdr…", "Reading herdr…") : herdr.why || L("herdr 里没有 agent", "No agents in herdr")}
            all={freePanes.length > 1 ? { picked: freePanes.filter((x) => pickHerdr.has(x.pane)).length, of: freePanes.length, set: (on) => setPickHerdr(on ? new Set(freePanes.map((x) => x.pane)) : new Set()) } : undefined}
          >
            {(herdr?.panes ?? []).map((p) => {
              const why = paneBlocked(p);
              return (
                <Line key={p.pane} on={pickHerdr.has(p.pane)} disabled={!!why} onClick={() => toggle(pickHerdr, setPickHerdr, p.pane)} title={why || p.cwd}>
                  {AgentIcon ? <AgentIcon agent={p.agent} className="size-3.5 shrink-0" /> : null}
                  <span className="min-w-0 flex-1 truncate">{p.title || base(p.cwd)}</span>
                  <span className="max-w-[50%] shrink-0 truncate text-[11px] text-muted-foreground">{why || `${p.workspace} · ${base(p.cwd)}`}</span>
                </Line>
              );
            })}
          </Section>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {L("取消", "Cancel")}
          </Button>
          <Button disabled={!n} onClick={go}>
            {picked ? L("导入 {what}", "Import {what}", { what: picked }) : L("导入", "Import")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Conversations being imported right now (the dialog may be opened again meanwhile: they can't be picked twice). */
const inFlight = new Set<string>();

/**
 * The import itself, after the dialog has closed: the repositories in one run (quick), then the conversations a few at
 * a time, each its own run (a panel function runs its host calls one after another, so one run with all of them would
 * start the agents one by one; tasks.ts writes the store with retries, so runs side by side are safe). Toasts say
 * what came of it.
 */
async function importInBackground(repos: string[], ids: string[], panes: string[], sessions: ImportSession[], herdrPanes: HerdrPane[]) {
  const title = (id: string) => sessions.find((s) => s.id === id)?.title || herdrPanes.find((p) => p.pane === id)?.title || id;
  [...ids, ...panes].forEach((id) => inFlight.add(id));
  const total = ids.length + panes.length;
  if (total) toast?.(L("在后台导入 {n} 个对话，可以先做别的", "Importing {n} conversations in the background; carry on meanwhile", { n: total }));
  let gotRepos = 0;
  let gotTasks = 0;
  const failed: { session: string; why: string }[] = [];
  const once = async (input: { repos?: string[]; sessions?: string[]; herdr?: string[] }) => {
    try {
      const r = await run<{ repos: string[]; tasks: { task: string; worker?: string }[]; failed: { session: string; why: string }[] }>("import.run", input);
      gotRepos += r.repos.length;
      gotTasks += r.tasks.length;
      failed.push(...r.failed);
    } catch (e: any) {
      const items = [...(input.sessions ?? []), ...(input.herdr ?? [])];
      for (const id of items) failed.push({ session: id, why: String(e?.message ?? e) });
      if (!items.length) toast?.error?.(String(e?.message ?? e));
    } finally {
      [...(input.sessions ?? []), ...(input.herdr ?? [])].forEach((id) => inFlight.delete(id));
    }
  };
  if (repos.length) await once({ repos });
  const queue: { sessions?: string[]; herdr?: string[] }[] = [...ids.map((id) => ({ sessions: [id] })), ...panes.map((p) => ({ herdr: [p] }))];
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) await once(item);
  }));
  const said = [gotRepos && L("{n} 个工作目录", "{n} working directories", { n: gotRepos }), gotTasks && L("{n} 个对话", "{n} conversations", { n: gotTasks })].filter(Boolean).join(L("、", ", "));
  if (said) toast?.(L("导入了 {said}", "Imported {said}", { said }));
  for (const f of failed) toast?.error?.(L("「{title}」没导入：{why}", "\"{title}\" wasn't imported: {why}", { title: title(f.session), why: f.why }));
}

function Section({ title, hint, none, all, children }: { title: string; hint: string; none: string; all?: { picked: number; of: number; set: (on: boolean) => void }; children: React.ReactNode[] }) {
  return (
    <div className="pb-3">
      {/* The hint under the title, the whole width: beside it, it squeezed into a narrow column of three lines */}
      <div className="text-[13px] font-medium">{title}</div>
      <p className="pb-1.5 text-[11px] text-muted-foreground">{hint}</p>
      {children.length ? (
        <div className="flex flex-col gap-px">
          {/* Select all as the list's first row, its box in line with the rows' (a small link at the header's right
              end went unseen) */}
          {all && (
            <Line on={all.picked === all.of} some={all.picked > 0 && all.picked < all.of} onClick={() => all.set(all.picked < all.of)}>
              <span className="min-w-0 flex-1 font-medium">{L("全选", "Select all")}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{L("已选 {n} / {of}", "{n} of {of} picked", { n: all.picked, of: all.of })}</span>
            </Line>
          )}
          {children}
        </div>
      ) : (
        <div className="py-2 text-[12px] text-muted-foreground">{none}</div>
      )}
    </div>
  );
}

function Line({ on, some, disabled, onClick, title, children }: { on: boolean; some?: boolean; disabled?: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button title={title} disabled={disabled} onClick={onClick} className={clsx("flex min-h-8 items-center gap-2 rounded-md px-2 text-left text-[12.5px] max-md:min-h-10", disabled ? "opacity-55" : "hover:bg-accent/60")}>
      <span className={clsx("flex size-4 shrink-0 items-center justify-center rounded-sm border", on || some ? "border-brand bg-brand text-background" : "border-muted-foreground/40")}>
        {on ? <Check className="size-3" strokeWidth={3} /> : some ? <Minus className="size-3" strokeWidth={3} /> : null}
      </span>
      {children}
    </button>
  );
}
