import * as core from "@gerdr/core";
import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import type { SettingsTab } from "../components/SettingsSheet";
import { project } from "./gerdr";

// This panel is a Code of its own, made from Code's parts (core CodeView): Gerdr's panes, tabs and terminals as they
// are, and a list we draw ourselves, grouped by where each piece of work stands instead of by workspace. There is no board. What's behind the secretary (设置, 流程, 记忆, 触发器, 定时任务, 去向) is a sheet over Code.
// Through the namespace: CodeView is experimental (2026-11); a Gerdr without it can't show this panel (layout.tsx says so).
/** A pane of Code's layout (core CodeRowInfo): a conversation, a terminal, a file, a browser page… */
export type CodeRowInfo = {
  pane: string;
  kind: "session" | "terminal" | "file" | "browser" | "subagent" | "page" | "new";
  /** A panel's page in a pane (kind "page"): which panel and page. */
  page?: { key: string; path: string; title?: string };
  session?: string;
  cwd?: string;
  workspace: { id: string; name: string; cwd?: string };
  current: boolean;
  /** A pane that isn't a conversation: the conversation in its tab, the one it belongs to (unset on an older Gerdr). */
  owner?: string;
};
type Core = {
  CodeView?: (props: { sidebar?: ReactNode; list?: "add" | "replace" }) => ReactNode;
  CodeRow?: (props: CodeRowProps) => ReactNode;
  codeRowLoose?: boolean;
  useCodeRows?: (of?: "here" | "code") => CodeRowInfo[];
  newCodeTab?: (opts?: { cwd?: string }) => void;
  closeCodeDrawer?: () => void;
  useCodePaneTag?: (fn: (row: { pane: string; session?: string; page?: { key: string; path: string } }) => CodePaneTag | CodePaneTag[] | null) => void;
  jumpInCode?: (session: string, ref: string) => void;
  useCodeDirs?: (dirs: { path: string; name?: string; color?: string }[]) => void;
  useCodeNoun?: (noun: string) => void;
  useCodeOrder?: (sessions: string[]) => void;
  useCodeOverview?: (sessions: string[]) => void;
  useCodeNumber?: (session?: string) => number | undefined;
  useCodeStart?: (fn: (o: { agent: string; cwd: string; mode?: string; title?: string; agentPlugins?: string; continueFrom?: string; fork?: boolean; forkText?: boolean; forkBefore?: string }) => Promise<string>) => void;
  codePageRows?: boolean;
  useCodePage?: (fn: (page: { key: string; path: string }) => { dir?: string; task?: boolean } | null) => void;
  useCodeRowMenu?: (fn: (row: { pane: string; session?: string; page?: { key: string; path: string } }) => CodeMenuItem[]) => void;
  codeSessionMenu?: (session: string) => CodeMenuItem[];
  useCodeRowDrop?: (fn: (row: { pane: string; session?: string; drag?: { type: string; data: string } }) => void) => (el: HTMLElement | null) => void;
  showInCodeView?: (session: string, replace?: string) => void;
  useCodeSession?: () => string | undefined;
  useCodeCloseFallback?: (fn: (row: { pane: string; session?: string; drag?: { type: string; data: string } }) => void | boolean, tasks?: string[]) => void;
  usePanelPane?: () => { id: string; place: "pane" | "side" } | null;
};
const c = core as unknown as Core;

export const CodeView = c.CodeView;
/**
 * Code's own row, for every row of ours that is a conversation or a task: by its pane, by its conversation (`session`,
 * pane or not) or, with no conversation, `label` / `icon` / `onPick` / `menu` / `drag`. One row for all of them, so
 * they look and behave alike (status dot, unread, menu, ⌘ number); ours drawn beside Code's had none of the dots.
 */
