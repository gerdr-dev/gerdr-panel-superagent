// The user's memory (local/_memory.ts says what it is and where): the remember tool every conversation of the panel
// gets, the 记忆 page's reads and writes, and the text the code puts in a worker's and the router's first message.

import { workflow } from "./_config";
import { addLine, editMemory, GENERAL, generalStore, generalText, type GeneralStore, MEMORY, memoryOf, MID, nameOf, pathOf, readMemory, repoStore, stamp } from "./_memory";
import { load } from "./_store";
import { skillFile } from "./_user";
import { eventCard } from "./_cards";
import { L, setLang } from "./_i18n";

export const tools = {
  remember: {
    description:
      "Write down something the user's later tasks must know about a repository (or about all of them), in the user's own memory for this board: whether it ships through an MR or straight to the target branch, who merges, who approves a release and where, a pitfall they told you about. Every later worker in that repository starts with it. Only what the user said or confirmed, never your own guess. When to remember and how to word it: the superagent-panel skill, references/memory.md.",
    input: {
      type: "object",
      properties: {
        text: { type: "string", description: "The fact in one sentence, as the user would say it (billing-service releases need an approval on the release platform, Zhang San approves). Empty with replaces: forget that line" },
        repo: { type: "string", description: "Absolute path of the repository it is about, or \"general\" when it holds for all of the board's work (kept in this project's memory, which every conversation of the project gets; on an older Gerdr, the board's own). Left out: your task's repository" },
        replaces: { type: "string", description: "A few words of the line it corrects (the user changed their mind): that line is replaced rather than a second, contradicting one added" },
      },
      required: ["text"],
    },
  },
  note: {
    description:
      "Write down, change or delete a line of the user's mid-term memory: what is going on right now and who it involves, for any agent of this board to look up later (memory.mid) when a message or a person needs connecting to work. E.g. who a task is waiting on and for what, a colleague the user asked something on a task's behalf, what someone is working on with the user lately, news on something under way. Your own observations count (unlike remember); delete the line once it's settled. When to write one and how to word it: the superagent-panel skill, references/mid-memory.md.",
    input: {
      type: "object",
      properties: {
        text: { type: "string", description: "One sentence, the person or the matter first (Lao Wang: ships service X to prod today; once it is out, t12 asks the colleague who reported it to retest). Empty with replaces: delete that line" },
        task: { type: "string", description: "The task it belongs to (tN), if any. Left out: your own task when you are a worker; none for the secretary" },
        until: { type: "string", description: "A date (YYYY-MM-DD) after which it is probably stale and should be looked at again; leave out when it ends with its task" },
        replaces: { type: "string", description: "A few words of the line it updates or deletes: that line is replaced rather than a second one added" },
      },
    },
  },
};

/** The caller's task's repository, when the caller is one of the board's workers. */
function callerRepo(ctx: Ctx) {
  const who = ctx.caller.session;
  if (!who) return "";
  const t = load(ctx).store.tasks.find((x) => x.session === who || x.sessions?.includes(who));
  return t ? { repo: t.repo ?? "", id: t.id } : "";
}

/** Who is calling, for the line's note: the task when it's a worker, the secretary (in the user's language), "" otherwise. */
function callerName(ctx: Ctx) {
  const mine = callerRepo(ctx);
  if (mine) return mine.id;
  const id = ctx.caller.session;
  const tag = id ? (ctx.sessions.get(id) as any)?.tags?.superagent : "";
  return tag === "main" || tag === "chat" ? L("秘书", "secretary") : "";
}

/**
 * The note at the end of a memory line: "（2026-11-16，t134）" / "（11-16 · t134 · 到 2026-11-20 · 秘书）", or in English
 * " (2026-11-16, t134)" / " (11-16 · t134 · until 2026-11-20 · secretary)". Written in the user's language; read in both.
 * The English one must start with a date, so a line's own words in brackets aren't taken for it.
 */
const TAIL = /(?:（([^（）]*)）|\s\((\d{2}(?:\d{2})?-\d{2}[^()]*)\))\s*$/;
const tailOf = (l: string) => {
  const m = l.match(TAIL);
  return m ? (m[1] ?? m[2] ?? "") : "";
};
const withTail = (text: string, tail: string) => L("{t}（{x}）", "{t} ({x})", { t: text, x: tail });

