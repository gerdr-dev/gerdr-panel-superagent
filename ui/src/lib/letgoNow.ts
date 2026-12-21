// The Let it go policies in effect right now, for the task list's marks: a task let go by a policy (its repository,
// the clock) shows the same mark as one let go by hand (the person, 2026-12-21: 「这个任务会有 Let it go 的开启状态吗？
// 我在界面上能够看到它吗」). One fetch shared by every row, again when the policies in effect next change by the clock
// and at least every minute (a policy edited, one picked by hand). The rule itself is local/_letgo.ts taskOpens.

import { useSyncExternalStore } from "react";
import { run } from "./gerdr";
import { policyFor, type Policy } from "./letgo";
import type { Task } from "./tasks";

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
    // An older panel backend without letgo.now: marks by hand only, tried again later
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

/** Why this task's worker goes on without the person: its own switch, a policy (by name), or not at all (undefined). */
export function letgoOf(t: Pick<Task, "letgo" | "repo" | "status">): { by: "task" } | { by: "policy"; name: string } | undefined {
  if (t.letgo === true) return { by: "task" };
  // Held back (turned off by hand, or kept for the person by the policy's note), and finished ones: nothing to mark
  if (t.letgo === false || t.status === "done" || t.status === "dropped") return undefined;
  const p = policyFor(policies, t.repo);
  return p && (p.gates.includes("decide") || p.gates.includes("message")) ? { by: "policy", name: p.name } : undefined;
}
