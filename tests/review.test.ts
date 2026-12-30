// bun test tests/review.test.ts — tasks left in 待验收 when it went away.
import { expect, test } from "bun:test";
import { load } from "../local/_store";
import { retireReview, setStatus } from "../local/tasks";

const DAY = 24 * 3600_000;
const ago = (d: number) => Date.now() - d * DAY;

test("active within a week, busy or still waiting: in progress; the rest done, since when it last moved", async () => {
  const rows: Record<string, object> = {
    t1: { updatedAt: ago(2) },
    t2: { updatedAt: ago(20) },
    t3: { updatedAt: ago(20), session: "busy" },
    t4: { updatedAt: ago(20), session: "spoken" },
    t5: { updatedAt: ago(20), asks: [{ id: "a5", title: "?", status: "open", handBack: { kind: "none" }, createdAt: ago(20) }] },
    t6: { updatedAt: ago(20), status: "running" },
  };
  const files = new Map([["user/settings.json", JSON.stringify({ generalSeeded: true })]]);
  for (const [id, x] of Object.entries(rows)) files.set(`user/data/reqs/${id}.json`, JSON.stringify({ id, tasks: [{ id, title: id, status: "review", createdAt: ago(30), ...x }] }));
  let writes = 0;
  const ctx = {
    dirs: { recent: () => [] },
    workspace: { dir: "/panel", project: "test" },
    log: () => {},
    fs: {
      list: (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/")).map((path) => ({ path, etag: files.get(path) })),
      stat: (p: string) => (files.has(p) ? { etag: files.get(p) } : null),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => (writes++, files.set(p, body)),
    },
    sessions: { agents: () => [], get: (id: string) => ({ busy: { status: "running" }, spoken: { status: "idle", personSaid: { text: "hi", at: ago(1) } } })[id] ?? null },
  } as unknown as Ctx;
  retireReview(ctx);
  const now = load(ctx).store.tasks;
  expect(Object.fromEntries(now.map((t) => [t.id, t.status as string]))).toEqual({ t1: "running", t2: "done", t3: "running", t4: "running", t5: "running", t6: "running" });
  expect(Math.round((Date.now() - now.find((t) => t.id === "t2")!.doneAt!) / DAY)).toBe(20);
  writes = 0;
  retireReview(ctx);
  expect(writes).toBe(0);
  await expect(setStatus({ id: "t3", status: "review" }, ctx)).rejects.toThrow();
});