function today() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function remember(input: { text?: string; repo?: string; replaces?: string }, ctx: Ctx) {
  setLang(ctx);
  const text = (input?.text ?? "").replace(/\s+/g, " ").trim();
  const old = (input?.replaces ?? "").trim();
  if (!text && !old) throw new Error("text is empty: write what to remember");
  const mine = callerRepo(ctx);
  const repo = (input?.repo ?? "").trim() || (mine ? mine.repo : "");
  if (!repo) throw new Error('Say which repository it is for: repo is the repository\'s absolute path, or "general" for what holds for all of them');
  const general = repo === "general";
  const store = general ? generalStore(ctx) : null;
  if (store) return rememberGeneral(ctx, store, text, old, mine);
  const name = general ? GENERAL : nameOf(repo);
  // A repository's notes are Gerdr's (local/_memory.ts): every session there gets them, not only this panel's workers
  const mem = memoryOf(ctx, name, general ? undefined : repo);
  const where = general ? L("记在所有仓库通用的记忆里", "Kept in the memory for all repositories") : L("记在 {r} 的记忆里", "Kept in {r}'s memory", { r: nameOf(repo) });
  const line = text && withTail(text, `${today()}${mine ? `${L("，", ", ")}${mine.id}` : ""}`);
  if (!old) {
    if (mem.read().split("\n").some((l) => l.replace(TAIL, "").replace(/^- /, "").trim() === text)) return { ok: true, note: "Already remembered" };
    mem.add(line);
    return { ok: true, file: mem.file, gerdrCard: eventCard(ctx, mine ? mine.id : undefined, "remember", text, { body: where }) };
  }
  let found = 0;
  mem.edit((cur) => {
    found = 0;
    const lines = cur.split("\n").flatMap((l) => {
      if (!l.includes(old)) return [l];
      found++;
      return line ? [`- ${line}`] : [];
    });
    return lines.join("\n");
  });
  if (!found) throw new Error(`"${old}" isn't in ${name}'s memory: look at how the line was written first (${mem.file})`);
  const gerdrCard = eventCard(ctx, mine ? mine.id : undefined, "remember", text || L("删掉：", "Deleted: ") + old, { body: text ? where + L("，换掉了「{o}」", ", replacing \"{o}\"", { o: old ?? "" }) : where });
  if (found > 1) return { ok: true, gerdrCard, note: `"${old}" matched ${found} lines, all replaced: check the file to see it is right (${mem.file})` };
  return { ok: true, file: mem.file, gerdrCard };
}

/**
 * What holds for all the board's work goes in the project's memory, or on a Gerdr from before it the panel memory
 * (local/_memory.ts): one fact per file, its index given by Gerdr to every conversation and their helpers.
 */
function rememberGeneral(ctx: Ctx, store: GeneralStore, text: string, old: string, mine: { repo: string; id: string } | "") {
  const project = store.kind === "project";
  const where = project
    ? L("记在项目记忆里（这个项目的所有对话都会带上）", "Kept in the project's memory (every conversation of this project gets it)")
    : L("记在这块板的通用记忆里（面板记忆）", "Kept in this board's general memory (panel memory)");
  const line = text && withTail(text, `${today()}${mine ? `${L("，", ", ")}${mine.id}` : ""}`);
  const all = store.list();
  const card = (title: string, body: string) => eventCard(ctx, mine ? mine.id : undefined, "remember", title, { body });
  if (!old) {
    if (all.some((f) => f.text.replace(TAIL, "").trim() === text)) return { ok: true, note: "Already remembered" };
    store.add(line);
    return { ok: true, gerdrCard: card(text, where) };
  }
  const hit = all.filter((f) => f.text.includes(old));
  if (!hit.length) throw new Error(`"${old}" isn't in the general memory: look at how the line was written first (Settings → Memory${project ? ", or gerdr memory" : ""})`);
  store.remove(hit);
  if (line) store.add(line);
  const gerdrCard = card(text || L("删掉：", "Deleted: ") + old, text ? where + L("，换掉了「{o}」", ", replacing \"{o}\"", { o: old }) : where);
  if (hit.length > 1) return { ok: true, gerdrCard, note: `"${old}" matched ${hit.length} entries, all replaced: check the Memory page to see it is right` };
  return { ok: true, gerdrCard };
}

