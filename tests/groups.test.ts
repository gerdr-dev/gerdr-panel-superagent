// bun test tests/groups.test.ts — the person's own groups: membership, order, and what they change of a task.
import { expect, test } from "bun:test";
import { load } from "../local/_store";
import { create, get, put, remove, rename, shift } from "../local/groups";

function panel() {
  const task = (id: string, status: string) => ({ id, status, title: id, session: `s-${id}`, updatedAt: 5, createdAt: 5 });
  const files = new Map([["user/settings.json", JSON.stringify({ generalSeeded: true })]]);
  for (const [id, st] of [["t1", "running"], ["t2", "running"], ["t3", "review"], ["t4", "dropped"]]) files.set(`user/data/reqs/${id}.json`, JSON.stringify({ id, tasks: [task(id, st)] }));
  return {
    dirs: { recent: () => [] },
    workspace: { dir: "/panel", project: "test" },
    log: () => {},
    fs: {
      list: (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/")).map((path) => ({ path, etag: files.get(path) })),
      stat: (p: string) => (files.has(p) ? { etag: files.get(p) } : null),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => files.set(p, body),
    },
    sessions: { agents: () => [], get: () => null },
  } as unknown as Ctx;
}
const task = (ctx: Ctx, id: string) => load(ctx).store.tasks.find((t) => t.id === id)!;

test("a task is in one group, at the place asked for, and isn't touched itself", async () => {
  const ctx = panel();
  await create({ name: " Ops ", task: "t1" }, ctx);
  await put({ task: "t2", group: "g1", at: 0 }, ctx);
  expect(get({}, ctx).groups).toEqual([{ id: "g1", name: "Ops", tasks: ["t2", "t1"] }]);
  await create({ name: "Daily", task: "t2" }, ctx);
  expect(get({}, ctx).groups.map((g) => g.tasks)).toEqual([["t1"], ["t2"]]);
  expect(task(ctx, "t2").updatedAt).toBe(5);
  await put({ task: "t2", group: null }, ctx);
  expect(get({}, ctx).groups[1].tasks).toEqual([]);
});

test("one to review is in progress again; a dropped one is refused", async () => {
  const ctx = panel();
  await create({ name: "Ops" }, ctx);
  await put({ task: "t3", group: "g1" }, ctx);
  expect(task(ctx, "t3").status).toBe("running");
  await expect(put({ task: "t4", group: "g1" }, ctx)).rejects.toThrow();
  await expect(put({ task: "t1", group: "g9" }, ctx)).rejects.toThrow();
});

test("groups are renamed, reordered and deleted, their tasks kept; ids aren't reused", async () => {
  const ctx = panel();
  await create({ name: "A", task: "t1" }, ctx);
  await create({ name: "B" }, ctx);
  shift({ id: "g2", by: -1 }, ctx);
  rename({ id: "g2", name: "C" }, ctx);
  expect(get({}, ctx).groups.map((g) => g.name)).toEqual(["C", "A"]);
  remove({ id: "g1" }, ctx);
  expect(task(ctx, "t1").status).toBe("running");
  await create({ name: "D" }, ctx);
  expect(get({}, ctx).groups.map((g) => g.id)).toEqual(["g2", "g3"]);
});
