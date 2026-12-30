import { Check, ChevronDown, ChevronRight, Folder } from "lucide-react";
import { DropdownMenu as M } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import * as core from "@gerdr/core";
import { run } from "../lib/gerdr";
import { cn } from "../lib/utils";
import { usePortalContainer } from "../lib/portal";
import { PathPick, useAgents, type AgentChoice, type AgentOption } from "./pickers";
import { MODES } from "../settings/Settings";
import type { Who } from "../lib/settings";
import { L } from "../lib/i18n";
import { useTouchMenu } from "../lib/touchMenu";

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


/** What a card is started with: its own choice, else 设置 → worker (only with its agent). As local/tasks.ts workerOf. */
export function useWho(t: Partial<Who>): Partial<Who> {
  const w = useWorker();
  const same = (t.agent || w.agent) === w.agent;
  const pick = (k: "model" | "effort" | "mode") => t[k] || (same ? w[k] : "") || undefined;
  return { agent: t.agent || w.agent || undefined, model: pick("model"), effort: pick("effort"), mode: pick("mode") };
}

/** The entry an agent's own list marks as what it uses unset (claude's effort "" "默认 · …", its model "默认 · …"). */
const listDefault = (list: AgentChoice[] | undefined) => list?.find((o) => !o.id || /^(默认|default|use the default)/i.test(o.description ?? ""))?.name;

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
  const model = nameOf(a?.models, pick("model")) ?? listDefault(a?.models) ?? L("默认模型", "Default model");
  const effort = nameOf(a?.efforts, pick("effort")) ?? listDefault(a?.efforts);
  const mode = nameOf(modes, pick("mode")) ?? listDefault(modes) ?? L("默认", "Default");
  const groups: G[] = [
    ...(a?.models?.length ? [{ title: L("模型", "Model"), value: t.model ?? "", def: nameOf(a.models, (same ? w.model : "") || a.defaults?.model) ?? listDefault(a.models), options: a.models, onPick: (model: string) => onChange({ model }) }] : []),
    ...(a?.efforts?.length ? [{ title: L("思考强度", "Effort"), value: t.effort ?? "", def: nameOf(a.efforts, (same ? w.effort : "") || a.defaults?.effort) ?? listDefault(a.efforts), options: a.efforts, onPick: (effort: string) => onChange({ effort }) }] : []),
    {
      title: "agent",
      value: t.agent ?? "",
      def: nameOf(agents, w.agent || def?.id) ?? L("Gerdr 的默认 agent", "Gerdr's default agent"),
      options: agents.map((x) => ({ id: x.id, name: x.name, description: x.name === x.id ? undefined : x.id })),
      // Another agent: its own models, efforts and modes (claude's names mean nothing to codex), so those go
      onPick: (agent: string) => onChange(agent !== (t.agent ?? "") ? { agent, model: "", effort: "", mode: "" } : { agent }),
    },
  ];
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Drop label={<span className="max-w-28 truncate">{mode}</span>}>
        <Group title={L("权限模式", "Permission mode")} value={t.mode ?? ""} def={nameOf(modes, (same ? w.mode : "") || a?.defaults?.mode) ?? listDefault(modes)} options={modes} onPick={(mode) => onChange({ mode })} />
      </Drop>
      {/* The model's pill, as the composer's (OptionMenu CHIP in @gerdr/chat): the agent's icon, model · effort. Its
          menu lists the model, then the effort, as the composer's; the agent last, which the composer switches elsewhere */}
      <Drop chip label={<>{AgentIcon && <AgentIcon agent={agentId} className="size-3.5 shrink-0" />}<span className="truncate">{[model, effort].filter(Boolean).join(" · ")}</span></>}>
        {groups.map((g, i) => (
          <Group key={g.title} sep={i > 0} {...g} />
        ))}
      </Drop>
    </div>
  );
}

type G = { title: string; value: string; def?: string; options: AgentChoice[]; onPick: (v: string) => void };

// The composer's look (@gerdr/chat OptionMenu): a plain text dropdown, or with `chip` the model's pill with a surface of
// its own and fully round. cn, not clsx: rounded-full has to win over the base's rounded-md
const BASE = "flex h-7 min-w-0 select-none items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground data-[state=open]:bg-muted";
const CHIP = "gap-1.5 rounded-full border border-border/60 bg-muted/50 pl-1.5 pr-2 text-foreground/90 hover:bg-muted data-[state=open]:bg-muted";