export type CodeRowProps = {
  pane?: string;
  session?: string;
  where?: ReactNode;
  below?: ReactNode;
  time?: number;
  timeBelow?: boolean;
  untitled?: string;
  current?: boolean;
  label?: string;
  icon?: ReactNode;
  onPick?: () => void;
  menu?: () => CodeMenuItem[];
  drag?: { type: string; data: string };
  splitDrag?: boolean;
};
export const CodeRow = c.CodeRow!;
/** CodeRow takes `session` and rows with no conversation. A Gerdr before 2026-12-01 takes a pane only: our own rows stand in for the rest. */
export const rowLoose = !!c.codeRowLoose;
/** "code": Code mode's panes rather than this panel's own (a Gerdr before 2026-11-26 has one layout and ignores it). */
export const useCodeRows: (of?: "here" | "code") => CodeRowInfo[] = c.useCodeRows!;
/** A place Code's rows can be dropped on (a group of ours). Without it (an older Gerdr): nothing lands, the buttons still move. */
export const useCodeRowDrop: (fn: (row: { pane: string; session?: string; drag?: { type: string; data: string } }) => void) => (el: HTMLElement | null) => void = c.useCodeRowDrop ?? (() => () => {});
/** `confirm`: the first pick shows this text, the second runs it. An older Gerdr ignores it and runs on the first. */
export type CodeMenuItem = { id: string; label: string; icon?: ReactNode; disabled?: boolean; confirm?: string; danger?: boolean; count?: number; place?: "low" | "end"; onSelect?: () => void; children?: CodeMenuItem[] };
/** Our items in a pane's ⋯ menu and its row's right-click menu (移到…). Without it (an older Gerdr): none there. */
export const useCodeRowMenu: (fn: (row: { pane: string; session?: string; page?: { key: string; path: string } }) => CodeMenuItem[]) => void = c.useCodeRowMenu ?? (() => {});
/** Both of these are asked about our pages too (a 待办's): its title bar is Gerdr's, as a task's. An older Gerdr: the page draws its own. */
export const pageRows = !!c.codePageRows;
/** What a page of ours in a pane stands for: its directory in the title bar, and no × (a task has none). An older Gerdr: neither. */
export const useCodePage: NonNullable<Core["useCodePage"]> = c.useCodePage ?? (() => {});
/** Gerdr's own items for one of our conversations without a pane (标为已读, 在右侧分屏打开, 重命名会话): what Code's row has besides ours. Without it (an older Gerdr): none. */
export const codeSessionMenu = (session: string): CodeMenuItem[] => c.codeSessionMenu?.(session) ?? [];
/** The folders offered on Code's new-conversation page while we show: ours (设置 → 仓库), not Code's workspaces. */
export const useCodeDirs: (dirs: { path: string; name?: string; color?: string }[]) => void = c.useCodeDirs ?? (() => {});
/** What Code calls a new one while we show (the new-conversation page's title, an empty pane's tab). An older Gerdr: 新会话. */
export const useCodeNoun: (noun: string) => void = c.useCodeNoun ?? (() => {});
/**
 * Conversations started in Code while we show (Cmd+T, 进行中's +, ⌘D, a fork) start as ours: a task's worker. Without
 * it (an older Gerdr) they stay Code's, and show here only once imported.
 */
export const useCodeStart: (fn: (o: { agent: string; cwd: string; mode?: string; title?: string; agentPlugins?: string; continueFrom?: string; fork?: boolean; forkText?: boolean; forkBefore?: string }) => Promise<string>) => void = c.useCodeStart ?? (() => {});
/**
 * Our list's order (the conversations of its rows, as shown): ⌘1–9, ⇧⌘] / ⇧⌘[, ⌘E and where ⌘W lands go by it
 * instead of Code's tabs and workspaces. An older Gerdr: Code's keys as they were.
 */
export const useCodeOrder: (sessions: string[]) => void = c.useCodeOrder ?? (() => {});
/**
 * The conversations a phone's overview pages through while we show (its strip of tabs, the swipe), in our order. An
 * older Gerdr: the overview stays Code's "active".
 */
export const useCodeOverview: (sessions: string[]) => void = c.useCodeOverview ?? (() => {});
/** The ⌘N number for a row we draw ourselves, while ⌘ is held (Code's rows number themselves). */
export const useCodeNumber: (session?: string) => number | undefined = c.useCodeNumber ?? (() => undefined);
/** Close a phone's drawer (Code's list), before showing what opens behind it. */
export const closeCodeDrawer = () => c.closeCodeDrawer?.();
/** `short`: what it reads on a phone instead of `label` ("": the icon alone). A Gerdr before 2026-12-01 shows `label`. */
export type CodePaneTag = { label: string; short?: string; icon?: ReactNode; tone?: "warn" | "ok" | "brand"; title?: string; items?: CodeMenuItem[] };
/** A tag after a pane's title (a task's number and status, tapped to move it). Without it (an older Gerdr): none. */
export const useCodePaneTag: (fn: (row: { pane: string; session?: string; page?: { key: string; path: string } }) => CodePaneTag | CodePaneTag[] | null) => void = c.useCodePaneTag ?? (() => {});
/**
 * Show a conversation in Code scrolled to one of its cards (a question waiting on the person). An older Gerdr: just shows it.
 * `ref` is the card's own ref (a tool result's gerdrCard.ref), which the caller works out from the ask: core matches whole
 * cards only, and a ref no card has sends the chat loading and scrolling up to its very top. See askCardRef.
 */
