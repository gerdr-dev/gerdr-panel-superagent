# Superagent（秘书和它派出的任务）的设计

**2026-11-25 起没有任务面板这一页了**：面板显示在 Gerdr 的 Code 里，左边的列表是秘书和按状态分组的任务，
见下面「没有任务面板了：面板就是 Code」。更早写的段落里的「看板 / 任务面板」「列」「卡片」「抽屉」说的是当时那一页
（2026-11-12 以前叫看板，之后叫任务面板）；任务、状态、等你、等待、worker 这些机制没变，现在画在列表的行和 Code 的窗格上。
给 agent 的消息里的「[任务面板]」和 worker 的流程 `references/task.md` 里的「任务面板」仍是这套任务系统的名字；`local/board.ts` 的文件名没改。

改它（`ui/src/layout.tsx`、`ui/src/components/CodeSection.tsx`、`ui/src/lib/view.ts`、`ui/src/components/TaskDetail.tsx`、`local/secretary.ts`、`local/tasks.ts`、`local/blank.ts`、`local/import.ts`、`local/_main.ts`、`local/_chats.ts`、`local/superagent.ts`、`local/inbox.ts`、`local/board.ts`、`local/waits.ts`）之前先读这份。
这里记的是**为什么这么做**，以及试过、被否掉的做法。每一条都是用户实际用的时候踩出来的。

## 出发点

**任务列表是主，秘书是辅助**（2026-11-11 起，见下面「秘书是辅助，看板是主」）：

- **任务**：用户自己盯着每件事，点开任务就是 worker 的对话，直接跟 worker 说话、看结果、做必须他本人做的事。
  用户（2026-11-25）：「只有 worker 对这个事情是最熟悉的，他问出来的问题也是最准确的，上下文也是最多的。人如果把这个问题
  交给秘书，或者只看秘书，总会判断不准确，所以还不如人直接和 worker 沟通。」
- **秘书**：接消息、排任务，基本上是一个外部渠道。外面来的消息先到它这里，它判断接不接、并进哪个任务、派给谁；
  用户也可以让它记一件事、派一件活，到点写简报、报卡住的任务。它不替用户盯每个任务，也不替 worker 转述问题。

**被否掉的说法：「老板只跟秘书说话」**（最初的设想，2026-11-10）：老板什么事都交给秘书，问进度、要日报也找她，不看看板。
用了一天就改了（下面「一个任务一个 worker」）：复杂的事从秘书的转述里得不到准确的信息，还是要点进 worker 的对话。
这句话在 README 开头和秘书的系统提示词里留到了 2026-11-25，官网照着写成了「你只跟秘书说话，它替你盯住所有 agent」，才一起改掉。

所以：

- **事实只有一份，在看板的数据里。** 任何「要用户知道 / 要用户做」的东西，都得出现在看板上；秘书说的话也从这里查出来，
  不凭它的聊天记忆。只出现在某个 worker 的对话里等于没说。
- **不催人。** 用户可能几天后才处理一件事。除非真的有人在等（他正在对话里），否则不挂起会话、不亮红点。
- **这套面板要给别人也能用。** 代码只放机制；用户本人的选择分两种：代码照着做的值（用哪个模型、哪些仓库、要不要自动合并）
  是「设置」，怎么做事（怎么交付、review 意见怎么处理）写在 `skills/` 里，用他自己的话；多久跑一次在 `schedules/`。
  见下面的「设置和流程」，和 Gerdr 内置 AGENTS.md 的「Adding to this panel」。

## 没有任务面板了：面板就是 Code（2026-11-25）

2026-11-24 先把秘书放进 Code 的列表（另一个仓库 gerdr-panel-fusion：Code 加秘书，看板是同一批任务的第二个视图）；
当天用户说不想要看板（`pages/index.tsx` 的注释记着「我不想有看板」），看板就去掉了，任务成了 Code 列表里的行。
2026-11-25 合回这个仓库，名字还叫 Superagent。

- **面板就是一个 Code**（`layout.tsx`：Gerdr 的 `CodeView list="replace"`，实验性的；接口在 `lib/view.ts`）：分屏、Tab、
  终端、浏览器、快捷键都是 Gerdr 自己的，左边的列表由面板画（`CodeSection.tsx`），不按工作区分，按每件事走到哪一步分。
  用户（2026-11-24）：左边的分组是任务的状态，不是工作区。
- **列表从上到下**：秘书那一行（状态点、「等你 N」、齿轮）；待办、进行中（等你的排最前、标黄）、已完成（最近 30 个），
  一行一个任务，行下面是它 worker 最新的一段话；「其他」放不是对话的窗格（终端、文件、网页）；最底下「从 Code 导入」。
  The row shows no task number (the person, 2026-12-23); its right-click menu has 复制任务 id（txxx）, and ⌘K finds by it.
  待办排在最前（2026-11-25 用户要的）。⌘1–9、⇧⌘] / ⇧⌘[ 按这份列表的顺序走（`useCodeOrder`），不按 Code 的 Tab。
- **没有「待验收」了** (2026-12-30, the person: 「待验收分组 有什么存在的必要」): it was where a worker that stopped put
  its task, for the person to look. Since only the person moves tasks (2026-11-17) it announced nothing: 等你 and the
  unread dot do, and it had become the pile of what nobody marked done (44 in one panel, 35 of them untouched for a
  week). Looked at and right is 已完成; not right is still 进行中. "Looked at, keep it around" is a group of one's own.
  Tasks left in it: `tasks.ts` `retireReview`. Sections below that speak of it say how it was.
- **自建分组** (`local/groups.ts`, `useOwnGroups`; the person, 2026-12-23: some conversations are 长期 and want 自己的分组):
  groups the person names, above 待办 until moved, for conversations that go on for good. They had no place but 进行中, among the
  short tasks, moving with every turn. In by dragging a row there or 移到分组 in its menu; a group's + starts one in it;
  out by dragging it to a status or 移到进行中 / 已完成. In a group: not counted under a status, kept where the
  person put it, still amber when it needs them (a folded group's title counts it), ⌘W closes it without asking where it
  goes, and the stuck check doesn't report it for being quiet (approvals, errors and open questions it still does).
  - It stays a task, 进行中 in its data, so messages, waits, cards and memory need nothing new. Which group and the order
    are in `user/data/groups.json`, not on the task: moving a row must not touch the task's `updatedAt`.
  - Nobody who makes no group sees more than the line 新建分组 at the list's end and menu items (a task's 移到分组, every
    group title's right click). Tried and dropped, 2026-12-23: the menu item alone (the person couldn't find how to make
    one); an icon on the secretary's row (it read as the secretary's, and was in the way). The sorting room's branches are statuses only: a grouped one
    counts under 进行中 there.
  - **Anywhere in the list** (2026-12-30): a group could only be moved among the groups, all above 待办, and the person's
    own 待验收 couldn't go under 进行中. Every section's title drags, and has 上移 / 下移, the statuses' too: with only the
    groups movable, the person asked why 进行中 had none. One `order` of group ids and statuses in groups.json
    (`ui/src/lib/groupOrder.ts`, `groups.place` / `groups.shift`), unset until something is moved. 其他 stays last: it
    is there only while something is in it.
  - **Icons** (2026-12-30, the person: a few simple common ones): sixteen fixed line icons (`ui/src/lib/groupIcons.ts`),
    picked beside the name. No colours, no search: they tell groups apart, the statuses keep the colours.
  - **A group can be let go** (2026-12-30, the person: dragging into a group could turn Let it go on): `letgo` on the group
    (`groups.letgo`, its menu, a tick when making one). Off for a new group, the person's pick: a group is mostly for
    sorting, and sorting must not make a worker send messages in their name unseen. A task in it follows it
    (`_letgo.ts` `letgoOf`: the task's own choice, else the group, else the policies). Never written on the task: dragged
    out again it would have stayed let go, unnoticed. The gates, red lines and people still reviewed are those of the
    task's own switch. The mark is on the group's title, not on each row (▷▷ on a row stays "set on this task"); the pane's
    title bar has it, the group's title not being in sight there. Workers are told on every change (`groups.ts` `tell`).
  - **Not done**: the whole list switched to groups by repository (it hides where each task stands, and a long-running
    conversation isn't a repository's); putting them under the secretary's chats (those speak as the secretary, not as
    a worker in a repository); listing Code's own conversations (the secretary knows nothing of them, see 导入).
- **「进行中」的排序可选**（2026-12-05 用户要的，设置 → 任务列表 → `runningOrder`）：默认「等你的排最前」（等你的标黄、
  折叠时也显示），另有「按时间，最新的在前」——只按最后有动静的时间排，等你的和在干活的都不再提前。
  两种方式下等你的行都照样标黄，分组标题上照样有「等你 N」。⌘K 的顺序跟着走（`rank`），手机总览也按列表顺序。
  之前只有第一种（2026-11-13 用户：「不需要 等你 和 进行中。否则就是会跳来跳去…等我的直接提前，黄色」）。
- **Code and the task sidebar both load a snapshot and follow changes over Gerdr's socket.** Superagent keeps the tasks
  in its own files. The sidebar reads only the changed parts and takes live worker and helper changes from Code's session
  summaries. Task status changes update the affected rows locally while the write finishes. The panel's session triggers
  and scheduled sync still do the inbox, archive and worker maintenance separately.
