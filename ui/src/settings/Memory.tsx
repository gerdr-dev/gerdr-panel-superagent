import { Brain, FolderGit2, Radar } from "lucide-react";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { run } from "../lib/gerdr";
import { SaveBar } from "../components/SaveBar";
import { useUnsaved } from "../components/unsaved";
import { L } from "../lib/i18n";

// 记忆: what the agents learned from the user about each repository (MR or straight push, who merges, who approves a
// release), one per repository plus one for all of them (local/memory.ts: Gerdr's repository and project memory,
// or user/memory/ on an older Gerdr). The agents add lines
// with their remember tool; here the user reads them, fixes a wrong one, or writes their own. Plain text, as the
// agents get it: one line per fact. 中期 (_mid) is the mid-term memory: what is going on now and who it involves, written
// by agents on their own (note tool), looked up rather than handed out, deleted once settled.

type Entry = { name: string; label: string; repo?: string; note?: string; text: string; etag?: string };

const count = (text: string) => text.split("\n").filter((l) => l.trim()).length;

export default function MemoryPage() {
  const [files, setFiles] = useState<Entry[] | null>(null);
  const [name, setName] = useState("_general");
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [etag, setEtag] = useState<string | undefined>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const dirty = text !== saved;
  const cur = files?.find((f) => f.name === name);

  const loadList = () =>
    run<Entry[]>("memory.list").then(
      (l) => {
        setFiles(l);
        return l;
      },
      (e) => {
        setErr(String(e.message || e));
        return null;
      },
    );

  useEffect(() => {
    void loadList().then((l) => l && show(l, name));
  }, []);

  function show(l: Entry[], n: string) {
    const f = l.find((x) => x.name === n) ?? l[0];
    if (!f) return;
    setName(f.name);
    setText(f.text);
    setSaved(f.text);
    setEtag(f.etag);
  }

  async function open(n: string) {
    // Unsaved changes go with you rather than asking: save, then switch
    if (dirty) await save();
    setErr("");
    // Read again: an agent may have remembered something since the list was loaded
    const l = await loadList();
    if (l) show(l, n);
  }

  async function save(): Promise<boolean> {
    setBusy(true);
    setErr("");
    try {
      const repo = files?.find((x) => x.name === name)?.repo;
      const r = await run<{ etag?: string }>("memory.save", { name, repo, text, etag });
      setEtag(r.etag);
      setSaved(text);
      void loadList();
      return true;
    } catch (e: any) {
      setErr(String(e.message || e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  useUnsaved(dirty && !busy, save);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        if (dirty && !busy) void save();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6 max-md:p-3">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">{L("记忆", "Memory")}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {L(
            "每个工作目录的具体情况：走不走 MR、谁来合、发布找谁批。worker 做事时从你的话里学到、你确认过的，会一条条记在这里，以后派到这个工作目录的 worker 一开始就带着。「通用」是对所有工作目录都成立的，秘书派活时也看。「中期」是眼下的事和人（谁在等什么、谁在跟你对接什么），agent 自己记、了结了就删，秘书靠它把消息对上任务。错了直接改，一行一条；只存在你这里，不随面板分享。",
            "How each working folder works: MR or not, who merges, who approves a release. What workers learn from you and you confirm is noted here line by line, and later workers in that folder start with it. “General” holds for every folder, and the secretary reads it when assigning. “Mid-term” is the people and things in play now (who waits for what, who works with you on what): agents note it and delete it once settled, and the secretary uses it to match messages to tasks. Fix anything wrong right here, one per line; it stays with you and isn't shared with the panel.",
          )}
        </p>
      </header>
      {err && (
        <p role="alert" className="text-[13px] text-bad">
          {err}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
        <nav className="space-y-0.5">
          {(files ?? []).map((f) => (
            <button
              key={f.name}
              onClick={() => open(f.name)}
              title={f.repo ?? (f.name === "_mid" ? L("眼下的事和人", "People and things in play now") : L("对所有工作目录都成立的", "Holds for every working folder"))}
              className={clsx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent", f.name === name && "bg-accent font-medium")}
            >
              {f.name === "_mid" ? <Radar className="size-3.5 shrink-0 text-muted-foreground" /> : f.repo || f.name !== "_general" ? <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" /> : <Brain className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className={clsx("min-w-0 flex-1 truncate", !count(f.text) && "text-muted-foreground")}>{f.label}</span>
              {count(f.text) > 0 && <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{count(f.text)}</span>}
            </button>
          ))}
        </nav>

        <div className="min-w-0 space-y-2">
          {cur && (
            <p className="text-[12px] text-muted-foreground">
              {cur.repo ? (
                <>
                  <span className="break-all font-mono">{cur.repo}</span>
                  {cur.note && <> · {cur.note}</>}
                </>
              ) : cur.name === "_mid" ? (
                L(
                  "眼下的事和人：agent 自己记、自己改，事情了结就删；括号里是哪天、哪个任务、到哪天、谁记的。每天早上会把任务已结束、已过期的交给秘书整理。",
                  "People and things in play now: agents note and edit them, and delete them once settled; the brackets say the day, the task, until when and who noted it. Every morning the ones whose task ended or that expired go to the secretary to tidy.",
                )
              ) : cur.name === "_general" ? (
                <>
                  {L("对所有工作目录都成立的；没单独写的工作目录照这里做。", "Holds for every working folder; a folder with nothing of its own follows this.")}
                  {cur.note && <> {cur.note}</>}
                </>
              ) : (
                L("这个工作目录不在「设置 → 工作目录」里了，记忆还留着。", "This folder is no longer in Settings → Working folders; its memory is kept.")
              )}
            </p>
          )}
          <textarea
            value={text}
            spellCheck={false}
            placeholder={L(
              "还没有记下什么。一行一条，比如：\n- 小改动可以直接推 master，不用开 MR\n- MR 能合了你直接合\n- 发布要在发布系统发审批，找张三批",
              "Nothing noted yet. One per line, e.g.:\n- Small changes can go straight to master, no MR\n- Merge MRs yourself once they can be merged\n- Releases need an approval in the release system, from Alex",
            )}
            onChange={(e) => setText(e.target.value)}
            className="h-[60vh] w-full resize-none rounded-lg border bg-card p-3 font-sans text-[13px] leading-6 outline-none focus:ring-2 focus:ring-ring max-md:h-[50vh] max-md:text-[16px]"
          />
        </div>
      </div>
      <SaveBar dirty={dirty} busy={busy} onSave={save} onRevert={() => setText(saved)} />
    </div>
  );
}