/**
 * The note tool (and `gerdr panel run memory.note`): { text, task?, until?, replaces? }. A line of _mid.md reads
 * "- text（11-16 · t134 · 到 2026-11-20 · 秘书）" (English: "- text (11-16 · t134 · until 2026-11-20 · secretary)"): when,
 * the task, until, who wrote it — the parts the list annotates.
 */
export function note(input: { text?: string; task?: string; until?: string; replaces?: string }, ctx: Ctx) {
  setLang(ctx);
  const text = (input?.text ?? "").replace(/\s+/g, " ").trim();
  const old = (input?.replaces ?? "").trim();
  if (!text && !old) throw new Error("text is empty: write what to note; to delete a line, give only replaces");
  const until = (input?.until ?? "").trim();
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error(`until is written YYYY-MM-DD, not "${until}"`);
  const mine = callerRepo(ctx);
  const task = (input?.task ?? "").trim() || (mine ? mine.id : "");
  if (task && !/^t\d+$/.test(task)) throw new Error(`task is a task id (tN), not "${task}"`);
  const by = callerName(ctx);
  const tags = [today().slice(5), task, until && L("到 {u}", "until {u}", { u: until }), by && by !== task ? by : ""].filter(Boolean).join(" · ");
  const line = text && withTail(text, tags);
  const card = (body: string) => eventCard(ctx, mine ? mine.id : undefined, "remember", text || L("删掉：", "Deleted: ") + old, { body });
  if (!old) {
    addLine(ctx, MID, line);
    return { ok: true, gerdrCard: card(L("记在中期记忆里", "Kept in the mid-term memory")) };
  }
  let found = 0;
  editMemory(ctx, MID, (cur) => {
    found = 0;
    return cur
      .split("\n")
      .flatMap((l) => {
        if (!l.includes(old)) return [l];
        found++;
        return line ? [`- ${line}`] : [];
      })
      .join("\n");
  });
  if (!found) throw new Error(`"${old}" isn't in the mid-term memory: look at how the line was written first with gerdr panel run memory.mid`);
  return { ok: true, gerdrCard: card(text ? L("中期记忆：换掉了「{o}」", "Mid-term memory: replaced \"{o}\"", { o: old ?? "" }) : L("从中期记忆里删掉了", "Deleted from the mid-term memory")), ...(found > 1 ? { note: `"${old}" matched ${found} lines, all changed` } : {}) };
}

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 60 ? `${Math.max(m, 0)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const cut = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return [...t].length > n ? [...t].slice(0, n).join("") + "…" : t;
};

/**
 * The mid-term memory lines, each with what has become of its task and whether its date passed — facts the reader
 * judges by, nothing removed here. stale: only the lines that look settled or stale.
 */
export function midLines(ctx: Ctx, stale = false) {
  setLang(ctx);
  const tasks = load(ctx).store.tasks;
  const day = today();
  const out: string[] = [];
  for (const l of readMemory(ctx, MID).split("\n")) {
    if (!l.trim()) continue;
    const tail = tailOf(l);
    const marks: string[] = [];
    const id = tail.match(/\bt\d+\b/)?.[0];
    if (id) {
      const t = tasks.find((x) => x.id === id);
      if (!t) marks.push(`${id} archived`);
      else if (t.status === "done" || t.status === "dropped") marks.push(`${id} ${t.status === "done" ? "done" : "dropped"}`);
    }
    const until = tail.match(/(?:到|until) (\d{4}-\d{2}-\d{2})/)?.[1];
    if (until && until < day) marks.push("out of date");
    if (stale && !marks.length) continue;
    out.push(marks.length ? `${l} [${marks.join(", ")}]` : l);
  }
  return out;
}

/**
 * Mid-term memory for an agent to look things up in: the lines agents wrote, then what every open task waits on
 * outside the board (wait_for, in the worker's words) — the same kind of fact, kept by the board. { q?: keep only the
 * lines with one of these words (space-separated) }. The reader connects things; the code only lists.
 */
export function mid(input: { q?: string } | null, ctx: Ctx) {
  setLang(ctx);
  const words = (input?.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const keep = (s: string) => !words.length || words.some((w) => s.toLowerCase().includes(w));
  const notes = midLines(ctx).filter(keep);
  const waits: string[] = [];
  for (const t of load(ctx).store.tasks as any[]) {
    if (t.status === "done" || t.status === "dropped") continue;
    const ws = (t.waits ?? []).filter((w: any) => !w.end && !w.user && ["reply", "check", "time", "teammate"].includes(w.kind));
    if (!ws.length) continue;
    // One wait_for gives several waits sharing `what` (one per thing that wakes it): said once
    const whats = [...new Set(ws.map((w: any) => w.what))];
    const wake = ws
      .map((w: any) =>
        w.kind === "reply"
          ? `a new message in ${w.where || `${w.on?.source} ${w.on?.key}`}`
          : w.kind === "check"
            ? `a check command${w.check?.last ? ` (last: ${cut(w.check.last.out || `exit ${w.check.last.code}`, 60)})` : ""}`
            : w.kind === "teammate"
              ? `${w.where ?? w.item} answering`
              : null,
      )
      .filter(Boolean);
    const line =
      `- ${t.id} "${t.title}" has waited since ${ago(Math.min(...ws.map((w: any) => w.since)))} for: ${whats.join("; ")}` +
      (wake.length ? `\n    woken by: ${wake.join(", ")}` : "") +
      (t.summary ? `\n    it last said: ${cut(t.summary, 160)}` : "");
    if (keep(line)) waits.push(line);
  }
  return [
    `## Mid-term memory (noted by agents, ${notes.length})\n${notes.join("\n") || "none"}`,
    `## What tasks wait on outside (${waits.length})\n${waits.join("\n") || "none"}`,
  ].join("\n\n");
}

