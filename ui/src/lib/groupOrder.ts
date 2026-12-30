// The order of the task list's sections: the statuses and the person's own groups, any of them anywhere (the person,
// 2026-12-30). Only the groups moved at first, and 进行中's menu without 上移 / 下移 read as a bug.
//
// Pure: for the page (what is drawn, the drop's line) and local/groups.ts (what is kept, `order` in groups.json).

export const STATUSES = ["todo", "running", "done"] as const;

/**
 * The sections top to bottom, a status or a group's id each. `order`: as kept, undefined until something was moved.
 * What it doesn't name: a group (made since) comes first, a status last; what is gone is left out.
 */
export function sections(groups: { id: string }[], order: string[] = []): string[] {
  const all = [...groups.map((g) => g.id), ...STATUSES];
  const kept = order.filter((k) => all.includes(k));
  const isStatus = (k: string) => (STATUSES as readonly string[]).includes(k);
  const rest = all.filter((k) => !kept.includes(k));
  return [...rest.filter((k) => !isStatus(k)), ...kept, ...rest.filter(isStatus)];
}

/** `keys` with `id` in the place of `on`: from above it ends up below it, from below above it, as dragged past it. */
export function movedTo(keys: string[], id: string, on: string): string[] {
  const at = keys.indexOf(on);
  if (at < 0 || !keys.includes(id)) return keys;
  const out = keys.filter((k) => k !== id);
  out.splice(at, 0, id);
  return out;
}
