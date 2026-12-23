// bun test tests/start.test.ts — what the new-task page offers to have set up first: only what isn't set up yet.
import { expect, test } from "bun:test";
import { steps } from "../local/start";

const GENERAL = "/home/Gerdr/general";

/** A panel with these repositories in its settings (undefined: just installed) and these sources turned on. */
function panel(o: { repos?: string[]; on?: string[]; locale?: string } = {}) {
  const files = new Map<string, string>();
  if (o.repos) files.set("user/settings.json", JSON.stringify({ generalSeeded: true, repos: o.repos.map((path) => ({ path })) }));
  for (const on of o.on ?? []) files.set(`user/triggers/inbox-${on.replace("/", "-")}.json`, JSON.stringify({ on, fn: "inbox.onEvent" }));
  const under = (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/"));
  return {
    locale: o.locale,
    log: () => {},
    artifacts: { folder: () => ({ path: GENERAL }) },
    events: { catalog: () => [{ on: "slack/dm" }, { on: "slack/mention" }] },
    fs: {
      stat: (p: string) => (files.has(p) || under(p).length ? { etag: "1" } : null),
      list: (dir: string) => under(dir).map((path) => ({ path, etag: "1" })),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => files.set(p, body),
    },
  } as unknown as Ctx;
}
const left = (o?: Parameters<typeof panel>[0]) => steps(undefined, panel(o)).map((s) => s.id);

test("just installed: both", () => expect(left()).toEqual(["messages", "repos"]));
test("the general folder, there from the start, is no repository of theirs", () => expect(left({ repos: [GENERAL] })).toEqual(["messages", "repos"]));
test("a repository added", () => expect(left({ repos: [GENERAL, "/code/shop"] })).toEqual(["messages"]));
test("a source turned on", () => expect(left({ repos: [GENERAL], on: ["slack/dm"] })).toEqual(["repos"]));
test("everything set up: nothing", () => expect(left({ repos: ["/code/shop"], on: ["slack/dm"] })).toEqual([]));
test("in the page's language", () => {
  expect(steps(undefined, panel())[1].say).toContain("仓库");
  expect(steps(undefined, panel({ locale: "en" }))[1].say).toContain("repositories");
});
