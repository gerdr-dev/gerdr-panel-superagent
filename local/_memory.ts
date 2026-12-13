// The user's memory: facts about their projects that the agents learn while working (this repository goes without an
// MR, that one's release is approved by someone) and that every later task should start with. Not a skill: the skill
// (superagent-panel) is how the user works in general, in their words; memory is what holds for one repository, collected
// along the way. When to write one is the skill's (references/memory.md), the files are here.
//
// One markdown file per repository, named after its folder, plus one for what holds everywhere: user/memory/, this
// person's and never shared, so each install of the panel remembers on its own. Plain bullet lines, so the user can
// read and edit them as they are (设置 → 记忆) and the agents get them as they are.

import { USER } from "./_user";
import { workflow } from "./_config";
import { L } from "./_i18n";

export const MEMORY = `${USER}/memory`;
/** The file for what holds for every repository. Starts with _ so no repository folder can take its name. */
export const GENERAL = "_general";
/**
 * Mid-term memory: what is going on right now and who it involves (someone the user asked on a task's behalf, who a
 * task waits on, what a colleague is working on with the user), written by any agent on its own judgement, tied to a
 * task when there is one, deleted once it's settled. Not pushed into any message: agents look it up (memory.mid) when
 * they need to connect a message or a person to work. DESIGN.md「中期记忆」.
 */
export const MID = "_mid";

/** A memory file's name for a repository: its folder's name ("~/src/billing-service/" → "billing-service"). */
export function nameOf(repo: string) {
  return repo.replace(/\/+$/, "").split("/").pop() || repo;
}

const NAME = /^[\w一-鿿.-]+$/;

export function pathOf(name: string) {
  if (!NAME.test(name) || name.startsWith(".")) throw new Error(L("记忆的名字不对：", "Bad memory name: ") + name);
  return `${MEMORY}/${name}.md`;
}

/** A memory file's text ("" when there's none). */
export function readMemory(ctx: Ctx, name: string) {
  const p = pathOf(name);
  return ctx.fs.stat(p) ? ctx.fs.read(p).trim() : "";
}

/**
 * Changes one memory file through `edit` (current text → new text), retrying when someone else wrote it in between:
 * several workers may remember at once.
 */
export function editMemory(ctx: Ctx, name: string, edit: (text: string) => string) {
  const p = pathOf(name);
  for (let i = 0; ; i++) {
    const st = ctx.fs.stat(p);
    const next = edit(st ? ctx.fs.read(p) : "");
    try {
      if (!next.trim()) {
        if (st) ctx.fs.trash(p);
        return;
      }
      ctx.fs.write(p, next.replace(/\n*$/, "\n"), st ? { etag: st.etag } : undefined);
      return;
    } catch (e: any) {
      if (i >= 4 || !/etag|changed|modified/i.test(String(e.message))) throw e;
    }
  }
}

/** Adds one line to a memory file. */
export function addLine(ctx: Ctx, name: string, line: string) {
  editMemory(ctx, name, (text) => `${text.replace(/\n*$/, "")}${text.trim() ? "\n" : ""}- ${line}`);
}

// ---- a repository's notes: Gerdr's since 2026-11-27 ----
//
// What holds for one repository moved into Gerdr (ctx.repoMemory, its internal/repomem): kept per repository path for
// every project and agent, and put into every session working there by Gerdr itself — a helper session a worker opens
// in another repository included, which the panel's own injection never reached (the user: "这个记忆能力……应该由本体
// 提供"). The panel keeps what is its own: what holds for all its repositories (_general) and the mid-term memory
// (_mid). On a Gerdr without ctx.repoMemory, the panel's files as before.

type RepoNotes = { repo: string; path: string; text: string };
type RepoStore = { list(): RepoNotes[]; read(repo: string): RepoNotes; write(repo: string, text: string): RepoNotes; add(repo: string, line: string): RepoNotes & { added: boolean } };

/** Gerdr's per-repository notes, or null on a Gerdr without them (the panel's files then). Moves old files over first. */
export function repoStore(ctx: Ctx): RepoStore | null {
  const store = (ctx as any).repoMemory as RepoStore | undefined;
  if (!store) return null;
  migrate(ctx, store);
  return store;
}

/**
 * A repository's notes kept in the panel before (user/memory/<folder>.md) go to Gerdr once, line by line (one already
 * there isn't doubled), and the file is kept as <name>.md.migrated. A file whose repository isn't in the settings any
 * more stays: its name alone doesn't say which path it was.
 */