function Drop({ label, chip, children }: { label: ReactNode; chip?: boolean; children: ReactNode }) {
  const container = usePortalContainer();
  // A tap opens it on release and closes it again on the next tap; a swipe along the chips' row (it scrolls sideways
  // on a phone) scrolls instead of popping it up — the chat composer's way (lib/touchMenu.ts; the person, 2026-12-12)
  const menu = useTouchMenu();
  return (
    <M.Root modal={false} {...menu.rootProps}>
      <M.Trigger {...menu.triggerProps} className={cn(BASE, chip && CHIP)}>
        {label}
        <ChevronDown className="-ml-0.5 size-3 shrink-0 opacity-60" />
      </M.Trigger>
      <M.Portal container={container ?? undefined}>
        <M.Content
          align="start"
          side="top"
          sideOffset={4}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={menu.onInteractOutside}
          className="pointer-events-auto z-50 max-h-[min(60vh,var(--radix-dropdown-menu-content-available-height))] w-72 overflow-x-hidden overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

const ITEM = "relative flex cursor-default select-none items-start gap-2 rounded-sm px-2 py-1.5 outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

/**
 * One of the menu's lists, drawn as the composer's (OptItems): a check, the name, its description under it. 默认 first
 * (nothing on the card: what the settings give). Older versions of a model family fold behind a row, as there.
 */
function Group({ title, value, def, options, onPick, sep }: G & { sep?: boolean }) {
  const [open, setOpen] = useState(false);
  // An agent's own "default" entry (claude's efforts list one with id "") is our 默认 already
  const real = options.filter((o) => o.id);
  const items: AgentChoice[] = [{ id: "", name: def ? L("默认（{name}）", "Default ({name})", { name: def }) : L("默认", "Default"), description: L("跟着「设置」走", "Follows Settings") }, ...(value && !real.some((o) => o.id === value) ? [{ id: value, name: value }] : []), ...real];
  const older = olderOptions(items, value);
  const shown = open ? items : items.filter((o) => !older.has(o.id));
  return (
    <M.Group>
      {sep && <M.Separator className="-mx-1 my-1 h-px bg-border" />}
      <M.Label className="px-2 py-1.5 text-[11px] text-muted-foreground">{title}</M.Label>
      {shown.map((o) => (
        <M.Item key={o.id || "__"} onSelect={() => o.id !== value && onPick(o.id)} className={ITEM}>
          <Check className={cn("mt-0.5 size-3.5 shrink-0", o.id === value ? "opacity-100" : "opacity-0")} />
          <div className="min-w-0">
            <div className="text-[13px]">{o.name}</div>
            {o.description && <div className="text-[11px] leading-snug text-muted-foreground">{o.description}</div>}
          </div>
        </M.Item>
      ))}
      {!open && older.size > 0 && (
        // Keeps the menu open: this row only unfolds the list
        <M.Item onSelect={(e) => (e.preventDefault(), setOpen(true))} className={cn(ITEM, "items-center text-[12px] text-muted-foreground")}>
          <ChevronRight className="size-3.5" />
          {L("还有 {n} 个旧版本", "{n} older versions", { n: older.size })}
        </M.Item>
      )}
    </M.Group>
  );
}

// A model's family and version from its name ("Opus 4.8" → opus [4, 8]; a leading "Claude" dropped), and the options a
// newer one of the same family hides — the composer's olderOptions (@gerdr/chat OptionMenu), kept in step by hand
const VERSION = /(?:^|[\s-])v?(\d+(?:\.\d+)*)(?=$|[\s-])/;
function versionOf(name: string) {
  const m = VERSION.exec(name);
  if (!m) return undefined;
  const fam = (name.slice(0, m.index) + " " + name.slice(m.index + m[0].length))
    .trim()
    .toLowerCase()
    .split(/[\s-]+/)
    .filter((w, i) => w && !(i === 0 && w === "claude"))
    .join(" ");
  return fam ? { fam, ver: m[1].split(".").map(Number) } : undefined;
}
const newer = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};
function olderOptions(options: AgentChoice[], keep: string) {
  const latest = new Map<string, number[]>();
  const parsed = options.map((o) => {
    const p = versionOf(o.name);
    if (p && (!latest.get(p.fam) || newer(p.ver, latest.get(p.fam)!))) latest.set(p.fam, p.ver);
    return p;
  });
  const out = new Set<string>();
  options.forEach((o, i) => {
    const p = parsed[i];
    if (p && o.id && o.id !== keep && newer(latest.get(p.fam)!, p.ver)) out.add(o.id);
  });
  return out;
}

let repoList: Promise<{ path: string; name: string }[]> | null = null;

/**
 * The working directory a card goes to, as a pill beside WhoBar's: 秘书来挑 (none: the secretary picks when it's sent
 * out), the directories in 设置, or another typed / browsed (PathPick, in the pill's place until it's picked). No worktree
 * switch: a worker opens its own worktree when the user's memory says so (skills/…/memory.md「让仓库默认开 worktree」);
 * the panel making one too nests the two (the user, 2026-12-04, chose to keep it that way).
 */
export function RepoBar({ repo, onChange }: { repo: string; onChange: (patch: { repo: string }) => void }) {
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
          placeholder={L("工作目录的绝对路径，或输入名字找最近用过的项目（回车确定）", "Absolute path of the working directory, or type a name to find a recent project (Enter to confirm)")}
          onEnter={() => {
            const p = typing.trim().replace(/(.)\/+$/, "$1");
            if (p) onChange({ repo: p });
            setTyping(null);
          }}
          action={
            <button className="shrink-0 px-1 text-[12px] text-muted-foreground hover:text-foreground" onClick={() => setTyping(null)}>
              {L("取消", "Cancel")}
            </button>
          }
        />
      </div>
    );
  const name = repo ? (repos.find((r) => r.path === repo)?.name ?? repo.replace(/\/+$/, "").split("/").pop()) : L("秘书来挑目录", "Secretary picks the folder");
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
        <M.Label className="px-2 py-1.5 text-[11px] text-muted-foreground">{L("工作目录", "Working directory")}</M.Label>
        {[{ path: "", name: L("秘书来挑", "Secretary picks") }, ...list].map((r) => (
          <M.Item key={r.path} onSelect={() => r.path !== repo && onChange({ repo: r.path })} className={cn(ITEM, "items-center")}>
            <Check className={cn("size-3.5 shrink-0", r.path === repo ? "opacity-100" : "opacity-0")} />
            <span className="shrink-0 text-[13px]">{r.name}</span>
            {r.path && <span className="ml-auto min-w-0 truncate pl-3 font-mono text-[11px] text-muted-foreground">{r.path.replace(/^\/Users\/[^/]+/, "~")}</span>}
          </M.Item>
        ))}
        <M.Separator className="-mx-1 my-1 h-px bg-border" />
        <M.Item onSelect={() => setTyping(repo)} className={cn(ITEM, "items-center")}>
          <span className="size-3.5 shrink-0" />
          {L("其他目录…", "Other folder…")}
        </M.Item>
      </Drop>
    </>
  );
}
