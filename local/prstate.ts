// Where the PRs / MRs among a task's links (产物) stand, for its detail: a link alone didn't say whether it was still
// open, merged or broken (the person, 2026-12-10). Asked of the platform's own CLI on this computer, signed in as the
// person (gh for GitHub, glab for GitLab), so no token is kept here. A link neither knows, a CLI missing or not signed
// in, or a slow answer: no state, and the link shows as it did.

import type { PrState } from "../ui/src/lib/prstate";

const GITHUB = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/;
const GITLAB = /^https:\/\/([^/]+)\/(.+?)\/-\/merge_requests\/(\d+)/;

/** Enough for a task's links: an agent pasting a long list shouldn't start dozens of CLIs at once. */
const MAX = 20;

/** { urls } → { [url]: PrState } for the ones that are PRs / MRs and could be read; the others are left out. */
export async function get(input: { urls?: string[] }, ctx: Ctx) {
  const urls = [...new Set((input?.urls ?? []).filter((u) => GITHUB.test(u) || GITLAB.test(u)))].slice(0, MAX);
  const out: Record<string, PrState> = {};
  await Promise.all(
    urls.map(async (u) => {
      const s = await (GITHUB.test(u) ? github(u, ctx) : gitlab(u, ctx)).catch(() => null);
      if (s) out[u] = s;
    }),
  );
  return out;
}

async function json(ctx: Ctx, cmd: string, args: string[]) {
  const r = await ctx.exec(cmd, args, { timeout: 15_000 });
  return r.code === 0 ? JSON.parse(r.stdout) : null;
}

async function github(url: string, ctx: Ctx): Promise<PrState | null> {
  const pr = await json(ctx, "gh", ["pr", "view", url.match(GITHUB)![0], "--json", "state,isDraft,mergeable,reviewDecision,statusCheckRollup"]);
  if (!pr) return null;
  const state = pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : pr.isDraft ? "draft" : "open";
  // A check run has status + conclusion, a commit status only state
  const runs: { status?: string; conclusion?: string; state?: string }[] = pr.statusCheckRollup ?? [];
  const failed = runs.some((c) => ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"].includes(c.conclusion ?? c.state ?? ""));
  const going = runs.some((c) => (c.status ? c.status !== "COMPLETED" : c.state === "PENDING" || c.state === "EXPECTED"));
  return {
    state,
    ...(runs.length ? { checks: failed ? "fail" : going ? "running" : "pass" } : {}),
    ...(state === "open" || state === "draft" ? { conflict: pr.mergeable === "CONFLICTING", approved: pr.reviewDecision === "APPROVED" } : {}),
  };
}

const PIPELINE: Record<string, PrState["checks"]> = {
  success: "pass",
  failed: "fail",
  canceled: "fail",
  running: "running",
  pending: "running",
  created: "running",
  preparing: "running",
  waiting_for_resource: "running",
  scheduled: "running",
};

async function gitlab(url: string, ctx: Ctx): Promise<PrState | null> {
  const [, host, path, iid] = url.match(GITLAB)!;
  const api = `projects/${encodeURIComponent(path)}/merge_requests/${iid}`;
  // Approvals are their own call; an instance without them (or an older one) just gives no approved
  const [mr, ap] = await Promise.all([json(ctx, "glab", ["api", "--hostname", host, api]), json(ctx, "glab", ["api", "--hostname", host, `${api}/approvals`]).catch(() => null)]);
  if (!mr) return null;
  const state = mr.state === "merged" ? "merged" : mr.state === "opened" ? (mr.draft ? "draft" : "open") : "closed";
  const checks = PIPELINE[mr.head_pipeline?.status ?? ""];
  return {
    state,
    ...(checks ? { checks } : {}),
    ...(state === "open" || state === "draft" ? { conflict: !!mr.has_conflicts, approved: ap?.approved === true && (ap.approved_by?.length ?? 0) > 0 } : {}),
  };
}
