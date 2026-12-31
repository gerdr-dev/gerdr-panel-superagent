// A conversation the person starts themselves while the panel shows Code: a task from the start, like the
// secretary's (the person, 2026-11-25: "I want it to be a task", and earlier: don't treat the ones I open differently from
// the secretary's). Gerdr hands every start in Code to the panel (core useCodeStart): the new-conversation page
// (Cmd+T, 进行中's +), ⌘D (a copy of the focused one: agent, folder, mode), the overview's new agent, a fork
// (continueFrom, with fork / forkText / forkBefore: Gerdr's fork dialog, which may fork a running conversation or fork from a reply, ending there). Here it becomes a task whose worker starts with the panel's tools and rules, sends nothing, and
// waits for the person's first message.

import { add, drop, start, blankTitle, viewOf } from "./tasks";
import { put } from "./groups";
import { L, setLang } from "./_i18n";

/** { cwd, title? (what the person said to start it; Gerdr sends the message itself, after this), group? (one of the person's own, whose + started it: local/groups.ts), agent?, mode?, continueFrom?, fork?, forkText?, forkBefore? } → { task, session, parts }: the worker Code shows, and its row as tasks.view gives it. */
export async function run(input: { cwd: string; title?: string; group?: string; agentPlugins?: string; agent?: string; mode?: string; continueFrom?: string; fork?: boolean; forkText?: boolean; forkBefore?: string }, ctx: Ctx) {
  setLang(ctx);
  const cwd = String(input?.cwd ?? "").trim();
  if (!cwd) throw new Error(L("要给目录（cwd）", "A folder (cwd) is needed"));
  const agent = input?.agent || undefined;
  const from = input?.continueFrom ? ctx.sessions.get(input.continueFrom) : undefined;
  if (input?.continueFrom && !from) throw new Error(L("要分出来的那个对话不在了", "The conversation to branch from is gone"));
  const was = String(from?.title ?? "").trim();
  // Its first message is only there seconds later from a phone (the round trips, a picture going up), and until then
  // it was an unspoken task the list leaves out, coming in late (the person, 2026-12-31): so it has its words from here
  const words = String(input?.title ?? "").trim();
  // A fresh one is named by Gerdr's auto title of the first message (autoTitle); a fork after the one it came from
  // running from the start: as a 待办 first, it showed there for as long as its worker took to start (up to a second),
  // then jumped to 进行中 (the person, 2026-12-27)
  const t = await add(
    // Its folder and agent from the start, so a branch's row is drawn whole while its worker starts
    (from
      ? { repo: cwd, ...(agent ?? from.agent ? { agent: agent ?? from.agent } : {}), status: "running", title: L("{t}（分支）", "{t} (branch)", { t: was || L("对话", "Conversation") }), prompt: L("从对话「{w}」分出来的：之前的内容都在上面，接下来做什么看你的下一条消息。", "Branched from the conversation \"{w}\": everything before is above; what to do next is in your next message.", { w: was || input.continueFrom || "" }) }
      : { status: "running", title: words || blankTitle(), autoTitle: true, blank: true, ...(words ? { begun: true } : {}), prompt: L("你自己新开的对话：要做什么看你的第一条消息。", "A conversation you opened yourself: what to do is in your first message.") }) as any,
    ctx,
  );
  try {
    // Before it starts, so its row comes up in the group and not in 进行中 first
    if (input.group) await put({ task: t.id, group: input.group }, ctx);
    const out: any = await start(
      { id: t.id, repo: cwd, ...(input.agentPlugins ? { agentPlugins: input.agentPlugins } : {}), ...(agent ? { agent } : {}), ...(input?.mode ? { mode: input.mode } : {}), ...(from ? { continueFrom: from.id, fork: !!input.fork, forkText: !!input.forkText, ...(input.forkBefore ? { forkBefore: input.forkBefore } : {}) } : { quiet: true }) },
      ctx,
    );
    return { task: t.id, session: out?.session as string, parts: viewOf(t.id, ctx) };
  } catch (e) {
    await drop({ id: t.id }, ctx).catch(() => {});
    throw e;
  }
}

