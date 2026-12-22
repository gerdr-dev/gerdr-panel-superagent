// bun test tests/switch.test.ts — a task handed to another agent leaves no second worker behind.
import { expect, test } from "bun:test";
import { load } from "../local/_store";
import { closeReplaced } from "../local/tasks";

function panel(status: Record<string, string>) {
  const t = { id: "t1", session: "new", sessions: ["older", "old", "new"], status: "running", title: "Delivery" };
  const files = new Map([
    ["user/settings.json", JSON.stringify({ generalSeeded: true })],
    ["user/data/reqs/t1.json", JSON.stringify({ id: "t1", tasks: [t] })],
  ]);
  const closed: string[] = [];
  const ctx = {
    dirs: { recent: () => [] },
    workspace: { dir: "/panel", project: "test" },
    log: () => {},
    fs: {
      list: (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/")).map((path) => ({ path, etag: "1" })),
      stat: (p: string) => (files.has(p) ? { etag: "1" } : null),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => files.set(p, body),
    },
    sessions: {
      agents: () => [],
      get: (id: string) => (status[id] ? { id, status: status[id] } : null),
      close: async (id: string) => void closed.push(id),
    },
  } as unknown as Ctx;
  return { ctx, closed };
}

test("the conversations switched away from are closed, the current one stays", async () => {
  const p = panel({ older: "idle", old: "error", new: "running" });
  await closeReplaced({ id: "t1" }, p.ctx);
  expect(p.closed).toEqual(["older", "old"]);
  expect(load(p.ctx).store.tasks[0].session).toBe("new");
});

test("one working again, or gone, is left alone", async () => {
  const p = panel({ old: "running", new: "idle" });
  await closeReplaced({ id: "t1" }, p.ctx);
  expect(p.closed).toEqual([]);
});
