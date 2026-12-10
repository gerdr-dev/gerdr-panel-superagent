// Other panels' intakes (DESIGN.md「收件口」): what kind of work each panel takes, so the secretary hands a piece of
// work to the panel it belongs to (a video to analyse → the content panel's 收藏并分析) instead of opening a worker
// here. Only the secretary hands work out this way; other panels' AI give what isn't theirs back to the secretary,
// through this panel's own intake (intakes/secretary.json → secretary.intake). A helper file: nothing here is callable.

export type Intake = { key: string; panel: string; id: string; name: string; description: string; fn: string };

/** Every intake but this panel's own; [] on a Gerdr from before intakes (no ctx.intakes) or when listing fails. */
export function otherIntakes(ctx: Ctx): Intake[] {
  if (!ctx.intakes) return [];
  try {
    return ctx.intakes.list().filter((x) => x.panel !== ctx.workspace.project);
  } catch (e: any) {
    ctx.log(`收件口列不出来：${e?.message ?? e}`);
    return [];
  }
}

/** How an intake reads in 去向 and the secretary's words: "content · 收藏并分析". */
export function intakeLabel(x: Pick<Intake, "panel" | "name">) {
  return `${x.panel.split("/").pop() || x.panel} · ${x.name}`;
}

/** The secretary's brief: the intakes it may hand work to, and when; "" when there are none. */
export function intakesText(ctx: Ctx): string {
  const list = otherIntakes(ctx);
  if (!list.length) return "";
  const lines = list.map((x) => `- \`${x.key}\`（${intakeLabel(x)}）：${x.description.replace(/\s+/g, " ").trim()}`);
  return (
    `## 别的面板的收件口\n` +
    `这些面板自己接某一类活（结果留在它们自己的页面里，比如收藏夹）。一件事明显是某个收件口说的那一类，就交给它，不开 worker；对不上才照常派。\n` +
    `${lines.join("\n")}\n\n` +
    `- [消息 cN]：superagent.decide 给 ${JSON.stringify({ item: "c3", decision: "handoff", intake: list[0].key, reason: "为什么是它" })}：消息的正文、前文和附件会一起交过去，去向里记下交给了谁；不建任务，也不回原对话。\n` +
    `- 用户直接交代的、任务列表里的 [任务 tN]：\`gerdr panel intake <key> "要做的事（链接、要求都写全）" --from-task tN\`（有附件加 --file 路径），` +
    `再 \`tasks.edit '${JSON.stringify({ id: "t12", status: "done", summary: "交给了 content · 收藏并分析" })}'\`；用户直接对你说的、没有任务的，不带 --from-task。\n` +
    `- 只有你往收件口分派；别的面板的 AI 遇到不归它的活会交回给你（[交来的 …]）。`
  );
}