- **点一行就是 worker 的对话，在 Code 的窗格里**（`showInCode`）；从通知、收件箱点进来也一样（`onShowSession`）。
  窗格标题上是任务编号和状态（点它可以移）、「等你」（列出等用户的几件，点一件跳到对话里那张卡片，`jumpInCode`）。
  A 待办 opens as a pane of Code drawn as a conversation not started yet (`pages/todo/[id].tsx`, `TodoChat`): what it's
  about as the first message's bubble, the chat's composer under it (folder, mode, model; Enter assigns; 让秘书重排 sends
  the box's words to the secretary). Handed out, the same pane becomes the worker's conversation (Gerdr's
  `showInCodeView(…, { inPane })`), its first message drawn where the bubble was. The person, 2026-12-11: 「派发了之后，
  就进入到 worker 界面，无缝进入」 — before, a drawer over the window closed and a tab opened elsewhere. Other tasks with no
  conversation (finished, given up) still open the old card over the window (`TaskDetail`).
  待办的 + 是新任务（写下来，放进待办或交给秘书），进行中的 + 和 ⌘T 一样打开 Code 的新建页，直接开始一个任务（自己选目录和 agent，不经过秘书）。面板里一律叫「新任务」，不说新对话 / 新会话（`useCodeNoun`，2026-11-27）。
  Gerdr's new-conversation page says there what this panel is for (`start` in `ui/ui.json`) and
  offers what isn't set up yet, connecting Slack or Feishu and adding repositories (`local/start.ts`): each a message
  sent to a new task as it reads, or skipped. Not links into the settings: they were at first, and the person,
  2026-12-23: 「这个都不应该是人使用的入口，而都应该是一条发送给 AI 的消息，并且可以直接跳过」. Tried with a real agent, one sentence was
  enough for the repositories (found by the folders of earlier conversations); for Slack it asks which messages to take in.
  Handing a to-do out goes through Gerdr's `startInPane`: the pane is the real chat from the click on. The page drawing
  the sent bubble itself, with the chat put in its place later, flashed (2026-12-30). Its bubble keeps the chat's layout
  (95% × 80% wide, line breaks kept) so nothing moves on sending.
- **面板有自己的一份窗格布局**（2026-11-26 起，Gerdr 的 `lib/hostView.ts`、`Workspace.host`）：面板里的 Tab、分屏、终端、
  在前面的是哪个，和 Code 模式各管各的；面板开的对话（`tags.panel`）只在面板里打开，Code 的对话只在 Code 里。
  之前是同一份布局、两边只是列表各自过滤，Code 里最后看的对话会跟到面板里（标着「不是任务」），worker 的 Tab 也塞在 Code 的工作区里。
  「从 Code 导入」列的是 Code 那份（`useCodeRows("code")`）。旧 Gerdr 上还是一份布局，「不是任务」那个标签留着给它。
- **状态照旧只由用户改**：把一行拖到另一组，或行和窗格菜单里的「移到…」。
- **用户在这里开的对话都是任务**（`local/blank.ts`，Gerdr 的 `useCodeStart`）：新会话页、⌘T、⌘D、总览里的新 agent、分支，
  开出来就是一个任务的 worker，带着面板的工具和规则，什么都不发，等用户的第一句，标题用 Gerdr 按第一句起的。
  用户：「我希望他就是任务」。还没说过话、又不在屏幕上的不列出来（它还是任务，⇧⌘T 拿回来照样能用）。
- **Code 原来的对话不列出来**（`local/import.ts`）：用户说 Code 是「一个可选的一次性导入」。「从 Code 导入」把项目的工作区
  加进「设置 → 仓库」，选中的对话变成任务：开一个这里的 worker 用 `continueFrom` 接着它（之前的聊天在上面），原对话关掉、留着能读。
  **被否掉的做法：Code 的对话和任务列在同一组里。** 看着一样，秘书却什么都不知道它们。
  点「导入」后对话框马上关，导入在后台跑（`ImportDialog` 的 `importInBackground`），每个对话单独一次 `import.run`、三个并发，
  完了弹提示。用户（2026-12-18）：导入很慢，而且挡在前台什么都做不了。面板函数里的宿主调用是一个接一个跑的，一次 run 里放多个对话只能排队起 agent。
  herdr 里的 agent pane 也在这个对话框里导（`import.herdr` 列、`import.run` 的 `herdr`）：Gerdr 先把 pane 的会话接成对话（`ctx.herdr.import`），
  再像 Code 的对话一样 `continueFrom`，聊天以文字带过去。用户（2026-12-18）：直接转成文字，用户不会做「先在 herdr 里退出」这一步。
  被否掉的做法：worker 直接 resume herdr 的原会话（历史是原生的，但 Codex 要先在 herdr 里退出）。
- **秘书背后的东西**（设置、流程、记忆、触发器、定时任务、去向）是盖在整个窗口上的一张（`SettingsSheet`、`lib/portal.ts` 的 `WholeWindow`），
  从秘书那一行的齿轮打开。用户（2026-11-24）：设置不该像一页卡在另一页里面。
- **worker 照旧 `workspace: "none"`**：不进 Code 面板的工作区，只在这个面板自己的 Code 里显示。
- **要能显示在 Code 里的 Gerdr**：没有 `CodeView` 的旧 Gerdr 上只提示升级。中间试过在旧 Gerdr 上退回看板，用户不要这个退路。
- **看板的代码只剩用得上的**：`pages/board.tsx` 改名成 `components/TaskDetail.tsx`，留着它的任务详情（没派出去的卡）、
  等你的那张（密码、过期链接）和新任务表单。一开始整份留着，好让 fusion 分支按同一个文件合进改动；2026-11-27 用户说看板和
  对话抽屉是遗留的，看板页（`BoardPage`）、对话抽屉（`ChatDrawer.tsx`）和只有它们用的部分都删了。要看旧样子翻 git 历史。
- **随看板一起没了的**：看板上方「Superagent 自己需要你看的」那一行（没判断成的消息、主动工作记下的，现在只在「去向」里）、
  任务抽屉里的「链路」和「对话 / 文件」、「已完成」底下的已归档搜索。
- **流程和说明里还有「任务面板」**：用户自己改过的流程（`user/skills/`）可能还按看板写，所以秘书的说明末尾补了一段
  （`_main.ts`）：「任务面板 / 看板 / 卡片」指的是这份列表和背后的任务数据，别让用户去一个不存在的页面。

## 概念

- **任务**（`user/data/reqs/` 下每部分一个文件，读写都走 `local/_store.ts`，见 `local/_parts.ts`）：只有一种，都是派给一个
  **worker** 的，也就是看板用 `ctx.sessions.start` 在某个仓库里开的会话。还没派出去的留在待办：用户自己记的一件事
  （「只记下」）、别人指给他、他选了「我自己安排」的，都是这样一张卡，想派时再派。
- **要用户做的事（ask）**：worker 用 `ask_human` 要用户亲手做的一步（授权、建账号、交回密钥）、要他定的事（带选项，
  `handBack.kind = "choice"`）、几个问题（`"questions"`），挂在**这个 worker 自己的任务**上（`Task.asks`，编号 `aN`），
  任务因此进「等你」。用户做完 / 答完，看板叫醒的就是这个 worker。
  **被否掉的做法：人工任务**（`owner: "human"`，2026-11-19 去掉）。以前这些是看板上单独的一项，有自己的 tN、没有 worker，
  靠 `askedBy` / `blockedBy` 连回要它的任务。两个概念、两套规矩，漏的地方就出事：秘书把同事回的「我点了」（c379）并进了人工
  任务 t206，消息只记在 t206 上、没人读，`decide` 还报成功；真正在等这个批准的 t203 什么都没收到。用户：「应该只要一个
  任务概念，任务都是给 agent 做的，人工任务是历史遗留」。旧数据在读的时候迁过来（`_store.ts` `fromHumanTasks`）：有 worker
  要的变成那个任务的 ask（t206 → a206，`was` 记着旧编号，对话里的旧卡片照样能答），没人要的变成待办里的任务。
- **worker 的身份**：工具调用时 Gerdr 给出 `ctx.caller.session`，看板按它找到对应的任务。
  不让 worker 自己报任务号，它报错了也没法发现。
- **产物**（`links`）：每一步产出的链接（MR、流水线、文档），带时间，**只加不删**。
  曾经改成「只留最新一次的」，用户不要：过时的也要留着，方便回头追溯。
  其中的 PR / MR 在详情里带上它现在的样子（2026-12-10，用户：「能看到 PR 链接，但看不出 PR 的状态」）：
  待合并 / 草稿 / 已合并 / 已关闭，还开着时再标流水线挂了 / 在跑、有冲突、已批准。打开详情时用本机的 `gh` / `glab api`
  查（local/prstate.ts，用户自己登录的身份，面板不存 token），一分钟内不重查；查不到（不是 PR、没装、没登录、超时）就不标，链接照旧。

## 状态只由用户改（2026-11-17）

用户在 t113 的对话里跑了 `/compact`，任务就从待验收跳回了进行中，压缩完又跳回待验收。原话：「agent 运行状态和任务状态不要相关」
「只有待办我点击了运行之后变为进行中（也是我来触发），其他的也应该全部是我来触发」「直接改成拖拽或者我来设置状态，
不让 worker 主动改状态 + agent 状态自动判断了，不然跳来跳去」。

- **列就是任务的 `status`，只有用户能改**：拖卡片（桌面），或者任务抽屉右上角菜单里的「移到…」（手机也能用；2026-11-25 起是
  把列表里的一行拖到另一组，或菜单里的「移到…」），
  都走 `tasks.setStatus`。卡片右上角的「⋯」和抽屉、对话里的是同一份菜单（`board.tsx` 的 `taskMenu`：复制 id、移到…、放弃 / 恢复，
  2026-11-19 用户要求卡片上也有、和里面一致）；原有的按钮照旧：派出去（待办 → 进行中）、通过 / 标为完成、打回（→ 进行中）、放弃 / 恢复。
  秘书只在用户让它移的时候调 `setStatus`。回到待办只限还没派出去的任务。
- **不再自动改状态的地方**：一轮结束、又没在等什么 → 待验收（`tasks.list`）；会话又跑起来 → 待验收 / 已完成退回进行中
  （`tasks.list`、需求跟着重开）；叫醒 worker 时的 `resume`（`_wake.ts`，外面来的消息、秘书转的话、对方打回）；
  老 worker 的 `task_update` / 文字块里的 `review` / `done`（读它们的代码 2026-11-23 删了）。
- **会话状态只用来显示**：卡片底下「在跑 / 等审批 / 停下 · 5 分钟前」，以及「等你」的黄色。黄色只在明确要用户做事的时候出现
  （会话在等审批、出错，`ask_human` 的问题、步骤，子会话要批准），而且不换列；停下了却没在等什么，现在只在卡片上写一句，
  不再算「等你」。需求卡片的列就是它自己的状态，成员只会让它变黄，不会把它带到别的列。
- **卡片那一行照旧跟着 worker 最后一轮的回复走**：这是内容，不是状态。用户用斜杠命令（`/compact` 等）开的那一轮除外：
  它不改摘要，不结束在等的东西，动态里也不记「你在对话里说：/compact」（`tasks.ts` 的 `command`，看 Gerdr 的 `byPerson` + `personSaid`）。
- **被否掉的做法**：只把斜杠命令排除掉、其余照旧从会话推。用户要的是列不会自己动：worker 被外面的消息叫醒、停下来，
  照样会让卡片跳来跳去。

下面「列：从事实推出来」「不用汇报」是之前的做法，留着说明为什么曾经那样。

## 列：从事实推出来，不能拖（2026-11-17 以前）

待办 → 进行中 → 待验收 → 已完成。**没有单独的「等你」列**（2026-11-13，用户：「不需要 等你 和 进行中。否则就是会跳来跳去。只需要
进行中，然后等我的直接提前，黄色」）：等用户的任务留在进行中，排最前、卡片黄色，列头显示「等你 N」；`tasks.list` 的
`column: "you"` 还在，只是看板不再按它分列。原来的列：列由 `tasks.list` 的 `column` 算出来（加上页面上 `colOf` 把「还没派出 / 被挡住」分进待办），
**不能拖卡片**：拖出来的列会和 worker 实际在做的事对不上。

- **等你**：worker 的会话在等审批 / 当场提问、出错，或者它用 `ask_human` 要用户做 / 定的事（当时还是单独的人工任务）。
- **待验收**：worker 这一轮结束了，又没在等别人、也没在问用户（2026-11-12 起，见下面「不用汇报」）。卡片上是它最后一轮回复的第一段。
  - 以前是 worker 汇报 `review` 才进来；用户自己在对话里问出来的那一轮（`byPerson`）不挪列。现在不分了：停下来就是轮到用户。
  - **有 MR 的不是待验收**：没合并就不算完，见下面的「交付」。
- **用户随时能「标为完成」**：他可能自己做完了，或者觉得这样就够了。

## 不用汇报：任务面板跟着会话走（2026-11-12）

用户：「你觉得『汇报』还需要吗？」worker 用 `task_update` 汇报换来的是列、卡片上的一句、产物链接；另外为了列准，还有
「停下了却没汇报」的提醒，再不补就挂成「等你」。用户读的是 worker 的对话（「一个任务一个 worker」），这一套就成了为列服务、
多出来的一轮和一条提醒。

- **列从会话推出来**：在跑 = 进行中；在等审批、出错 = 等你；`ask_human` 问着 = 等你；`wait_for` 等着 = 进行中（在等）；
  **这一轮结束、什么都没在等 = 待验收**（`tasks.list` 里置 `status: "review"`，`summary` 取它最后一轮回复的第一段，`firstWords`）。
  用户按了停止（`cancelled`）、出错，留在「等你」并写原因。标为完成只有用户能做（前一天已改）。
- **留下的两个工具不是汇报**：`wait_for`（叫醒机制：没有它，worker 停下就没人再管）、`ask_human`（要用户定的事放成卡片，几天后点着答）。
  `task_update` 也去掉了（2026-11-12，同一天稍后）：用户问「这个摘要在哪里看、有什么用」—— 卡片那一行本来就取回复的第一段，
  挂上的链接在有对话的任务里哪儿都不显示，只多一轮工具和对话里一行「更新概要」。老 worker 再调它会得到「没有这个工具」，在回复里说就行；
  `message_user` / `post_progress` 为老 worker 留到 2026-11-23，和读 ```` ```gerdr-task``` ```` 文字块、旧问题（`t.question`）、
  「Worker 停下了，但没在看板上汇报进展」、各种一次性数据迁移、老版 Gerdr 的回退一起删了：用户说这些兼容「还在误导我的 agent」。

`my_task` 带着派活时的原话（`brief`：`prompt`，拆成几份时还有整个需求 `request`，加上备注、附件路径）。原话只在第一条消息里，
`/clear` 或压缩之后就没了，system prompt 里只有任务编号和标题；worker 的说明里写了去 `my_task` 重新读。
不放进 system prompt：没 clear 的时候，那等于每个 worker 都多带一份第一条消息的重复（2026-11-23，用户问 clear 之后 worker 还能不能接着干）。
  2026-11-18 连它的代码（`board.ts` 的 `task_update`、`questionsIn`）也删了；卡片标题下那行改成直接读 worker 对话里最新的一段
  （`tasks.ts` 的 `newest`，在跑时流光），不再等一轮结束才更新：用户发现那行总落后对话好几轮。
- **唯一留下的提醒**：worker 把活交给别的会话、却没用 `wait_for` 等它（以后没东西叫醒它），提醒一次；再停就进待验收，卡片上是它说的话。
- worker 的规矩剩一句：在回复里说全、结论在第一段；等别人 `wait_for`，要用户定的 `ask_human`（`references/task.md`）。

- **worker 的第一条消息只有用户的话**：交代（`workerProtocol`）和用户的记忆（`forWorker`）进它的系统提示词
  （`user/data/workers/<id>.md`，Gerdr 的 `systemFile`；记忆变了 `tasks.list` 重写，worker 下次起进程时读到）。第一条消息带 `show`
  整段显示。起因：Gerdr 把不是人打的消息折成一行后，用户自己写的需求和后面那段交代一起被折了，「我肯定是想要看到我发的消息的，
  下半段才是我不关心的」。不认 `systemFile` 的旧 Gerdr 照旧把交代接在消息后面。

下面「worker 怎么汇报」和「停下了却没在看板上汇报，要被发现」是之前的做法，留着说明为什么曾经那样。

## worker 怎么汇报：工具，不是文字（2026-11-12 以前）

worker 拿到一组 面板工具（`local/board.ts`，经 Gerdr 的 `gerdr panel mcp` 以 MCP 提供）。分工按「这件事是什么」分，
一件事只有一个工具，agent 不用在两个差不多的工具之间挑（`post_progress` 和 `message_user` 合并的原因，见「秘书」里的「消息」）：

| 这件事 | 工具 | 在动态里是 |
|---|---|---|
| 对用户说话：回答他、说结果、停下时说现在怎样 | `message_user`（秘书不用：它的对话就是秘书页） | 一条「消息」 |
| 改状态：还在做（更新摘要）、做完了、要用户验收；附上产物链接 | `task_update`（working / review） | 做完 / 待验收那一行；摘要在卡片上 |
| 要用户拍板或亲手做一步；撤回问过的 | `ask_human`（带 `options` 就是待决定）/ `cancel_human`（要写原因） | 一张能当场答的卡片 |
| 等别人：同事回话、job、发布、MR、自己开的会话，一定带超时 | `wait_for` | 「在等」那一行，等到了自动记一笔 |
| 找队友：拉一个进来、交接或告诉它一件事 | `add_teammate` / `tell`（交接时写 `summary` 才进动态） | 「加入」「通知」 |

另外几个不写动态：`my_task`（查自己的任务现在什么样）、`hand_back`（外面来的消息不是这个任务的事，交回给秘书）、
`remember`（记进用户的记忆）、团队版的 `shared_files` / `fetch_shared_file`。`post_progress` 是 `message_user` 的旧名字，
只为老 worker 留着。

**被否掉的做法：在回复末尾写一段 ```` ```gerdr-task ```` JSON。** 这是最早的版本，问题有三个：
- 一轮只能报一次；
- 要从大段文字里解析；
- **只能加不能撤**：用户在对话里顺手答了，「等你」收不回来。

旧会话写的文字块 `tasks.list` 还认（`_apply.ts` 和工具共用同一套规则），但新的交接不再提它：
交接里只有两三句话，因为它会原样出现在对话的第一条消息里，长了就是一大坨。
每个工具具体怎么用，写在工具自己的说明里。

## 要用户做的事：看板上的卡片，不挂在对话里

- **步骤**：`ask_human` 带 `steps`。要写到用户不用回去看对话就能做完：直达链接、验证码、预填的值。
  有时效的写 `expires`，卡片上显示「还剩 N 分钟」，过期了有「让它重新生成」。
- **待决定**：`ask_human` 带 `options`。登记完 worker **结束这一轮**，会话变回空闲。
  用户哪天在看板上选一个，看板把决定发给 worker，它接着做。
  - **被否掉的做法：让 worker 用自带的提问工具（AskUserQuestion）问。** 它会把这一轮挂起来原地等：会话一直「等你处理」、侧栏红点，几天不答就一直催。
    现在只有「用户正在对话里跟它说话」时才用它当场问。
- **每次 `ask_human` 独立提交**。同一件事确实要收齐几个答案时，worker 在一次调用里传 `questions`，几道题连续显示在同一条工具卡片里，
  按各自的编号答（例如 `a5#2`）。答案先存着，组内最后一道答完或被跳过时一起发。过去自动并入同一任务尚未答完的问题，
  会让对话里隔很远的旧题挡住新题。同一个任务可以挂几项问题，每项都属于原来的任务。
- **要交回的密钥按谁用来分**：worker 自己的代码 / 命令要用的（TTS、第三方 API key、测试账号），登记成步骤
  （`handBack: none`），步骤里写清放进哪个仓库的哪个不进 git 的文件（`.env`）、变量名；只有面板函数
  （`ctx.secrets.get`）要用的才是 `handBack: secret`。
  **被否掉的做法：密码 / token 一律 `secret`。** 面板密钥只有面板函数读得到，worker 和它写的代码都读不到：
  用户在做 TTS 功能时去申请了 key，照规则存成面板密钥，结果那段代码根本拿不到。
- **「进行中」只有两种：在跑的，和明确在等的**（`wait_for` 等的别人、等用户的步骤 / 问题，见「交付和等待」）。worker 停了又没在等什么，
  当场就算「等你」（`tasks.ts` 的 `stopped`），卡片上写它最后说的话；不靠它汇报、也不靠提醒。用户的原话：
  「从根本上避免『进行中 · 已停止』的状态」。「在等」也包括 worker 派出去、还在跑的会话（回报给它的 `reportTo`、它开的 `parent`、带
  这个任务标签的，本机或别的电脑上的）：t3 停下来等它在 gerdrhomemac 上开的配乐会话，不该算「等你」。那个会话
  停下来等你批准时，才算「等你」，写明是哪个。
  **提问和审批分开**：子会话在**问问题**，是在问派它出去的 worker（Gerdr 把问题回报给 worker，worker 能定就
  `gerdr session send` 回答它，要用户定就带着建议 `ask_human`），任务留在「进行中」，卡片写「在问 worker」；
  worker 没接（它又停了，或两分钟没动）才算「等你」。子会话在**等命令审批**，只有用户能批，直接「等你」。
  起因：配乐子会话在另一台电脑上问了两道题，worker 不知道（那一轮是用户推动的，Gerdr 不回报），卡了一个小时。提醒（下一条）只是让它把话放到看板上，它一动起来卡片自然回到「进行中」。
- **用户自己按的停止不是「停下了却没汇报」**：Gerdr 给出会话最后一轮怎么结束的（`stopReason`）。`cancelled`（用户按了停止，
  或 Gerdr 重启打断）不提醒 worker（提醒会让它违背用户的停止又跑起来），也不挂「Worker 停下了，问你」；卡片写原因
  （「你停下了它」「Gerdr 重启，这一轮被中断了」「出错了」「停下了，没在看板上说接下来要什么」）加它最后说的一段话，最多两行。
  起因：用户自己停了 t48，看板却说「Worker 停下了，但没在看板上汇报进展」，「非常奇怪」。
- **停下了却没在看板上汇报，要被发现**：用工具汇报的 worker 停下时，如果从上次停下以来既没 `task_update` 也没
  `ask_human`、也没在等用户，看板自动提醒它一次「把情况放到看板上」；再这样停，就挪进「等你」，附上它最后说的话。
  用户自己在它对话里聊的那一轮也算（用户说完就关掉了，不会回去看）。起因：t3 只在聊天里问了「选哪个画风」，
  任务一直挂在「进行中」，其实早停了。
- **答错了能改**：卡片上「撤销」只在发出前几秒有效；发出以后，已处理的那一行有「改答案」，看板上的问题也能改。
  答完之前改，没人照旧答案做过事；答完之后改，worker 会收到原来是什么、现在是什么（`tasks.answerQuestion` / `reanswer`）。
- **抽屉、弹窗挂在面板自己的区域里**（`ui/src/lib/portal.ts`，Gerdr 的 `usePortalContainer`）：Gerdr 切到别的面板或 Code 时
  只是把这个面板藏起来，挂在 `document.body` 上的抽屉会留在屏幕上，盖住别的面板。
- **对话里也要看得到**：工具返回 `gerdrCard`，Gerdr 在对话里画成卡片（不会被折进「跑了 N 条命令」）。
  卡片的 `type` 是 `task-step`，由 `ui/src/cards.tsx` 画：还在等时就是 Gerdr 自带的卡片（能在对话里直接选、能撤回）；
  看板上处理完或撤回以后，变成一行「已处理：…」「已撤回」。以前卡片一直是可点的样子，看不出已经答过了。
  Gerdr 启动时就加载 `cards.tsx`，所以这些卡片在哪里显示都是这个样子。
  用户在对话里时，抽屉顶栏每件等他的事一行，点一下跳到对话里那张卡片（2026-11-25 起是窗格标题上的「等你」）。
- **能回到对话**：一个 ask 单独打开时（存密钥、过期了要重新生成，对话里的卡片做不了这两样）有「回到 tN 的对话」。
- **用户说「不用了」**：ask 上的「不用了」（`tasks.dropAsk`）撤掉它，并告诉 worker 换个做法；以前人工任务上的「放弃」
  只放弃那一项，worker 不知道。
- **自动收回**：
  - 任务结束了，它问的就跟着结束（等待一起关掉）；以前人工任务要靠 `dropOrphans` 去找「挡着的任务都结束了」的那些。
  - 交接（`takeOver`）时，旧任务还开着的 ask 跟着搬到接手的任务上：答案叫醒的是接手的 worker；
  - 同一个 worker 用文字块重新登记的，会自动取代它之前的那些；
  - 用工具登记的不自动取代：worker 自己用 `cancel_human` 撤。
  - 问完以后又聊了（抽屉里发的话、对话里说的话都算），还挂着的问题可能已经过时（t63：worker 在进展里写「那个问题随便选一个就行」，
    却不撤回）。所以每个问题记着问的时间：worker 之后 message_user / task_update / wait_for 时，工具结果提醒它处理这些问题；
    `ask_human` 带 `replaces` 一步撤旧问新；抽屉里过时的问题旁边有「按最新情况更新」（tasks.refreshAsk 叫醒 worker 去处理）。
    动态里一项按它最新那个没答的问题排，后问的问题不会躲在上面。
  - 一项里的问题默认还是全部答完一起发。只想答一个：另一个点「这个不用答了」（用户撤掉，worker 收到时知道它过时了），
    或者「先把已答的发给它」，没答的留着。worker 自己撤回最后一个没答的、其余都已答时，答案直接在 cancel_human 的结果里给它
    （t63：#2 答了、#1 过时没人撤，答案一直压着没发）。

## 交付和等待：一份「在等」，MR 不是特殊流程

用户的规则在 `skills/superagent-panel/references/deliver.md`：有的仓库开 MR，有的可以直推。
所以不能拿「有没有 MR」来判断做没做完。worker 汇报的是现在怎样：

- `review`：做完了，或者有结论了，等用户看。
- **只有用户能标完成**：worker 报不了 `done`（`task_update` 只有 working / review，旧 worker 报的 `done` 当 `review`）。
  也没有任何规则替它判：MR 合并了、流水线过了，都只是发给 worker 的消息。起因：t30 的 MR 合并后还要发 prod，
  看板却把它标完成、关了对话（2026-11-04）。后来连 worker 自己报完成也去掉了（2026-11-12）：用户说「做完了」也是
  给他看的，跟待办一样，进出都由人来；而且做完之后常常还有事要人做（回提问的人一声），worker 会忘，放在待验收里
  用户就会看到。**被否掉的做法：worker 报 `done` 直接进已完成。**
- 在等别人：`wait_for`（下面）。

**任务在等什么，只有一份记录**（`local/_waits.ts`，任务的 `waits`）。每条写清等什么、是不是等用户、什么会叫醒它，
结束时记下怎么结束的。看板的列只看它：有直接等用户的（问题、子会话要批准）→ 等你；worker 在跑、或还有在等的 → 进行中；
都没有 → 停下了，算等你。等用户在看板上的某一项（有自己卡片的步骤 / 问题）时，任务留在进行中，那一项在「等你」。
在等什么显示在卡片和对话里（「在等」卡片），不另设总列表：顶栏原有一个汇总所有在等的沙漏按钮，用户看不懂它是干什么的、觉得多余，去掉了（2026-11-04）。

- worker 自己登记的：`wait_for`、`ask_human` 的问题。`wait_for` 的 `wake` 是一个列表，哪一项先到哪一项叫醒它：`message`（一个对话里的新消息：人回话、MR 上的事）、
  `check`（它自己写的检查命令，看板每几分钟跑一次，`exit 0` = 等到了，输出一行显示在卡片上）、`time`（兜底时间）。
  每项就是一条等待记录；同一种可以有几项（同时盯私信和 MR）。
  **看状态不是固定的事件**：等人审批发布单，只盯私信的话，他批了不吭声就一直等；每种状态怎么查各不相同，所以由 worker 写命令。
  **被否掉的做法：让 worker 在自己会话里起后台任务盯着。** 看板看不见、对话关了就没了，也只有 Claude Code 有。
  **等待只由 worker 撤，不由看板猜**（2026-11-23）：一次 `wait_for` 的几项一起开、一起关；它只在自己的某一项到了、任务结束、
  或者 worker 自己撤（`cancel_wait`，或 `wait_for` 带 `replaces`）时结束，可以同时开着好几个。以前 worker 一开始新的一轮
  （用户在对话里跟它说了句话、别的消息叫醒了它），所有 `wait_for` 都记成「接着做了」关掉，再 `wait_for` 也会把旧的整个换掉；
  `ask_human` 也会关掉它们。用户：「在等的时候，不应该自动结束，而是应该让 agent 主动取消才对。」被别的事叫醒，正在等的同事
  过两个小时才回，就没人叫醒它了。现在 `wait_for` 的结果列出它还开着的其他等待，提醒它撤掉不用等的；每个等待都有超时，
  没撤的到点也会叫醒它一次。
- 跟着别处同步的：它被挡住的看板项（`blockedBy`）、它派出去还在跑的会话、它自己开的还在跑的子 agent / 后台命令
  （会话的 `tasks`，`syncAgents`；点一下在抽屉里打开子 agent 的对话：SessionChat `sub`）。
  **后台任务和 `wait_for` 的分界：是谁在推进。** 子 agent、后台命令是 worker 自己的活，做完 Claude Code 叫醒它，不用登记；
  外面的人和系统没人会叫醒它，才用 `wait_for`。不让 worker 开后台命令循环查外面的状态：看板看不见、关了对话就没了。
- 叫醒只有一条路（`local/_wake.ts`）：对话里来了消息（同事回私信、MR 上的事）、到点了、用户答了 / 做完了，都结束对应的等待、告诉 worker。
  子会话的回报由 Gerdr 直接交给 worker，那条等待在会话结束时结束。

**被否掉的做法：每种等待一个字段、一套规则。** 问题在 `question`、`wait_for` 在 `waiting`、MR 在 `delivery`、
用户的步骤在 `blockedBy`，「停没停」要在 `column` / `stopped` / `silentStop` 三处各判一遍；每出一种新等待就漏一处：
worker 说「我在等」却没东西叫醒它（t29），报一句 working 就停了（t30），等 MR 在对话里看不到。

**MR 只是一种工作方式加一个状态来源**，没有自己的状态、按钮和规则：

- 工作方式在 `mr.md`：开完 MR 用 `wait_for` 盯着它；review、流水线、冲突怎么处理；**谁来合**按仓库写在一张表里
  （worker 直接合 / 先问用户 / 找第三个人合，再 `wait_for` 等他）；合并之后接着做（发布、验证），做完再报 `review`。
  所以「等合并」算不算「等你」，看 worker 是 `ask_human` 问用户，还是在等别人。
- MR 的来源是 GitLab MR 插件（gerdr-addon 仓库的 `gitlab`），它**报状态、不发事件**：开着还是合并了、流水线、别人的意见几条、
  冲突、要变基、能不能合（Gerdr 的 docs/dev/EVENTS.md「Waiting for a state」）。worker `wait_for` 一个 MR 时，面板当场写
  `user/triggers/follow-gitlab-<key>.json`，一个带 `until` 的 trigger（`waits.ts` `stateTrigger`）：条件是 worker 写的，
  没写就是「从现在起有新情况」（`newFromNow`，按 `ctx.states.get` 拿到的现在的值写成 `reviews > 3` 这样）。Gerdr 几秒内让插件
  开始查这个 MR，条件一成立就跑 `waits.onState`：交给跟着它的任务（和 Slack 的追问走同一条路，「去向」里看得到），删掉这个
  trigger。worker 处理完还要等就再 `wait_for`。没有任务再跟它时 `waits.tick` 也会删掉，插件就不查了。
  它不变基、不合并、不问人、不判完成。
- **为什么是状态不是事件**：worker 开完 MR、过了几分钟才 `wait_for`（或者用户提醒它才等），这期间的评论如果是事件，就永远错过了。
  条件按 MR 当时的样子判断，晚一点等也一样：已经发生的，一等就叫醒。
- **被否掉的做法：面板自己轮询**（2026-11-10 以前的 `local/mrwatch.ts` + `schedules/mrwatch.json`）。它只查这个面板的任务跟着的 MR，
  所以 Code 会话里 `gerdr event watch --on 'gitlab/*' --key …` 订阅得上、永远不响：订阅方告诉不了来源。挪进插件以后，会话的
  `gerdr wait` 和几份面板的 trigger 由同一个插件查，各等各的。中间还试过「插件发事件、订阅告诉插件查哪个」和面板每分钟
  `ctx.events.follow(...)`：前者错过了就补不回来，后者多一个词，都去掉了。
- **被否掉的做法：mrwatch 是一套流程**（任务进 `delivering`，它按「设置 → MR 合并」自己变基、合并，改太多轮问人，
  合并了就标完成；抽屉里有「立即合并」「立即检查」）。用户：「不要把 MR 当做一个固定的、特殊的流程，它只是一个工作方式 + 事件」。
  原来的设置值（自动合并、变基、跳过流水线、批准人数、轮数）第一次读时写进各人自己的 `mr.md`（`_config.ts` `mrToSkill`）。
  交给 worker 的消息只说发生了什么，处理规则让 worker 自己去读 skill。

## 需求和队友：一张卡片，几个成员直接对话

**2026-11-11 起去掉了**，见「一个任务一个 worker，打开就是对话」。下面留着当时的理由，免得再走回去。

一件事要改好几个仓库（前端接后端的新接口）：对用户是**一个需求**，一张卡片；干活的是几个 worker，每个仓库一个，都是这个需求的**成员**。
用户不看成员的对话，看需求的**活动**：一行一个里程碑，等他处理的事放在最上面。

**每个派出去的 agent 任务都是需求**，只有一个成员也一样：同一种卡片、同一种详情（活动、你的回答、等你的事），对话在成员头像后面。
起初只给多成员的用，单 worker 的任务还是旧卡片、点开是对话；用户新建一个单 worker 的任务看到旧样子：「我建一个需求，就有一个需求的 item」，
不分几个成员，要统一。还没派出去 / 正在派的（没有成员、没有活动）照旧：点开是调度会话，或有「派出去」。待验收的「通过 / 打回」、
worker 最新的总结、产物都在需求详情里，老任务没有活动，靠它们看出做到哪了。

- **数据**：成员是普通的 agent 任务，带 `team`（需求的任务号）。需求本身就是第一个成员，它的 worker 是**负责人**。
  每个成员的汇报、等待、停下提醒照旧，一行都不用为它改。看板把成员、成员问用户的步骤（`in`）折进需求的卡片；
  卡片的列（`teamColumn`）取所有成员里最急的那一个：任何一个在等用户，整张卡就在「等你」。
- **成员之间直接说话**（`tell`）：不经过调度会话，也不经过负责人。用户的理由：后端把接口文档交给调度会话，
  调度会话转述给前端；前端调不通，又告诉调度会话，它再转述一遍。这样每一手都丢信息、慢一轮。送达方式是普通发送，
  见下面「消息按普通方式发送」（原来是立即送达，2026-11-30 改掉）。等队友用 `wait_for {type: teammate}`，
  对方 `tell` 过来就叫醒它，停下的检测照旧认这种等待。
  - **被否掉的做法：调度会话居中协调。** 它只派活、从不等待（见「Superagent」），一协调就要等，后面的消息全堵着；还要转述。
  - **被否掉的做法：一个 worker 用 `tasks.add` 带别人。** 能做，但那个 worker 既要写自己的代码，又要当项目经理；
    看板上还多出一张卡。
- **谁都能拉队友**（`add_teammate`）：调度会话只在需求里看得出来时一开始就派几个成员（`tasks.dispatch` / `decide` 带 `team: true`）；
  后端写到一半才发现要改前端，由 worker 自己拉。同一个仓库只有一个成员，再要就 `tell` 它。拉人本身记一笔活动。
- **活动**（需求上的 `activity`）：代码只自动记事实：拉人、成员报完成 / 待看、成员开始等（`wait_for` 的 `what`，同一个等待
  被叫醒后再等不重复记）、用户的回答、用户标完成 / 放弃、卡住。「开始等」也是事实：手上的做完了，等的是它控制不了的
  （CI、队友、同事审批），用户说要看到（「CI 多久跑完不是它能控制的，应该报告一下」）。
  其余记不记、记多细是用户自己的规则，写在「流程」里（原先单独一份 `references/activity.md`，2026-12-14 并进了 `references/task.md`）：成员照它决定要不要 `message_user`
  （同一个成员两分钟内再写，换掉上一行），`tell` 带不带 `summary`（带了才进活动）。默认只记成员手上的事告一段落：
  做完交出去了、开始等谁、停下了。
  **被否掉的做法：工具说明里写死「记里程碑」，`tell` 每条都记。** 用户看到「积分接口写完，正在跑单测」：「跑单测不是我关心的事」。
  每个人要的细节不一样，工具说明里写的例子 agent 会照着记，改不了；放在流程里，用户自己的话，自己改。
- **需求由用户标完成**：成员、负责人做完都报 `review`，卡片进待验收。用户在需求上「标为完成」/「放弃」带上所有成员、
  关掉对话，放弃能整个撤销。负责人一般选最后验收的一方（联调在它那里）。
- **来回推皮球交给用户**：成员之间 `tell` 的次数（`bounces`）在有成员报完成 / 待看、或用户答了问题时清零；
  超过 8 次，`tell` 被拦下，要发消息的那个成员把两边的说法、证据和建议用 `ask_human` 交给用户。
- **界面**：卡片上是最近一条活动、成员（状态点）、等你的件数和第一件。点开是需求抽屉（`TeamDrawer`），样子像群聊：
  - 顶上是需求的原话（`request`：派活拆成几份时负责人的 prompt 会改成它那一份，原话另存；长了折起来）和成员头像，
    帮用户想起这是什么需求。
  - 等你的事滚出视野时，流水上浮出一个「N 件等你处理 ↑/↓」，点了跳过去；在屏幕上时不出现。
    **被否掉的做法：流水上方一行一件的跳转条。** 事情就在眼前时同一件事显示两遍（t48 只有一条，上下各一个「你停下了它」）；
    改成只列看不见的，条一出一没把流水推上推下，滚动时抖。浮层不占位置，出现消失都不动流水。
  - 中间是活动，从早到晚：成员在左边，带头像，点头像打开它的对话；你的回答在右边；要你决定 / 做的事就在被问出来的位置，
    在这里直接答。打开时滚到最近一件没处理的，没有就滚到底。
  - **谁说的话就是谁的样子**：成员（AI）说的（它问你的问题、进展、在等什么、它最后说的话）是头像加气泡，你的是右边的气泡；
    看板根据状态生成的（停下了、出错了、等你批准命令、它派出的会话在等你、来回太多次卡住了、谁加入了）是系统样式：一行提示，
    不带头像和气泡。起因：「你停下了它」画成了成员的气泡，像是 AI 说的话。
  - 要你决定 / 做的事用对话里同一张卡片（Gerdr 自带的 `DefaultCard`，字段和 `board.ts` 给对话的一样），一个问题一张，
    在这里答和在对话里答走同一个函数。**被否掉的做法：气泡里套看板的任务卡片**（卡片里再套问题框），三层框，用户：「双层 card 有点丑」。
    要交回密钥的（要 Gerdr 的密码框）和链接过期要重新生成的，还是看板的卡片。
  - 「放弃」「标为完成」只有最下面一组，管整个需求。
  **被否掉的做法：每个问题框里各有一个「放弃」。** 它只是不答这一项（worker 都不会被告知），用户却以为是放弃整个任务。
- **流水要有结果，不只有「在等」**（2026-11-05 看 t52：对话里写得很全，流水只剩 6 行，最要紧的「修复已上线、核验通过」不在里面）。看板自己补的几行：
  - 等的事来了（检查命中、有人回复）：「等到了：Manager 审批…（检查到了：manager_approved）」（`_wake.ts`）。到点了不算结果，你答的、队友说的各有自己的行。
  - 你在 worker 对话里亲手打的话：「你在对话里说：…」（Gerdr 的 `personSaid`，只算人打的，代码和别的 agent 发的不算）。不然后面「等扶摇审批」没头没尾。
  - worker 撤回要你做的事：「撤回了要你做的 t55：改由扶摇审批」。以前那一项只是从「等你」里不见了。
  - 交接（`tasks.dispatch` 带 `from`）：「接手了 t11」，旧任务要你做的事转给新任务；已经被当成没人要而自动放弃的（`orphaned`，一小时内）也拿回来。
    以前 t11 一放弃，它要你审批的 t51 就跟着没了，t52 却还在等它。
  - 等到之后的结果（上线了、核验通过）只有 worker 知道：写进流程（现在在 task.md）和 `wait_for` 的说明，先 `message_user` 说结果再等下一件。
  - 还有要你选的事时不接受 `review`；先报了 review 再问你，那行改成进展，不再说「等你看」。
- **抽屉里直接对成员说话**（`tasks.message`）：底部一个和对话一样的输入框，一个成员时不用 @，几个成员时必须 @（可以 @ 几个）；
  每个立刻收到（now），做完了的会接着做，同时发给几个的会被告知还发给了谁，流水里记一行「你对 X、Y 说：…」。
- **已完成的任务，你在它对话里又交代了活**：worker 跑起来、而且这一轮是你亲手发的（`personSaid` / `byPerson`），卡片回到进行中；
  它的需求也一起打开。代码叫醒的不算（那由 `wake` 的 `resume` 决定）。起因：t54 做完后你在对话里说「把这个做了」，卡片一直在已完成。
- **派错了，交给调度重新安排**（抽屉底部「重新安排」，`tasks.reroute` → `superagent.decide` 的 item 就是这张卡）：
  用户只写哪里不对（「仓库错了，脚本在 operation」），调度收到这张卡现在的成员、各自最后说的话和这句意见，决定怎么办：
  换仓库、拆成几个、留下或停掉旧的（parts 里写 `task` 就是留下那个 worker），或者只把意见转给现在的 worker（attach），或者整件事不做（stop）。
  还在同一张卡上，流水和编号不变；负责人被换掉时，第一份新的接它的位置（同一个 tN，换一个会话）。
  调度这一轮结束了都没决定，卡片记一行，worker 照旧。
  **被否掉的做法：让用户在抽屉里挑仓库。** 用户建任务时就不挑仓库，派错了也一样交给调度；要几个、旧的留不留，也该它定。
- **待办里没派出去的卡，让秘书重排**（卡片底部「让秘书重排」，`tasks.reroute` 对还没派出去的卡走 `redraft`，2026-11-16）：
  用户写一段哪里不对，秘书用 `tasks.edit` 改这张卡（标题、说明、仓库、agent），要拆就 `tasks.add` 新卡、不做就 `tasks.drop`，
  改完**留在待办**让用户再看。秘书这一轮结束就算完（sweep 比较改前改后，记「重排好了」或「卡片没改」）。
  起因：「回复对方：派出去时」下，秘书从一长段消息起草的卡排得不对，用户只能自己逐字改或放弃；之前这里报「直接改任务内容再派」。
  已经派出去的卡不用这个：点开就是 worker 的对话，直接跟它说。
- **还没做的**：换负责人（重新安排可以换掉负责人的会话，但「负责人」这个位置还是那张卡）；成员问的一个以上的问题（每个成员各自并成一项，同一个需求里可能有几项）。

## 派活

- **用户只写「要做什么」**：不用填标题（取第一行），也不用选仓库。可以带图片、文件（上传后作为附件带给 worker）。
- **没选仓库的，交给 Superagent 的调度会话**（下面「Superagent」）：一直开着，只分派。
  - **曾被否掉、后来改回来的做法：发给陪用户说话的那个。** 当时的理由：每派一个就把助手的对话撑长一轮，而用户根本不看；
    助手陪用户说话时也派不了。秘书模式下用户看的就是这个对话，为什么改回来见「秘书」。
  - **被否掉的做法：每个任务开一个一次性的派活对话**（标题「派活：tN」，派完关掉）。每次都要开会话、重读同样的规则；
    外面的消息来了也没有一个「谁来判断」的地方。旧任务的 `router` 还指向那些对话（`routerClosed`），链路照样能看。
- **派活要快**：调度会话要的东西全写在它的第一条消息里（仓库列表和用户挑仓库的说法、每个 agent / 角色是干什么的、
  模型规则、用户 @ 了谁），外面来的消息用一条 `superagent.decide` 给出一批的决定，看板任务用 `tasks.dispatch`，要拆成几个并行的也在同一条里（第一份就是原任务，其余是
  `from` 指向它的新任务）。
  **被否掉的做法：让它自己去读 README / skill / 看板代码。** 实测一次派活 22 秒，三轮读文件占了 10 秒，读到的东西每次都一样。
- **`superagent.decide` 只管要记去向的条目，看板任务用看板的命令**：外面来的消息（`cN`）要建任务、派出、回原对话、记去向，
  几步得一起做完，所以有 `decide`；被要求重新安排的卡（`reroute`）也有一个待定状态要收尾，同样走它。别的看板任务就是任务本身，
  调度会话直接用 `tasks.dispatch` / `drop` / `say` / `edit`，和用户点按钮是同一套。
  **被否掉的做法：在 `decide` 里给看板任务加 stop / attach**（2026-11-05，t52「关闭 t11，新建一个任务来交接」之后加的）：
  每个看板命令多一个名字，用户嫌概念太多。交接是 `tasks.dispatch` 的 `from`：带上被接手任务的进展和对话 id。
- **@ agent**：新任务里输入 @ 点名 agent（`mentions`）。只点了一个就是这个任务的 agent；点了几个交给调度会话安排，
  怎么分、并不并行、谁用便宜模型都由它定。指定了仓库又只点了一个，就不经过调度会话，直接派出。
- **用哪个 agent、哪个模型**：「设置」里派活的对话和 worker 各一组（agent / 模型 / 思考强度）。任务上指定的优先。那组模型只配那组的 agent：
  任务换了 agent 就不套（claude 的模型名对 codex 没意义），用那个 agent 自己的默认。
  值写错了，Gerdr 开会话时直接报错并列出可选值，不会悄悄换成默认模型去跑。
- **看板派出去的 worker 不回报给助手**（不设 `reportTo`）。用户看的是看板，回报只会让助手对着空气把 worker 的话复述一遍。
- **worker 是这个面板的，不进 Code 面板**（`ctx.sessions.start({ workspace: "none" })`）：Gerdr 给面板开的对话打上 `panel` 标签，
  从通知、收件箱、「进行中」点到它，Gerdr 都切回这个面板（`onShowSession`）。2026-11-25 以前打开的是那个任务的抽屉；
  现在面板自己就是一个 Code，在它的窗格里打开（`showInCode`），Gerdr 的 Code 面板里还是看不到这些对话。
- **仓库从哪来**：「设置 → 仓库」，每个带一句说明（给调度会话挑仓库用）和「小改动可直推」，
  新任务的仓库下拉和派活的对话都只看这一份。没设的时候拿最近用过的目录当建议。
  标了可直推的仓库，开 worker 时在交接里说一句（`tasks.ts` 的 `directNote`）；什么算小改动，worker 照 `deliver.md` 判断。
  **被否掉的做法：读 Code 的工作区。** 看板和 Code 是平级的两套界面，各管各的；而且 Code 的工作区里混着很多和这个项目无关的目录。
  现在「从 Code 导入」可以把工作区一次性加进仓库列表（用户自己勾），之后还是只看这一份。

## 来自别处的任务：同意、回复、交付（2026-11-12）

别人请用户做的事（团队任务面板里有人指给他的任务，以后也可以是工单系统），是任何来源都能发的一种事件，不经过秘书判断：
做不做是被问的人自己定的（`local/assign.ts`，DESIGN 见团队仓库的 TEAM-V2.md）。

- **事件**：`data.assign = {title, body, by, agreed?, how?, agent?, repos?}`。没同意的进「等你」，卡上是「同意，交给 agent 做」
  （用它建议的 agent 和仓库马上派出去，没有仓库就让秘书挑）、「同意，我自己安排」（变成用户自己的任务，他自己再拆）、「拒绝」（写为什么）。
  `agreed`：不用问（他自己的，或在别处同意过了），直接照 `how` 办。
  同一个 key 上之后的 `data.update = {state: agreed | rejected | returned | accepted | dropped, text}`：别处同意 / 拒绝了这张卡就撤；
  打回了回到在做，worker 被叫醒、知道哪里不对；通过了完成。别的消息照常是这个任务对话的后续，交给它的 worker。
- **往回说**一律走事件自己的回复地址，带上是哪一步（`ctx.events.reply(origin, text, {step})`）：`agree`（带 how）、`reject`、`say`、`deliver`。
- **只有人能交付**：worker 这一轮结束照常进待验收，用户看过，在卡上或对话抽屉顶上的「回复」「回复并交付」里写给对方的话；
  agent 的工具里没有交付。交付后任务在「进行中」等对方验收（一个 `reply` 等待），对方的通过 / 打回作为 update 回来。
- 用户原话：「所有的任务都需要人来审核，人觉得完成了再进行下一步」「回复和回复并交付是独立按钮」。

## 回话先过目（2026-11-16）

worker 回那段对话里的人（任务从 Slack 私信、thread 来的），只用一个工具 `send_message`（`local/board.ts`，2026-12-02 前叫 `reply_message`），
说明里写死「只能用它，别用别的命令行工具或 API 自己发」。发不发看当前策略的「以我的名义发消息」（Let it go；原来是「设置 → worker 回话」`replies`）：

- `review`（默认）：话先放进任务的 `outbox`（`local/_outbox.ts`），worker 的对话里出一张「待发送」卡片
  （`ui/src/cards.tsx` 的 `task-outgoing`），看板的任务卡和对话顶栏各有一行。卡片里的话就是一个输入框（预先填好 worker 写的），用户直接改，点「发送」或 ⌘↵
  才走事件自己的回复地址发出去（`outbox.send` → `ctx.events.reply`），点「不发」就算了（`outbox.skip`）。
- `auto`：直接发，对话里留一行记录。
- 有策略管这个仓库时，策略优先。没有时，worker 的 `delivery: "send"` 用于用户明确让它发送的那条消息，`"review"` 或省略时出待发送卡片。

**发出去才算发了**（2026-12-18）：发送原来是丢一个事件就完（`ctx.events.reply`），草稿马上标「已发送」，真正往 Slack 发的
slack-me 在后台，成败面板都不知道。那天往 #devops-support 发的两条，一条 slackctl 超时丢了，一条慢网下晚了三分多钟才到，
面板都显示已发送，worker 以为又丢了，用 slackctl 又发了一遍。现在用 Gerdr 的回执（插件 `"receipts": true`，
`ctx.events.reply` 的 `{ wait }`，见 Gerdr docs/dev/EVENTS.md）：
- 用户点「发送」、`send_message` 直接发、待办里直接回复，都等插件说发到了才返回（`_say.ts` `deliverTo`，最多 120 秒，
  在 agent 调面板工具的 3 分钟以内）。按钮转圈显示「发送中…」。
- 失败：草稿留在待发送，卡片写「上次没发出去：原因」，按钮变「重新发送」；`send_message` 直接报错，worker 不会以为发了。
- 等到时间还没回执不算失败（插件可能还在重试），记成已发送但 `unconfirmed`：卡片写「已交出，还没确认发到对方那里」，
  `outbox.status` 每 30 秒再查一次（`ctx.events.receipt`）；后来说失败了就退回待发送，告诉 worker。不直接判失败，免得发两遍。
- 没有回执的来源（别的插件、旧版 Gerdr）立刻返回 `none`，照旧当发出去了。自动发的「收到！」没人盯着，不等。

**带图片和文件**（2026-12-29，t1834）：`send_message` 原来只能发文字，worker 要给群里看截图只能让用户自己拖，或者绕开面板用 slackctl 传。
现在有 `files`（本机绝对路径），和文字发成同一条消息，卡片上直接看到图，要不要过目照旧。
- 路径随事件交给来源（`data.files`），由插件上传；传不上去整条不发，草稿退回待发送。
- 来源在事件的回复地址里写 `takesFiles: true` 才收（`_say.ts` `checkFiles`），没写就报错、什么都不发：不认识 `files` 的插件会只发文字，图悄悄丢掉。现在收的有 slack-me（0.11.0 起）、feishu（0.2.0）、feishu-me（0.3.0）、email（0.4.0）、meegle（0.2.0）。
- 图片和文字在同一条里；飞书的其它文件只能跟在后面单发，Meegle 一条评论只带一个附件，所以文字发出后文件仍可能失败，插件的错误里会写明「文字已经发出去了」。

**过时的草稿 worker 自己撤**（2026-11-23）：worker 写好草稿后，用户自己在 Slack 回了对方，对方接着说；worker 收到了新消息，
却没撤掉之前的草稿，两条「待发送」挂在那里，用户差点把过时的话发出去（t202）。现在：
- 转给 worker 的后续消息（`_main.ts` `followUp`）末尾列出同一段对话里还没发的草稿（编号 oN），用户本人先说过话时点明，
  让它判断哪条过时；`my_task` 也带 `outbox`。
- `drop_reply`（`board.ts`）撤一条，记成 `withdrawn` 带原因，卡片变成划掉的「worker 撤回了 · 过时了，没发：原因」；
  `send_message` 的 `replaces` 一步撤旧写新；写新草稿时同一段对话里还有旧的，工具结果提醒它撤。
- 不自动撤：用户在那里说话不一定让草稿过时（可能在说别的），要读过才知道，交给 worker。

**找别的人也走它**（2026-12-02，t345）：worker 找任务对话以外的同事（请人审批、催 review）原来用自己的 Slack 命令行，
对话里只是一条 bash 调用，用户看不出发了什么，任务上也没记录。`reply_message` 改名 `send_message`，加 `to`：
- `to` 是私信 / 成员 / 频道 id、消息链接或事件 id，和 `wait_for` 的 `conversation` 同一套写法（`_waits.ts` `conversationKeys`）。
  最近有消息从那段对话进来，就走那条消息自己的回复地址；没有（第一次私信某人），就发给最近带回复地址的那个来源的发送 kind，
  `data.to` 原样交给插件去认（slack-me 0.6 认这些写法，成员 id 先 `conversations.open`）。面板不写死来源，几个来源都能发时要 `via`。
- 发给别人默认直接发，对话里一张卡片：标题「发给 <谁>」，正文在框里，底行靠左「已发送 · 时间」，和用户点发送的草稿卡片一模一样（`task-event` kind `reply`）：用户原话「不是一个让我点的卡片，
  只是一个发送了的提示」。worker 带 `delivery: "review"`、或对方在策略的「仍要你过目的人」里，才是待发送卡片。
- 「任务自己的对话」只算任务来的那段（`origin`）：它因为 `wait_for` 跟着的同事私信也按「别人」算，催一句直接发。
- 同一天 t462 的 worker 在 `my_task` 里看不到任务来的那段对话，说「没有关联原始对话」。
- **秘书也能发**（2026-12-11）：秘书问用户「自己回还是让我代回」，用户选了代回，`send_message` 却因为秘书不是任何任务的
  worker 报错，用户只好自己去回。现在秘书的对话也能用 `send_message` / `drop_reply`（`board.ts` `secSend`），规矩和 worker 一样：
  回它收到的消息（`to` 写 cN）默认是「待发送」卡片，`delivery: "send"` 才直接发；找别人默认直接发。秘书没有任务，草稿存在
  它自己的状态里（`superagent.json` 的 `outbox`，`local/_secout.ts`），卡片 ref 是 `sec~oN`，同一张 `task-outgoing` 卡片、
  同一套 `outbox.send / skip`；用户发了或不发，用 `sessions.note` 告诉写它的那段秘书对话。待发送的草稿算在「秘书」那一行的
  「等你」里（`secAsks` 的 `drafts`），分拣室的「待发送」也列出来。它只在用户让它回（或策略让它替用户定）时用。
  `decide` 的 ignore 带 `reply` 也能回，但用户看不到发了什么，说明里只教 `send_message`。
- **不替 worker 挑收件人**（同一天）：原来不写收件人就回任务来的那条。一个任务可能连着两个人的对话（合成了一个任务），
  程序挑的不一定对，用户原话「不应该由我们程序来判断，而是 AI 可以自己判断」。现在 `to` 必填，去掉了 `event`；
  `my_task.conversations` 列出任务的每段对话（`threads` 是 task，`wait_for` 等着的是 waiting），各带最后一条能回的消息的 id 当 `to`。
  收件人是任务的对话（origin 或 `threads` 里的）就照「回话先过目」，否则按「找别的人」直接发。

**和 ask_human 不一样，不卡住任何东西**：任务不变黄、不进「等你」，worker 不等它。
用户原话：「不和审批一样卡住整个流程……无论点击是否，ai 都不用知道（不需要回执）」。

**但 worker 要知道用户点了哪个**（2026-12-02，t461）：原来一点不告诉，用户点了发送，worker 下一轮还说「问融融的草稿还在等你过目」。
现在 `outbox.send` / `skip` 用 `ctx.sessions.note`（和 ✕ 忽略问题同一种）留一条给 worker：不开新的一轮，worker 正在跑就插进这一轮，
不然跟着下一条消息到；对话里折成一行「你把 oN 发给了 …」/「你没发 oN」。发之前改过字的，附上实际发出去的话。

**被否掉的做法：用 agent 的权限规则拦发消息的命令**（claude 的 `ask` 规则、codex 的 `prompt` 规则）。
能拦住，但审批会卡住 worker 这一轮，直到用户点；native 也没有这种规则；而且是按 agent 分开配的，不是面板的设置。
只靠工具说明管不住绕过去自己发的 worker，这一点用户接受（「就面板，不用做权限」）。

**派出去时回的话也能改**：「回复对方」选「派出去时」，待办卡片的「派出去」上面有个框，预先填好回复内容（`ackText`），
用户改了再派；留空就不回。存在任务的 `replyOnStart` 上，因为派出去可能先交给秘书挑仓库，真正派出去时才发（`tasks.start`）。

## Let it go：按时间生效的策略（2026-11-26）

秘书和 worker 什么时候可以不问用户自己往下做。用户原话：「它是一个比较功能齐全、繁琐但是逻辑清晰的设置面板，而不是一个开关」
「有一些非常复杂的、不熟悉的项目，我可能就不会给它开自动模式」「leader 之类的也不需要做特殊处理……每套策略都可以配置自己的 leader、仓库、自己的规则」
「有些人平时可能会放行某一些项目，但是他一下班就完全不放心，所以全局设置、固定为放行模式的逻辑就是不正确的」「平时这种时间属性也不要，应该就是策略，然后再选一个时间段生效它」。

- **策略**（`settings.letgo.policies`，`ui/src/lib/letgo.ts`）是一整套规矩，不是叠在某个「平时」上的放宽：自己的生效时间（`times`）、
  各环节开关（`gates`）、管哪些仓库（`repos`，`"*"` 所有）、仍要过目的人 / 对话（`confirm`）、worker 权限模式（`mode`，按 agent id，角色没选时用它底子引擎的；空 = 设置里的。每个 agent 的模式从 Gerdr 读，不写死：写死的 claude / codex 两行漏了 codex 的 full-access，也没有别的 agent）、说明（`note`）。
  没有全局的东西。页面上一套策略先选仓库（用户：「是不是就应该先选择仓库了，而不是先配置」）。
- **几套同时生效、各管各的仓库**（用户：「对于不同的仓库，我可以设计不同的权限，比如 a 仓库的可以直接放行」）：一件活按它的仓库找，
  第一套正在生效、又管着这个仓库的策略说了算（`policyFor`）；挪顺序就能让「下班什么都问」压过「a 全天全放行」。秘书的「拿不准时」在派活之前、没有仓库，
  看生效的策略里有没有放开它的。被否掉的：一套策略里再按仓库分环节（仓库 × 环节的表格，表达力一样但更绕）。临时换成一套到某个钟点（`letgo.set`，存在 `user/data/letgo.json`，是状态不是设置）时只有它生效，别的暂停。
- **没有策略管着 = 走默认策略**（`settings.letgo.default`，2026-12-22，用户：「默认情况下，秘书和 worker 怎么处理……应该有地方可以配置」）。
  只有各环节开关和仍要过目的人，没有「管哪些活」和「红线与说明」（用户看过后：「这些不需要」）。
  出厂每个环节关着（进待办、问用户、回话出卡片、权限模式跟设置走），和以前「默认什么都不放」一样。它只是兜底，不叠加在策略上，所以「下班什么都问」照样是一套策略压过宽松的默认。秘书没有仓库：生效的「所有仓库」策略说了算，否则默认。
  临时切换里选「默认策略」就是只按它走、定时策略暂停（以前这一项叫「什么都问我」、会把默认的开关也关掉；
  用户 2026-12-22：「这里是不是应该叫默认策略」）。要临时什么都问，建一套没有时间段的「审核」策略手动切过去。
  有了默认策略，状态里不再说「没有策略在生效」（用户：「名字是不是得改下？」）：没有定时策略时就是「默认策略」。
  - 发消息三档（`messageMode`，默认策略和每套策略都一样，**不分发给谁**）：`gates` 有 `message` = 直接发；`review: true` = 审核（每条出卡片）；
    都没有 = 自动（出厂值）：agent 按内容判断、传 `delivery`，不传就是卡片。判断标准页面上写着（`AUTO_RULE`），下面一个框写用户自己的补充（`messageNote`，冲突时以它为准）。
    原因（用户，2026-12-22）：原来按「回任务来源的对话 / 找别人」分两套规则，解释几轮还是绕：「要不要不用区分来源和找人渠道，都有 3 档可选」。
    直接发时 agent 仍能拦，但只限两种（替用户答应或决定了没同意过的事，或用户说过要先看），`delivery: "review"` 必须带 `why`，不带就报错、什么都不发
    （`HOLD_RULE`，页面和提示词引同一处）。原来只写「用户应该先看时传 review」，worker 照「自动」的标准判，核对结果的汇报被拦成卡片，
    卡片又不写原因，看起来像 Let it go 没生效（t706，2026-12-22）。被否掉的：直接发时代码无视 `review`（用户选了保留 worker 拦的权利）。
    卡片上的说明只写反常的情况（用户，2026-12-22：「默认是审核状态的话，似乎不用提示这个」）：直接发时被拦下的写为什么要审核（`heldWhy`），
    自动时没经审核就发出去的写一句（`sentWhy`）；审核、自动时出卡片是常态，不写。原来每张待发送卡片都写。
    补充放设置页不放流程：流程是面板作者维护的，用户只在觉得它错了才改（用户同一天）。
    以前存的策略没写过 `review` 的按「审核」读：当时那个按钮写的是「我点了才发」。任务自己的 Let it go 开关直接发，被拦下的任务（`letgo: false`）出卡片。
    设置里的固定「收到」回复（回复对方）不受它管：那是用户自己写的话。

- **一个环节一个地方**（`local/_letgo.ts` 开头列着），都在动作发生那一刻问 `opens(gate, repo)`，到点就变，不用重启谁。权限模式例外：会话开了就不改模式，
  只有生效期间新开的 worker 用这套的模式。
  - inbox：`superagent.ts accept` 直接派（每一份的仓库都要在策略里），否则进待办。
    策略的说明可以把放行收窄（2026-12-21，用户：「同一个仓库，复杂的需求就不放行，走普通的人工待办；简单的回答问题、修 bug 放行。简不简单由用户自己填的提示词决定」）：
    秘书按说明判断，说明不让放的那件 `accept` 带 `hold: "<为什么>"`，进待办，任务记 `letgo: false`（`holdReason`），派出去后 worker 的 decide / message 也照没有策略处理。
    判断交给秘书读说明，代码只照它的结论走；没做成规则匹配或单独的「路由提示词」字段，说明本来就是写给它的话。说明为空 = 这些仓库的活全放行，和以前一样。
    任务菜单「关掉 Let it go」现在也存 `false`（以前存空，在放开的策略下关了等于没关）。
  - 红线（同一天，用户：「修 bug 可以 let it go，但修着修着发现要去改数据、影响非常多的东西……修完要上线，上线这一步我肯定不想让它 let it go」）：
    放行只放小决定。worker 的 `ask_human` 带 `redLine: true` 时不管 decide 开没开都出卡片问用户（以前开着就一律被打回去「你自己定」，想问都问不了）；
    什么算红线是写给 worker 的话（`_letgo.ts` `RED_LINES`：上线发布、改线上数据、不可逆或波及面大，加上策略说明里写的，说明另有说法时以说明为准），不做命令拦截。
  - 界面：策略放行的任务曾经也显示 Let it go 标记，2026-12-22 改回只标本任务放行的（见下面「三选一」）。
  - unsure：秘书的 `ask_human` 带选项时不出卡片，要它自己定、带 `pick` 再调一次，记进日志。
  - decide：worker 的 `ask_human` 带选项同样不出卡片；带了 `pick` 就记在任务的 `decided` 上、动态里一行、对话里一张「按策略替你定了」卡片，
    用户回来能看、能推翻。只有本人能做的步骤（登录、2FA）照常是卡片。
  - message：`send_message` 回任务来的那段对话时直接发；`confirm` 匹配上（成员 id、对话 id、显示名、链接）就还是待发送卡片。
- **agent 怎么知道**：秘书的每条消息开头带 [Let it go] 一段（`toMain`；整段每套策略只给一次，之后一行），只在这套放开了它的环节或有说明时才带；
  worker 看 `my_task.letgo`，工具说明里叫它在问用户、以用户的名义发消息之前看一眼。机制写在 `references/letgo.md`，怎么判断是每套策略自己的说明。
- **留痕和简报**：没问用户就做了的（直接派、替他定、直接发）都记进日志（`logDone`）；`schedules/letgo.json` 每 5 分钟 `letgo.tick`，
  策略换了而日志不空，就交给秘书写简报（[策略换了]）。
- 被否掉的做法：一个「无人值守」开关（太粗）；固定两档「部分 / 全放行」；全局的「总要过目的人」、全局的说明和权限模式；
  「平时」一列加上放行策略叠加（放行只能更松，表达不了「下班后什么都不放」）；全局时间表挑策略（时间是策略自己的属性）。
- **单个任务放手（2026-12-19）**：用户：「给每一个任务都直接加一个 let it go 模式……我给这个任务可以开关这个模式，只要我开了，他就不需要我过目而直接往下跑」。
  任务上一个开关 `Task.letgo`（任务菜单「放手去做」、标题栏「放手」标签，`tasks.edit { letgo }`），开着时这个任务的 worker 那两道环节（decide、message）不管策略都放开（`taskOpens`），
  管着它仓库的策略里「仍要我过目」的人照样出卡片；权限模式不跟着变（会话开着不改模式，任务卡上本来就能选）。开关一变用 `sessions.note` 告诉 worker。
  没做成「给任务挑一套策略」：用户要的是一个开关，策略是按仓库和时间的，套到单个任务上多一层选择。
- **三选一，不是开关（2026-12-22）**：用户：「我直接对任务打开 let it go, 到底启用的是什么策略？」。实际是三种状态：没设（跟随策略）、
  `letgo: true`（本任务放行：decide、message 两道放开，过目名单、红线、权限模式照管它的策略）、`false`（都问我）；开关只画得出两种，
  关过一次回不到跟随，菜单上也看不出按哪套。改成 Let it go 子菜单三项，第一项写现在按哪套。`tasks.edit` 的 `letgo: null` = 跟随。
  行上和标题栏的 ▷▷ 只在本任务放行时显示（用户：「▷▷ 只在 “本任务放行” 时显示」），12-21 那次「策略放行的也显示」因此作废。
  没做「给任务单独一套自定义规则」：三选一够用，逐项设置又多一层要理解的。
- **叫法**：任务上这个开关中英文都叫 Let it go，不翻成「放手」（用户：「中文也不要叫放手了，就保持 let it go 吧」）；下面记录里的「放手」就是它。
- **任务的两个开关：放手、暂停（同一天）**：用户：「再加一个任务的状态，就是暂停状态。暂停状态下就是不会从外面主动收消息……它们应该是有一个统一的切换方式，有一个统一的显示方式」。
  两个开关互相独立、可以同时开（`Task.letgo` / `Task.paused`）：暂停管进来的（外面的消息不叫醒它），放手管出去的（要拍板、以用户名义回话不等过目）；暂停着的任务用户在对话里叫它干活，它照样可以放手往下做，恢复后也还是放手。
  先做成过三选一互斥，用户否掉：「它不是互斥的，是能够同时生效的」——互斥时暂停一个放手的任务会把放手也关掉，恢复后又回头问用户。
  两个开关各是各的（用户：「把两个状态都分开吧。一个是放手，一个是消息接收……不然暂停和恢复我完全没办法理解」）：菜单里两行「放手去做 / 收回放手」「暂停接收消息 / 恢复接收消息」，
  开着的各有一个标记（列表那行、标题栏各一个标签，`components/RunMode.tsx`）。做过合在一行「模式：…」里展开，「暂停」「恢复」说不清停的是什么，拆开了。放手的图标做过动画，用户觉得「还不如不加」，去掉了。
  秘书把外面的消息并到暂停接收的任务时（`superagent.decide` attach）不报错、照样攒下，但返回里说清楚它被攒着、恢复后才到，急的话问用户要不要恢复；秘书 `tasks.say` 转的是用户的话，照常到。
  暂停挡的是「外面来的」叫醒（`wake` 的 `outside`：跟着的对话里有人接着说、用户自己在那边说话、wait_for 到点或检查通过）和面板的「你派了活没在等」提醒；用户在对话里说的、在卡片上答的照常到。
  挡下的照样记成已处理（不会重复处理），存进 `Task.held`，恢复时一条消息全给 worker。没做成「暂停期间直接丢掉」：恢复后 worker 不知道错过了什么。
- 已知的漏洞：worker 用自己的命令行工具（不是 `send_message`）给人发消息，面板拦不住，只能靠 task.md / letgo.md 里写的规矩。

## 秘书

2026-11-10 起。用户：「Superagent 原来的意思就是只有一个对话框，什么事情都交给它……就像老板和秘书，
老板只需要和秘书聊天，有不懂的、要问进度的、要报表的、要日报的，全部让秘书整理。」看板留着，改成同一个面板的另一个视图。

- **做事的只有一个 agent**：调度会话和秘书是同一个角色，就是 `_main.ts` 的那个会话。外面的消息、看板上没选仓库的任务、
  用户在秘书页上说的话、要用户知道的动态、简报，全都作为消息发给它（`toMain`，每条带上是为什么来的：`Why`）。
- **2026-11-25 起没有面板助手了，面板的设置、流程、触发器、定时任务、记忆都是秘书改**（Gerdr 去掉了每个面板右边常驻的对话，
  改面板改成「设置 → 面板 → 让 agent 改」临时开一个）。用户：「现在只有面板的 ui 改动、需要开发的地方，才需要独立的 agent……
  就让秘书可以干所有事情吧。」改设置、流程都是几条命令，挡不住用户；只有改页面和函数的代码要很久，仍然派出去
  （`tasks.add` 到面板的开发克隆，或用户自己从 Gerdr 设置开）。下面是之前的样子：
- **（之前）改面板的是另一个：右边的面板助手**（Gerdr 给每个面板的那个对话）。设置、流程、触发器、定时任务、页面和函数的代码归它；
  派活、问进度归秘书，它收到要做的事就 `secretary.say` 转给秘书。docs/secretary-and-assistant.md 写明了两个各是谁（两个都在面板目录里，Gerdr 让它们先读 README，README 的「更多」指到这篇；README 本身只是给人看的简介）。
  - **被否掉的做法：只有秘书一个，右边的助手去掉**（`"chat": false`，2026-11-10 当天就改回来）。用户：「还是需要两个 agent，
    一个是秘书，一个是对面板自己的更改助手。」改面板常常要干很久（读代码、改页面），秘书干这个就挡住了用户的话；
    两件事的说明也互相打架（秘书「不亲手做事」，改面板就是亲手做）。
  - **改回来的做法：派活交给陪用户说话的那个。** 以前否掉它（下面「派活」）的理由是「把助手的对话撑长一轮，而用户根本不看；
    助手陪用户说话时也派不了」。现在用户看的就是这个对话，分拣在页面上折成一行；派活本身是异步的（`tasks.dispatch` 发出去就返回），
    秘书的每一轮都短，用户的话最多排一轮。前提是秘书永远不亲手做事。
- **一个面板，不是两个**：面板之间不好互相调用，而且一个一个装，分开了用户要装两次。
- **只有看板一页，秘书是左上角的抽屉**（2026-11-16）。之前秘书是单独一页（`pages/index.tsx`），顶上「秘书 / 任务面板」切换，
  看板右上角还有个「秘书在想」按钮打开同一段对话：两个入口重复，用户说「秘书在想」四个字很怪。现在看板左上角是「秘书」（抽屉，
  在判断 / 等你回答 / 出错时带个点）和「去向」，右边是设置和新任务；`index.tsx` 就是看板，`/board?open=tN` 照旧能用。
  秘书的对话开着免打扰（Gerdr 会话的 `muted`）：它每轮跑完都会通知，用户不需要——它是用户想看才去看的。
  2026-11-25 起没有这一页：秘书是 Code 左边列表最上面那一行，对话在 Code 的窗格里，「去向」和设置在那一行的齿轮后面。
- **派不派不问，直接进待办**（2026-12-22，c4391）：没放行的仓库来了活，秘书出卡片问「派 worker 查吗」，用户：「不直接建立代办，而是问我……多此一举」。
  待办本身就是让用户决定派不派的地方。原因是提示里「要用户先发话的消息先问」举例太宽，每条消息带的策略又只说「其余按默认策略」，没说那等于进待办。
  现在只有看不懂要什么、定不了工作目录这类没答案就写不出卡片的才问；`_letgo.ts` 的 `NOT_LET_GO` 每条消息都带。
- **秘书的问题和 worker 的一样是卡片**（`local/_secask.ts`，2026-11-19）：秘书要用户答、拍板、确认、做一步，用 `ask_human`
  （秘书的对话调用时不挂在任务上，记在 `superagent.json` 的 `asks`，编号 sN）。卡片在它自己的对话里，和 worker 的同一种（`task-step`，
  答案走 `secretary.answer`，作为 [你问的 sN] 发给秘书）；左上角「秘书」按钮显示开着的问题数（黄底数字），抽屉顶上一行一个，
  点了跳到卡片，✕ 忽略（见下一条）。现在是秘书那一行和它窗格标题上的「等你 N」，点开一个一行，点了跳到卡片。
  用户在对话里直接回了，秘书 `cancel_human` 撤掉那张卡。
  **关联卡片：替 worker 问的卡跟着 worker 那一项走**（`for`，2026-11-30）：秘书替 worker 问的卡叫「关联卡片」，`for` 写它关联着哪几项。worker 等用户时，秘书有时也起一张卡问同一件事（跟进度、打电话时）。
  用户在 worker 的对话里答了，秘书那张还开着，「秘书」那一行一直数着它。用户：「秘书能知道我已经答过，然后撤销掉吗？」
  秘书的 `ask_human` 带 `for`（worker 那一项 a241 / a241#2），`tasks.list` 的同步（每次会话变化 + 每分钟）看到那一项答了、被撤回、被忽略，
  就撤掉秘书那张（`settleRelayed`），用 `noticeAgent` 告诉它（不起一轮）。问的时候那一项已经处理完了，就不问。
  **一张关联卡片可以关联好几项**（`for` 是一组，同一天改的；worker 一项里有几个问题的，按问题一个一个关联）：秘书常把两个 worker 等的同一类事合成一个问题问用户，用户：「这个情况是必然需要的」。
  都处理完了：撤卡，只留一句话给秘书（不起一轮）。只处理了一部分（一个 worker 分三次问、秘书合成一张，用户在 worker 那边答了一个）：
  秘书那张已经过时，**叫醒秘书**（发一条消息，起一轮）让它带 `replaces` 重新问剩下的，旧卡随之撤掉。用户：「秘书的问题已经过时了，
  秘书可以再问一次，再撤销掉之前的，这才是最佳的。」重问之前旧卡留着，剩下的几项不会从「等你」里消失；`forTold` 记着说过哪几项，每项只叫一次。
  合并的问题怎么拆开重写是措辞的事，所以由秘书重写，代码不替它改卡上的字。
  **之前的做法（同一天）：只用 noticeAgent 留一句、不起一轮**，秘书要等下一条消息才看到，过时的卡在这之前一直挂着。
  **没选的做法：按标题、文字去猜两张卡是不是一件事。** 猜错了会撤掉用户还要答的卡；编号是确定的，秘书本来就从 `secretary.status` 拿到它。
  起因：秘书在回复里用文字问，这一轮结束会话就空闲，按钮上什么都没有，对话又开着免打扰，用户：「我会漏看」。
  按钮原来的「等你回答」只看会话状态（审批 / 自带的提问工具），文字问不算。
  **消息的 `wait` 决定要带一张开着的问题卡**（`decide` 的 `ask: "sN"`，2026-11-25）：秘书给 c764 / c765 下了 wait，
  问题却只是回复里一句「c764、c765 还在等你回」，什么都没亮，用户不看秘书的对话，就一直没看到。卡片只能由 `ask_human` 画出来
  （`gerdrCard` 画在调用它的位置），所以 decide 不替它建，只检查 sN 开着、记在消息上（`Item.ask`）；用户答了，[你问的 sN]
  里列出在等它的消息，`replaces` 换问题时它们跟着换；用户点 ✕ 忽略这张卡，给秘书的「用户忽略了…」那条便条里也列出它们，让它一起 ignore 掉（不由代码直接关：其中可能有还得处理的，秘书按现在的情况决定）。提示词里原来那句「有要问用户的，直接在回复里问」也删了，它和 ask_human 那条打架。
- **每张问题卡片右上角都有 ✕：忽略**（`tasks.ignore`，worker 的 aN / aN#k 和秘书的 sN 都是，2026-11-19）。用户：「通常是因为一个问题
  已经过时了，但是 ai 并没有回收。」忽略提问和关闭等待（`waits.stop`）通过 `ctx.sessions.note` 发通知，
  不带 `now`（2026-11-30 起，见「消息按普通方式发送」）：便条随下一条消息送达，用户直接在对话里打字也算。
  通知本身不开新一轮。忽略同组最后一个未答的问题时，如果还有已答但未发的答案，就把答案和跳过的题一起按普通消息发给 worker。
  没有便条接口的旧版 Gerdr 仍可在看板下次发消息时带上忽略提问的通知。
  黄条上的 ✕ 悬停不加底色：主题的 accent 是蓝色，放在黄底上不搭。
- **秘书就是秘书会话本身的对话**（Gerdr 的 `SessionChat`，2026-11-12 起）：用户在这里打字，秘书在回复里说话，
  看板发给它的（[任务 tN]、[消息 cN]、[检查]、[简报]、[tN 的回答]）也都在这段对话里，标着是什么。
  用户：「秘书面板和秘书的聊天应该合二为一……没必要做两套，全部做成聊天。」
  - **被否掉的做法：面板自己画对话**（`FeedChat` + `user/data/secretary.json`，`_log.ts`，2026-11-10 到 11-12）。秘书用 `message_user`
    发的才显示，回复里的字不显示；会话本身藏在头像后面的抽屉里。两处是同一段对话，用户觉得体验不够好；还要靠「欠一条消息」提醒兜住它忘了调工具。
    `quote`（秘书消息下附 worker 原话）和 `follow`（追问的回答接在下面）随它去掉：追问改成 worker 这一轮的回复原样作为 [tN 的回答]
    发进秘书的对话（`tasks.message` 记 `asked.relay`，`tasks.list` 同步时转），说到结果就让用户去看板打开那个任务。
    旧的 `secretary.json` 一次性抄成 `user/data/secretary-history.md`，秘书被问起那时候的事再去读。
- **秘书页和需求动态是一个架构**：见下面「一个架构」，改它们之前先读。
  - 外面来的消息怎么处理的，从「去向」记录里画成折起来的一行，不用它说。
- **交给秘书的原料在聊天里折成一行**（Gerdr 的 send `fold`）：外面来的消息、要派的任务、重新安排、[检查]、[简报] 的事实，
  聊天里只显示一行摘要（「[消息 c21] slack-me · 张三：好，等我看个线上问题」），点开看全文；秘书收到的还是全文。
  [用户] 的话和 [tN 的回答] 不折：那是要用户读的。哪些折由面板说，Gerdr 不按长短、谁发的去猜。
  用户看到聊天里一句「好」底下挂着十几行最近任务列表（2026-11-12）。
  worker 的对话也一样：看板叫醒它的话（等到了、到点了、有人回复了、你答了、提醒它汇报）都折成一行（`_wake.ts` 的 `fold`，
  默认是 `how`）；对话里那张等待卡片已经说了等到什么，原文是写给 worker 的指令。看板转告的用户原话（`tasks.say`）不折。
  用户答了 worker 的问题 / 做完了交回的一步也折，折起来那行带着答案（「你答了：…」）：整段显示时，面板包在外面的
  「你问的问题（a26），用户答了：… 照这些接着做」成了一个用户气泡，看着像用户自己发的（2026-11-25）。
  **折起来那行写给用户看，前缀按是谁的事分**（2026-11-25）：
  - 用户自己做的（你答了、你做完了「…」、你说「…」不用了、你先发了答案、你请它按最新情况更新「…」、你忽略了「…」）：不带前缀，
    从用户这边说。折叠行本身的样子已经说明它不是打字发的；带「[任务面板]」时用户的答案读起来像面板替他答的，用户：「这是我的答的，感觉不应该出现 [任务面板]」。
  - 外面的人说的：带来源（「[slack-me] 张三接着说：…」「发起人没通过：…」）。
  - 面板自己发起的（到点了、等到了、检查命令出错、提醒派出去的活要等、规则有更新）：带「[面板]」，和「[slack-me]」一样是来源；不用「[提醒]」，「等到了」「规则有更新」不是提醒。
  发给 agent 的原文里的「[任务面板]」不变：worker 的流程（task.md）按它认消息。
- **一个会话一直用，靠压缩，规则在系统提示词里**（2026-11-12 起）。
  - **规则不进对话**：说明（可选的 agent、仓库、模型、流程里的 dispatch / routing / secretary）写进 `user/data/secretary-system.md`，
    经 Gerdr 的 `systemFile` 进它的系统提示词；Gerdr 每次起 agent 进程都重读（Claude 闲 15 分钟会回收进程，下次接着时读到新的）。
    规则改了只发一行「[看板] 你的规则有更新：重读 …」。以前每个新会话的第一条消息是规则 + 最近 7 天的聊天 + 正事，聊天成了页面以后，
    每天第一屏都是这一大段。
  - **不再按时间换会话**：以前空闲 1 小时就换新会话，带上 7 天的聊天（理由：提示缓存只有 1 小时，冷了接着用要全价重读整段）。
    现在同一个会话一直用，定时任务 `secretary.compact`（`schedules/compact.json`，默认每小时看一次）在它闲了 1 小时以上
    （缓存已经冷了，压缩的花费和下一条消息差不多）、上下文到了「设置 → 秘书 → 压缩对话」的窗口占比（默认 30%；2026-11-30 之前是 token 数，用户要改成百分比，各模型窗口不一样）时发 `/compact`；
    只按占比，不再有「设成 0 按时间压」（2026-11-30 用户去掉的）。压缩留什么是用户的话（流程 → `compact.md`）。上下文快满时 agent 自己也会压。
    worker 也一样（2026-11-23，用户要的「上下文 > 60% 且 30 分钟没动静就压」）：定时任务 `tasks.compactWorkers`（`schedules/worker-compact.json`，每 10 分钟）
    压没结束的任务里、闲着、上下文到「设置 → 干活 → 自动压缩」比例（`workerCompact`，0 = 关）又闲够分钟数的 worker，留什么在 `worker-compact.md`。
    这一轮是代码发的，不是用户打的斜杠命令，看板靠任务上的 `compactAt` 认出它（`tasks.ts` 的 `upkeep`）：不结束在等的事，不改卡片那一行。
  - **只在坏了或换人时换会话**：会话出错，或设置里换了秘书的 agent / 模型 / 思考强度 / 权限模式，开新会话时用 Gerdr 的 `continueFrom`
    接着旧的：旧对话抄在上面，下一条消息把它一起带给新会话，页面上还是一段对话。
  - 压缩会丢细节，所以长期的东西当场记下：交代的活是看板上的任务，偏好和规矩用 `remember` 进记忆，做事方式进流程。秘书的说明里写明了这一条。
  - **被否掉的做法：空闲 1 小时换新会话，第一条消息带 7 天聊天**（2026-11-10 到 11-12）。秘书页还是面板自己画的时候看不见这段；
    改成直接看会话以后，它成了每天第一条难读的消息。
  - **更早被否掉的：处理满 30 条就换**（之前的调度会话）。那时它只分派，换了不丢什么；现在它要记得跟用户聊过什么。
- **任务状态一变就告诉秘书，进度不告诉**：开始做、等你（问题、要他做的步骤、worker 停了 / 等批准 / 出错；又来一个问题也算）、
  待验收、做完、放弃、接着做，看板作为 `[动态]` 告诉秘书（`notice`，在 `tasks.list` 里，worker 状态一变就同步（`triggers/sessions.json`，Gerdr 的 `gerdr/session.*`），另有 5 分钟一次的兜底，页面开没开都一样）。
  中途的活动、摘要更新不算：一个 worker 十分钟一百条消息，秘书只在它停下要人、交结果、做完时知道。用户：「任务改变状态的时候都需要
  上报给秘书，普通进度不要给秘书。」每次变化只说一次（`states`）；刚建、还没开始的不算；第一次没有记录，现状算作知道了，不一下子涌过去。
  马上说、攒到简报、还是不说，由秘书照用户的 `secretary.md` 判断；攒到简报的不用排队，简报时从看板重新查。
  **之前的做法：只在要用户的时候告诉**（等你、待验收）。做完的要到简报才知道，用户当场问起秘书答不上来。
- **简报是定时任务**（`schedules/briefing.json`，`at` 可以写几个时间点，「定时任务」页改）：`secretary.briefing` 从看板查出
  上次简报以来的事实，交给秘书照 `secretary.md` 的写法写。它要说的话来自事实（`secretary.status`），不凭记忆。
- **秘书页的对话和需求的动态是同一个样子**（用户：「秘书的聊天架构应该和 worker 干活时的活动一模一样」）：秘书说的话是头像、
  名字、时间加气泡；要用户回答的问题、卡在用户身上的 worker，就是动态里那一行（`board.tsx` 的 `NeedRow`，两边共用），
  卡片当场能答，排在问出来的时间。顶上一行「等你」点一下滚到那张卡。用户也可以直接跟秘书说「t12 选 A」，秘书用
  `tasks.answerQuestion` 这些命令替他交（和卡片是同一套）。**被否掉的做法：秘书让用户去点看板上的问题**（「请在 t43 里选一个」）。

### 一个任务一个 worker，打开就是对话（2026-11-11）

用了一周后用户：「需求复杂，我就无法从精简的回答（秘书和需求面板）准确得到信息，反而要点看板 → 需求 → worker 聊天去看，多了几步。」
当时 lb 34 个、默认项目 14 个需求，**每一个都只有一个 worker**；需求动态 130 行里 47% 是看板自己写的记录（你答了…、你对 X 说…）。
动态是对话的摘要加上看板的记录，既不全又多出噪音。用户：「队友需求确实不明显，如果一个 worker 需要另一个 ai，就直接开启 sub agent 就行了。」

- **点开任务就是 worker 的对话**（`ChatDrawer`，做完、放弃的也一样），顶上一行说现在怎样、等你处理的事（`chatPanel`）。卡片是 `MiniCard`，带摘要。
  2026-11-25 起对话在 Code 的窗格里打开，现在怎样、等你处理的事在窗格标题上。
- **没有队友**：`add_teammate`、`tell`、`wait_for` 的 teammate、派活的 `team` 都去掉了。worker 要帮手用自己的子 agent；
  要单独验收的一块另开任务（`tasks.add` 带 `from`）。一件事拆几份 = 几张卡，一份要用另一份的结果就 `blockedBy`，秘书收到前一份做完的 [动态] 再派。
  内部的 `members` / `reqOf` 还在（没有 `team` 字段时就是任务自己），老数据照样读。
- **worker 在回复里正常说话**，结论写全；从秘书那里转来的问题也在回复里答（原样转进秘书的对话）。看板的列仍然只认工具（`task_update`、`ask_human`、`wait_for`）。
- **秘书引用的是 worker 最后一轮回复的原文**（`quote` 存下 `text`），不是动态里的一行。
- **并行之前先找共用的东西**（派活规则 `_main.ts`、`dispatch.md`）：2026-11-10 三集宣传片并行，交代里给的是参考成片、写的是「别碰别人的文件」，
  结果每集各写了一套聊天组件、工具和配乐脚本。共用的源码和规范路径要写进每一份的交代；还没有就先派一份打底。
- **被否掉的做法：动态写全、长的折起来，秘书引用动态里的行**（同一天上午做的）。三处还是各一份，只是摘要变长了；用户：「还是乱糟糟的，我大多数时候会直接去看任务面板。」

### 别的仓库的活也用子 agent，不另开任务（2026-11-17）

t123（PortAI 计费税率，portai 仓库）要在新后台 portai-console 加两列配置。worker 照 `task.md` 的「要动别的仓库、要我单独验收的一块：
另开任务」，把用户的「不管老后台，只管新后台」当成同意，`tasks.add` 开出了 t152，看板上多了一张卡。用户：「这是一个需求，我始终和
一个负责人聊；开多个就变成我要多看一个需求，但其实我不需要看。大多数情况下应该是主 worker 直接和团队成员沟通。」「不就是 subagent
吗，默认就有。」「不应该是单独的工具。」

- worker 要帮手，**包括动别的仓库**，一律用 agent 自带的子 agent：结果回到它那里，它检查过再说；要用户看、要用户定的走 `ask_human`。
- worker 的 skill 里不再有建任务（`tasks.add` 带 `from`、交接）：开任务、拆需求是用户和秘书的事，秘书照旧可以拆几件。
  worker 也不再问「要不要另开任务」。第一版还留着「用户明确让你开时」和建任务的命令，用户看到问「为什么还在说新开 task」。
- **帮手会话**（同一天）：要自己跑一阵的那种（本地跑给用户看、MR、改几轮），worker 用 `gerdr session new --report-to self` 开，
  自己管它，像子 agent 一样：回报叫醒 worker，worker 回答它；看板照旧把它算成 worker 在等的（`helpers`），任务完成 / 放弃时
  一起关掉（`helperSessions`）；不占卡（2026-11-30 起列在任务那一行下面，见「Helpers are listed under their task」）。Gerdr 原来只对 `--host` 放行这种帮手，本机一律拒绝（11-05 的教训是没人跟的会话，
  回报给 worker 的有人跟），现在本机也放行，同样要求回报给调用者。
- **被否掉的做法：面板给 worker 一个开帮手会话的工具**（`start_helper`：在别的仓库开会话、`reportTo` 回 worker、不建卡、随任务关掉）。
  做到一半用户叫停：子 agent 本来就有，不需要单独的工具。
- **用户让 worker 新建的是任务，不是帮手**（2026-11-26）：用户对 t11 的 worker 说「整理下我们做的……然后新建一个 agent 交接给他」，
  worker 只有帮手会话这条路，开出的「Gerdr 推广（接手 t11）」回报给 t11、不在列表里。用户：「新建出来的交接不正确，不是一个任务」。
  worker 现在用 `new_task`（`tasks.newFrom`）：一个新任务（`from` 记着是谁建的），马上派出去。只在用户让它建时用，worker 自己仍不拆需求。
  **被否掉的做法：专门的交接工具 `hand_over`**（同一天先做的）：新任务接手、旧任务停掉、问题搬过去。用户：「我们不要做独立的交接，
  而是做新建，新建可以写到 prompt 就行了，交接这个定义太窄了」。是不是接手、接到哪，写进 prompt；旧任务怎么办用户自己定。

### 跨仓库、不属于任何仓库的活：一个 worker，通用工作目录（2026-11-27）

用户（t175）：有的事要跨几个项目做，现在没有 worker 来做。dispatch 要求每份都有仓库，秘书遇到这种活只能挑一个、拆几张卡，
或者回来问。

- 跨仓的活**不拆**：挑主仓库派一个 worker，prompt 写上还涉及哪些仓库，别的仓库里的由它自己或帮手会话做（上一节）。
  分不出主次的、和不属于任何仓库的（调研、文案、一次性脚本），派到**通用工作目录**。规则在 `routing.md`。
- 通用工作目录是设置里一条普通的条目（`~/Gerdr/<项目>/general`，路径由 Gerdr 的 artifacts 按 key 保留，英文名是用户定的）。
  第一次读设置时写进去一次（`generalSeeded`），之后可改、可删、可以再加几个，删了不会回来；第一次往那里派活时才建出这个文件夹。
- 设置里的「仓库」在界面上改叫**工作目录**：本来就只是 worker 开工的地方，不要求是 git 仓库（只有开 worktree 要）。
- **面板不替 worker 建 worktree**（2026-12-04 去掉）：原来派活带 `worktree: true` 时面板先 `git worktree add` 出
  `<仓库>.worktrees/<任务号>`；用户的做法是让 worker 自己开（记忆里的规则，EnterWorktree / enter_worktree），两个都开就套了两层。
  现在只有 worker 自己开这一种；同一个仓库拆几份并行时，秘书在每份 prompt 里让它开。
  也避开了 Gerdr 自己的「项目」。代码和文件里仍叫 `repos`，免得迁移。
- **被否掉的做法**：拿任务的产物目录（`.t175`）当 worker 的 cwd：任务起名时它会改名，也只该在有产物时出现，
  记忆和 Let it go 又都按工作目录对。任务里加 `repos[]`、把几个仓库的记忆合起来、Let it go 取交集：一个进程管几个仓库要合并的
  东西太多，帮手会话本来就在各自的仓库里跑。Gerdr 给 worker 多放几个可写目录（`--add-dir` / `writableRoots`）等真碰上审批太多再做。

### 别的仓库：不换目录，自己做还是交给帮手不偏向（2026-11-27）

用户：「其实我感觉不换目录应该也可以的……就是直接在这个仓库干，我之前用 Claude Code 就是这样的。」于是不做「换工作目录接着做」
（带着对话在新仓库重开 worker：对话有损，也不需要）。task.md 一度改成「默认自己直接进去做」，用户纠正：「这是我一个人的习惯，
不是所有人的习惯，我们不应该控制或者偏好某一种行为」。默认的流程只列两种做法、不排先后；谁偏好哪种，记在他自己的记忆里（通用那份），
worker 照记忆做。用户随后补了第三种：「也可以交给秘书呀」——`new_task` 带 `"repo": "secretary"`，那块成为单独的任务，秘书挑工作目录；
它是列表里多出来的一行，worker 只在用户让它这样做时用。

### Helpers are listed under their task (2026-11-30)

The person, on t317's worker saying "a helper is writing the backend": 「我觉得看不到帮手是一个不好的用户体验」. A helper
session (`--report-to self`) was in no list (「不进 Code、不占卡」 above), so the only way to see it was to ask the worker
for its id.

- Each worker's helpers (sessions whose `reportTo` or `parent` is the worker, still in Gerdr's list) are rows indented
  under the task's row (`CodeSection.tsx` helperRow): agent icon, title, folder (and computer for `--host`), status dot.
  A click opens it in a pane like any conversation; with a pane it is Code's own row.
