// bun test tests/messages.test.ts — the line on a message's card (why it waited, or that it went without the user's
// click) in every mode, for a worker and the secretary, through the real send_message and outbox functions.
import { expect, test } from "bun:test";
import { drop_reply, send_message } from "../local/board";
import { send, skip, status } from "../local/outbox";
import { load } from "../local/_store";
import { secDrafts } from "../local/_secout";

type Receipt = { state: string; error?: string; data?: object };

/** `as`: who calls send_message. receipt: how the add-on says a send went. */
function panel(letgo: object, o: { task?: object; as?: "worker" | "secretary"; locale?: string; receipt?: Receipt; takesFiles?: boolean } = {}) {
  const event = { id: "e1", at: Date.now(), source: "chat", key: "dm", kind: "message", text: "hi", reply: { kind: "chat.send", data: { takesFiles: o.takesFiles } } };
  const t = { id: "t1", session: "worker", status: "running", title: "Delivery", repo: "/repo", origin: event, ...o.task };
  const files = new Map([
    ["user/settings.json", JSON.stringify({ generalSeeded: true, letgo })],
    ["user/data/reqs/t1.json", JSON.stringify({ id: "t1", tasks: [t] })],
    ["user/data/superagent.json", JSON.stringify({ items: [{ id: "c1", at: Date.now(), state: "ignored", event }], mains: ["secretary"] })],
  ]);
  const sent: string[] = [];
  const sentData: any[] = [];
  const receipt = { now: o.receipt ?? { state: "done" } };
  const ctx = {
    caller: { session: o.as ?? "worker" },
    locale: o.locale,
    dirs: { recent: () => [], stat: (p: string) => (p.startsWith("/pics/") ? { path: p, dir: false, git: false } : null) },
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
      // Without the footer line the panel puts under every message (_say.ts)
      reply: (_e: unknown, text: string, data: any) => (sentData.push(data), sent.push(text.split("\n\n")[0]), { event: { id: "r1" }, receipt: receipt.now }),
      receipt: () => receipt.now,
    },
  } as unknown as Ctx;
  const say = async (delivery?: "send" | "review", why?: string, more: object = {}) =>
    ((await send_message({ text: "done", to: o.as === "secretary" ? "c1" : "e1", delivery, why, ...more }, ctx)) as any).gerdrCard;
  return { ctx, sent, sentData, receipt, say, task: () => load(ctx).store.tasks[0] };
}

const AUTO = {};
const REVIEW = { default: { review: true } };
const SEND = { default: { gates: ["message"] } };
const kept = (l: any) => ({ default: { ...l.default, confirm: ["dm"] } });

// letgo settings, the task, delivery, why → the kind of card and its line (undefined: none)
type Row = [string, object, object, "send" | "review" | undefined, string | undefined, "draft" | "sent", string | undefined];
const rows: Row[] = [
  ["auto, held", AUTO, {}, "review", "R", "draft", undefined],
  ["auto, nothing said", AUTO, {}, undefined, undefined, "draft", undefined],
  ["auto, sent with a reason", AUTO, {}, "send", "R", "sent", "这条消息自动发送，没经你审核：R"],
  ["auto, sent without one", AUTO, {}, "send", undefined, "sent", "这条消息自动发送，没经你审核"],
  ["auto, a blank reason is none", AUTO, {}, "send", "  ", "sent", "这条消息自动发送，没经你审核"],
  ["auto, someone still reviewed", kept(AUTO), {}, "send", "R", "draft", undefined],
  ["auto, the task held back", AUTO, { letgo: false }, "send", "R", "draft", undefined],
  ["auto, the task let go", AUTO, { letgo: true }, "send", "R", "sent", undefined],
  ["review, asked to send", REVIEW, {}, "send", "R", "draft", undefined],
  ["review, someone still reviewed", kept(REVIEW), {}, "send", undefined, "draft", undefined],
  ["review, the task let go", REVIEW, { letgo: true }, undefined, undefined, "sent", undefined],
  ["send directly, sent", SEND, {}, "send", "R", "sent", undefined],
  ["send directly, held by the agent", SEND, {}, "review", "R", "draft", "这条消息需要你审核：R"],
  ["send directly, someone still reviewed", kept(SEND), {}, "send", undefined, "draft", "这条消息需要你审核：「dm」在仍要你过目的名单里"],
  ["send directly, the list before the agent's reason", kept(SEND), {}, "review", "R", "draft", "这条消息需要你审核：「dm」在仍要你过目的名单里"],
  ["send directly, the task held back", SEND, { letgo: false }, "send", undefined, "draft", "这条消息需要你审核：这个任务关了 Let it go"],
  ["send directly, held back with the secretary's reason", SEND, { letgo: false, holdReason: "H" }, "send", undefined, "draft", "这条消息需要你审核：这个任务没有放行，H"],
  ["the task let go, held by the agent", AUTO, { letgo: true }, "review", "R", "draft", "这条消息需要你审核：R"],
  ["the task let go, someone still reviewed", kept(AUTO), { letgo: true }, undefined, undefined, "draft", "这条消息需要你审核：「dm」在仍要你过目的名单里"],
];

