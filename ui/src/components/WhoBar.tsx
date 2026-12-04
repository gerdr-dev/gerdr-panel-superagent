import { Check, ChevronDown, Folder, GitBranch } from "lucide-react";
import clsx from "clsx";
import { DropdownMenu as M } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import * as core from "@gerdr/core";
import { run } from "../lib/gerdr";
import { usePortalContainer } from "../lib/portal";
import { PathPick, useAgents, type AgentChoice, type AgentOption } from "./pickers";
import { MODES } from "../settings/Settings";
import type { Who } from "../lib/settings";

const AgentIcon = (core as unknown as { AgentIcon?: (p: { agent: string; className?: string }) => ReactNode }).AgentIcon;

let workerDefaults: Promise<Who> | null = null;
/** 设置 → worker: what a card with nothing of its own is started with (before Gerdr's own defaults). */
function useWorker() {
  const [w, setW] = useState<Who>({ agent: "", model: "", effort: "", mode: "" });
  useEffect(() => {
    workerDefaults ??= run<{ settings: { worker: Who } }>("settings.get").then((r) => r.settings.worker);
    workerDefaults.then(setW, () => (workerDefaults = null));
  }, []);
  return w;
}

const item = "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-[13px] outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

/** The entry an agent's own list marks as what it uses unset (claude's effort "" "默认 · …", its model "默认 · …"). */
const listDefault = (list: AgentChoice[] | undefined) => list?.find((o) => !o.id || o.description?.startsWith("默认"))?.name;

const nameOf = (list: AgentChoice[] | undefined, id: string | undefined) => (id ? (list?.find((o) => o.id === id)?.name ?? id) : undefined);

/**
 * Who a card not sent out yet will be started as — its agent, model, effort and permission mode — as the chat's
 * composer shows them (a mode menu, then the agent's icon with "model · effort"), changed the same way. What the menus
 * show is what 派出去 would use: the card's own choice, else 设置 → worker (only with the agent it was set for: a mode
 * or model is an agent's own word), else Gerdr's defaults for that agent (local/tasks.ts workerOf). A choice is saved
 * on the card (tasks.edit); "默认" clears it, so the card follows the settings again. The secretary, when it still
 * picks the card's repository, is told to keep a chosen agent / model (local/_main.ts taskBlock).
 */
export function WhoBar({ t, onChange }: { t: { agent?: string; model?: string; effort?: string; mode?: string }; onChange: (patch: Partial<Who>) => void }) {
  const agents = useAgents();
  const w = useWorker();
  const def = agents.find((a) => a.default);
  const agentId = t.agent || w.agent || def?.id || "claude";
  const a: AgentOption | undefined = agents.find((x) => x.id === agentId);
  // As workerOf: 设置 → worker's model / effort / mode go only with its own agent (none there = any card with none)
  const same = (t.agent || w.agent) === w.agent;
  const modes = a?.modes?.length ? a.modes : (MODES[a?.base ?? agentId] ?? []);
  // In effect when 派出去 is pressed now: the card's, else the worker setting's (same agent), else Gerdr's
  const pick = (k: "model" | "effort" | "mode") => t[k] || (same ? w[k] : "") || a?.defaults?.[k] || "";
  const model = nameOf(a?.models, pick("model")) ?? listDefault(a?.models) ?? "默认模型";
  const effort = nameOf(a?.efforts, pick("effort")) ?? listDefault(a?.efforts);
  const mode = nameOf(modes, pick("mode")) ?? listDefault(modes) ?? "默认";
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Drop label={<span className="truncate">{mode}</span>}>
        <Group title="权限模式" value={t.mode ?? ""} def={nameOf(modes, (same ? w.mode : "") || a?.defaults?.mode) ?? listDefault(modes)} options={modes} onPick={(mode) => onChange({ mode })} />
      </Drop>
      <Drop
        chip
        label={
          <>
            {AgentIcon && <AgentIcon agent={agentId} className="size-3.5 shrink-0" />}
            <span className="truncate">{[model, effort].filter(Boolean).join(" · ")}</span>
          </>
        }
      >
        <Group
          title="agent"
          value={t.agent ?? ""}
          def={nameOf(agents, w.agent || def?.id) ?? "Gerdr 的默认 agent"}
          options={agents}
          // Another agent: its own models, efforts and modes (claude's names mean nothing to codex), so those go
          onPick={(agent) => onChange(agent !== (t.agent ?? "") ? { agent, model: "", effort: "", mode: "" } : { agent })}
        />
        {!!a?.models?.length && <Group title="模型" value={t.model ?? ""} def={nameOf(a.models, (same ? w.model : "") || a.defaults?.model) ?? listDefault(a.models)} options={a.models} onPick={(model) => onChange({ model })} />}
        {!!a?.efforts?.length && <Group title="思考强度" value={t.effort ?? ""} def={nameOf(a.efforts, (same ? w.effort : "") || a.defaults?.effort) ?? listDefault(a.efforts)} options={a.efforts} onPick={(effort) => onChange({ effort })} />}
      </Drop>
    </div>
  );
}

