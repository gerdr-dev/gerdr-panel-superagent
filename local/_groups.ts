// The person's own groups as kept (a helper file: nothing here is callable); what changes them is local/groups.ts.
// Apart from it so _letgo.ts can ask whether a task's group is let go: groups.ts needs tasks.ts, which needs _letgo.ts.

import { USER } from "./_user";

export const GROUPS_FILE = `${USER}/data/groups.json`;
export type Group = {
  id: string;
  name: string;
  /** Task ids, in the order the person gave them */
  tasks: string[];
  /** Let it go for the tasks in it that have no choice of their own (_letgo.ts letgoOf). Off unless the person turns it on. */
  letgo?: boolean;
  /** One of ui/src/lib/groupIcons.ts; unset: a folder */
  icon?: string;
};
export type Data = { next: number; groups: Group[]; /** The list's sections, statuses too (ui/src/lib/groupOrder.ts); unset until one is moved */ order?: string[] };

export function loadGroups(ctx: Ctx): { data: Data; etag?: string } {
  const st = ctx.fs.stat(GROUPS_FILE);
  if (!st) return { data: { next: 1, groups: [] } };
  // Not caught: read as empty, a broken file would be written over with the next change
  return { data: JSON.parse(ctx.fs.read(GROUPS_FILE)), etag: st.etag };
}

/** The let-go group each task is in: task id → the group's name. */
export const letGoIn = (d: Data) => new Map(d.groups.filter((g) => g.letgo).flatMap((g) => g.tasks.map((t) => [t, g.name] as const)));