export const jumpInCode = (session: string, ref: string) =>
  c.jumpInCode ? c.jumpInCode(session, ref) : c.showInCodeView?.(session);
/**
 * The ref of the chat card a question is in (local/board.ts): an ask of one question is that question's own card
 * (`a5#1`); one of several lives inside its ask's task-steps card (`a5`). Cutting `#` off every ref (t510, 2026-12-04,
 * for the several case) broke the single one: its 等你 item found no card and scrolled the chat up past it (t553).
 */
export const askCardRef = (ask: { id: string; questions?: unknown[] }, question?: string) =>
  question && (ask.questions?.length ?? 0) <= 1 ? `${ask.id}#${question}` : ask.id;
export const newCodeTab = (opts?: { cwd?: string }) => c.newCodeTab?.(opts);
// All of it or nothing: the list is ours to draw (list="replace"), from Code's rows
export const canHostCode = !!c.CodeView && !!c.showInCodeView && !!c.CodeRow && !!c.useCodeRows;
export const showInCode = (session: string, replace?: string) => c.showInCodeView?.(session, replace);
export const useCodeSession: () => string | undefined = c.useCodeSession ?? (() => undefined);
/** ⌘W where Gerdr closes nothing (a task alone on screen): ours to answer. An older Gerdr: the key does nothing there. */
/**
 * `tasks`: the conversations that show no × (closing them asks here); the rest keep it. `fn` returning false hands a
 * close back to Gerdr, which closes it as Code does. An older Gerdr ignores both: no × on any conversation alone on
 * screen, and what isn't answered here stays open.
 */
export const useCodeCloseFallback: (
  fn: (row: { pane: string; session?: string; drag?: { type: string; data: string } }) => void | boolean,
  tasks?: string[],
) => void = c.useCodeCloseFallback ?? (() => {});

/**
 * A task opened from outside the list, as a click on its row opens it (CodeSection): its worker's conversation, or the
 * card of one that has none (TaskDetail). The sorting room's double-click on a 待办 did nothing before (the person,
 * 2026-12-11: "为什么有一些无法双击打开"). A window event for this panel (`project`), which the list marks taken: false
 * back means no list of ours is on screen to open it.
 */
const OPEN_TASK = "superagent:open-task";
export function openTask(id: string): boolean {
  return !window.dispatchEvent(new CustomEvent(OPEN_TASK, { detail: { project, id }, cancelable: true }));
}
export function onOpenTask(fn: (id: string) => void) {
  const h = (e: Event) => {
    const d = (e as CustomEvent<{ project: string; id: string }>).detail;
    if (d?.project !== project) return;
    e.preventDefault();
    fn(d.id);
  };
  window.addEventListener(OPEN_TASK, h);
  return () => window.removeEventListener(OPEN_TASK, h);
}

/** The settings sheet's open tab; null = Code. Not kept across reloads: coming back, one wants Code. */
let settings: SettingsTab | null = null;
const subs = new Set<() => void>();

export function openSettings(tab: SettingsTab | null) {
  // Opened from the list: on a phone that list is Gerdr's drawer, over everything
  if (tab) c.closeCodeDrawer?.();
  if (tab === settings) return;
  settings = tab;
  for (const f of subs) f();
}

export function useSettingsTab(): SettingsTab | null {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => settings,
  );
}

/**
 * Where this page is drawn when it isn't the panel's own screen (null there): a block of a composed panel (another
 * panel made of parts, Gerdr's lib/compose.ts) or a pane on the right. There it is one of the parts ui.json offers
 * (pages/part/), not Code with our list. An older Gerdr has no such places.
 */
export const usePanelPlace: () => { id: string; place: "pane" | "side" } | null = c.usePanelPane ?? (() => null);