// ---- the 记忆 page ----

export type Entry = { name: string; label: string; repo?: string; note?: string; text: string; etag?: string };

/** Every memory file, plus every repository in the settings that has none yet: the general one first, then by name. */
export function list(input: unknown, ctx: Ctx): Entry[] {
  setLang(ctx);
  const out = new Map<string, Entry>();
  const of = (name: string): Pick<Entry, "text" | "etag"> => {
    const st = ctx.fs.stat(pathOf(name));
    return st ? { text: ctx.fs.read(pathOf(name)), etag: st.etag } : { text: "" };
  };
  const gs = generalStore(ctx);
  if (gs) {
    const all = generalText(gs);
    const project = gs.kind === "project";
    out.set(GENERAL, {
      name: GENERAL,
      label: project ? L("项目通用", "Project-wide") : L("通用", "General"),
      ...(project && { note: L("存在 Gerdr 的项目记忆里，这个项目的所有对话都会带上。", "Kept in Gerdr's project memory: every conversation of this project gets it.") }),
      text: all,
      etag: stamp(all),
    });
  } else out.set(GENERAL, { name: GENERAL, label: L("通用", "General"), ...of(GENERAL) });
  out.set(MID, { name: MID, label: L("中期", "Mid-term"), ...of(MID) });
  const store = repoStore(ctx);
  // Gerdr's notes: the settings' working directories, then any other repository that has some
  const ofRepo = (repo: string) => {
    const text = store!.read(repo).text;
    return { text, etag: stamp(text) };
  };
  for (const r of workflow(ctx).repos) {
    const name = nameOf(r.path);
    if (!out.has(name)) out.set(name, { name, label: name, repo: r.path, note: r.note, ...(store ? ofRepo(r.path) : of(name)) });
  }
  // Then the repositories this board's tasks worked in. Not every repository Gerdr has notes for: those are shared by
  // all projects, and once the agents' old memories were moved there (2026-12-14) an lb board listed the person's own
  // side projects as if they were its (seen in Settings → Memory, where all of them belong)
  // A path may be written ~/… (the settings) or in full (Gerdr's notes): the same repository either way
  const same = (a = "", b = "") => {
    const [x, y] = [a.replace(/\/+$/, ""), b.replace(/\/+$/, "")];
    return x === y || (x.startsWith("~/") && y.endsWith(x.slice(1))) || (y.startsWith("~/") && x.endsWith(y.slice(1)));
  };
  const mine = load(ctx).store.tasks.map((t) => t.repo ?? "").filter(Boolean);
  if (store)
    for (const n of store.list()) {
      if (!mine.some((r) => same(r, n.repo))) continue;
      const name = nameOf(n.repo);
      if (![...out.values()].some((e) => same(e.repo, n.repo))) out.set(out.has(name) ? n.repo : name, { name: out.has(name) ? n.repo : name, label: name, repo: n.repo, text: n.text, etag: stamp(n.text) });
    }
  for (const f of ctx.fs.list(MEMORY)) {
    const name = f.path.slice(MEMORY.length + 1).replace(/\.md$/, "");
    if (f.dir || !f.path.endsWith(".md") || name.includes("/") || out.has(name)) continue;
    out.set(name, { name, label: name, ...of(name) });
  }
  const [general, midterm, ...rest] = [...out.values()];
  return [general, midterm, ...rest.sort((a, b) => a.name.localeCompare(b.name))];
}