function check(card: any, sent: string[], kind: "draft" | "sent", line: string | undefined) {
  expect(card.type).toBe(kind === "draft" ? "task-outgoing" : "task-event");
  expect(sent.length).toBe(kind === "sent" ? 1 : 0);
  expect(kind === "draft" ? card.why : card.body).toBe(line);
}

for (const [name, letgo, task, delivery, why, kind, line] of rows)
  test(`worker: ${name}`, async () => {
    const p = panel(letgo, { task });
    check(await p.say(delivery, why), p.sent, kind, line);
  });

// The secretary has no task of its own: the same rows but those about the task's switch
for (const [name, letgo, task, delivery, why, kind, line] of rows.filter((r) => !Object.keys(r[2]).length))
  test(`secretary: ${name}`, async () => {
    const p = panel(letgo, { as: "secretary" });
    check(await p.say(delivery, why), p.sent, kind, line);
    expect(secDrafts(p.ctx).length).toBe(kind === "draft" ? 1 : 0);
    expect(p.task().outbox).toBeUndefined();
  });

test("a policy over the repository, not the default, says what is usual", async () => {
  const policies = [{ id: "p1", name: "Days", repos: ["/repo"], gates: ["message"], times: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "24:00" }] }];
  expect((await panel({ policies }).say("review", "R")).why).toContain("R");
  expect((await panel({ policies }).say("send", "R")).body).toBeUndefined();
  // Elsewhere the default (auto) still counts
  expect((await panel({ policies }, { task: { repo: "/other" } }).say("send", "R")).body).toContain("R");
});

test("the lines follow the user's language", async () => {
  const en = { locale: "en" };
  expect((await panel(AUTO, en).say("send", "R")).body).toBe("Sent automatically, without your review: R");
  expect((await panel(AUTO, en).say("send")).body).toBe("Sent automatically, without your review");
  expect((await panel(SEND, en).say("review", "R")).why).toBe("This message needs your review: R");
  expect((await panel(kept(SEND), en).say()).why).toContain('"dm" is on the list');
  expect((await panel(SEND, { ...en, task: { letgo: false } }).say()).why).toContain("Let it go is off");
});

