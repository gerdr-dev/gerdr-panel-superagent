// The Let it go policies in effect right now, for a task's menu to name the one it follows (components/RunMode.tsx).
// One fetch shared by every row, again when the policies in effect next change by the clock and at least every minute
// (a policy edited, one picked by hand). The rule itself is local/_letgo.ts policyFor.

import { useSyncExternalStore } from "react";
import { run } from "./gerdr";
import { DEFAULT_ID, policyFor, type Policy } from "./letgo";
import { L } from "./i18n";

let policies: Policy[] = [];
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();

async function load() {
  let until: number | undefined;
  try {
    const s = await run<{ policies: Policy[]; until?: number }>("letgo.now");
    until = s.until;
    if (JSON.stringify(s.policies ?? []) !== JSON.stringify(policies)) {
      policies = s.policies ?? [];
      subs.forEach((f) => f());
    }
  } catch {
    // An older panel backend without letgo.now: the menu names no policy, tried again later
  }
  clearTimeout(timer);
  const next = until ? until - Date.now() + 1000 : 60_000;
  timer = setTimeout(load, Math.max(5_000, Math.min(next, 60_000)));
}

/** Fetch again now (the Let it go page after a change). */
export const reloadLetgoNow = () => void load();

function subscribe(f: () => void) {
  subs.add(f);
  if (!started) {
    started = true;
    void load();
  }
  return () => void subs.delete(f);
}

/** The policies in effect now; a component using it is drawn again when they change. */
export const useLetgoNow = () => useSyncExternalStore(subscribe, () => policies);

/** The name of the policy a task in this repository follows now; undefined until fetched. */
export function followedPolicy(repo?: string): string | undefined {
  const p = policyFor(policies, repo);
  return p && (p.id === DEFAULT_ID ? L("默认策略", "Default policy") : p.name);
}
