// What the new-task page offers to have set up first (ui/ui.json "start", Gerdr's start page): each is a message the
// person sends to a new task as it reads, or skips. Only what isn't set up yet.

import { sources } from "./inbox";
import { generalDir, workflow } from "./_config";
import { L, setLang } from "./_i18n";

/** Worth having set up first and not set up yet: [{ id, say }], `say` the message for the agent that does it. */
export function steps(input: unknown, ctx: Ctx) {
  setLang(ctx);
  const left: { id: string; say: string }[] = [];
  if (!sources(input, ctx).some((s) => s.enabled))
    left.push({
      id: "messages",
      say: L("帮我把 Slack 或飞书接到 Superagent，别人找我的消息自动进待办", "Connect my Slack or Feishu to the Superagent, so what people ask me for lands in To do by itself"),
    });
  const general = generalDir(ctx); // there from the start, for work that belongs to no repository
  if (!workflow(ctx).repos.some((r) => r.path !== general))
    left.push({ id: "repos", say: L("帮我把常用的仓库加到 Superagent，派活时直接选", "Add the repositories I use most to the Superagent, so I can pick one for a task") });
  return left;
}