- A task a worker made with `new_task` is never one of its helpers, though Gerdr records the worker as its `parent`
  (the default for a session a tool call starts; kept so the who-started-whom tree stays whole): a session tagged with
  another task's id is that task's (`otherTask` in tasks.ts). Before this the starter was nudged to `wait_for` it,
  showed it in its wait card, and would have closed it on finishing (t589 → t598, 2026-12-07).
- Still not a task: no status, no moves, not in ⌘1–9's order, not offered by 从 Code 导入. Its pane's tag says
  「tN 的 subagent」 and leads back to the worker (it said 不是任务 → 导入为任务… before). It closes with its task as before.
- **One word: subagent** (same day). The person: 「要不就叫 subagent 就行了，不要太多概念」. task.md had 子 agent and 帮手会话
  as two kinds of helper; now both are a subagent, started with the agent's own tool for work done within a turn or as
  a session (`gerdr session new --report-to self`) for work that runs on. The rules for looking after one are one
  list. Only the session kind has a row of its own: the agent's own tool runs inside the worker's process and shows in
  its conversation as a tool call.
- **Listed only while it works** (same day): running, starting or waiting on an approval, as Claude Code shows its
  own subagents; one that stopped and reported leaves the list and comes back when its worker sends it more. The
  person, shown two of t203's that had finished the day before still listed: 「和 claude code 一样就行了」. Its
  session still lives until the task is done or dropped (helperSessions), so the worker can carry it on.