/** { name, text, etag? } → the new etag; an empty text removes the file. */
export function save(input: { name: string; repo?: string; text: string; etag?: string }, ctx: Ctx) {
  setLang(ctx);
  const store = input.repo ? repoStore(ctx) : null;
  if (store && input.repo) {
    const cur = store.read(input.repo).text;
    if (input.etag && stamp(cur) !== input.etag) throw new Error(L("这份记忆在别处被改过了（可能是 agent 刚记了一条）：重新打开再改", "This memory changed elsewhere (an agent may have just added a line): open it again and redo the change"));
    const n = store.write(input.repo, input.text.trim());
    return { etag: n.text ? stamp(n.text) : undefined };
  }
  const general = input.name === GENERAL ? generalStore(ctx) : null;
  if (general) return saveGeneral(input, general);
  const p = pathOf(input.name);
  const st = ctx.fs.stat(p);
  if (st && input.etag && st.etag !== input.etag) throw new Error(L("这份记忆在别处被改过了（可能是 agent 刚记了一条）：重新打开再改", "This memory changed elsewhere (an agent may have just added a line): open it again and redo the change"));
  if (!input.text.trim()) {
    if (st) ctx.fs.trash(p);
    return { etag: undefined };
  }
  return ctx.fs.write(p, input.text.replace(/\n*$/, "\n"), st ? { etag: st.etag } : undefined);
}

/** The 通用 entry edited as "- " lines: a line gone removes its fact, a new or changed one adds one. */
function saveGeneral(input: { text: string; etag?: string }, store: GeneralStore) {
  const all = store.list();
  if (input.etag && stamp(generalText(store)) !== input.etag) throw new Error(L("这份记忆在别处被改过了（可能是 agent 刚记了一条）：重新打开再改", "This memory changed elsewhere (an agent may have just added a line): open it again and redo the change"));
  const want = input.text
    .split("\n")
    .map((l) => l.trim().replace(/^- /, "").trim())
    .filter(Boolean);
  store.remove(all.filter((f) => !want.includes(f.text)));
  for (const t of want) if (!all.some((f) => f.text === t)) store.add(t);
  const now = generalText(store);
  return { etag: now ? stamp(now) : undefined };
}

// ---- what the code tells the agents ----

/**
 * For a worker's first message: what is remembered about its repository and about all of them. "" when nothing is.
 * In the message rather than "go read the file": a worker that has to remember to look won't, every time.
 */
export function forWorker(ctx: Ctx, repo: string) {
  setLang(ctx);
  const name = nameOf(repo);
  // Gerdr puts the repository's own notes into every session there itself ("Repository memory")
  const own = repoStore(ctx) ? "" : readMemory(ctx, name);
  // and the board's general memory, the project's memory ("# Memory") or before it the panel memory ("Panel memory");
  // on an older Gerdr, the panel's file
  const all = generalStore(ctx) ? "" : readMemory(ctx, GENERAL);
  if (!own && !all) return "";
  return (
    `\nThe user's memory for this board — what earlier tasks learned from them; follow it like their rules, and correct it ` +
    `with the remember tool when they say otherwise (when: their superagent-panel skill, ${skillFile(ctx, "superagent-panel/references/memory.md")}):\n` +
    (own ? `\n### ${name}\n${own}\n` : "") +
    (all ? `\n### All repositories\n${all}\n` : "")
  );
}

/**
 * For the router's brief: only what holds everywhere (where kinds of work go, who is who). A repository's own facts
 * are for its workers; in the brief they would restart the router at every line learned (it's re-sent when it changes).
 */
export function forRouter(ctx: Ctx) {
  // Gerdr puts the board's general memory (the project's memory, or before it the panel memory) into the secretary's
  // prompt itself; generalStore moves the old file there before the first brief. On an older Gerdr, the panel's file.
  if (generalStore(ctx)) return "";
  setLang(ctx);
  const all = readMemory(ctx, GENERAL);
  return all ? `## The user's memory (for all repositories, learned from the user by earlier tasks)\n${all}` : "";
}