function migrate(ctx: Ctx, store: RepoStore) {
  let files: { path: string; dir?: boolean }[] = [];
  try {
    files = ctx.fs.list(MEMORY);
  } catch {
    return;
  }
  const repos = workflow(ctx).repos;
  for (const f of files) {
    const name = f.path.slice(MEMORY.length + 1).replace(/\.md$/, "");
    if (f.dir || !f.path.endsWith(".md") || name === GENERAL || name === MID || name.includes("/")) continue;
    const repo = repos.find((r) => nameOf(r.path) === name)?.path;
    if (!repo) continue;
    try {
      for (const l of ctx.fs.read(f.path).split("\n")) if (l.trim().startsWith("- ")) store.add(repo, l.trim().slice(2));
      ctx.fs.move(f.path, `${f.path}.migrated`);
    } catch (e: any) {
      ctx.log(`把 ${name} 的记忆挪进 Gerdr 失败：${e?.message ?? e}`);
    }
  }
}

/** A version stamp for text kept in Gerdr (it has no etag): the 记忆 page's "changed elsewhere" check. */
export function stamp(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `r${text.length}.${(h >>> 0).toString(36)}`;
}

/** Where one memory lives — the panel's file (name), or Gerdr's notes of a repository — read and changed alike. */
export function memoryOf(ctx: Ctx, name: string, repo?: string) {
  const store = repo ? repoStore(ctx) : null;
  if (store && repo)
    return {
      file: store.read(repo).path,
      read: () => store.read(repo).text,
      edit: (fn: (text: string) => string) => void store.write(repo, fn(store.read(repo).text).trim()),
      add: (line: string) => store.add(repo, line).added,
    };
  return {
    file: `${ctx.fs.root}/${pathOf(name)}`,
    read: () => readMemory(ctx, name),
    edit: (fn: (text: string) => string) => editMemory(ctx, name, fn),
    add: (line: string) => (addLine(ctx, name, line), true),
  };
}

// ---- what holds for all the board's work: the project's memory (2026-12-14), the panel memory before ----
//
// The user's rules for every repository (_general) apply to everything this board runs: the secretary, every worker,
// their helpers. Where they live depends on the Gerdr the panel runs on (other people run older ones):
// 1. ctx.projectMemory (Gerdr since 2026-12-14): the project's memory, which Gerdr puts into every conversation of the
//    project, so the panel doesn't inject it. Gerdr dropped the panel memory and moves user/panel-memory there itself
//    at start-up: the panel never touches user/panel-memory then. The user chose project over panel memory.
// 2. ctx.panelMemory (Gerdr 2026-12-12..14): the panel's own memory (user/panel-memory), given by Gerdr to every
//    conversation the panel starts.
// 3. Neither: user/memory/_general.md, which the panel puts into its workers' and the router's first messages.
// The first two share a format (one fact per .md with frontmatter, MEMORY.md the index) and a GeneralStore here;
// the third is the plain file (null). A leftover _general.md moves into the store once.

export type Fact = { text: string; file: string; line: string };

/** Where the general memory lives on this Gerdr (case 1 or 2 above); null on an older one: user/memory/_general.md. */
export type GeneralStore = { kind: "project" | "panel"; list(): Fact[]; add(text: string): void; remove(gone: Fact[]): void };

type ProjectMemory = { dir: string; list(): Fact[]; add(text: string, type?: string): { path: string; added: boolean }; remove(file: string): void };

/** The general memory's store, after moving the old _general.md into it; null when the panel's file is it. */
export function generalStore(ctx: Ctx): GeneralStore | null {
  const pm = (ctx as any).projectMemory as ProjectMemory | undefined;
  if (pm) {
    const store: GeneralStore = {
      kind: "project",
      list: () => pm.list() ?? [],
      add: (text) => void pm.add(text, "feedback"),
      remove: (gone) => gone.forEach((f) => pm.remove(f.file)),
    };
    migrateGeneral(ctx, store);
    return store;
  }
  if (hasPanelMemory(ctx)) {
    const store: GeneralStore = { kind: "panel", list: () => panelFacts(ctx), add: (text) => addFact(ctx, text), remove: (gone) => removeFacts(ctx, gone) };
    migrateGeneral(ctx, store);
    return store;
  }
  return null;
}