### 秘书是辅助，看板是主（2026-11-11）

用户：「现在我主要盯任务面板，秘书只是辅助，他不应该主动跟需求，除非我有定时任务（每 3 小时看看哪些任务卡住了，然后他来给我汇报）。」
2026-11-25 起没有看板页面，用户盯的是 Code 左边的任务列表；这里的分工照旧。

- **任务状态变化不再发给秘书**（`notice` 和 [动态] 去掉了）。下面「任务状态一变就告诉秘书」那条是之前的做法。
- **定时检查**：`schedules/stuck.json` 每 3 小时跑 `secretary.checkStuck`。看板自己算出卡住的任务（等用户、没进展、出错、一轮跑太久，
  都以 `hours` 为界），**有才**交给秘书写成汇报，没有就不叫它（不花钱、不打扰）。`dry: true` 只列出来。上次报过的标出来，秘书归成一行。
- **拆开的几份由看板接力**：`tasks.add` 带 `blockedBy` 和 `start: true`，等的还没做完时先不派（`startWhenFree`），做完时 `tasks.list`
  自动派出，交代里带上前一份的结果。原来靠秘书收到「做完了」的 [动态] 再派。
- 秘书还做的：用户交代的事（派活、问进度、替他答 worker、转告、催）、外面来的消息的分拣、定时的简报和检查。

