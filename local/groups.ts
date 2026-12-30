// The person's own groups in the task list, for conversations that go on for good (运营, 某个产品的日常) rather than
// being finished: they had no place but 进行中, among the short tasks, moving up and down with every turn (the person,
// 2026-12-23; DESIGN.md「自建分组」). One in a group is still a task, 进行中 in its data, so its worker's tools, the
// messages it follows and its waits all work as ever; only the list draws it elsewhere, in the order kept here.
//
// Kept apart from the tasks, in one file: a group's order is one list, and moving a row must not touch the task
// (its updatedAt is when it last moved on).
//
// A member is drawn in its group only while it is 待办 / 进行中. One moved to 已完成 some other way (the
// secretary, a detail page) shows there, and is back in its group once in progress again.

import { find, load as loadTasks } from "./_store";
import { noticeAgent } from "./_store";
import { inGroupNote } from "./_letgo";
import { GROUPS_FILE as FILE, letGoIn, loadGroups as load, type Data, type Group } from "./_groups";
import { movedTo, sections } from "../ui/src/lib/groupOrder";
import { GROUP_ICONS } from "../ui/src/lib/groupIcons";
import { L, setLang } from "./_i18n";
import { setStatus } from "./tasks";

export type { Group };

/** What the page gets: the groups, and every section of the list in order. */
const shown = (d: Data): { groups: Group[]; order: string[] } => ({ groups: d.groups, order: sections(d.groups, d.order) });

/** Read, change, write back; again when another run wrote in between. Tells the workers it lets go or no longer does. */
function change(ctx: Ctx, fn: (d: Data) => void) {
  for (let i = 0; ; i++) {
    const { data, etag } = load(ctx);
    const was = letGoIn(data);
    fn(data);
    try {
      ctx.fs.write(FILE, JSON.stringify(data, null, 2) + "\n", etag ? { etag } : undefined);
    } catch (e) {
      if (i >= 4) throw e;
      continue;
    }
    tell(ctx, was, letGoIn(data));
    return shown(data);
  }
}

/**
 * A note to each worker whose task starts or stops going by a let-go group, whichever way that came about (dragged in or
 * out, the group switched or deleted). One with a choice of its own goes by that: nothing changed for it.
 */
function tell(ctx: Ctx, was: Map<string, string>, now: Map<string, string>) {
  const ids = [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.has(id) !== now.has(id));
  if (!ids.length) return;
  for (const t of loadTasks(ctx).store.tasks) {
    if (!ids.includes(t.id) || t.letgo !== undefined || !t.session || t.status === "done" || t.status === "dropped") continue;
    const g = now.get(t.id);
    // The key of the task's own switch (tasks.ts edit): only the last of them still holds
    if (g !== undefined) noticeAgent(ctx, t.session, "mode:letgo", inGroupNote(g), L("分组「{g}」放行了这个任务", "The group \"{g}\" let this task go", { g }));
    else
      noticeAgent(
        ctx,
        t.session,
        "mode:letgo",
        `[Task panel] This task is no longer let go through the group "${was.get(t.id)}": go by my_task's letgo (none: ask as usual).`,
        L("分组「{g}」不再放行这个任务", "The group \"{g}\" no longer lets this task go", { g: was.get(t.id)! }),
      );
  }
}

const of = (d: Data, id: string) => {
  const g = d.groups.find((x) => x.id === id);
  if (!g) throw new Error(L("没有这个分组：{id}", "No such group: {id}", { id }));
  return g;
};
const named = (name: unknown) => {
  const n = String(name ?? "").trim();
  if (!n) throw new Error(L("分组要有名字", "A group needs a name"));
  return n;
};
const out = (d: Data, task: string) => {
  for (const g of d.groups) g.tasks = g.tasks.filter((x) => x !== task);
};

/** The person's groups, each with its tasks' ids in order, and the list's sections top to bottom (`order`: groups' ids and statuses). */
export function get(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  return shown(load(ctx).data);
}

/** Which group each task is in: { [task id]: the group's name }. */
export function groupNames(ctx: Ctx): Record<string, string> {
  return Object.fromEntries(load(ctx).data.groups.flatMap((g) => g.tasks.map((t) => [t, g.name])));
}

