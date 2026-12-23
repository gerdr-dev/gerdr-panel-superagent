// The person's own groups in the task list, for conversations that go on for good (运营, 某个产品的日常) rather than
// being finished: they had no place but 进行中, among the short tasks, moving up and down with every turn (the person,
// 2026-12-23; DESIGN.md「自建分组」). One in a group is still a task, 进行中 in its data, so its worker's tools, the
// messages it follows and its waits all work as ever; only the list draws it elsewhere, in the order kept here.
//
// Kept apart from the tasks, in one file: a group's order is one list, and moving a row must not touch the task
// (its updatedAt is when it last moved on).
//
// A member is drawn in its group only while it is 待办 / 进行中. One moved to 待验收 / 已完成 some other way (the
// secretary, a detail page) shows there, and is back in its group once in progress again.

import { find, load as loadTasks } from "./_store";
import { USER } from "./_user";
import { L, setLang } from "./_i18n";
import { setStatus } from "./tasks";

const FILE = `${USER}/data/groups.json`;
export type Group = { id: string; name: string; /** Task ids, in the order the person gave them */ tasks: string[] };
type Data = { next: number; groups: Group[] };

function load(ctx: Ctx): { data: Data; etag?: string } {
  const st = ctx.fs.stat(FILE);
  if (!st) return { data: { next: 1, groups: [] } };
  // Not caught: read as empty, a broken file would be written over with the next change
  return { data: JSON.parse(ctx.fs.read(FILE)), etag: st.etag };
}

/** Read, change, write back; again when another run wrote in between. */
function change(ctx: Ctx, fn: (d: Data) => void): { groups: Group[] } {
  for (let i = 0; ; i++) {
    const { data, etag } = load(ctx);
    fn(data);
    try {
      ctx.fs.write(FILE, JSON.stringify(data, null, 2) + "\n", etag ? { etag } : undefined);
      return { groups: data.groups };
    } catch (e) {
      if (i >= 4) throw e;
    }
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

/** The person's groups, top to bottom, each with its tasks' ids in order. */
export function get(_input: unknown, ctx: Ctx) {
  setLang(ctx);
  return { groups: load(ctx).data.groups };
}

/** Which group each task is in: { [task id]: the group's name }. */
export function groupNames(ctx: Ctx): Record<string, string> {
  return Object.fromEntries(load(ctx).data.groups.flatMap((g) => g.tasks.map((t) => [t, g.name])));
}

/** A new group, last. { name, task?: a task to put in it } */
export async function create(input: { name: string; task?: string }, ctx: Ctx) {
  setLang(ctx);
  const name = named(input?.name);
  let id = "";
  const r = change(ctx, (d) => {
    id = `g${d.next++}`;
    d.groups.push({ id, name, tasks: [] });
  });
  return input.task ? put({ task: input.task, group: id }, ctx) : r;
}

/** { id, name } */
export function rename(input: { id: string; name: string }, ctx: Ctx) {
  setLang(ctx);
  const name = named(input?.name);
  return change(ctx, (d) => void (of(d, input.id).name = name));
}

/** Moves a group up (by: -1) or down (by: 1) among the groups. { id, by } */
export function shift(input: { id: string; by: number }, ctx: Ctx) {
  setLang(ctx);
  return change(ctx, (d) => {
    const g = of(d, input.id);
    const at = d.groups.indexOf(g);
    d.groups.splice(at, 1);
    d.groups.splice(Math.max(0, Math.min(d.groups.length, at + (Number(input.by) || 0))), 0, g);
  });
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
 * 进行中 (one to review or done is in progress again). { task, group: the group's id, or null to take it out,
 * at?: its place in the group, counted without it; the end when left out }
 */
export async function put(input: { task: string; group: string | null; at?: number }, ctx: Ctx) {
  setLang(ctx);
  const t = find(loadTasks(ctx).store, input.task);
  if (input.group) {
    of(load(ctx).data, input.group);
    if (t.status === "dropped") throw new Error(L("{id} 已经放弃了：先恢复它", "{id} was dropped: restore it first", { id: t.id }));
    if (t.status === "review" || t.status === "done") await setStatus({ id: t.id, status: "running" }, ctx);
  }
  return change(ctx, (d) => {
    const g = input.group ? of(d, input.group) : undefined;
    out(d, t.id);
    g?.tasks.splice(input.at ?? g.tasks.length, 0, t.id);
  });
}
