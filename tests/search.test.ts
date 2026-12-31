// bun test tests/search.test.ts — tasks.search finds a task by what its open cards ask the user for.
import { expect, test } from "bun:test";
import type { Ask, Task } from "../local/_store";
import { search } from "../local/tasks";

const ask = (a: Partial<Ask>) => ({ id: "a1", title: "Publish two endpoints", status: "open", handBack: { kind: "none" }, createdAt: 1, ...a }) as Ask;
const task = (id: string, asks: Ask[], more: Partial<Task> = {}) => ({ id, title: "Referral", status: "running", createdAt: 1, updatedAt: 1, asks, ...more }) as Task;

function find(q: string, tasks: Task[], talk = "") {
  const files = new Map([["user/settings.json", JSON.stringify({ generalSeeded: true })]]);
  for (const t of tasks) files.set(`user/data/reqs/${t.id}.json`, JSON.stringify({ id: t.id, tasks: [t] }));
  const ctx = {
    dirs: { recent: () => [] },
    workspace: { dir: "/panel", project: "test" },
    fs: {
      list: (dir: string) => [...files.keys()].filter((p) => p.startsWith(dir + "/")).map((path) => ({ path, etag: "1" })),
      stat: (p: string) => (files.has(p) ? { etag: "1" } : null),
      read: (p: string) => files.get(p),
      write: (p: string, body: string) => files.set(p, body),
    },
    sessions: { agents: () => [], get: (id: string) => ({ id }), read: () => [{ text: talk }] },
  } as unknown as Ctx;
  return search({ q }, ctx) as string;
}

test("an open card's title and steps count, and the row names the card", () => {
  const t = task("t1", [ask({ steps: "Fill in the release code of portai-billing" })]);
  expect(find("portai-billing", [t])).toContain('waits for the user: "Publish two endpoints"');
  expect(find("endpoints", [t])).toContain("t1");
});

test("cards done or taken back don't count", () => {
  for (const status of ["done", "dropped"] as const) expect(find("portai-billing", [task("t1", [ask({ status, steps: "portai-billing" })])])).toContain("No task has");
});

test("only the questions not answered yet count", () => {
  const t = task("t1", [ask({ questions: [{ id: "1", title: "Which region", kind: "value", at: 5, answer: "hk" }, { id: "2", title: "Which account", kind: "value" }] })]);
  expect(find("region", [t])).toContain("No task has");
  expect(find("account", [t])).toContain("t1");
});

test("the task matching more words comes first, a newer one with fewer after it", () => {
  const rows = find("code release", [task("t1", [ask({ steps: "release code" })]), task("t2", [], { title: "release notes", updatedAt: 9 })]).split("\n");
  expect(rows[0]).toContain("t1");
  expect(rows[1]).toContain("t2");
});

test("the conversation still counts, and is only named when it adds words", () => {
  const t = task("t1", [ask({ steps: "code" })], { session: "w" });
  expect(find("25077302", [t], "fixed 25077302")).toContain("the words are in its conversation");
  expect(find("code", [t], "hello")).not.toContain("the words are in its conversation");
});