/** The icon as kept: undefined for the folder every group has anyway. */
const iconed = (icon: unknown) => {
  const i = String(icon ?? "").trim();
  if (i && !(GROUP_ICONS as readonly string[]).includes(i)) throw new Error(L("没有这个图标：{i}（{all}）", "No such icon: {i} ({all})", { i, all: GROUP_ICONS.join(" / ") }));
  return i && i !== GROUP_ICONS[0] ? i : undefined;
};

/** A new group, last. { name, icon?: one of lib/groupIcons.ts, task?: a task to put in it, letgo?: let go what is in it (off when left out) } */
export async function create(input: { name: string; icon?: string; task?: string; letgo?: boolean }, ctx: Ctx) {
  setLang(ctx);
  const name = named(input?.name);
  const icon = iconed(input.icon);
  let id = "";
  const r = change(ctx, (d) => {
    id = `g${d.next++}`;
    d.groups.push({ id, name, tasks: [], ...(icon ? { icon } : {}), ...(isOn(input.letgo) ? { letgo: true } : {}) });
  });
  return input.task ? put({ task: input.task, group: id }, ctx) : r;
}

/** { id, name?, icon?: one of lib/groupIcons.ts }: what is left out stays */
export function rename(input: { id: string; name?: string; icon?: string }, ctx: Ctx) {
  setLang(ctx);
  const name = input.name === undefined ? undefined : named(input.name);
  const icon = iconed(input.icon);
  return change(ctx, (d) => {
    const g = of(d, input.id);
    if (name !== undefined) g.name = name;
    if (input.icon !== undefined) g.icon = icon;
  });
}

const isOn = (v: unknown) => v === true || v === "true";

/**
 * Let it go for a whole group: { id, on }. On: the tasks in it are let go while they are there (their workers decide
 * and send messages without the user), except one with a choice of its own.
 */
export function letgo(input: { id: string; on: boolean }, ctx: Ctx) {
  setLang(ctx);
  return change(ctx, (d) => void (of(d, input.id).letgo = isOn(input.on) || undefined));
}

/** The section asked for: a group's id or a status. */
const section = (d: Data, id: string) => (sections(d.groups).includes(id) ? id : of(d, id).id);

/** Moves a section of the list up (by: -1) or down (by: 1). { id: a group's id, or todo | running | done, by } */
export function shift(input: { id: string; by: number }, ctx: Ctx) {
  setLang(ctx);
  return change(ctx, (d) => {
    const keys = sections(d.groups, d.order);
    const at = keys.indexOf(section(d, input.id)) + (Number(input.by) || 0);
    d.order = movedTo(keys, input.id, keys[Math.max(0, Math.min(keys.length - 1, at))]);
  });
}

/** Puts a section in the place of another: { id, on }, each a group's id or todo | running | done. From above it goes below it, from below above it. */
export function place(input: { id: string; on: string }, ctx: Ctx) {
  setLang(ctx);
  return change(ctx, (d) => void (d.order = movedTo(sections(d.groups, d.order), section(d, input.id), section(d, input.on))));
}

/** Deletes a group. Its tasks are kept: they are listed by their status again (进行中). { id } */
export function remove(input: { id: string }, ctx: Ctx) {
  setLang(ctx);
  return change(ctx, (d) => {
    of(d, input.id);
    d.groups = d.groups.filter((g) => g.id !== input.id);
  });
}

/**
 * Puts a task in one of the person's groups: it is a long-running conversation from then on, listed there and not in
 * 进行中 (a done one is in progress again). { task, group: the group's id, or null to take it out,
 * at?: its place in the group, counted without it; the end when left out }
 */
export async function put(input: { task: string; group: string | null; at?: number }, ctx: Ctx) {
  setLang(ctx);
  const t = find(loadTasks(ctx).store, input.task);
  if (input.group) {
    of(load(ctx).data, input.group);
    if (t.status === "dropped") throw new Error(L("{id} 已经放弃了：先恢复它", "{id} was dropped: restore it first", { id: t.id }));
    if (t.status === "done") await setStatus({ id: t.id, status: "running" }, ctx);
  }
  return change(ctx, (d) => {
    const g = input.group ? of(d, input.group) : undefined;
    out(d, t.id);
    g?.tasks.splice(input.at ?? g.tasks.length, 0, t.id);
  });
}
