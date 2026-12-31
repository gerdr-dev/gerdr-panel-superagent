// bun test tests/ask.test.ts — ask_human's placeholder reaches the card the user answers on, single and grouped.
import { expect, test } from "bun:test";
import { ask_human } from "../local/board";
import { load } from "../local/_store";
import { complete } from "../local/tasks";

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

test("secrets: a field each on the card, done only with what was saved, and the worker told the names", async () => {
  const ctx = panel();
  const sent: string[] = [];
  (ctx.sessions as any).send = async (_: string, m: any) => void sent.push(JSON.stringify(m));
  const secrets = { for: ["console.example.com", "cmd:gh"], fields: [{ name: "slack", label: "Signing Secret" }, { name: "other", label: "Another", optional: true }] };
  const r = ask_human({ title: "Two secrets", secrets }, ctx) as any;
  expect(r.gerdrCard.secrets).toEqual({ session: "worker", ...secrets });
  expect((ask_human({ title: "As a string", secrets: JSON.stringify(secrets) }, panel()) as any).gerdrCard.secrets).toEqual({ session: "worker", ...secrets });
  // an older Gerdr draws the choices: no box a secret could be typed into
  expect(r.gerdrCard.choose).toMatchObject({ fn: "tasks.complete", options: [], other: false });
  expect(complete({ id: r.id }, ctx)).rejects.toThrow();
  await complete({ id: r.id, value: "Saved: Signing Secret" }, ctx);
  expect(sent.join()).toContain("slack: Signing Secret");
  expect(load(ctx).store.tasks[0].asks![0]).toMatchObject({ status: "done", handedBack: "Saved: Signing Secret" });
});

test("secrets held already: the card asks for one more place, and the worker hears it was agreed to", async () => {
  const ctx = panel();
  const sent: string[] = [];
  (ctx.sessions as any).send = async (_: string, m: any) => void sent.push(JSON.stringify(m));
  const secrets = { for: ["cmd:sh"], fields: [{ name: "slack", label: "Signing Secret", held: true }] };
  const r = ask_human({ title: "One more place", secrets }, ctx) as any;
  expect(r.gerdrCard.secrets).toEqual({ session: "worker", ...secrets });
  await complete({ id: r.id, value: "Agreed" }, ctx);
  expect(sent.join()).toContain("slack may now also go to cmd:sh");
});

test("secrets that can't be drawn or have nowhere to go are refused", () => {
  const f = [{ name: "a", label: "A" }];
  for (const secrets of [{ fields: f }, { for: ["x.com"], fields: [] }, { for: ["x.com"], fields: [{ name: "a b" }] }, { for: ["x.com"], fields: [f[0], f[0]] }, { for: ["x.com"], fields: [f[0], { name: "b", held: true }] }]) expect(() => ask_human({ title: "t", secrets }, panel())).toThrow("not taken");
  expect(() => ask_human({ title: "t", options: ["x"], secrets: { for: ["x.com"], fields: f } }, panel())).toThrow("not taken");
});
