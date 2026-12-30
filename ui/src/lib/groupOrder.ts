// Where the person's own groups stand in the task list, among the statuses: any place (the person, 2026-12-30: one of
// their own called 待验收 could only be above 待办). The statuses keep their order; a group says which one it is under.
//
// Pure: for the page (what is drawn, the drop's line) and local/groups.ts (what is kept).

export const STATUSES = ["todo", "running", "review", "done"] as const;
export type StatusKey = (typeof STATUSES)[number];
/** `after`: the status it is listed under; unset, above them all (where a new one goes). Those under one status are in the kept order. */
export type Placed = { id: string; after?: string };

const isStatus = (k: string): k is StatusKey => (STATUSES as readonly string[]).includes(k);

/** The list's sections top to bottom: a status, or a group's id. */
export function sections(groups: Placed[]): string[] {
  const under = (s?: string) => groups.filter((g) => (g.after && isStatus(g.after) ? g.after : undefined) === s).map((g) => g.id);
  return [...under(), ...STATUSES.flatMap((s) => [s as string, ...under(s)])];
}

/** `groups` with `id` in the place of section `on`: from above it ends up below it, from below above it, as dragged past it. */
export function movedTo<T extends Placed>(groups: T[], id: string, on: string): T[] {
  const keys = sections(groups);
  const at = keys.indexOf(on);
  if (id === on || at < 0 || !keys.includes(id)) return groups;
  keys.splice(keys.indexOf(id), 1);
  keys.splice(at, 0, id);
  const out: T[] = [];
  let after: string | undefined;
  for (const k of keys)
    if (isStatus(k)) after = k;
    else out.push({ ...groups.find((g) => g.id === k)!, after });
  return out;
}
