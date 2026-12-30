// bun test tests/letgo.test.ts — the default policy and what holds a message back, through the real send_message.
import { expect, test } from "bun:test";
import { agentText, opens, policyFor } from "../local/_letgo";
import { send_message } from "../local/board";
import { load } from "../local/_store";
import { edit } from "../local/tasks";
import { diff } from "../local/_config";
import { normalize } from "../ui/src/lib/settings";

function panel(letgo: object, task: object = {}, groups?: object[]) {
  const t = { id: "t1", session: "worker", status: "running", title: "Delivery", repo: "/repo", origin: { id: "e1", source: "chat", key: "dm", reply: { kind: "chat.send" } }, ...task };
  const files = new Map([
    ["user/settings.json", JSON.stringify({ generalSeeded: true, letgo })],
    ["user/data/reqs/t1.json", JSON.stringify({ id: "t1", tasks: [t] })],
    ...(groups ? [["user/data/groups.json", JSON.stringify({ next: 9, groups })] as [string, string]] : []),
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
  return { ctx, sent, task: () => load(ctx).store.tasks[0], send: (delivery?: "send" | "review", why?: string) => send_message({ text: "done", to: "e1", delivery, why }, ctx) };
}

const always = [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "24:00" }];
const policy = (p: object) => ({ id: "p1", repos: ["/repo"], times: always, ...p });

const cases: [string, object, object, "send" | "review" | undefined, boolean][] = [
  ["auto: nothing said is a card", {}, {}, undefined, false],
  ["auto: the agent sends", {}, {}, "send", true],
  ["send directly: nothing said goes", { default: { gates: ["message"] } }, {}, undefined, true],
  ["review holds every message", { default: { review: true } }, {}, "send", false],
  ["the task's own switch sends", { default: { review: true } }, { letgo: true }, undefined, true],
  ["a task held back gets cards", { default: { gates: ["message"] } }, { letgo: false }, "send", false],
  ["a policy over the repository beats the default", { default: { review: true }, policies: [policy({ gates: ["message"] })] }, {}, undefined, true],
  ["a policy saved before there were three modes still waits", { policies: [policy({ gates: ["decide"] })] }, {}, "send", false],
  ["a policy set to auto", { policies: [policy({ gates: [], review: false })] }, {}, "send", true],
  ["a conversation still reviewed", { default: { gates: ["message"], confirm: ["dm"] } }, {}, "send", false],
];

for (const [name, letgo, task, delivery, goes] of cases)
  test(name, async () => {
    const p = panel(letgo, task);
    await p.send(delivery);
    expect(p.sent.length).toBe(goes ? 1 : 0);
  });

const why = (r: any) => r.gerdrCard.why as string;

test("send directly: a card needs the agent's reason, shown on it", async () => {
  const p = panel({ default: { gates: ["message"] } });
  await expect(p.send("review")).rejects.toThrow("Nothing was sent or drafted");
  expect(p.sent.length).toBe(0);
  expect(why(await p.send("review", "it promises a date"))).toContain("it promises a date");
  expect(p.sent.length).toBe(0);
});

test("only what departs from the setting gets a line on its card", async () => {
  // A card is the usual thing on review and auto, whatever else would have held it
  for (const d of [{ review: true }, {}, { confirm: ["dm"] }]) expect(why(await panel({ default: d }).send("review", "a reason"))).toBeUndefined();
  expect(why(await panel({}, { letgo: false }).send("review"))).toBeUndefined();
  // Sent without a click: the exception on auto, the usual thing where messages are sent directly
  const body = (r: any) => r.gerdrCard.body as string | undefined;
  expect(body(await panel({}).send("send", "just a nudge"))).toContain("just a nudge");
  expect(body(await panel({}).send("send"))).toBeTruthy();
  expect(body(await panel({ default: { gates: ["message"] } }).send("send", "x"))).toBeUndefined();
  expect(body(await panel({}, { letgo: true }).send("send", "x"))).toBeUndefined();
});

test("sent directly, a card held by the setting says so without the agent's reason", async () => {
  expect(why(await panel({ default: { gates: ["message"], confirm: ["dm"] } }).send("review"))).toContain("dm");
  expect(why(await panel({ default: { gates: ["message"] } }, { letgo: false }).send("review"))).toContain("Let it go");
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

test("the person's additions to auto reach the worker", () => {
  const { ctx } = panel({ default: { messageNote: "show me anything to Alex" } });
  expect(agentText(ctx, "worker", "/repo")).toContain("show me anything to Alex");
  expect(agentText(panel({}).ctx, "worker", "/repo")).toBe("");
});

test("a task's let it go: true, false, and null back to following the policies", () => {
  const p = panel({});
  for (const [letgo, stored] of [[true, true], [false, false], [null, undefined]] as const) {
    edit({ id: "t1", letgo } as any, p.ctx);
    expect(p.task().letgo).toBe(stored);
  }
});

test("the secretary is told, with every message, that work not let go is accepted into To do without asking", () => {
  const { ctx } = panel({ policies: [{ id: "p1", name: "Days", repos: ["/other"], gates: ["inbox"], times: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "24:00" }] }] });
  const first = agentText(ctx, "secretary");
  const later = agentText(ctx, "secretary");
  expect(first).toContain("still accepted without asking");
  expect(later).toContain("given to you before");
  expect(later).toContain("still accepted without asking");
});

for (const [name, on, task, goes] of [
  ["a let-go group sends", true, {}, true],
  ["a group that isn't let go changes nothing", undefined, {}, false],
  ["a task held back in a let-go group gets cards", true, { letgo: false }, false],
] as [string, boolean | undefined, object, boolean][])
  test(name, async () => {
    const p = panel({ default: { review: true } }, task, [{ id: "g1", name: "Go", tasks: ["t1"], letgo: on }]);
    await p.send();
    expect(p.sent.length).toBe(goes ? 1 : 0);
  });

test("the policy's people are still reviewed in a let-go group", async () => {
  const p = panel({ default: { confirm: ["dm"] } }, {}, [{ id: "g1", name: "Go", tasks: ["t1"], letgo: true }]);
  await p.send();
  expect(p.sent.length).toBe(0);
});
