// bun test tests/blank.test.ts — a conversation the person opens is in 进行中 from the start, never a 待办 on the way.
import { expect, test } from "bun:test";
import { run } from "../local/blank";
import { load } from "../local/_store";

/** The panel's files in memory; `onStart` runs while the worker's conversation is being started. */
function panel(onStart: (ctx: Ctx) => void) {
  const files = new Map<string, string>();
  const under = (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/"));
  const ctx: any = {
    log: () => {},
    workspace: { project: "default/superagent", dir: "/panel" },
    artifacts: { folder: () => ({ path: "/files", exists: false }) },
    dirs: { stat: (path: string) => ({ path, dir: true }) },
    fs: {
      stat: (p: string) => (files.has(p) || under(p).length ? { etag: "1" } : null),
      list: (dir: string) => under(dir).map((path) => ({ path, etag: "1" })),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => (files.set(p, body), { etag: "1" }),
      remove: (p: string) => files.delete(p),
    },
    sessions: {
      agents: () => [{ id: "claude", available: true, default: true }],
      get: () => undefined,
      list: () => [],
      start: async () => (onStart(ctx), { id: "s1" }),
    },
  };
  return ctx as Ctx;
}
const tasks = (ctx: Ctx) => load(ctx).store.tasks.map((t) => [t.status, t.session]);

test("in progress while its worker starts, and after", async () => {
  let during: unknown;
  const ctx = panel((c) => (during = tasks(c)));
  await run({ cwd: "/code/shop", agent: "claude" }, ctx);
  expect(during).toEqual([["running", undefined]]);
  expect(tasks(ctx)).toEqual([["running", "s1"]]);
});

test("its worker can't start: not left in progress", async () => {
  const ctx = panel(() => {
    throw new Error("no agent");
  });
  await expect(run({ cwd: "/code/shop", agent: "claude" }, ctx)).rejects.toThrow("no agent");
  expect(tasks(ctx).filter(([s]) => s === "running")).toEqual([]);
});

test("a branch has its folder and agent while its worker starts", async () => {
  let during: unknown;
  const ctx = panel((c) => (during = load(c).store.tasks.map((t) => [t.repo, t.agent, t.session])));
  (ctx as any).sessions.get = () => ({ id: "s0", title: "Shop", agent: "codex" });
  await run({ cwd: "/code/shop", continueFrom: "s0", fork: true }, ctx);
  expect(during).toEqual([["/code/shop", "codex", undefined]]);
});

test("begun with a message: it has its words before the message is there", async () => {
  let during: unknown;
  const ctx = panel((c) => (during = load(c).store.tasks.map((t) => [t.title, t.begun, t.autoTitle])));
  const made = await run({ cwd: "/code/shop", agent: "claude", title: "Fix the cart" }, ctx);
  expect(during).toEqual([["Fix the cart", true, true]]);
  // Its row comes with the answer
  expect(Object.values(made.parts).flat()).toMatchObject([{ id: made.task, session: "s1", title: "Fix the cart" }]);
});