for (const as of ["worker", "secretary"] as const) {
  test(`${as}: the card's status keeps the line from waiting to sent, and has none where there is none`, async () => {
    const held = panel(SEND, { as });
    const { ref } = await held.say("review", "R");
    expect(status({ ref }, held.ctx)).toMatchObject({ state: "pending", why: "这条消息需要你审核：R" });
    await send({ ref, text: "edited" }, held.ctx);
    expect(held.sent).toEqual(["edited"]);
    expect(status({ ref }, held.ctx)).toMatchObject({ state: "sent", edited: true, why: "这条消息需要你审核：R" });

    const usual = panel(AUTO, { as });
    const card = await usual.say("review", "R");
    expect(status({ ref: card.ref }, usual.ctx)).not.toHaveProperty("why");
    skip({ ref: card.ref }, usual.ctx);
    expect(usual.sent).toEqual([]);
    expect(status({ ref: card.ref }, usual.ctx)).toMatchObject({ state: "skipped" });
  });

  test(`${as}: a refused card leaves nothing behind, the draft it would replace included`, async () => {
    const p = panel(SEND, { as });
    const { ref } = await p.say("review", "R");
    await expect(p.say("review", " ", { replaces: "o1" })).rejects.toThrow("Nothing was sent or drafted");
    expect(status({ ref }, p.ctx)).toMatchObject({ state: "pending" });
    expect(p.sent).toEqual([]);
  });

  test(`${as}: a newer message takes the old draft back`, async () => {
    const p = panel(AUTO, { as });
    const { ref } = await p.say("review");
    await p.say("send", "R", { replaces: "o1" });
    expect(status({ ref }, p.ctx)).toMatchObject({ state: "withdrawn" });
    expect(p.sent).toEqual(["done"]);
  });

  test(`${as}: a send that failed is an error, not a card saying it was sent automatically`, async () => {
    const p = panel(AUTO, { as, receipt: { state: "failed", error: "no such channel" } });
    await expect(p.say("send", "R")).rejects.toThrow("no such channel");
  });

  test(`${as}: one not confirmed yet says so, with its line`, async () => {
    const card = await panel(AUTO, { as, receipt: { state: "timeout" } }).say("send", "R");
    expect(card.kicker).toContain("还没确认发出");
    expect(card.body).toContain("自动发送");
  });
}

test("drop_reply takes a draft back, and it can't be sent after", async () => {
  const p = panel(AUTO);
  const { ref } = await p.say("review");
  await drop_reply({ id: "o1", reason: "answered there" }, p.ctx);
  expect(status({ ref }, p.ctx)).toMatchObject({ state: "withdrawn", reason: "answered there" });
  await expect(send({ ref }, p.ctx)).rejects.toThrow();
  expect(p.sent).toEqual([]);
});

test("a draft the user sent that bounced later waits again, its line kept", async () => {
  const p = panel(SEND, { receipt: { state: "timeout" } });
  const { ref } = await p.say("review", "R");
  await send({ ref }, p.ctx);
  p.receipt.now = { state: "failed", error: "gone" };
  expect(status({ ref }, p.ctx)).toMatchObject({ state: "pending", failed: "gone", why: "这条消息需要你审核：R" });
});

for (const as of ["worker", "secretary"] as const) {
  test(`${as}: files go with the words, sent at once or by the user`, async () => {
    const files = ["/pics/a.png"];
    const now = panel(SEND, { as, takesFiles: true });
    expect((await now.say("send", undefined, { files })).files).toEqual(files);
    expect(now.sentData[0].files).toEqual(files);
    for (const f of [JSON.stringify(files), files[0]]) expect((await now.say("send", undefined, { files: f })).files).toEqual(files);
    const held = panel(REVIEW, { as, takesFiles: true });
    const card = await held.say("review", undefined, { files });
    expect(card.files).toEqual(files);
    expect((status({ ref: card.ref }, held.ctx) as any).files).toEqual(files);
    await send({ ref: card.ref }, held.ctx);
    expect(held.sentData[0].files).toEqual(files);
  });

  test(`${as}: files that can't go leave nothing sent or drafted`, async () => {
    const no = panel(SEND, { as });
    await expect(no.say("send", undefined, { files: ["/pics/a.png"] })).rejects.toThrow("takes files");
    const gone = panel(SEND, { as, takesFiles: true });
    await expect(gone.say("send", undefined, { files: ["/nope.png"] })).rejects.toThrow("nothing at");
    await expect(gone.say("send", undefined, { files: ["a.png"] })).rejects.toThrow("absolute");
    expect([...no.sent, ...gone.sent]).toEqual([]);
  });
}
