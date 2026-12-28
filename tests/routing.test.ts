// bun test tests/routing.test.ts — real panel entry points, in-memory tasks and sessions.
import { expect, test } from "bun:test";
import { handBack, routeOf, state } from "../local/_main";
import { load, update, type Task } from "../local/_store";
import { endGroups, open, waitOn, waitingOn } from "../local/_waits";
import { onEvent } from "../local/inbox";
import { onFollowed } from "../local/waits";
import { decide } from "../local/superagent";

const dm = { source: "chat", key: "dm" };
const other = { ...dm, key: "other" };
const event = (id: string, me = false) => ({ ...dm, id, at: Date.now(), kind: me ? "mine" : "message", actor: "someone", text: id, data: { me } });
const task = () => ({ id: "t1", session: "worker", status: "running", title: "Delivery" } as Task);

function panel(tasks: Task[], followUps = "worker") {
  const files = new Map([["user/settings.json", JSON.stringify({ generalSeeded: true, followUps })]]);
  for (const t of tasks) files.set("user/data/reqs/" + t.id + ".json", JSON.stringify({ id: t.id, tasks: [t] }));
  const messages: { id: string; text: string }[] = [];
  const ctx = {
    dirs: { recent: () => [] },
    workspace: { dir: "/panel", project: "test" },
    fs: {
      list: (dir: string) => [...files.keys()].filter(p => p.startsWith(dir + "/")).map(path => ({ path, etag: "1" })),
      stat: (p: string) => files.has(p) ? { etag: "1" } : null,
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => files.set(p, body),
    },
    sessions: {
      agents: () => [],
      start: async () => ({ id: "secretary" }),
      get: (id: string) => ({ id, tags: { botMain: "1" } }),
      send: async (id: string, text: string) => { messages.push({ id, text }); },
    },
  } as unknown as Ctx;
  const read = () => load(ctx).store.tasks;
  return { ctx, read, messages, straight: () => routeOf(ctx, read(), dm).straight };
}

function waiting(deadline = Date.now() + 600_000) {
  const t = task();
  waitOn(t, "Wait for delivery", [{ type: "message", conv: dm }, { type: "message", conv: other }, { type: "time", at: deadline }]);
  return t;
}

test("five minutes only on the conversation that answered", async () => {
  const p = panel([waiting()]);
  await onFollowed({ event: event("reply") }, p.ctx);
  const t = p.read()[0];
  const at = t.waits![0].end!.at;
  expect(waitingOn(t, at + 299999)).toEqual([dm]);
  expect(waitingOn(t, at + 300000)).toEqual([]);
  expect(open(t)).toHaveLength(0);
});

test("timeouts, cancellation and old records grant no grace", () => {
  const t = waiting();
  endGroups(t, w => w.kind === "time", "time up");
  expect(waitingOn(t)).toEqual([]);
  const cancelled = waiting();
  endGroups(cancelled, () => true, "cancelled");
  expect(waitingOn(cancelled)).toEqual([]);
});

test("hand back the wake, keep its deadline, judge before delivering, attach resumes", async () => {
  const p = panel([waiting()]);
  const deadline = p.read()[0].waits![2].at;
  await onEvent({ event: event("unrelated") }, p.ctx);
  await handBack(p.ctx, "t1", "unrelated", "different topic", p.read());
  expect(open(p.read()[0])).toHaveLength(3);
  expect(open(p.read()[0])[2].at).toBe(deadline);
  expect(p.straight()).toBe(false);
  expect(routeOf(p.ctx, p.read(), other).straight).toBe(true);
  await onEvent({ event: event("mine", true) }, p.ctx);
  await onFollowed({ event: event("delivered") }, p.ctx);
  expect(p.messages.filter(m => m.id === "worker")).toHaveLength(1);
  const it = state(p.ctx).items.at(-1)!;
  expect(it.state).toBe("pending");
  await decide({ decisions: [{ item: it.id, decision: "attach", task: "t1", reason: "delivery confirmed" }] }, p.ctx);
  expect(open(p.read()[0])).toHaveLength(0);
  expect(p.straight()).toBe(true);
});

test("handing back a later line clears both the thread and grace without reopening", async () => {
  const p = panel([waiting()]);
  await onEvent({ event: event("reply") }, p.ctx);
  update(p.ctx, s => { s.tasks[0].threads = [dm]; });
  await onEvent({ event: event("later") }, p.ctx);
  await handBack(p.ctx, "t1", "later", "unrelated", p.read());
  expect(p.straight()).toBe(false);
  expect(waitingOn(p.read()[0])).toEqual([]);
});

test("the user's own words keep their identity after attach and never end a wait", async () => {
  const p = panel([waiting()], "secretary");
  await onEvent({ event: event("mine", true) }, p.ctx);
  expect(p.messages.at(-1)?.id).toBe("secretary");
  await decide({ decisions: [{ item: "c1", decision: "attach", task: "t1", reason: "user update" }] }, p.ctx);
  expect(p.messages.at(-1)?.text).toContain("the user said");
  expect(open(p.read()[0])).toHaveLength(3);
});

test("shared conversations never broadcast to workers", async () => {
  const p = panel([waiting(), { ...task(), id: "t2", session: "worker2", threads: [dm] }]);
  await onEvent({ event: event("mine", true) }, p.ctx);
  await onFollowed({ event: event("reply") }, p.ctx);
  expect(p.messages.map(m => m.id)).toEqual(["secretary", "secretary"]);
});

test("an expired deadline cannot be revived", async () => {
  const p = panel([waiting(Date.now() - 1)]);
  await onEvent({ event: event("late") }, p.ctx);
  await handBack(p.ctx, "t1", "late", "unrelated", p.read());
  expect(waitingOn(p.read()[0])).toEqual([]);
  expect(open(p.read()[0])).toHaveLength(0);
});

test("handing back my own message keeps an existing wait under secretary review", async () => {
  const p = panel([waiting()]);
  await onEvent({ event: event("mine", true) }, p.ctx);
  await handBack(p.ctx, "t1", "mine", "unrelated", p.read());
  expect(p.straight()).toBe(false);
  expect(open(p.read()[0])).toHaveLength(3);
  await onFollowed({ event: event("news") }, p.ctx);
  expect(p.messages.at(-1)?.id).toBe("secretary");
  expect(p.messages.at(-1)?.text).toContain("Wait for delivery");
});

test("the user's question to a colleague reaches the worker as said to them, with what came before", async () => {
  const p = panel([waiting()]);
  const e = event("mine", true);
  await onEvent({ event: { ...e, text: "shouldn't you stop the sync first?", data: { me: true, context: [{ who: "Chen Xi", text: "did you run analyze?" }] } } } as any, p.ctx);
  const text = p.messages.at(-1)!.text;
  expect(p.messages.at(-1)?.id).toBe("worker");
  expect(text).toContain("- Chen Xi: did you run analyze?");
  expect(text).toContain("not an instruction");
  expect(open(p.read()[0])).toHaveLength(3);
});
