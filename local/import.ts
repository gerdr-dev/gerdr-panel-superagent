// Bringing in what the person already has in Code, once, by their choice (the page's 从 Code 导入): the project's
// workspaces as repositories (设置 → 仓库), and conversations as tasks. The panel lists only its own tasks; a Code
// conversation isn't one until it's brought in (the person, 2026-11-25: Code is 「一个可选的一次性导入」).
//
// A conversation isn't moved, it is carried on: a task is made for it and its worker starts as any worker does (the
// panel's tools, skills and rules, which only a conversation the panel started has) with `continueFrom` the original,
// so the chat so far is above and the agent knows it. The original is then closed (kept, readable). Nothing of this
// needs Gerdr to know about importing: listing conversations and carrying one on are all it gives.

import { workflow } from "./_config";
import { set as setSettings } from "./settings";
import { allAgents } from "./_agents";
import { add, drop, start } from "./tasks";
import { L, setLang } from "./_i18n";

const base = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
/**
 * A name for a conversation: its title, unless that is only the command the terminal ran (herdr's pane title is the
 * terminal's, e.g. "claude --resume e708…"), then its folder's name.
 */
export const nameOf = (title: string | undefined, cwd: string) => (!title || /^(claude|codex)(\s|$)/.test(title.trim()) ? base(cwd) : title);

/**
 * { repos?: [path…], sessions?: [id…], herdr?: [pane…] } → what was done, one entry per item. A conversation still
 * running is refused (it can't be carried on mid-turn): import it once it stops. herdr panes are first brought into
 * Gerdr (ctx.herdr.import: their agent sessions resumed), then carried on like a Code conversation: the worker gets the
 * chat as text, so nothing has to be quit in herdr (the person, 2026-12-18: 直接转成文字，用户不会做「先在 herdr 里退出」).
 */
export async function run(input: { repos?: string[]; sessions?: string[]; herdr?: string[] }, ctx: Ctx) {
  setLang(ctx);
  const out: { repos: string[]; tasks: { session: string; task: string; worker?: string }[]; failed: { session: string; why: string }[] } = { repos: [], tasks: [], failed: [] };
  const have = workflow(ctx).repos;
  const fresh = [...new Set((input?.repos ?? []).map((p) => p.replace(/\/+$/, "")).filter(Boolean))].filter((p) => !have.some((r) => r.path.replace(/\/+$/, "") === p));
  if (fresh.length) {
    setSettings({ repos: [...have, ...fresh.map((path) => ({ path }))] }, ctx);
    out.repos = fresh;
  }
  const known = new Set((input?.sessions?.length || input?.herdr?.length ? await allAgents(ctx) : []).map((a) => a.id));
  const ids: { id: string; key: string; from: "code" | "herdr" }[] = (input?.sessions ?? []).map((id) => ({ id, key: id, from: "code" }));
  if (input?.herdr?.length) {
    const h = (ctx as any).herdr;
    if (!h) for (const pane of input.herdr) out.failed.push({ session: pane, why: L("这个 Gerdr 还不能从 herdr 导入：升级 Gerdr 后再试", "This Gerdr can't import from herdr yet: update Gerdr first") });
    else
      for (const r of (await h.import(input.herdr)) as { pane: string; session?: string; error?: string }[]) {
        if (r.session) ids.push({ id: r.session, key: r.pane, from: "herdr" });
        else out.failed.push({ session: r.pane, why: r.error || L("没接上", "Couldn't be brought in") });
      }
  }
  for (const { id, key, from } of ids) {
    try {
      const s = ctx.sessions.get(id);
      if (!s) throw new Error(L("这个对话不在了", "This conversation is gone"));
      if ((s as any).tags?.panel === ctx.workspace.project) throw new Error(L("已经是这个面板的对话了", "It's this panel's conversation already"));
      if (s.status === "running" || s.status === "starting") throw new Error(L("还在跑：等它这一轮停下再导入", "Still running: import it once this turn stops"));
      if (s.status === "waiting") throw new Error(L("它在等你审批 / 回答：先在 Code 里处理掉再导入", "It waits for your approval / answer: deal with it in Code first, then import"));
      const title = nameOf(s.title, s.cwd);
      // The agent it ran on, when that one still exists (a role since removed: the workers' default carries it on)
      const agent = known.has(s.agent) ? s.agent : undefined;
      const prompt =
        from === "herdr"
          ? L("接着 herdr 里的对话「{t}」做（从 herdr 导入的，之前的内容都在上面）。", "Carry on with the herdr conversation \"{t}\" (imported from herdr; everything before is above).", { t: title })
          : L("接着 Code 里的对话「{t}」做（从 Code 导入的，之前的内容都在上面）。", "Carry on with the Code conversation \"{t}\" (imported from Code; everything before is above).", { t: title });
      const t = await add({ title, prompt, repo: s.cwd, ...(agent ? { agent } : {}) } as any, ctx);
      let started: any;
      try {
        started = await start({ id: t.id, ...(agent ? { agent } : {}), continueFrom: id }, ctx);
      } catch (e) {
        // No worker came of it: no card left behind for a conversation that is still where it was
        await drop({ id: t.id }, ctx).catch(() => {});
        throw e;
      }
      // The original goes off the screen (its tab closes); it is kept and can be reopened from Code's history
      await ctx.sessions.close(id).catch(() => {});
      out.tasks.push({ session: key, task: t.id, worker: started?.session });
    } catch (e: any) {
      out.failed.push({ session: key, why: String(e?.message ?? e) });
    }
  }
  return out;
}

/**
 * herdr's agent panes on this computer, for the import dialog: { panes, why? } — why: there's nothing to list (herdr
 * not installed, a Gerdr without ctx.herdr). Ones already this panel's (imported before) are left out.
 */
export async function herdr(_: unknown, ctx: Ctx) {
  setLang(ctx);
  const h = (ctx as any).herdr;
  if (!h) return { panes: [], why: L("这个 Gerdr 还不能从 herdr 导入：升级 Gerdr 后再试", "This Gerdr can't import from herdr yet: update Gerdr first") };
  try {
    const panes = ((await h.panes()) as any[]).map((p) => ({ ...p, title: nameOf(p.title, p.cwd) })).filter((p) => !(p.existing && (ctx.sessions.get(p.existing) as any)?.tags?.panel === ctx.workspace.project));
    return { panes };
  } catch (e: any) {
    return { panes: [], why: String(e?.message ?? e) };
  }
}
