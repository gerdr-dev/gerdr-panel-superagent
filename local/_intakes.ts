// Other panels' intakes (DESIGN.md「收件口」): what kind of work each panel takes, so the secretary hands a piece of
// work to the panel it belongs to (a video to analyse → the content panel's "save and analyse") instead of opening a worker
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

/** How an intake reads in "Where it went" and the secretary's words: "content · Save and analyse". */
export function intakeLabel(x: Pick<Intake, "panel" | "name">) {
  return `${x.panel.split("/").pop() || x.panel} · ${x.name}`;
}

/** The secretary's brief: the intakes it may hand work to, and when; "" when there are none. */
export function intakesText(ctx: Ctx): string {
  const list = otherIntakes(ctx);
  if (!list.length) return "";
  const lines = list.map((x) => `- \`${x.key}\` (${intakeLabel(x)}): ${x.description.replace(/\s+/g, " ").trim()}`);
  return (
    `## Other panels' intakes\n` +
    `These panels take a certain kind of work themselves (the results stay on their own pages, a favourites list for one). When something is clearly the kind an intake describes, give it to that intake and open no worker; only when none fits, hand it out as usual.\n` +
    `${lines.join("\n")}\n\n` +
    `- A [Message cN]: superagent.decide with ${JSON.stringify({ item: "c3", decision: "handoff", intake: list[0].key, reason: "why this one" })}: the message's text, the talk before it and its attachments go along, and "Where it went" records who got it; no task is created and the original conversation isn't answered.\n` +
    `- Something the user asked you directly, or a [Task tN] in the task list: \`gerdr panel intake <key> "what to do (links and requirements in full)" --from-task tN\` (with attachments add --file path), ` +
    `then \`tasks.edit '${JSON.stringify({ id: "t12", status: "done", summary: "handed to content · Save and analyse" })}'\`; for what the user told you directly with no task, leave out --from-task.\n` +
    `- Only you hand work to intakes; other panels' AI give work that isn't theirs back to you ([Handed over by …]).`
  );
}
