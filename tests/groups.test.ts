// bun test tests/groups.test.ts — the person's own groups: membership, order, and what they change of a task.
import { expect, test } from "bun:test";
import { load } from "../local/_store";
import { agentText, letgoGroup, letgoOf } from "../local/_letgo";
import { edit } from "../local/tasks";
import { create, get, letgo, place, put, remove, rename, shift } from "../local/groups";

function panel(notes: string[] = []) {
  const task = (id: string, status: string) => ({ id, status, title: id, session: `s-${id}`, updatedAt: 5, createdAt: 5 });
  const files = new Map([["user/settings.json", JSON.stringify({ generalSeeded: true })]]);
  for (const [id, st] of [["t1", "running"], ["t2", "running"], ["t3", "done"], ["t4", "dropped"]]) files.set(`user/data/reqs/${id}.json`, JSON.stringify({ id, tasks: [task(id, st)] }));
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
    sessions: { agents: () => [], get: () => null, note: (id: string, key: string, text: string) => notes.push(`${id} ${key} ${/no longer/.test(text) ? "off" : /through its group/.test(text) ? "on" : "other"}`) },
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

test("a done one is in progress again; a dropped one is refused", async () => {
  const ctx = panel();
  await create({ name: "Ops" }, ctx);
  await put({ task: "t3", group: "g1" }, ctx);
  expect(task(ctx, "t3").status).toBe("running");
  await expect(put({ task: "t4", group: "g1" }, ctx)).rejects.toThrow();
  await expect(put({ task: "t1", group: "g9" }, ctx)).rejects.toThrow();
});

test("a group goes anywhere among the statuses, dragged or a step at a time", async () => {
  const ctx = panel();
  const list = () => get({}, ctx).order;
  await create({ name: "A" }, ctx);
  await create({ name: "B" }, ctx);
  expect(list()).toEqual(["g1", "g2", "todo", "running", "done"]);
  place({ id: "g1", on: "running" }, ctx); // from above: below it
  expect(list()).toEqual(["g2", "todo", "running", "g1", "done"]);
  place({ id: "g2", on: "g1" }, ctx);
  expect(list()).toEqual(["todo", "running", "g1", "g2", "done"]);
  place({ id: "g2", on: "running" }, ctx); // from below: above it
  expect(list()).toEqual(["todo", "g2", "running", "g1", "done"]);
  shift({ id: "g1", by: 1 }, ctx);
  shift({ id: "g1", by: 1 }, ctx); // at the end already
  shift({ id: "g2", by: -1 }, ctx);
  expect(list()).toEqual(["g2", "todo", "running", "done", "g1"]);
  expect(() => place({ id: "g1", on: "g9" }, ctx)).toThrow();
  // The statuses too
  shift({ id: "running", by: -1 }, ctx);
  place({ id: "done", on: "g2" }, ctx);
  expect(list()).toEqual(["done", "g2", "running", "todo", "g1"]);
  // A new one is first, one deleted leaves the rest as they are
  await create({ name: "C" }, ctx);
  remove({ id: "g2" }, ctx);
  expect(list()).toEqual(["g3", "done", "running", "todo", "g1"]);
});

test("groups are renamed, reordered and deleted, their tasks kept; ids aren't reused", async () => {
  const ctx = panel();
  await create({ name: "A", task: "t1" }, ctx);
  await create({ name: "B" }, ctx);
  shift({ id: "g2", by: -1 }, ctx);
  rename({ id: "g2", name: "C", icon: "rocket" }, ctx);
  rename({ id: "g2", name: "C" }, ctx);
  expect(get({}, ctx).order.slice(0, 2)).toEqual(["g2", "g1"]);
  const c = () => get({}, ctx).groups.find((g) => g.id === "g2");
  expect(c()!.icon).toBe("rocket");
  rename({ id: "g2", icon: "folder" }, ctx);
  expect(c()).toEqual({ id: "g2", name: "C", tasks: [] });
  expect(() => rename({ id: "g2", icon: "unicorn" }, ctx)).toThrow();
  expect(get({}, ctx).groups.map((g) => g.name)).toEqual(["A", "C"]);
  remove({ id: "g1" }, ctx);
  expect(task(ctx, "t1").status).toBe("running");
  await create({ name: "D" }, ctx);
  expect(get({}, ctx).groups.map((g) => g.id)).toEqual(["g2", "g3"]);
});

test("a let-go group lets go what is in it, for as long as it is there; the task's own choice comes first", async () => {
  const notes: string[] = [];
  const ctx = panel(notes);
  const says = (id: string) => {
    const t = task(ctx, id);
    return agentText(ctx, "worker", t.repo, t.letgo, t.holdReason, letgoGroup(ctx, t));
  };
  await create({ name: "Sorting", task: "t1" }, ctx);
  expect(letgoOf(ctx, task(ctx, "t1"))).toBeUndefined();
  expect(notes).toEqual([]);

  await create({ name: "Go", letgo: true }, ctx);
  await put({ task: "t1", group: "g2" }, ctx);
  expect(letgoOf(ctx, task(ctx, "t1"))).toBe(true);
  expect(task(ctx, "t1").letgo).toBeUndefined();
  expect(says("t1")).toContain('through the group it is in, "Go"');
  // Reordered in it: nothing changed, nothing said
  await put({ task: "t1", group: "g2", at: 0 }, ctx);
  await put({ task: "t1", group: "g1" }, ctx);
  expect(letgoOf(ctx, task(ctx, "t1"))).toBeUndefined();
  letgo({ id: "g1", on: true }, ctx);
  letgo({ id: "g1", on: false }, ctx);
  expect(notes).toEqual(["on", "off", "on", "off"].map((x) => `s-t1 mode:letgo ${x}`));

  // Set to ask everything: the group doesn't open it, and its worker isn't told of the group
  notes.length = 0;
  edit({ id: "t2", letgo: false }, ctx);
  await put({ task: "t2", group: "g2" }, ctx);
  expect(letgoOf(ctx, task(ctx, "t2"))).toBe(false);
  expect(notes).toEqual(["s-t2 mode:letgo other"]);
  // Back to following: the group it is in
  edit({ id: "t2", letgo: null } as any, ctx);
  expect(notes[1]).toBe("s-t2 mode:letgo on");
  remove({ id: "g2" }, ctx);
  expect(notes[2]).toBe("s-t2 mode:letgo off");
});
