// bun test tests/ask.test.ts — ask_human's placeholder reaches the card the user answers on, single and grouped.
import { expect, test } from "bun:test";
import { ask_human } from "../local/board";
import { load } from "../local/_store";

function panel() {
  const t = { id: "t1", session: "worker", status: "running", title: "Video", repo: "/repo" };
  const files = new Map([
    ["user/settings.json", JSON.stringify({ generalSeeded: true, letgo: {} })],
    ["user/data/reqs/t1.json", JSON.stringify({ id: "t1", tasks: [t] })],
  ]);
  return {
    caller: { session: "worker" },
    dirs: { recent: () => [] },
    workspace: { dir: "/panel", project: "test" },
    log: () => {},
    fs: {
      list: (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/")).map((path) => ({ path, etag: "1" })),
      stat: (p: string) => (files.has(p) ? { etag: "1" } : null),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => files.set(p, body),
    },
    sessions: { agents: () => [], list: () => [], get: (id: string) => ({ id, tags: {} }), note: () => {}, send: async () => {} },
    events: { list: () => [], get: () => undefined },
  } as unknown as Ctx;
}

test("one question", () => {
  const ctx = panel();
  const r = ask_human({ title: "Good?", options: ["Good, render it"], placeholder: " What to change… " }, ctx) as any;
  expect(r.gerdrCard.choose).toMatchObject({ options: ["Good, render it"], placeholder: "What to change…" });
  expect(load(ctx).store.tasks[0].asks![0].questions![0].placeholder).toBe("What to change…");
});

test("several questions, each with its own", () => {
  const r = ask_human({ questions: [{ title: "A", options: ["x"], placeholder: "pa" }, { title: "B", placeholder: "pb" }] }, panel()) as any;
  expect(r.gerdrCard.steps.map((c: any) => c.choose.placeholder)).toEqual(["pa", "pb"]);
});

test("none given: the card's generic words", () => {
  const r = ask_human({ title: "Good?", options: ["Yes"] }, panel()) as any;
  expect(r.gerdrCard.choose.placeholder).toBeUndefined();
});
