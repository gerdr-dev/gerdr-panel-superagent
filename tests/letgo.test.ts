// bun test tests/letgo.test.ts — the default policy and what holds a message back, through the real send_message.
import { expect, test } from "bun:test";
import { opens, policyFor } from "../local/_letgo";
import { send_message } from "../local/board";
import { diff } from "../local/_config";
import { normalize } from "../ui/src/lib/settings";

function panel(letgo: object, task: object = {}) {
  const t = { id: "t1", session: "worker", status: "running", title: "Delivery", repo: "/repo", origin: { id: "e1", source: "chat", key: "dm", reply: { kind: "chat.send" } }, ...task };
  const files = new Map([
    ["user/settings.json", JSON.stringify({ generalSeeded: true, letgo })],
    ["user/data/reqs/t1.json", JSON.stringify({ id: "t1", tasks: [t] })],
  ]);
  const sent: string[] = [];
  const event = { id: "e1", at: Date.now(), source: "chat", key: "dm", kind: "message", text: "hi", reply: { kind: "chat.send" } };
  const ctx = {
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
    events: {
      list: () => [event],
      get: (id: string) => (id === "e1" ? event : undefined),
      reply: (_e: unknown, text: string) => (sent.push(text), { event: { id: "r1" }, receipt: { state: "done" } }),
    },
  } as unknown as Ctx;
  return { ctx, sent, send: (delivery?: "send" | "review") => send_message({ text: "done", to: "e1", delivery }, ctx) };
}

const cases: [string, object, object, "send" | "review" | undefined, boolean][] = [
  ["untouched default: a card", {}, {}, undefined, false],
  ["untouched default: told to send", {}, {}, "send", true],
  ["default sends directly", { default: { gates: ["message"] } }, {}, undefined, true],
  ["default holds every message", { default: { review: true } }, {}, "send", false],
  ["the task's own switch still lets it go", { default: { review: true } }, { letgo: true }, undefined, true],
  ["a policy over the repository beats the default", { default: { review: true }, policies: [{ id: "p1", repos: ["/repo"], gates: ["message"], times: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "24:00" }] }] }, {}, undefined, true],
  ["a conversation the default still reviews", { default: { gates: ["message"], confirm: ["dm"] } }, {}, undefined, false],
];

for (const [name, letgo, task, delivery, goes] of cases)
  test(name, async () => {
    const p = panel(letgo, task);
    await p.send(delivery);
    expect(p.sent.length).toBe(goes ? 1 : 0);
  });

test("the default decides only where no policy does", () => {
  const { ctx } = panel({ default: { gates: ["decide", "unsure"] } });
  expect(policyFor(ctx, "/repo").id).toBe("default");
  expect(opens(ctx, "decide", "/repo")).toBe(true);
  expect(opens(ctx, "unsure")).toBe(true);
  expect(opens(ctx, "message", "/repo")).toBe(false);
});

test("an untouched default is not stored, and no policy can take its id", () => {
  expect(diff(normalize({})).letgo).toBeUndefined();
  const l = normalize({ letgo: { policies: [{ id: "default" }], default: { gates: ["message"], review: true } } }).letgo;
  expect(l.policies[0].id).toBe("p1");
  expect(l.default.review).toBe(false);
});