function Drop({ label, chip, children }: { label: ReactNode; chip?: boolean; children: ReactNode }) {
  const container = usePortalContainer();
  return (
    <M.Root modal={false}>
      <M.Trigger
        className={clsx(
          "flex h-7 min-w-0 max-w-56 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground data-[state=open]:bg-muted",
          chip && "gap-1.5 rounded-full border border-border/60 bg-muted/50 pr-2 pl-1.5 text-foreground/90",
        )}
      >
        {label}
        <ChevronDown className="size-3 shrink-0 opacity-60" />
      </M.Trigger>
      <M.Portal container={container ?? undefined}>
        <M.Content
          align="start"
          side="top"
          sideOffset={4}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="pointer-events-auto z-50 max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-64 overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/** One of the menu's lists: 默认 (nothing on the card: what the settings give), then the choices. */
function Group({ title, value, def, options, onPick }: { title: string; value: string; def?: string; options: AgentChoice[]; onPick: (v: string) => void }) {
  // An agent's own "default" entry (claude's efforts list one with id "") is our 默认 already
  const real = options.filter((o) => o.id);
  const items = [{ id: "", name: def ? `默认（${def}）` : "默认" }, ...(value && !real.some((o) => o.id === value) ? [{ id: value, name: value }] : []), ...real];
  return (
    <M.Group className="[&+&]:mt-1 [&+&]:border-t [&+&]:pt-1">
      <M.Label className="px-2 py-1 text-[11px] text-muted-foreground">{title}</M.Label>
      {items.map((o) => (
        <M.Item
          key={o.id}
          onSelect={() => o.id !== value && onPick(o.id)}
          className={item}
        >
          {o.id === value && <Check className="absolute left-2 size-3.5" />}
          <span className="truncate">{o.name}</span>
          {o.name !== o.id && o.id && <span className="ml-auto truncate pl-3 text-[11px] text-muted-foreground">{o.id}</span>}
        </M.Item>
      ))}
    </M.Group>
  );
}

let repoList: Promise<{ path: string; name: string }[]> | null = null;

/**
 * The working directory a card goes to, as a pill beside WhoBar's: 秘书来挑 (none: the secretary picks when it's sent
 * out), the directories in 设置, or another typed / browsed (PathPick, in the pill's place until it's picked). With a
 * directory, `worktree` (when given) toggles a git worktree of its own.
 */
export function RepoBar({ repo, worktree, onChange }: { repo: string; worktree?: boolean; onChange: (patch: { repo?: string; worktree?: boolean }) => void }) {
  const [repos, setRepos] = useState<{ path: string; name: string }[]>([]);
  const [typing, setTyping] = useState<string | null>(null);
  useEffect(() => {
    repoList ??= run<{ path: string; name: string }[]>("tasks.repos");
    repoList.then(setRepos, () => (repoList = null));
  }, []);
  if (typing !== null)
    return (
      <div className="min-w-0 flex-1 basis-full">
        <PathPick
          value={typing}
          onChange={setTyping}
          placeholder="工作目录的绝对路径，或输入名字找最近用过的项目（回车确定）"
          onEnter={() => {
            const p = typing.trim().replace(/(.)\/+$/, "$1");
            if (p) onChange({ repo: p });
            setTyping(null);
          }}
          action={
            <button className="shrink-0 px-1 text-[12px] text-muted-foreground hover:text-foreground" onClick={() => setTyping(null)}>
              取消
            </button>
          }
        />
      </div>
    );
  const name = repo ? (repos.find((r) => r.path === repo)?.name ?? repo.replace(/\/+$/, "").split("/").pop()) : "秘书来挑目录";
  const list = repo && !repos.some((r) => r.path === repo) ? [{ path: repo, name: repo.split("/").pop() || repo }, ...repos] : repos;
  return (
    <>
      <Drop
        label={
          <>
            <Folder className="size-3.5 shrink-0" />
            <span className="truncate" title={repo || undefined}>
              {name}
            </span>
          </>
        }
      >
        <M.Label className="px-2 py-1 text-[11px] text-muted-foreground">工作目录</M.Label>
        {[{ path: "", name: "秘书来挑" }, ...list].map((r) => (
          <M.Item key={r.path} onSelect={() => r.path !== repo && onChange({ repo: r.path })} className={item}>
            {r.path === repo && <Check className="absolute left-2 size-3.5" />}
            <span className="shrink-0">{r.name}</span>
            {r.path && <span className="ml-auto min-w-0 truncate pl-3 font-mono text-[11px] text-muted-foreground">{r.path.replace(/^\/Users\/[^/]+/, "~")}</span>}
          </M.Item>
        ))}
        <M.Separator className="my-1 h-px bg-border" />
        <M.Item onSelect={() => setTyping(repo)} className={item}>
          其他目录…
        </M.Item>
      </Drop>
      {repo && worktree !== undefined && (
        <button
          title="在这个仓库的独立 git worktree 里做（分支 task/<id>）"
          onClick={() => onChange({ worktree: !worktree })}
          className={clsx("flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] hover:bg-muted", worktree ? "text-brand" : "text-muted-foreground hover:text-foreground")}
        >
          <GitBranch className="size-3.5" />
          worktree
        </button>
      )}
    </>
  );
}
