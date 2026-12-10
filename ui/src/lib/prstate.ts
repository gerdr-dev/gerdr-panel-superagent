import { useEffect, useState } from "react";
import { run } from "./gerdr";

/** Where one PR / MR stands (local/prstate.ts reads it). Fields it couldn't tell are left out. */
export type PrState = {
  state: "open" | "draft" | "merged" | "closed";
  /** Its checks / pipeline, combined */
  checks?: "pass" | "fail" | "running";
  conflict?: boolean;
  approved?: boolean;
};

// What local/prstate.ts read, kept for a minute: opening a task's detail again (or another task with the same PR)
// shows it at once instead of asking gh / glab each time; past that it is asked again on open.
const FRESH = 60_000;
const PR = /^https:\/\/[^/]+\/.+\/(pull|-\/merge_requests)\/\d+/;
const known = new Map<string, { at: number; s: PrState | null }>();

/** The state of each PR / MR among urls, as far as known; read when the list changes, a link without one left out. */
export function usePrStates(links: string[]): Record<string, PrState> {
  // Only what looks like one: a task with only files / docs asks nothing
  const urls = links.filter((u) => PR.test(u));
  const key = urls.join("\n");
  const [, redraw] = useState(0);
  useEffect(() => {
    const stale = urls.filter((u) => (Date.now() - (known.get(u)?.at ?? 0)) > FRESH);
    if (!stale.length) return;
    let live = true;
    run<Record<string, PrState>>("prstate.get", { urls: stale })
      .then((got) => {
        // Cached also when there's no state (not a PR, a CLI not signed in), so it isn't asked again on every open
        for (const u of stale) known.set(u, { at: Date.now(), s: got[u] ?? null });
        if (live) redraw((n) => n + 1);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  const out: Record<string, PrState> = {};
  for (const u of urls) {
    const s = known.get(u)?.s;
    if (s) out[u] = s;
  }
  return out;
}