/** The general memory as "- " lines. */
export function generalText(store: GeneralStore) {
  return store
    .list()
    .map((f) => `- ${f.text}`)
    .join("\n");
}

/** The old user/memory/_general.md, one fact per line, then kept as _general.md.migrated. */
function migrateGeneral(ctx: Ctx, store: GeneralStore) {
  const old = pathOf(GENERAL);
  if (!ctx.fs.stat(old)) return;
  try {
    const have = new Set(store.list().map((f) => f.text));
    for (const l of ctx.fs.read(old).split("\n")) {
      const t = l.trim().replace(/^- /, "").trim();
      // Every line counts, "- " or not: the user wrote some by hand (设置 → 记忆) without one
      if (t && !l.trim().startsWith("#") && !have.has(t)) {
        store.add(t);
        have.add(t);
      }
    }
    ctx.fs.move(old, ctx.fs.stat(`${old}.migrated`) ? `${old}.migrated-${Date.now()}` : `${old}.migrated`);
  } catch (e: any) {
    ctx.log(`把通用记忆挪进${store.kind === "project" ? "项目记忆" : "面板记忆"}失败：${e?.message ?? e}`);
  }
}

// ---- case 2: the panel memory (user/panel-memory), only on a Gerdr with ctx.panelMemory and no ctx.projectMemory ----

const PANEL_MEMORY = `${USER}/panel-memory`;

/**
 * Whether this Gerdr keeps the panel memory and puts it into the board's conversations (ctx.panelMemory). On an older
 * one the general memory stays user/memory/_general.md and the panel injects it as before: moving it there would
 * leave every agent without the rules (nothing lost, but nothing delivered) until Gerdr is updated.
 */
function hasPanelMemory(ctx: Ctx) {
  return !!(ctx as any).panelMemory?.dir;
}
const INDEX = `${PANEL_MEMORY}/MEMORY.md`;
const LINE = /^- \[(.+?)\]\(([^)]+)\)(?:\s+—\s+(.*))?$/;

/** The panel memory's entries, one per index line, as the text the 记忆 page and remember work with. */
function panelFacts(ctx: Ctx): Fact[] {
  if (!ctx.fs.stat(INDEX)) return [];
  return ctx.fs
    .read(INDEX)
    .split("\n")
    .flatMap((line) => {
      const m = LINE.exec(line.trim());
      return m ? [{ text: m[3] ? `${m[1]} — ${m[3]}` : m[1], file: m[2], line: line.trim() }] : [];
    });
}

function editIndex(ctx: Ctx, edit: (text: string) => string) {
  for (let i = 0; ; i++) {
    const st = ctx.fs.stat(INDEX);
    const next = edit(st ? ctx.fs.read(INDEX) : "");
    try {
      ctx.fs.write(INDEX, next.replace(/^\n+/, "").replace(/\n*$/, "\n"), st ? { etag: st.etag } : undefined);
      return;
    } catch (e: any) {
      if (i >= 4 || !/etag|changed|modified/i.test(String(e.message))) throw e;
    }
  }
}

/** Adds one fact: its file and its index line. */
function addFact(ctx: Ctx, text: string) {
  const slug = `rule-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const one = text.replace(/\s+/g, " ").trim();
  // Its name is what lists show as the title (设置 → 记忆): the rule's start, not the file's slug
  const title = one.replace(/（[^（）]*）\s*$/, "").slice(0, 40);
  ctx.fs.write(`${PANEL_MEMORY}/${slug}.md`, `---\nname: ${title}\ndescription: ${one}\ntype: feedback\n---\n\n${one}\n`);
  editIndex(ctx, (cur) => `${cur.replace(/\n*$/, "")}\n- [${one}](${slug}.md)`);
}

/** Removes the facts whose index line is in lines: their files and lines. */
function removeFacts(ctx: Ctx, gone: Fact[]) {
  if (!gone.length) return;
  const lines = new Set(gone.map((f) => f.line));
  editIndex(ctx, (cur) =>
    cur
      .split("\n")
      .filter((l) => !lines.has(l.trim()))
      .join("\n"),
  );
  for (const f of gone) {
    const p = `${PANEL_MEMORY}/${f.file}`;
    if (!f.file.includes("/") && ctx.fs.stat(p)) ctx.fs.trash(p);
  }
}