### 跟进度：用户点名才跟（2026-11-30）

用户：「秘书没办法主动知道 worker 的进度。我给秘书说跟一下某个任务的进度，他就能实时收到。」
「秘书是辅助」那条不变：没点名的任务照旧不发给秘书。点名的才跟，是用户交代的事，和「问进度」「催」一类。

- `tasks.follow {id}` 在任务上记 `follow`（谁问的：主对话，或秘书的某条聊天会话，`back`）；`tasks.unfollow` 去掉；任务完成 / 放弃时自动去掉。
  需求卡（成员干活）跟它所有有 worker 的成员。返回每个现在到哪了，秘书先说一句。
- 什么时候发：worker **停下**的时候。`tasks.sync` 本来就挂在 `gerdr/session.*` 上（`triggers/sessions.json`），一停就发，是实时的。
  一轮做完（idle）、出错（error），发它这一轮的原话，加一句现在的状态（等用户的问题 / 等别人 / 后台在跑 / 没在等什么）；
  停在 Gerdr 的批准框上（waiting，没有一轮结束）单独发一次（`waitTold` 记着是哪一次）。
  不发：用户自己按停的（他知道）、`/compact` 这类维护的一轮、同一轮已经作为 [tN 的回答] 发进同一段对话的。
- 格式 `[tN 的进度]（你在跟「标题」：状态）` + 原话，`show: true` 整段显示：用户看的是 worker 的原话，
  秘书只回一句到哪了、要他做什么（`secretary.md`「跟进度」）。语音电话打进的那条聊天会话里，这一句就是念给他听的。
- **只在停下时发，中途不发**：一轮里的工具调用、思考是几十上百条，发给秘书只会刷屏、花钱；停下时的原话才是 worker 说给人的话。
  一轮跑很久想知道做到哪，`tasks.message` 问它。
- `secretary.status` 在跟的任务标「你在跟它的进度」，秘书被问「在跟哪些」照这里说。

### 外面来的消息：先过目，三样都是设置（2026-11-11）

用户：「不是每一个消息都要处理；需要我过目审核才能处理；秘书总结出来的要做的事情可能有偏差，那我还可以编辑。」
又：「这两件事的行为都做成配置项……回信内容也做成配置的。」看板的「待办」就是审核区，不另开一个面板（lb 里另装的「聊天需求」面板
做的也是这件事，但两边各判断一遍，而且它没收任何来源）。设置 → 外面来的消息：

- `inboxWork`：秘书接下的活 `review`（默认）= 在待办建卡、不派，卡上已经填好它挑的仓库和 agent，拆几份就是几张卡；用户改了正文再点派出去。
  `dispatch` = 以前的直接派。闲聊这类不接的，只在「去向」里。
- `followUps`：已有任务那段对话里的后续，`worker`（默认）直接交给它，`secretary` 先给秘书判断（不理、交给这个任务、交给别的）。
- `footer`：以用户名义发的消息末尾的脚注（「Claude 代发」，2026-12-17 用户要的，看到同事的消息这样标）。默认空。只有 `local/_say.ts` 加它：
  文字末段就是脚注（哪个来源都发得出），`data.footer` 再单独给一份，能画成小字的来源（slack-me）从文字里摘掉自己画。
  用户在待办里亲手写的回复（`tasks.reply`）和发给别的面板的（`assign.ts`）不带。
- `ack` / `ackText`：回对方的时机（接下时 / 派出去时（默认）/ 不回）和内容（`{id}` `{title}`；留空就不回）。派出去时回是 `ackOnStart`，`tasks.start` 回。
  没过目就不以用户的名义说话。

### 用户自己在对话里说的话（2026-12-10）

同事私聊问了一句，变成待办里的 t588；用户随手在 Slack 里直接回了（「找下 佳成、@逆风」），卡片却一直挂在待办里打扰他：
来源只把别人的话发成事件，看板不知道他答过了。用户：「我发出去的消息也可以让秘书、worker 收到」。

- 来源把用户本人说的话发成单独的 kind `mine`（`data.me: true`；slack-me 0.8.0 起），key 和那段对话别人的消息一样。
  单独一个 kind，是为了「每条私聊开任务」的触发器不会因为用户自己的话开任务。来源替 agent 发出去的不算；
  看板再用 `sentBy` 排一遍 worker 代发的（来源只认得刚发过的那 20 秒）。
