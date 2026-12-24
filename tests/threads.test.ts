// bun test tests/threads.test.ts — a link to a channel's message is its thread, for sending and for waiting, also
// before anyone answered there; a DM's or group DM's message is the whole conversation (2026-12-24, t904).
import { expect, test } from "bun:test";
import { send_message } from "../local/board";
import { wait_for } from "../local/waits";
import { load } from "../local/_store";

const at = Date.now();
const msg = (chan: string, ts: string, userName: string, o: { thread?: string; type?: string; me?: boolean } = {}) => {
  const type = o.type ?? "channel";
  return {
    id: `slack-me:${chan}:${ts}`, at, source: "slack-me", kind: o.me ? "mine" : type === "channel" ? "channel" : "direct", key: o.thread ? `${chan}/${o.thread}` : chan, title: "x", text: "x",
    url: `https://x.slack.com/archives/${chan}/p${ts.replace(".", "")}`,
    data: { channelType: type, userName, place: type === "mpim" ? "群私聊" : o.thread ? "#ops 的消息列" : "#ops", ...(o.me ? { me: true } : {}) },
    reply: { kind: "slack-me.send", data: { channel: chan, ...(o.thread ? { threadTs: o.thread } : {}) } },
  };
};
const link = (chan: string, ts: string) => `https://x.slack.com/archives/${chan}/p${ts.replace(".", "")}`;
const A = "1798000001.000001", B = "1798000002.000002", C = "1798000003.000003";

function panel(events: any[]) {
  const t = { id: "t1", session: "worker", status: "running", title: "T", repo: "/repo" };
  const files = new Map([
    ["user/settings.json", JSON.stringify({ generalSeeded: true, letgo: { default: { gates: ["message"] } } })],
    ["user/data/reqs/t1.json", JSON.stringify({ id: "t1", tasks: [t] })],
    ["user/data/superagent.json", JSON.stringify({ items: [], mains: ["secretary"] })],
  ]);
  const sent: any[] = [];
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
      mkdir: () => {},
    },
    sessions: { agents: () => [], list: () => [], get: (id: string) => ({ id, tags: {} }), note: () => {}, send: async () => {} },
    events: {
      catalog: () => [],
      list: ({ key }: any = {}) => events.filter((e) => !key || (key.endsWith("*") ? e.key.startsWith(key.slice(0, -1)) : e.key === key)),
      get: () => undefined,
      reply: (e: unknown) => (sent.push(e), { event: { id: "r1" }, receipt: { state: "done" } }),
      receipt: () => ({ state: "done" }),
    },
  } as unknown as Ctx;
  const wait = (conversation: string) => {
    wait_for({ what: "an answer", wake: [{ type: "message", conversation }, { type: "time", minutes: 60 }] }, ctx);
    return load(ctx).store.tasks[0].waits!.find((w) => w.kind === "reply")!;
  };
  const send = async (to: string, name?: string) => ({ card: ((await send_message({ text: "hi", to, name, delivery: "send" }, ctx)) as any).gerdrCard, to: sent[0] });
  return { wait, send };
}

test("a thread nobody answered in yet: waited on and written to as the thread, no bystander named", async () => {
  const events = [msg("C0OPS", A, "Bystander")];
  const w = panel(events).wait(link("C0OPS", B));
  expect(w.on).toEqual({ source: "slack-me", key: `C0OPS/${B}` });
  expect(w.where).toBe("#ops 的消息列");
  expect(JSON.stringify((await panel(events).send(link("C0OPS", B), "#ops")).to)).toContain(`"to":"C0OPS/${B}"`);
  // Also a message that came in at the top level: its own reply address is the channel
  expect(JSON.stringify((await panel(events).send(link("C0OPS", A))).to)).toContain(`"to":"C0OPS/${A}"`);
});

test("a thread with answers, and a link to one of them without its thread", async () => {
  const events = [msg("C0OPS", B, "Ann", { thread: A }), msg("C0OPS", C, "Bystander")];
  for (const l of [link("C0OPS", A), link("C0OPS", B), `${link("C0OPS", B)}?thread_ts=${A}`]) {
    const w = panel(events).wait(l);
    expect(w.on!.key).toBe(`C0OPS/${A}`);
    expect(w.where).toContain("Ann");
    expect(JSON.stringify((await panel(events).send(l)).to)).toContain(`"threadTs":"${A}"`);
  }
});

test("a channel's top level names nobody; a post named after the channel names it once", async () => {
  const events = [msg("C0OPS", A, "Bystander")];
  expect(panel(events).wait("C0OPS").where).toBe("slack-me · #ops");
  expect((await panel(events).send("C0OPS", "#ops")).card.kicker).toBe("发给 slack-me · #ops");
});

test("a group DM's message is the whole conversation, named after the others and not the user", () => {
  const w = panel([msg("C0GRP", A, "Ann", { type: "mpim" }), msg("C0GRP", B, "Me", { type: "mpim", me: true })]).wait(link("C0GRP", B));
  expect(w.on!.key).toBe("C0GRP");
  expect(w.where).toBe("slack-me · 群私聊 · Ann");
});