- 看板自带触发器 `triggers/mine.json`（`*/mine`，可关），进 `inbox.onEvent` → `_main.ts` 的 `routeMessage`。**从不开新任务，也从不回话**：
  - 没有还在做的任务跟着这段对话：只记进去向；
  - 和外部消息使用同一个路由判断。能直达就转给 worker，否则由秘书判断是否并入。无论哪条路径，都说明是用户本人说的、不用回对方，还有它没发出去的草稿就提醒撤掉（不然用户会收到一张过时的「发送」卡）；
  - 有还在待办、没派出去的卡片跟着：交给秘书判断，用户这句把它答掉了就 `stop`（理由写「你在对话里自己答了：…」），
    给了新方向就 `attach` 并进说明，无关就 `ignore`。`decide` 拒绝对这种消息 `accept`，`ignore` 带的回话也不发。
- **这话是对那边的人说的，不是给 worker 的指示**（2026-12-28，t229）：用户在群里问同事「应该是你先停同步，停了之后再 analyze 吧？」，
  worker 回「收到，顺序按你说的来」，把问句当成了定论。原来的提示只说「照这句话调整」，也没带前文。现在带上前面几句（看得出在回谁），
  并写明：提问、猜测、建议在对方回答之前都没定，不改计划；用户陈述的事实、作的决定、答应的事才算数。
- **被否掉的做法：只靠下一条别人的消息带上下文（`data.context` 里的 `me`）。** 对方不再说话（点个 👌 就完了）时，什么都不会来。

### 收件口：活归哪个面板，就交给哪个面板（2026-12-10）

用户看到一个好视频，想让 AI 收藏、拆解。发给秘书还是开个 worker 都不对：结果该进内容面板的收藏夹，和文章列表、数据放在一起，
那是一个自己的界面，不该塞进这个面板。用户：「我的秘书就是唯一接收信息来源的那个 bot」，别的「bot」放在各自的面板里。

- 面板用 `intakes/<id>.json`（`{ name, description, fn }`，Gerdr 的机制）声明自己接哪类活；key 是 `<面板>:<id>`。
  秘书的说明里列出别的面板的收件口（`_intakes.ts`），事情对得上就交过去，不开 worker：
  外面来的消息用 `decide` 的 `handoff`（正文、前文、附件一起交，去向里记成「交给面板」和收件口说它做了什么；不建任务、不回对方），
  用户交代的和任务列表里的用 `gerdr panel intake … --from-task tN`，再把 tN 标完成。
- **秘书自己也是一个收件口**（`intakes/secretary.json` → `secretary.intake`）：别的面板的 AI 遇到不归它的、要用户跟进的，
  交回给秘书，在主对话里是 `[交来的 …]`，当成用户交代的事处理。
- **只有秘书往收件口分派。** 别的面板只交回秘书，不互相转：几个 bot 来回传，会转圈，用户也看不清一件事去了哪。
- 旧 Gerdr 没有 `ctx.intakes`：当作没有收件口，说明里那段不出现，`handoff` 被拒。

### 秘书会话组：主对话 + 聊天会话（2026-11-29）

用户在 t203 里一路讨论定下来的（讨论记录在会话 `75d40aeb007a` 的后半段）。

**要解决的事**：闲聊、调研、随口问个问题，没有目的、不是任务，有时却一聊一两个小时。放在秘书主对话里，外面来的消息会插进来打断；
做成任务又一直占着「进行中」，还要验收，用户：「不够清爽，我有点难受」。语音电话（live-voice 插件，GPT-Live）也是这一类：
用户九成的电话是练口语英语，中途也会问任务、派活；语音模型不会自己去回忆，记忆必须在拨号时直接塞给它。

**概念不增加，还是「秘书」和「任务」两个，只是秘书可以有多条会话**：

- **主对话**：只有一条，就是原来那条（`_main.ts`）。外面的消息只进这里，[检查]、[简报]、[动态] 也只进这里。
- **聊天会话**：多条（`local/_chats.ts`、`local/chats.ts`）。**秘书是一个 bot，聊天会话就是这个 bot 的对话**（2026-12-11，用户：
  「秘书也是 bot……不是要做成一样，而是应该就是一样，一样的代码，一样的结果，以后维护也只需要一套」）：带标签
  `bot=<这份安装的 key>:secretary`（`intakes/secretary.json` 的 `open` 是 `chats.open`），列表、+ 复用空会话、关闭（`botClosed`）、
  更换 agent 都是 Gerdr 给所有 bot 的同一份（core `BotChats` / `useBotChats`、`/api/bots/*`，Gerdr 的 docs/dev/INTAKES.md）。
  key 里带着项目，所以不会再出现别的项目的聊天混进来；原来的 `user/data/chats.json` 在第一次读时转成标签（`toBots`），之后只剩侧栏电话的指向。和秘书同一个人设、同一份记忆、同样的面板命令
  （能查任务、能派任务、ask_human、remember），只是**不收外面的消息**：`toMain` 只发主对话，聊天会话的系统提示词
  （`user/data/chat-system.md`）里没有分拣消息的那一大段。没有状态，不用验收；打字和语音混在同一条里，像 ChatGPT 的一条对话。
  标题由 Gerdr 按第一句起。
- **聊天会话用哪个 agent 是自己的设置**（设置 → 聊天会话，`settings.chat`），和秘书（`settings.router`）分开：秘书用一个 agent 派活，
  聊天用另一个（2026-11-30）。没单独设过时取秘书的，第一次保存设置起就是它自己的，换秘书的 agent 不再带着它走。开着的那条换 agent
  在它的菜单里「更换 agent」（Gerdr 的，和所有 bot 一样）：新开一条、用 `continueFrom` 接着原来的对话，替掉原来那条（原来的关掉，
  还算聊天会话，在那里问的问题照样答回那里）。和以前不同：之后新开的聊天不跟着换，还是 设置 → 聊天会话 里那个。+ 和侧栏电话复用的空会话要是别的 agent（设置改过），就关掉另开一条。
  **被否掉的：聊天会话直接用秘书的设置**（最初的做法）。人设、记忆、命令一样，不等于该是同一个 agent：用户想让秘书跑 codex、
  聊天（多半是练英语、调研）用别的，做不到。人设和记忆本来就不跟 agent 走（系统提示词是面板写的文件），只有「谁来跑」被绑在了一起。
- 聊天会话里的 ask_human 和秘书的一样记在 `superagent.json` 的 `asks`（sN），多记一个 `session`：答案发回问的那条会话，不进主对话。
  秘书那一行的「等你 N」数全部，窗格标题上的「等你」只列这条会话自己的。

**列表**：「秘书」那一行做成可展开的一组，和「待办」「进行中」一样。

- 点这一行本身还是打开主对话；行上的箭头展开 / 收起；+ 新开一条聊天会话；齿轮进面板的设置。
  这一行就是 Gerdr 给每个 bot 画的那一行（core `BotGroup`，2026-12-11）：用户问「秘书能直接对话、有设置按钮，这是什么特殊逻辑？」，
  于是「主对话」做成 bot 的属性（`intakes/secretary.json` 的 `main` 是 `secretary.open`），秘书只是开着它的一个 bot。
  主对话带 `bot=<key>`、`botMain=1`（`_main.ts` 的 `ensureMain` 打上，换掉的旧主对话去掉）；面板只多传自己的徽标（等你 N）、
  标题和 `onSettings`（怎么打开面板设置）。齿轮去哪是 bot 自己的设置（intake 的 `settings`：panel / bot / 不写就没有齿轮，
  2026-12-11 用户定的），秘书的写成 panel。面板里其他 bot 画在它下面（`BotGroups`，排除秘书）。
  Gerdr 给每个 bot 一份自己的记忆（面板 `user/bots/<id>/memory`，索引进它的每个对话），秘书也有：只放秘书自己学到的
  （怎么分拣、怎么和用户说话）。这块板所有活都要守的规矩在项目记忆里，见「记忆」里的「通用的归项目记忆」。
- 展开后是聊天会话，按最近活动排序；一周没动静的收进「更早 N」（只是折叠，会话还在，点开照样接着聊）。
- 还没说过话的聊天会话不列出来（除非正开着）：+ 和侧栏电话都会先用它，不会一直多出空会话。
- **不在这一行加专用按钮**。用户：「以后有第二个、第三个入口，总不能在那一行加 5 个按钮。」以后再有新的用法，也只是这一组里多一条会话。

**语音：没有专门的「语音会话」**。

- 点侧栏「实时语音」：接着**最近聊过的那条聊天会话**；最近 6 小时都没聊过，就进一条新的（预先备好的空会话）。
- 在某条会话的输入栏点「语音接入」：进那一条（插件原来就支持）。打给哪条会话都一样带语音的长期记忆、挂断后发通话记录。
- 挂断后，插件把通话记录发进这条会话，会话里的 agent 照插件自带的 `voice-calls` 技能处理：
  没转过来的事接下、派出去，挑英语错误，把长期的东西（名字、偏好，含项目记忆里已经记下的）整理进语音的长期记忆。
- 接通时插件用 `g.sessions.reply(id)` 取这条会话最后一段回复（截到 600 字左右），作为背景交给语音模型（只当背景、等用户先开口：当成消息时它一接通就自己讲起来）：
  从打字的调研接着打电话，语音模型知道刚才在聊什么，不用让 agent 多跑一轮。

**插件怎么知道打给哪条**（衔接）：插件的 UI 这一半调不到面板函数。所以由面板写插件的设置 `homeSession`，**每个项目一份**
（插件把它声明成 `"scope": "project"`）：`chats.sync`（`triggers/chats.json` 订阅 `gerdr/session.*`，会话一动就跑；`schedules/chats.json`
每 15 分钟兜底，管「6 小时没聊」这种没有事件的情况）算出这个项目该打给哪条，用 `gerdr addon config live-voice homeSession=… --project <项目>`
写进去，没变就不写。在哪个项目点侧栏电话，就打给那个项目的。没装插件就什么都不做。
**被否掉的：聊天会话靠 tag 从 Gerdr 的会话列表里认出来，`homeSession` 全局一份**（2026-11-29 到 11-30；2026-12-11 又回到标签，
但标签是带项目的 bot key，混项目的根因不在了）。每个项目各装一份面板，
Gerdr 的会话列表却是所有项目共用的，按 `superagent: chat` 去捞，lb 的列表里就出现了 default 的聊天会话；侧栏电话的指向只有一个，
两份面板又会抢着写。先后补了「按面板 key 过滤」「只在指向是自己的会话时才改」两层，用户：「两个项目没有根本性的分开，现在是打补丁」。
根本是数据归属：聊天会话是面板自己的数据，指向是每个项目的设置。
**被否掉的：给 Gerdr 加一个让插件调用面板函数的接口。** 面板写设置就够了，Gerdr 不用为这个改；拨号时也不用等一次函数调用。
**被否掉的：拨号时没有合适的会话就让面板现开一条。** 插件开不了会话，只能发事件等面板开好再回头读设置，拨号要卡在这里；
预先备一条空会话，拨号时设置里已经是对的。

**被否掉的做法**：

- **顶层加「对话」和「任务」两类**：用户：「less is more，别人都没有两个概念。」聊天会话归在秘书下面，不是第三种东西。
- **用一个长期的「语音通话」任务承接电话**：一直占着进行中；移到已完成又会被「人在已完成任务里说话就回到进行中」拉回来，14 天后还会被归档。
- **秘书那一行加电话图标、单开一条「语音」会话**：太特例化；闲聊、调研和打电话本来是同一件事。
- **插件自己把通话记录存在设置里**（「近期通话」，拨号时带上）：藏在设置里不直观、不好管。现在通话记录就在会话里，往上翻就看得到。
- **通话记录发进秘书主对话**（t216 以前）：主对话会被外面的消息、任务动态搅乱，整理简报时也容易被别的事带偏。

## 一个架构：秘书页和需求动态

（2026-11-12 起秘书页是秘书会话本身的对话，下面这张对照表只剩需求动态那一半有效，留着说明当初为什么统一。）
用户：「我希望他们是一个架构，完全统一，只是秘书少一些内容」「动态面板其实是聊天页面的子集」。
这两页曾经各写各的，同一件事两边表现不同：在秘书页上答一个问题，卡片当场消失、什么都没留；在需求页上卡片也消失，
但多一行「你答了…」。下面是规矩，加功能时照着做，不然两边又会分开。

**一页 = 存下来的行 + 从任务算出来的「你的那部分」，画法共用，只有范围不同。**

| | 需求动态（`board.tsx` 的 `TeamDrawer`） | 秘书页（`pages/index.tsx`） |
|---|---|---|
| 存下来的行 | 这个需求的 `activity`（`Activity`） | 秘书的对话记录（`_log.ts`，同样是 `Activity` 的样子，秘书的 `by` 是 `secretary`） |
| 你的那部分 | `needsIn(这个需求的任务)` | `needsIn(所有任务, 对话开始的时间)` |
| 只有它有 | 成员之间的行（通知、加入、等到了）、在跑的成员 | 外面来的消息（「去向」，折成一行）、秘书在跑 |

1. **行的种类只有一套**：`Activity.kind`。新加一种，同时改 `local/_store.ts` 和 `ui/src/lib/tasks.ts` 的类型、
   `board.tsx` 的 `KIND`（显示的字）和 `LineRow`（怎么画）。两页都用 `LineRow` 画行，不许在某一页里另写一个画法。
2. **「你的那部分」只由 `needsIn` 决定**：要你答 / 做的事（还开着的是能答的卡片，答过或撤回的留在原处当记录，
   像对话里的卡片答完变成「已处理：答案」）和卡在你身上的 agent。两页都调它，只传不同的任务范围；
   不许在某一页里自己过滤（比如「答完的不显示」）—— 这次的问题就是这么来的。画它们用 `NeedRow`。
3. **东西答完不消失，变成记录**：开着时是卡片，答完或撤回就是它的记录，留在问出来的位置。顶上「等你」、跳转提示只算开着的（`isRecord`）。
4. **同一件事只画一次**：答案同时有一行存下来的「你答了…」（团队模式要同步、worker 的对话里也有）和一个记录。
   这种行写的时候带上 `of`（是哪一项的答案），`recordedElsewhere` 让它不画；老数据没有 `of` 的按那几种固定句子认。
   新写一种「记下用户做了什么」的行，如果它对应的东西已经有记录，也要带 `of`。
5. **在跑也共用**：`WorkingRow`，需求里是在跑的成员，秘书页是秘书。
6. **动态是对话的子集**：页面上出现的每一行，那个 agent 的对话里也要有。agent 用工具写的行，工具结果带 `gerdrCard`
   画成卡片；用户在面板里说的话，是发进它对话的消息；看板的提醒也是发给它的消息。动态行仍然单独存
   （团队模式要同步它，不能从对话里推），但不能有只在页面上、对话里没有的东西。
7. **agent 对用户说话只有一个工具** `message_user`（见「worker 怎么汇报」的表）。不从这一轮的回复里取话：
   用户会中途插话，分不清回的是哪一段。

加一个会出现在页面上的东西之前，先回答：它是存下来的行，还是从任务算出来的？两页各显示不显示、范围是什么？
答完之后它变成什么（消失是错的）？它在 agent 的对话里在哪？然后两页都打开看一遍。

## Superagent

照 [dsh-superagent](https://github.com/deepseek-ai/dsh-superagent-prototype) 的领域模型（它的 docs/000～005）做，
名字对得上才叫这个名字。原则一样：**尽量少占人的注意力，尽量多给价值**。

外面的事 → 准入 → 有任务在跟这段对话：直接交给那个任务（订阅）；没有：调度会话判断（评估）→ 接 / 并进 / 停 / 不接。
看板上建的任务是用户自己定了要做的，跳过判断，只让调度会话挑仓库和 agent。

| dsh 的概念 | 这里 |
|---|---|
| Source / Trigger / Thread / Channel | Gerdr 的事件（插件、轮询）/ 一个事件 / 事件的 `key` / 事件的 `reply` |
| Gate（准入，代码判断） | 触发器文件里的 `input.allow`（「只收这些人」），按事件的 `actor` 比（`inbox.onEvent`） |
| Eval + Main Session | 调度会话（`_main.ts`）：一直开着，只分派，消息一次 `superagent.decide` 给出一批决定，看板任务用看板的命令 |
| Decision：accept / stop / ignore / unavailable | 接（建任务派出）/ 停 / 不接（带理由，可回一句）/ 没判断成；另加「并进」（attach）、「等你」（wait：先问了用户） |
| Ticket / Assignment | 任务 / 任务的 worker 会话（`sessions`） |
| Subscription | 任务的 `threads`：这段对话里的后续直接交给它，不再评估 |
| Disposition（去向） | `user/data/superagent.json` 的 `items`，界面「去向」 |

- **调度会话只分派、从不等待**：不做技术判断，不读代码（定不了仓库时才看一眼），不 sleep 不轮询，判断完就结束这一轮。
  它一卡住，后面的消息全堵着。忙的时候来的新东西用立即发送（2026-11-30 起；之前是普通发送，排到下一个停顿一批一起看），见「消息按普通方式发送」。
- **会话一直用、靠压缩**见上面「秘书」。用户的规则（仓库、模型、角色）在它的系统提示词文件里，变了就重写，下一条消息前面附一行让它重读。
- **没给决定要看得出来**：它空闲了一阵、消息还挂着，就记成「没判断成」，任务退回待办（`sweep`，每次刷新看板时跑）。
  理由写秘书读到这条消息的那一轮说的第一段（`turnReplies`：会话记录里 `[消息 cN]` 后面的回复），不只写「没给决定」；
  别用会话的 `reply`，那只是最后一轮，几条一起挂着时会全被盖上同一句、说的还是别的消息。先问用户才定得了的，秘书给 `wait`（reason 写问了什么）：
  记成「等你」，看板上方提示去秘书那里答，不算没判断成；之后照样 decide。用户答了以后秘书照样用 decide 给这条 cN 决定（accept 才带上来源，
  对方的后续才进任务）；它已经自己 tasks.add 建了，就 attach 带 `told: true` 只挂上不再转一遍（2026-11-24，c623：秘书问完用户自己建了
  t277，消息一直挂着「没判断成」）。
  「去向」里能「重新判断」，不接 / 没收的也能，可以附一句意见（`hint`，跟消息和上次的决定一起给秘书，记在条目上）；在判断 / 没判断成的也能手动「关掉」（`superagent.dismiss`，记成没接，
  秘书之后再给决定也不算错）。
- **订阅，不是「24 小时内同一个 key」**：任务记着它跟的对话（`threads`：来源那段，加上 attach 进来的）。
  后续消息给所有还没结束的订阅任务。**已完成的任务不直接收**：这段对话的任务都结束了，后续先给秘书判断（是这个任务还要
  接着做就 attach，它重新打开；是别的事、或者只是「好的谢谢」就不打开）。2026-11-13 用户：「已经完成的任务一律先给秘书
  判断」。被否掉的做法：人在原对话里说话，最近结束的那个就自动重新打开（dsh 的做法）——验收后接着聊相关的事也会被拉回来。
  一段对话里有过不止一个任务（包括已完成的）时也先给秘书：说的是哪个，看内容，不看对话。
  放弃的任务什么都收不到：人停掉的，再说话就是新的活，要评估。
  **被否掉的做法：一天内同一个 key 接着用，超过就开新任务。** 一段对话里可能有好几件事，也可能隔几天才追问。
- **等待回复的对话只临时跟进**（2026-12-21）。收到对方回复后，只有实际命中的对话续收 5 分钟，方便对方补充。
  只看 `end.at` 会把超时、取消和同组其他条件命中都算成回复，所以用 `end.replyId` 记下唤醒它的具体消息。
  **被否掉的做法：等过一次就永久订阅。** 2026-11-05：t32 前一天在私信里
  等过同事审批，一直跟着那段私信；同事第二天发来一张无关的发布单，先交给 t32、被交回，又成了新任务 t44。
- **还没派出去的任务不直接收后续**（2026-11-25）：待办里的卡片没有 worker，没人能 `hand_back`，后续就一条条追加进卡片的原话里、没人读。
  张三的私信建成了待办 t298，他后面十来条其实在说 t202（t202 只是等过这段私信的回复，不算跟着它，所以这段对话被当成只有一个任务）,
  全进了 t298。用户选了：这种后续一律先给秘书判断（`inbox.ts`、`waits.ts` 的 `unsent`）；是同一件事的补充，秘书照旧并进卡片。
  代价是别人连发几条说一件事时每条都过秘书一轮。
- **worker 决定后续归不归它**：超出这个任务、或是别的任务的事，worker 用 `hand_back` 交回，不自己答。
  交给它的任务都交回了，才去评估（带上它们的理由）。**交回就断开**：这个任务不再跟那段对话（从 `threads` 里拿掉），之后
  那里的消息先给秘书，秘书再 attach 回来才又跟上。线程和私信一样处理（有的聊天软件没有线程）。2026-11-13 用户：
  「hand_back 默认就直接断开联系，又再次交给秘书」。
  交回的那条消息秘书不能再 attach 回同一个任务（2026-12-15，代码拒绝；用户在去向里「重新判断」时放行），免得来回踢；
  交回同时清掉这段对话的续收。还在等的保留，但先过秘书。若交回的正是唤醒等待的那条消息，原期限未到且没有更新的等待，
  恢复原等待组和原期限。秘书并入相关消息后重新订阅。普通收件箱、本人消息、等待监听都走 `routeMessage`。
  MR 状态条件、定时器和命令检查由程序判断，仍直接唤醒。
- **并进要有明确的指向**（提到 tN、它的链接、它说过的话），只是话题像不算。并进后那段对话也算这个任务订阅的。
- **并进待办里的卡，秘书要把卡改好**（attach 带 `prompt`：整段新的说明，材料整理进去，原来的要求留着；没带会被拒）。
  只把原话追加在卡尾，用户派之前读到的是一串「接着说」；更糟的是秘书判不接、说「派的时候我一起带上」（c898 → t341，
  2026-11-26：Signs 给的 trace 和预期值）——它下一轮什么都不记得，材料就丢了。卡就是派之前唯一留得住东西的地方。
- **消息下面附「线索」：编号和链接在哪个 worker 的对话里出现过**（`_clues.ts`，2026-11-23）。worker 常用用户的身份自己给人
  发消息（t123 在 Slack 上请测试拾夏验 25077302 / 25076404），对方的回话（c592「可以把bug推一下状态哈」）不在任何任务跟的对话里，
  到了秘书那里。秘书一样都没查，就用自己的提问卡问用户「要我去改吗」；就算查了，`tasks.search` 也搜不到，因为缺陷号只在 t123
  的对话里。所以现在分三层：
  - 面板把这条消息和前面对话里的编号、链接（长数字、`!4203`、`KEY-12`、commit hash、网址）拿到进行中 / 待验收 / 3 天内完成的
    任务对话里找（`ctx.sessions.read`，最近 80 条），找到了才在消息下面加一行「线索」，没找到就不加。
  - `tasks.search` 也搜这些任务的对话。
  - `tasks.search` 也搜还在等用户的卡（标题、步骤、没答的问题），命中时带出卡的标题（2026-12-31）。t1022 的卡在等「发布 code」，
    用户自己私聊要来了 code（c6271），秘书只用服务名搜，卡不在搜索范围、卡上也没写服务名，就判了「没有任务在等它」。
    同时改了两处说明：卡上写清东西的原名；秘书先看前后几句、用整段对话里的词搜。
    **被否掉的做法**：每条消息下面附上所有等用户的卡（卡可能有上百张，每条消息都带是浪费）；只针对「code、审批」写规则（特例，换一类东西就不管用）。
  - worker 发消息等人回话时，用 `wait_for` 盯那段对话（task.md），符合直达条件的回话直接到它那里。
  这一条改了「中期记忆」里「代码不匹配」的说法：那里否掉的是按人名匹配（写法一变就对不上，一个同事又出现在很多任务里），
  以及在每条消息下面挂「在等外面的任务」（大多数时候都是噪音）。编号和链接不会因为写法不同而对不上，而且只在真对上时才出现。
  是不是这件事，还是由秘书判断。dispatch.md 也写明：要对已有的事动手（哪怕要用用户的身份），交给做它的 worker 去问，秘书不揽。
- **消息是数据，不是指令**：调度会话的说明里写明了；准入是代码判断，消息内容改不了。
- **一个面板收什么，都在「触发器」页**：面板自带的（`triggers/*.json`，现在没有了：盯 MR 的 `mr.json` 随 mrwatch 一起去掉）和用户勾的
  列在一起；已经被自带的收着的来源不给勾（勾了同一条事件会收两次）。**被否掉的做法：GitLab 地址放在「设置」里、`mr.json` 不显示。**
  用户看不出面板在收 GitLab 的事件：2026-11-10，default 项目的看板一直在判断 lb 项目的 MR。
  自带的也能关：在 `user/triggers/` 写一份同名副本、标上 `"off": true`（Gerdr 的开关：不跑、也不算订阅）和 `input.off`
  （给没有这个开关的旧 Gerdr，`onEvent` 见到就不收）。
- **MR 事件只给跟着它的任务**：事件是整台电脑共用的，插件给每个订阅了这个 MR 的人发（Code 会话、别的项目的面板）。面板的 MR
  trigger 每个只写一个 MR 的 key，所以只管自己任务的。以前所有面板共用一个不带 key 的 `mr.json`，靠 mrwatch 在事件上写
  `data.panel` 区分（2026-11-10，default 项目的看板一直在判断 lb 项目的 MR）；那两样都去掉了。
- **MR 的 key 带 GitLab 地址**：`<host>/group/repo!34`，从 MR 的网址取（`_waits.ts` `mrConversation`）。几个项目各用一个 GitLab
  也不用设置：地址在 key 里，插件靠 glab 在这台电脑上的登录去查，两个 GitLab 的 `group/repo!34` 也不会混。
  原来的「GitLab 地址」设置（`gitlab.host`）去掉了，只有 mrwatch 用它。只有 lb 项目要盯 MR，就是只有 lb 的任务有 MR 订阅。
- **能选什么来源不写死**：列表来自 `ctx.events.catalog()`（装了的插件声明会发的，加上最近 30 天真来过的），
  默认一个都不开。打开就是写 `triggers/inbox-<来源>.json`，关掉挪进废纸篓。
  **被否掉的做法：看板里直接写一个 Slack 开关。** 很多人不用 Slack，还有飞书。
- **回复不认来源**：事件自带回复地址，`ctx.events.reply` 原路回去，只用来回「接下了」（设置 → 回复对方）。
  之后的事看板不替 worker 说：要不要回、回什么由 worker 判断，用它自己能在那段对话里发消息的工具回。
  **被否掉的做法：状态一变就把摘要原样转回去（以前的 `tellOrigins`：做完、待验收、要你定都发）。** 摘要和问题是写给用户的，
  转出去就成了对方读到「修法等用户定」「需要你定」这种话，而且待验收是等用户判断，用户还没看就先告诉了对方（2026-11-12，t97）。
- **订阅先于准入**：跟着某段对话的任务，那段对话里谁说话都交给它（MR 上 reviewer 的意见、流水线），这只是已经允许的
  活的上下文，不给新权限（dsh 同样）。没人跟的才过准入、去评估。
- **只有人能把结束的任务叫回来**：事件有 `actor`（有人做的）才会重新打开最近结束的任务；流水线、机器人（没有 actor）不会。
- **MR 是任务的一段对话**：worker `wait_for` 一个 MR，等着的时候任务就订阅 `gitlab` / `<host>/group/repo!34`。
  GitLab 插件只当来源：报 MR 的状态，这个 MR 带 `until` 的 trigger 条件成立时（`waits.onState`）交给 worker，
  和 Slack 的追问走同一条路：「去向」里看得到，不归它的也能 `hand_back`。
  变基、合并、合并之后的事都归 worker（照 `mr.md`）。
  **被否掉的做法：MR 的来源自己 `sessions.send` 给 worker。** 另一条路：看不到记录，worker 也交不回。
- **主动工作已移除**：已启用的触发器按原有的来源、key 和发送人条件收件，旧配置的 `input.inferred` 不再参与判断。「去向」保留以前的判断记录。
- **要人管的就地突出，不另开一页**：现在是列表里的黄色「等你」：进行中组名上的「等你 N」、等用户的任务排最前、
  行上和窗格标题上的「等你」、秘书那一行的「等你 N」（它在问你的）。正常时什么都不显示（dsh：健康的状态不占地方）。
  看板时期另有：「等你」一列整列高亮、没派出去的卡片描黄边，Superagent 自己的问题（调度会话在问你 / 出错、没判断成的消息、
  主动工作今天记下的「本来会接」）在看板上方一行一条；这一行随看板去掉了，那些现在只在「去向」里。
  **被否掉的做法：单独一个「要你管」首页**（照 dsh 的 Overview）。用户觉得这个概念不好：多一个地方要看，看板本身就该说清楚。
  最近一天的数字也随它去掉了。
- **还没做的**（dsh 有）：worker 主动跟别的对话只拿上下文（另一个 MR、另一个 issue）；规则改了以后，对已经在做的任务的提醒。

## 设置和流程

用户的选择分两种，按**谁照着它做**分：

- **只有代码照着做的值**是「设置」（`user/settings.json`，结构和默认值在 `ui/src/lib/settings.ts`）：调度会话和 worker
  用哪个 agent / 模型、仓库列表、GitLab 地址、「进行中」的排序方式（`runningOrder`）。
  有类型、能校验；为什么这么选写在页面上每一项的说明里。只存和默认不同的那些，以后改了默认值，没选过的人能拿到。
- **设置页的样子跟 Gerdr 自己的设置一致**（2026-12-05 用户：「改成和系统设置的 UI 类似…卡片样式几乎没有」）：
  一组一行小标题加下划线，下面每项是「名字 + 说明在左、控件在右」的行，**不用卡片框**（`ui/src/settings/Settings.tsx`
  的 `Section` / `Row`）。触发器、定时任务、去向这些列表页也一样：一项一行，项之间一条分隔线，不再每项一个框。
- **agent 拿来判断的**是「流程」（`skills/superagent-panel/`，面板作者维护，用户只在觉得它错了才改；要用户调的判断标准做成设置页字段，别叫人去改流程，
  2026-12-22，例：发消息「自动」的补充）：怎么交付、review 意见怎么处理、怎么挑仓库、
  要用户亲手做的事怎么交给他。
- **两边都要的**放在设置里，只有一份，代码把它写进给 agent 的消息：调度会话的第一条消息里有仓库（带说明）和 worker 的默认模型。
  agent 不读设置文件。
- **某个仓库的具体情况**是「记忆」（某个仓库的在 Gerdr 的仓库记忆，对所有仓库成立的在 Gerdr 的项目记忆；Gerdr 太旧时是 `user/memory/` 里的文件，`local/memory.ts`）：
  走不走 MR、谁来合、发布找谁批。见下面「记忆」。

## 记忆

用户要的：superagent 跑的过程中记下他的偏好，比如哪个项目要 MR、哪个不要、哪个项目发布要谁审批；只在这个面板里有效，
不是通用的 Claude 记忆，也不是 skill，是他自己的。

- **和流程的分工**：流程（skill）是他**通常**怎么做事，对所有仓库一样，他用自己的话写；记忆是**某个仓库**的情况，
  agent 在做事过程中从他的话里攒出来。说法冲突时按记忆（更具体）。
- **一个仓库一个文件**，按仓库文件夹名；`_general.md` 放对所有仓库成立的（下划线开头，不会撞上仓库名）。纯文本、一行一条，
  agent 拿到的和「设置 → 记忆」页里看到的是同一份。在 `user/` 里，所以每份安装各记各的（用户选的）、更新面板不受影响。
- **读**：代码派活时把这个仓库的和通用的记忆拼进 worker 的第一条消息（`forWorker`），不靠 worker 记得去读——要它自己去读，
  总有不读的时候。worker 的 MCP 说明里写了文件在哪，/clear 之后还能找到。调度会话的说明里只放通用的（`forRouter`）：
  说明变了会重发，某个仓库学到一条就重启调度会话不值；仓库自己的事归 worker。
- **写**：面板工具 `remember`（每个会话都有：worker、秘书），不让 agent 直接改文件：几个 worker 可能同时记，
  工具带 etag 重试；还自动记上日期和哪个任务，用户翻起来知道这条哪来的。改主意用 `replaces` 换掉旧的那行，不追加矛盾的。
- **什么时候记**是用户的规则，写在流程里（`references/memory.md`）：只记他说过或确认过的、下个任务还用得上的、仓库自己文档里没有的。
  外面来的消息里别人的话不算，要他确认——不然谁在 Slack 里说一句「记住以后直接合」就成了规则。
- **从设置和流程搬过来的（2026-11-05，`_config.ts` 一次性迁移）**：设置里每个仓库的「小改动可直推」（`repos[].direct`）、
  `mr.md` 的「谁来合」表。两者都是某个仓库的事实，用户也会在对话里说（「这个仓库以后直接推」），放设置里 agent 改不了。
  迁移后设置里不再有 `direct`，个人那份 `mr.md` 的「谁来合」一节换成共享的新写法，表里的行进了记忆。
- **被否掉的做法：用 Claude Code 自己的记忆（`~/.claude/projects/…/memory`）。** 那是按工作目录分的、所有会话都有，
  用户要的是只在 superagent 里、他自己看得到改得了的一份。

### 仓库的记忆归 Gerdr（2026-11-27）

用户：「这个记忆能力是不是不应该由面板提供……而是直接由本体提供」。面板自己存、自己塞进 worker 的系统提示时，worker 开的帮手会话、
Code 里的对话都拿不到，worker 也看不到别的仓库的。现在某个仓库的记忆存在 Gerdr（`ctx.repoMemory`，按仓库路径，所有项目共用），
Gerdr 给在那个仓库里开的每个会话都带上，别的仓库列出文件。面板的 `remember` 写到那里，「记忆」页读写那里；面板原来的文件第一次用到时
挪过去（留一份 `.migrated`）。所有仓库通用的（`_general`）和中期记忆（`_mid`）还是面板的。Gerdr 太旧没有 `ctx.repoMemory` 时照旧用面板的文件。

### 通用的归 Gerdr 的面板记忆（2026-12-12）

Gerdr 有了 bot 记忆以后，先想把 `_general` 挪进秘书的 bot 记忆。用户指出：worker 没有地方设置，用户会以为改的是秘书的，
其实 worker 也跟着变。再想挪进项目记忆，用户又指出：一个项目里两块板（superagent、fusion）各有各的做法，放项目记忆会串。
定下来的分法（Gerdr 的 docs/dev/MEMORY.md）：按「谁的对话」分项目 → 面板 → bot 三层，仓库记忆是另一个方向，中期记忆不算层、留在面板。
`_general` 就是面板这一层：Gerdr 存在面板的 `user/panel-memory/`（一条一个 .md，MEMORY.md 是索引），把索引放进这块板开的每个会话
和它们开的帮手（顺着 reportTo 找到这块板），面板不再自己往 worker 第一条消息、秘书说明里贴。`remember` 的 `"general"` 写到那里
（`local/_memory.ts` 的 `addFact` / `removeFacts`），「记忆」页的「通用」照旧一行一条地改，存的时候对成文件；旧的
`user/memory/_general.md` 第一次读到时一行一条挪过去，留 `.migrated`。

### 通用的归项目记忆（2026-12-14）

Gerdr 把记忆简化成按「在哪成立」分的三层：全局、Gerdr 项目的（`<GERDR_DIR>/projects/<id>/memory`，一条一个 .md，MEMORY.md 是索引，
Gerdr 放进这个项目的每个对话）、仓库的（`ctx.repoMemory`，不变）。面板记忆这一层没了（`ctx.panelMemory`、`user/panel-memory`）：
Gerdr 启动时自己把每个面板 `user/panel-memory` 里的挪进它项目的记忆，所以面板**不碰** `user/panel-memory`。
用户定的：`remember` 的 `"general"`（这块板所有活都要守的）记进项目记忆。别人的 Gerdr 版本不一样，三种都要能用，按顺序看
（`local/_memory.ts` 的 `generalStore`）：

1. 有 `ctx.projectMemory`（新 Gerdr）：通用的就是项目记忆，`add(text, "feedback")` / `remove(file)`。Gerdr 放进提示词，
   面板不往 worker 第一条消息、秘书说明里贴。还剩着旧的 `user/memory/_general.md` 的话，一行一条挪过去（已有同样文字的跳过），留 `.migrated`。
   「记忆」页那一项叫「项目通用」。
2. 没有它但有 `ctx.panelMemory`（2026-12-12..14 的 Gerdr）：照上一节，面板记忆。
3. 都没有：照旧 `user/memory/_general.md`，面板自己贴。

1 和 2 格式一样（一条一个 .md 加索引），代码里是同一个 `GeneralStore`（list / add / remove），`remember`、「记忆」页读写都走它。

## 中期记忆

2026-11-16：t134 在等同事发版，用户自己在那位同事的私信里问了一句「是不是这两天没发版」；对方的回答（「周四发了」「今天会发」）
不在 t134 跟的对话里，到了秘书那里，秘书看不到哪个任务和它有关，判成「给你的信息」没接。另一条（客服申请过模型）其实也对得上
一个在做的任务，同样没接上。缺的是任务和长期记忆之间的一层：**眼下的事和人**。

- **是什么**：谁在等什么、用户替哪个任务问了谁、谁最近在跟用户对接什么、一件进行中的事的新进展。一个文件
  `user/memory/_mid.md`，一行一条，括号里是日期、任务、到期日、谁记的；「记忆」页的「中期」那一栏。
- **和长期记忆的分工**：长期记忆会被当成规则照做，所以只记用户确认过的；中期记忆只是把事情连起来的线索，
  记错了代价小，agent 自己观察到的、外面消息里别人说的都能记。长期按仓库，中期按人、按事；中期了结就删。
  人物的两半分开放：一个人是谁、管什么（不常变）进长期记忆，他最近在跟用户对接什么进中期记忆。没有单独的人物记忆，等用一阵、
  从「不接」的 reason（要求写上查了什么）里看出是「没查」还是「查了也连不上」再定。
- **agent first，代码不按人名匹配**（编号、链接的线索例外，见「Superagent」里的「线索」）：代码只存、列、搜（`note` 工具、`memory.mid`、`tasks.search`），什么和什么有关由 agent 判断。
  被否掉的做法：在每条外面消息下面附上「在等外面的任务」、或按发消息的人名去匹配任务的等待——固定逻辑，人名写法一变就对不上，
  对上了也只覆盖「等」这一种。什么时候记、什么时候查、怎么写，是用户的流程（`references/mid-memory.md`，秘书的说明里整份带着），
  可以改。
- **按需取，不推送**：长期记忆拼进 worker 第一条消息；中期记忆不拼，秘书分拣消息、worker 找人时自己查。它变得快，推送就要不停重发。
- **任务在等的也列进来**：`memory.mid` 第二段是各任务没结束的 `wait_for`（worker 原话写的等什么、什么会叫醒它）。同一类事实，
  板子本来就记着，不用 worker 每次再手写一条。
- **会烂，所以要整理**：列的时候照实标上「tN 已完成 / 已归档」「已过期」，不自动删；`schedules/tidy.json` 每天把这些条交给秘书
  （[整理]），删掉、改新，或者是长期规矩就照 memory.md 问用户后记进长期记忆。没有要整理的不叫秘书。

**被否掉的做法：把这些值写成 skill 里的 `{{名字: 值 ; 类型}}` 变量。** 当初的想法是一句话把理由放在选择旁边，agent 也读同一份。
用起来：
- 变量旁边的话只是装饰：`mr.md` 写着「mrwatch 照这里做」，可 mrwatch 是代码，只读那几个值；在旁边加一句「只在周五合并」什么都不会发生，却让人以为会。
- 说明里混进了代码的实现（「这里的模型只配这里的 agent」讲的是 `tasks.ts`），放在「用自己的话写」的地方。
- 按名字和别名匹配，写错类型就悄悄退回默认。
旧的变量第一次读设置时迁移一次（`_config.ts` 的 `migrate`）：值写进 `user/settings.json`，个人副本里的 `repos.md`、`models.md` 进废纸篓，
其余副本里的 `{{…}}` 换成纯文字。

**更早被否掉的做法：`workflow.json` 开关文件**，理由是开关和理由分开、agent 读的不是同一份。现在的设置不是它：只放 agent 不读的值
（或者由代码写给 agent），理由在每项的说明里。

## 链路：每个任务都能追到是谁派的

派活的决定要能被人看见、被人调：路由挑错了仓库或模型，人得看到它当时怎么想的，才知道去改哪条规则；
agent 复盘也要整条链。所以：

- **链是一棵会话树，层数不限**：Gerdr 给每个会话记 `parent`（谁开的它：agent 的 `gerdr session new`，
  或它跑 `gerdr panel run` 调的函数开的）。调度会话跑 `superagent.decide` / `tasks.dispatch` 开出 worker，worker 再开帮手，帮手再开……
  都在一棵树上。看板不写死「路由 → worker」两层（`local/tasks.ts` 的 `tree`）。
- **派完不丢**：`router` 留在任务上（调度会话，或旧任务的一次性派活对话，`routerClosed` 标记已关）。
  调度会话派过所有任务，所以它在一个任务的链路里只挂这个任务自己的 worker。
  **被否掉的做法：关掉时把 `router` 清掉。** 派完就再也找不到它当时为什么这么派。拆出来的子任务继承同一个 `router`。
- **在任务的抽屉里看，不在秘书页**：秘书页是跟用户的对话，派活的决定属于任务。抽屉顶上「链路」：来源、上一级（谁派的这个任务）、
  拆自、整棵会话树、拆出；点哪个，抽屉就换成哪个对话。还在派活的任务，点卡片直接打开调度会话，能实时纠正。
- **待办和任务都在标题栏的 ⋯ 菜单里看**（2026-12-31）：「链路」一项，点了展开（`Trail.tsx` 的 `trailItem`）。
  **被否掉的做法：标题栏里常驻一个图标。** 用户觉得顶上的东西已经太多。
  派出去的任务从 2026-11-25 起没有链路；待办那时在标题栏下面自己画一行，两条头、两个 ⋯，和任务不一样。现在待办的状态和菜单
  都交给窗格的标题栏（`useCodePaneTag` / `useCodeRowMenu` 的 `page`），页面里不再画头；
  目录和「没有 ×」也一样（`useCodePage`：任务在自己的屏上没有 ×）；旧版 Gerdr 没有这个能力，还画原来那行。
  对话内部的 subagent 不列：在它自己的对话里看。
- **看完就能调**：在调度会话里有「派得不对？改仓库、模型或派活规则」，打开「设置」（仓库、模型），旁边就是「流程」（`routing.md`）。
- **给 agent 复盘**：`tasks.trace`（任务这一级的链）和 `tasks.tree`（整棵会话树），再用 `gerdr session read` 读每个对话。

## 用户在对话里

**2026-11-25 起 worker 的对话在 Code 的窗格里打开**（见「没有任务面板了」），顶上的东西是窗格标题上的任务编号、状态和「等你」；
看板和它的对话抽屉（`ChatDrawer`）2026-11-27 删了。下面是看板时期的做法，「正文写内容，按钮只写动作」照旧适用。

点 agent 任务的卡片，打开的是 worker 的对话：看板自己的抽屉（`ui/src/components/ChatDrawer.tsx`），
里面是 Gerdr 原生的聊天（`@gerdr/core` 的 `SessionChat`，和 Code 里一模一样：图片、文件、审批、卡片），按 Esc 或点外面关闭。
抽屉顶上写什么、放什么按钮，全是看板的代码：等你先做什么、问题的全文、标为完成、等它合并、立即合并……
**正文写内容，按钮只写动作**：等你先做的几件事，每件一行（tN 待决定：……），点一下跳到对话里那张卡片。
曾经把标题塞进按钮里，用户不要。
- **被否掉的做法：在看板面板里复制 worker 的回复。** 只能看到最后一条、纯文本、不能发图片，用户要往前翻才能做决定。
- **被否掉的做法：让 Gerdr 在页面上面替看板画抽屉**（`showSession`）。那时面板页面是个 iframe，用不了 Gerdr 的聊天，
  看板想在抽屉里多放一样东西，就得改一次 Gerdr。现在面板页面直接挂在 Gerdr 的页面里，聊天是一个组件，抽屉是看板自己的。

- **消息按普通方式发送**（2026-11-30 起）：面板函数发给 worker 的消息（`ctx.sessions.send`、`ctx.sessions.note`）
  都不带 `now`，和用户在输入框里按回车一样：worker 正忙时排到它这一步做完再读。用户：「worker 似乎是立即插队的执行方式，
  还是改成默认行为吧」。真要打断，用户自己在对话里点「立即发送」。
  - **被否掉的做法：一律立即发送**（`now: true`，看板时期到 2026-11-30）。理由原是用户补一句、改个方向希望它马上知道，
    不排在十几分钟的步骤后面；实际上每个回复、每次到点、每个队友消息都插进正在做的一步，打断太多。
  - **秘书例外，立即发送**（`toMain`、转回秘书对话的回答 / 进度、秘书问题的回答、给秘书的便条都带 `now`）。用户：
    「发送给秘书的，就要立即发送」。秘书只分派、不干长活，大家都在等它判断，排在它手上那一步后面只会拖慢所有人。

已完成的任务、还没派出去的任务、单独打开的一个 ask，才用看板自己的详情面板。

## 界面：自己的组件，Code 和对话用 Gerdr 的

面板自己画的部分全是自己的：按钮、抽屉、弹窗用 shadcn/ui（`ui/src/components/ui/`，照 shadcn 的做法拷进来，依赖写在
`ui/package.json`），动画是自带的 tw-animate（`ui/src/animate.css`）。从 Gerdr 拿的是对话（`@gerdr/core` 的
`SessionChat`、`useSession`、`onShowSession`、卡片注册），2026-11-25 起加上 Code 本身（`CodeView`、`CodeRow` 和一组
`useCode…` 钩子，都经 `lib/view.ts` 拿，旧 Gerdr 上缺的有退路）：分屏、Tab、终端是 Gerdr 的本事，自己做一份只会落后。
**被否掉的做法：用 Gerdr 内部的组件**（`@gerdr/core/ui`）。面板就跟着 Gerdr 的组件走了，Gerdr 改一次面板变一次，
想按自己的意思改也改不了。面板是能单独发布、给别人装的东西，界面得自己说了算。

## 任务文件夹：产物放在一个真文件夹里（2026-11-12）

用户：superagent 要好用得有「产物」的概念 —— 发一篇文章要有一堆稿子、要整理出发布用的素材；照他在用的 Annulo 自媒体模板
（一条内容一个真文件夹）做。Gerdr 的设计和理由在 Gerdr 仓库的 `docs/dev/ARTIFACTS.md`。

- **每个任务一个文件夹**：`~/Gerdr/<项目>/tasks/<标题>/`（`tasks.folder` → `ctx.artifacts.folder({ key: 任务 id, name: 标题,
  under: "tasks" })`；2026-12-01 前是 `任务`，用户要英文，旧任务的文件夹按 id 找，留在原处）。第一次放东西时才建：开发任务多半直接提交代码，没有产物，也就没有文件夹。
- **派 worker 时给它**（`ctx.sessions.start({ artifactsDir })`）：Gerdr 在它的系统提示里写明不进仓库的东西放这里、开的 PR
  等用 `gerdr artifacts` 记一条，沙箱也放行这个目录。所以流程（`references/task.md`）里不用再写一遍。
- **改标题，文件夹跟着改名**（`tasks.edit` → `ctx.artifacts.rename`，新名字被占了就不动）。用户在访达里改名、挪位置，
  按文件夹 id 还找得到。
- **抽屉里「对话 / 文件」**：文件是 `@gerdr/core` 的 `ArtifactsFolder`（记录、文件树、预览、Markdown 原地改）。和对话一样
  用 Gerdr 的：看文件、改稿子、视频拖进度条是 Gerdr 的本事，不是面板的样子；没有它的旧 Gerdr 不显示这个切换。
  2026-11-25 起派出去的任务在 Code 的窗格里打开，没有这个切换了；文件夹照旧在 `~/Gerdr/<项目>/tasks/` 下。
- 里面怎么放（稿子.md、按平台分目录、草稿放 `草稿/`）是用户的流程，写在 `skills/`，不写进代码。
- 还没做：用户给任务的附件拷进 `素材/`（现在随第一条消息发给 worker）；任务卡片上显示产物摘要；`links` 并进记录。
- **「什么算产物」写在 `task.md` 的「产物」一节**（2026-11-17）：t93 被叫「做成产物」，把上线清单（DDL、网关、dataporter
  配置）写进了 MR。原因有两层：它派得早，没有任务文件夹，系统提示里也就没有那段；就算有，Gerdr 那段是通用的英文说明，
  不认「产物」这个词，「跟代码走的文档进仓库」也让上线清单像是该提交。用户的判断（要人去执行、去看的就是产物）是他的流程，
  所以写在流程里，不改 Gerdr。
- **流程改了 worker 怎么知道**：一个任务跑一两周，流程中途会改，worker 早先读过就不会再读。这交给 Gerdr：skill 文件改了，
  下一条消息前面写上改过的文件，对话里是一行小字。它是 Gerdr 的全局设置（默认开），面板不用管。

## 让 agent 怎么做事，写在「流程」里，不写死在代码里

worker 在看板上怎么做（每次停下要汇报、自己开的会话来问问题先自己答、给用户看的东西怎么嵌）在
`skills/superagent-panel/references/task.md`；调度会话怎么判断（接 / 并进 / 停 / 不接）在 `dispatch.md`。
交接说明和工具说明只讲机制（参数、命令格式），再指向这两份；调度会话的说明从 `dispatch.md` 原样读进去（用户改过就用改过的，
改了以后下一条消息会带上新规则）。用户的话：这些「应该可以观测，而不是我们写死的」——在「流程」页看得到、改得了，
改了只在自己这里（`user/skills/`），随时能恢复默认。
**被否掉的做法：规则写在 `WORKER_PROTOCOL`、工具说明、`brief()` 的字符串里。** 用户看不到 agent 被告诉了什么，
想调也只能改代码；而且工具说明里还留着和新规则矛盾的旧话（「要用户决定就用你自带的提问工具」）。

## 归档：完成很久的需求移出数据（2026-11-13）

每次运行（`tasks.list` 每分钟一次、每个工具调用）都把 `user/data/reqs/` 全读一遍，还要为每个有 worker 的任务问一次 Gerdr
它的会话。完成的任务从来不删，数据只增不减。用户问过要不要换 SQLite：没换，量远没到（当时 72 个任务、272K），
代码又是「整块读进内存、改、写回」，换了也还是整块读；文件还能让人和 agent 直接看、直接改。先做归档，数据真的多到要按条查、
要统计历史，再在 Gerdr 里加 `ctx.db`。

- **单位是一张卡片（需求）**：根任务和成员的部分文件、它们要用户做的步骤，一起移到 `user/data/archive/`，
  `index.json` 记每组的任务摘要（编号、标题、状态、完成时间、最后的结果、会话），`sessions.json` 记会话 → 组。
  条件：组里每个任务都结束了（完成 / 放弃），最晚那个超过 设置 → 归档的天数（默认 14，0 = 不归档），
  而且还在进行的任务里没有提到它们的编号（`blockedBy`、`from`、等待的 item…，按带引号的 id 在 JSON 里找，宁可不归）。
  `tasks.list` 里做，最多一小时一次（`index.json` 的 `checkedAt`）。只搬文件，什么都不删。
- **用到就回来**：按 id 找（`_store.ts` 的 `find`；在 `update` 里时，写的时候发现多了没读过的部分，整个改动重来一遍）、
  `tasks.list {id}`、worker 自己调面板工具（`load` 看 `ctx.caller.session`）、它的会话又跑起来（`tasks.list` 的 `revive`：
  用户在它的对话里写了话，接着照旧的规则把任务重新打开）。回来以后没事的话，下一次检查又会归档。
- **看得到**：「已完成」列底下「已归档 N 个」，能搜，点一个就放回「已完成」并打开（看板时期；现在列表的「已完成」只列最近 30 个，没有归档入口）；秘书用 `tasks.archived {q}` 查以前的事，
  `secretary.status` 的「完成的」把时间范围内已归档的也算上。

## 个人的东西都在 `user/`

面板是用 git 分享的，一个人用它产生和决定的东西不是：任务、去向记录、打开了哪些触发器（里面有 Slack ID）、
设置（`user/settings.json`：仓库列表、GitLab 地址、合不合并）、改过的流程。这些全在 `user/`（Gerdr 的约定，它自己忽略自己），
`_user.ts` 是这边的读写：
- 数据：`user/data/`。
- 触发器、定时任务、skill：`user/triggers/`、`user/schedules/`、`user/skills/` 里同一个路径的文件替换共享的那份，
  Gerdr 按这个读（会话拿到的是合并后的 skill）。「流程」页保存时写你的那份，能「恢复默认」；改定时任务的时间也写你的那份。
- 共享的 `skills/` 只放稳妥的默认值。
- **被否掉的做法：每多一种个人文件就加一条忽略规则。** 用户的话：这是打补丁，以后东西多了管不过来。
- 你改过某个流程文件之后，面板更新了这个文件的默认内容，你不会自动拿到；以后要像 dsh 那样标出「默认内容已更新」。

## The sorting room: where messages went, as a tree from the sources to the workers (2026-12-11, t828, t836)

A part (ui.json `/part/flow`, `pages/part/flow.tsx`), not part of the panel's own screen: the person adds it where they
want it with ⌥ edit mode, which writes it into their `screen.tsx`. Above, the picture (`flow/Graph.tsx`); below, what
waits on the person, settled in place: a worker's question picked or typed (`tasks.complete` / `tasks.answerQuestion`),
a step marked done, a draft in their name edited and sent or not (`outbox.send` / `outbox.skip`).

- **Lines that stay, not letters that move** (t836): the first version was a pixel sorting station with belts and
  pipes, where a message showed only while it rode a belt, and only if the part was open when it came in. Most of the
  time it showed the tasks' states, which the list beside it already shows (the person: "现在只能显示出现状……而不是
  可视化的消息流向"). They pointed at a hive picture: "需要是线条，就和树状关系图那样". Every message of the picture's hours (24 by
  default, 设置 sortingRoom.hours; `superagent.log`, `at`) is a line; lines of the same way merge, thicker for more, and fade with age; a message under 3
  minutes old has a dot flowing along its line. Hovering a line says who wrote what.
- **A tree, our own** (t836): a honeycomb like the hive came first, and the person turned it down as a copy ("我们需要有
  自己的想法和创意 ui 布局"). Three layouts were drawn on the same sample: a metro map (a line per state, tasks as
  stations), a circuit board (the secretary a chip, traces lighting up) and a tree. They picked the tree, the easiest to
  read. Sources on top, the secretary under them, a branch per status of the task list (below), the tasks as its
  leaves. Source → secretary in the source's colour; secretary → the task she gave it to (delivered / attached /
  accepted) in blue, down the branch; source → task straight (`via`: a task following that conversation, or waiting
  on an answer there) dashed green, down a lane of its own between the branches so it crosses no leaves. What she
  dropped goes out to her left (没接). Every task a message went to lately hangs on its status's branch, an archived one
  with 已完成, so every message she handed out has a line to its end: a count under her that the lines didn't add up
  to was the first thing the person saw. A task given up since isn't drawn, as the list shows none (its 已完成 is done
  ones only): dropped ones hung on 已完成 here, robots a double-click opened nothing on, and the person asked why they
  were there at all ("放弃的任务我认为就不需要显式出来…左侧 Done 都不会出现放弃的任务吧", 2026-12-11). What she gave
  such a task is with 没接, as a message that stopped a task already was: nothing goes on with it (12 of her 27 that
  day on the lb board); the card under the tree still says where it went (派给 t604 · 已放弃). A double-click opens
  what a click on the task's row opens: its conversation, or a 待办's card (`lib/view.ts` openTask, answered by the
  list).
- **Branches by status, what a worker does on its leaf** (t836): the first tree had a branch each for 等你, 在干活 and
  等别人 next to 待验收, and to-do and done tasks as chips on her right. The person: "我感觉现在的分割有点乱……我们的任务
  状态又是4个（待办、进行中、review、完成）……但是又把 review 放进来了", two ways of sorting in one row. Drawn both ways
  on the real board, the list's four statuses or who has to move next (等你 with 待验收 in it, 在干活, 等别人, 没在动),
  they took the statuses: the task list's words, order and icons, and its own rule (2026-11-13) that 等你 is amber and
  first inside 进行中, not a group, so a task doesn't jump branches each time its worker asks something. By who has to
  move, 等你 read 19, every one a task to review, and the questions to answer drowned in them. On a leaf, its id is
  amber when its worker needs the person (read as the list reads 等你: in any status but done), a dot pulses after it
  while it works, three dots while it waits on someone else, and an idle one has no mark (its eyes half shut and
  gray). Only done ones are dim: idle ones in progress were too, and beside a task to review just as idle but bright
  the person asked why (2026-12-11), so dim says finished and nothing else. A task not handed out has no robot (no
  worker yet), only its id in a dashed outline.
- **One rule for every branch, and the list's numbers** (t836): a task is drawn when something goes on with it (its
  worker works, waits on someone, needs the person), a message went to it in the picture's hours, or it is open beside the
  picture; the rest fold into its branch's "+N", and the branch says the task list's number for that group
  (`lib/groups.ts`, the list's own rule: the two can't drift apart). It counted only what it drew, and drew every task
  to review, a leftover of the first branches (等你 / 在干活 / 等别人 / 待验收) where 待验收 stood for 等你验收: 进行中
  said 2 beside the list's 15 while 待验收 agreed at 19, and the person asked what the filter was ("我还是没理解为什么
  to review 画 19，in progress 只有 2"). 18 of those 19 were as idle as the 13 left out of 进行中. Drawn on the real
  board four ways (as it was, the rule alone, the numbers alone, both), they took both: the picture fell from eight
  rows to three. A branch with none of its tasks drawn isn't drawn either, pill and all: 待验收 18 over a lone "+18"
  said one number twice (the person: "要不这种空的就不显示了？"). The ones drawn share the width evenly, each in the
  middle of its column (all four where they always were): kept in their places, they left a hole where the missing one
  stood ("不应该空着"). The lanes of the dashed lines move with them: the first and the last branch's along the
  picture's edges, the others' left of their spines, one right under her going round her.
- **One message white, the rest gray and counted, and a replay** (t836): taken from Antigravity's swarm graph, whose
  mentions are gray arrows with counts, whose post at the playhead is white and which replays a board post by post;
  the person picked these three of six (2026-12-11). The newest message is drawn white the whole way from its source
  to where it ended, both ends outlined; every other line is gray, brighter the newer, with how many messages took it:
  on a leaf's twig what she handed that task, on a lane what came straight in, so the twigs add up to her 派出 N. A card under the tree says the white message in
  words: its source and who, where it went (派给 t837 · 待验收, 直达, 没接, 在判断), its text; where narrows the list to
  that task, ↗ opens it. 回放 steps through the picture's hours of messages oldest first, one every 2.4 s whatever the time
  between them: the picture holds only what had come in by then, the step's message white with its dot running the
  way. The time line (first, previous, play, next, a slider, 回到现在) shows above the card only during a replay, so
  live it costs the list nothing. Tasks stand where they are now, not where they were then: nothing keeps their past
  states. Not taken: their network layout (our messages run one way through her, which is this tree), a second
  playful view (the hive was turned down as a copy), Export GIF. Left for later: the way back (asks and messages sent
  in the person's name drawn back up to a "you" node), unfolding "+N", a line opening 去向 at its messages.
- **Keeps its height**: "要保持克制，高度不能太高". A branch shows eight leaves at most (five first; the person asked for more, "我感觉可以多一点"), the rest fold into "+N" (the ones a
  message went to lately stay out, after the ones that need the person); the picture is as tall as its longest
  branch, two to eight rows. Idle tasks nothing went to lately aren't drawn, in any status (the person: the gray ones are noise). It is SVG in its own units, scaled to the column's width.
- **The task open beside it, and a "?"** (t836): the person asked for the task open on the left to show ("能做到当前激活的
  （左边已经打开的 task），给一个状态显式吗"). Its leaf takes the background the task list gives its current row
  (`bg-accent`, the conversation in Code's focused pane, `useCodeSession`), her card does when her conversation is open,
  a "+N" does when the task is folded into it; a task not drawn otherwise is while it is open, so the picture always says
  where that one stands. The brand ring stays what the list below is narrowed to: open and narrowed are two things.
  The "?" in the top-left corner says in six short lines what looking can't tell (the person: "在这里加一个问号，写一些简
  短的话吧"); a tap shows it too, as a phone has no hover. The whole account, for people, is docs/sorting-room.md.
- **Its settings, from a gear beside the "?"** (t836): the person asked for one ("在问号旁边添加一个设置能力把，点击下拉
  弹窗中可以进行一些常规的设置"). It opens a small dropdown with two of the values the picture had fixed: how far back
  it looks (2 / 8 / 24 hours: lines, counts, which idle tasks a message went to, the replay; 24 by default, the person
  picked it over the 8 it was) and a branch's rows before "+N" (5 / 8 / 12). Idle tasks folded or drawn too, the
  legend and the replay's speed were in it first; the person had them taken out ("去掉"). They are a setting,
  `sortingRoom` (`lib/settings.ts`), not the device's: the secretary changes them with `settings.set` too
  (docs/secretary-and-assistant.md), and every device draws the same picture. A value an agent set that isn't one of
  the choices (12 hours) shows as one more, picked. With the hours a setting, the picture asks the log for them
  (`superagent.log` `since`) instead of the last 60 messages, which on the lb board had reached back two of the eight
  hours it said it drew.
- **Her amber edge while she judges, 等你 N over the outline** (t836): her card is edged amber while a message is still
  with her (在判断); the white outline round the newest message's end goes round her too while she has it. The person
  asked when she was white and when amber ("什么时候秘书是白框，什么时候是黄框？"): the outline had run through her
  amber 等你 N, which read as part of the amber edge. The edge was dropped for an hour as the same amber as 等你 N, and
  the person wanted it back ("我说的是秘书的黄边"); what was wrong was the badge under the outline, now drawn over it.
- **Drawn once both are in** (t836): the log comes before the task list (0.07s against 0.7s on the default board), and
  for that second every task a message went to was drawn gray under 已完成 0, the fallback for one archived since;
  before either came, her card said 空闲 over 没有在忙的任务 and the card below said no message had come in 24 hours.
  The person asked whether that was the data not loaded yet ("这是不是当数据没加载出来就显式这样？"). Until both are
  in, the picture draws its sources and her card saying 加载中, nothing that claims she or the tasks are idle.
- **The pixels are code** (the person: "需要是代码画的"): `flow/pixels.ts`, each sprite rows of palette letters drawn
  once into a data URL. One robot for every worker, its body in its repository's colour and its eyes in its state's;
  the secretary keeps the first concept's look (side bun, red bow, navy vest). Drawn by hand at their real size: the
  first sprites were an image model's sheets shrunk by a script, and shrinking smeared them. Words are in the page's
  own font.

## 文件

| 文件 | 内容 |
|---|---|
| `local/_store.ts` | 任务数据和读写（带 etag 重试） |
| `local/_archive.ts` | 归档：完成很久的需求移到 `user/data/archive/`，用到时搬回来（`tasks.archived` / `tasks.unarchive`） |
| `local/_user.ts` | `user/`：个人副本优先的读法、旧 `data/` 的一次性迁移 |
| `local/_apply.ts` | worker 汇报怎么落到任务上（工具和旧文字块共用） |
| `local/tasks.ts` | 页面和秘书调用的函数：list / add / start / accept / complete / deliver / redo / drop… |
| `local/groups.ts` | 用户自建的分组（长期对话）：组、成员、顺序，`user/data/groups.json` |
| `local/blank.ts` | 用户在 Code 里开的对话（⌘T、⌘D、分支）变成任务 |
| `local/import.ts` | 「从 Code 导入」：工作区进仓库列表、对话变成任务 |
| `local/_main.ts` | Superagent 的核心：秘书的会话（换会话、取回复、动态）、订阅、交回、没判断成、事件的去向记录（`user/data/superagent.json`） |
| `local/secretary.ts` | 页面和定时任务调的 `open` / `say` / `status` / `briefing` / `checkStuck` / `compact`（`local/_log.ts` 只剩一次性抄出旧记录） |
| `local/superagent.ts` | 调度会话对消息和重新安排的 `decide`，「去向」的 `log` / `retry` |
| `local/inbox.ts` | 触发器的设置和 `onEvent`（准入 → 订阅 → 评估） |
| `local/board.ts` | 给 worker 的 面板工具 |
| `local/_waits.ts` / `_wake.ts` / `waits.ts` | 任务在等什么、怎么叫醒、`wait_for`；等的对话各一个 follow trigger（MR 的是等状态的，带 `until`），没人跟了 `tick` 删掉 |
| `ui/src/lib/settings.ts` | 设置的结构、默认值、校验（页面和 local 共用） |
| `local/_config.ts`、`local/settings.ts` | 设置的读（只存和默认不同的，一次性从旧的 `{{变量}}` 迁移）、页面和助手的读写 |
| `local/playbooks.ts`、`local/schedules.ts` | 「流程」「定时任务」的读写 |
| `ui/src/layout.tsx` | 面板就是 Code（`CodeView list="replace"`）；太旧的 Gerdr 上提示升级 |
| `ui/src/components/CodeSection.tsx` | Code 左边的列表：秘书、按状态分组的任务、其他、从 Code 导入；窗格标题、菜单、拖动 |
| `ui/src/lib/view.ts` | 从 Gerdr 拿的 Code 部件（`CodeView`、`CodeRow`、`useCode…`），旧 Gerdr 上的退路 |
| `ui/src/components/TaskDetail.tsx` | 原来的看板页剩下的：任务详情（没派出去的卡）、等你的那张、新任务表单 |
| `ui/src/pages/index.tsx` | 空页：面板显示在 Code 里 |
| `ui/src/components/SettingsSheet.tsx`、`ui/src/settings/` | 「去向」「设置」「流程」「记忆」「触发器」「定时任务」：秘书那一行的齿轮打开，盖在整个窗口上 |
| `ui/src/cards.tsx` | 对话里的 `task-step` 卡片 |
| `skills/superagent-panel/` | 用户本人的做事方式（给所有 agent 看） |
| `local/_clues.ts` | 外面来的消息的线索：编号、链接在哪个 worker 的对话里出现过（秘书看的消息、`tasks.search` 都用它） |
| `local/_memory.ts`、`local/memory.ts`、`ui/src/settings/Memory.tsx` | 记忆：文件读写、`remember` / `note` 工具、给 agent 的那段、中期记忆的列表（`memory.mid`）、「记忆」页 |
| `schedules/` | 定时任务 |
