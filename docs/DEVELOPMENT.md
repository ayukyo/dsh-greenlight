# 开发笔记（dsh-greenlight）

写给要改这个插件的会话/人。日常派活只需要项目资料里那段「核心约束」，细节都在这里按需查。

## 插件结构

| 文件 | 职责 |
|---|---|
| `client.js` | 浏览器半边。`window.__ModuleLoader__.load({ id, factory(require) })`，注入 `slots` / `locale` / `layout`，服务从 `ctx.get(...)` 取（`sessions` / `workspaces` / `uiWorkspace`）。样式写在文件内的模板字符串里 |
| `host/board.js` | 纯数据层：`normalize*` 迁移旧文档 + `applyOp` / `applyOps` 应用操作。**所有写操作都是一个 op**，没有旁路 |
| `host/routes.js` | HTTP 路由：`/greenlight/state`、`/greenlight/ops`、`/greenlight/archive`、`/greenlight/diagnostics` |
| `host/tools.js` | agent 侧入口：16 个 `greenlight_*` 工具 |
| `host/store.js` | 原子写 + fsync + 回读校验；损坏文件另存而不是覆盖 |
| `host/archive.js` | 冷存储（归档卡片不在 `board.json` 的主列表里） |
| `host/verify.js` | 交付物磁盘探测（存在、非空、相对路径的根目录解析） |
| `test/client-checks.cjs` | 客户端校验：用最小 React 运行时 + 假 Cordis ctx 跑真实 `client.js` |

## 数据模型（文档版本 v12）

- `project`：`acceptanceMode` + `acceptanceRules`（含 `blockOnDebt`）+ `requiredLayers` + `gates` + `anchor` + `rootDir` + `materials` + `plan` + `tasks` + `memory` + `trash`
- **项目顺序就是 `board.projects` 数组顺序**：没有 `order` / `rank` 字段要维护，`project.move` 就是一次 splice；`project.add` 追加到末尾
- `task`：`status`（`backlog` / `todo` / `running` / `review` / `done` / `failed`）、`progress`、`sessionId`、`workspaceId`、`contextSentAt`、`claims`、`acceptance`、`verification`、`nextAction`、`events`
- 旧版本文档在 `normalize*` 里就地迁移，写回时已经是当前版本；不要再加"读到旧版本就报错"的分支

## 产品约定（改动前先读，这些是刻意设计的）

- **六个状态是整宽纵向泳道**，不是横排多列；卡片宽度要够显示完整标题
- **派活按钮是一个控件随状态变文案**：`派给会话` → `打开会话` → `会话已归档`；不额外给 tooltip（归档态除外）
- **卡片的日常控件都在折叠卡的动作行里**（`dsh-board__cardActions`）：卡片收起来时这一行就在标题下面，
  顺序是「退回 `←` → 推进 `→`（左退右进，待验收时两个都没有）→ 重新打开（仅失败的卡）
  → 工作区下拉（仅未绑定会话时）→ 派给会话 → 通过 / 打回（仅待验收时）」。两个箭头是
  「这张卡在哪一列」，与服务无关，所以在工作区左边。
  这些以前都在展开区，等于每次挪卡/派活/验收都要先展开一张卡；派活失败的错误也跟着留在这一行
  （错误藏在展开区里 = 没人看见的错误）。**展开区不再有任何卡片控件**，只剩数据：字段、会话行、
  验证项表单、事件、完成说明——展开一张卡是为了看它的内容，不是为了让按钮出现
- **会话行只有一个「切换会话」下拉**：选别的会话=切换，选「尚未绑定主会话」=解绑
- **卡片的「报告」会过时，卡片要自己说出来**：`task.submit` 记 `submittedAt`；面板观察到绑定的会话
  「跑完一轮」（running→idle）且**这一轮是在上次提交之后才开始的**（`isReportOutdated`），就给卡片打
  `staleAt`——**只打标记，不覆盖任何内容**（旧说明是「当时声称了什么」的证据）。卡上出现一个
  **「信息过时-同步」按钮**（就是那个 warn 色的 chip 本身，不是「chip + 另一个按钮」两个控件：折叠卡上一行
  只放一个元素）：点它往会话发一句提示词，要求用 `greenlight_task_submit` 重新提交，并把卡片移回「进行中」，
  但**标记保留**，直到新提交落地或人做出决定（通过/打回）才清（`retireStale`）。悬浮提示写清「早于会话最后
  一轮」与点击后果，别只写「可能过时」四个字
- **按钮只在「没人已经在处理」时出现**：卡片是「进行中」、或绑定的会话正在跑，都不显示这个按钮（标记仍留着）——
  否则点一次把卡移回进行中，按钮还在原地，会被反复点、把同一张卡问好几遍。等会话停下而没有重新提交时，卡片
  回到「待验收」并重新带上警告，那才是这个请求又有用的时候。
  注意：`clearAcceptance` 是「每次移动」都会调的，**别把清标记写进它**——那样一移回进行中就把警告抹掉了，
  会话若再没提交，卡片会带着更旧的内容回到待验收而不戴任何帽子
- **派活提示词要求「有新结论就再提交一次」**：一次提交不是终点，会话通常会继续；提示词里写明后续有新结论/
  改动时再调 `greenlight_task_submit` 更新，并说明哪些旧结论已被取代
- **折叠卡不显示任务说明**（`note`）：它以前在标题下面、动作行下面渲染成一条带边框的只读文本，
  看着像第二个「不可编辑的标题」，用户明确要求隐藏。说明仍然是卡片的数据——展开区里有可编辑的
  「任务说明」输入框，派活提示词也照样带上它；只是折叠态不显示。别再往折叠卡上加说明预览，
  也不要用 padding/border 把它做成输入框的样子
- **草案「全部落卡」进「待规划」**；**复制项目的子任务也重置为「待规划」**——确认 ≠ 开跑，拖到「待办」才进自动派发队列
- **「拆解子任务」每次点击新建一个会话**发提示词，草案由看板轮询（4 秒 / SSE `revision`）自动取回
- **「项目资料」= 所有子任务共享的提示词**：派活与拆解的提示词都会整段带上它
- **项目资料的自动保存是「停手再存」**：最后一次输入后 `MATERIALS_DEBOUNCE_MS`（1200ms）才写，
  离开输入框（blur）立刻写。资料是整段散文、一次写回整块文本，所以宁可晚一点也不要落在句子中间
- **卡片标题也是「停手再存」**：同一个窗口（`TITLE_DEBOUNCE_MS`，1200ms），blur 与页面卸载立刻写。
  本地镜像仍然每个字符都更新（卡片要显示正在打的字），写回 Host 的只有一个 `task.patch`。
  以前是每敲一下一个 op + 一次 revision：打完一个名字看板会抖，而且每次写入都是一次全板重排
- **项目栏的顺序是用户自己排的**：每个项目行右侧一上一下两个箭头，界面上到顶/到底就是禁用态；
  写的是 `project.move`（`projectId` + `toIndex`），Host 端对越界索引夹取到合法范围，好让别的调用方
  「移到最前/最后」在别人增删项目之后仍然成立；没有创建时间排序，别加回来
- **验收方式是一个三档下拉**：全自动 / 自动+未验证转人工 / 全部人工（存储上仍是 `acceptanceMode` + `blockOnDebt` 两个字段，一次点击同写）
- **卡片上不显示百分比数字**：进度只由执行会话上报，折叠卡上是一条无数字的细条
- **按钮按「这一下做什么」分类上色**，只有五类，新增按钮必须落进其中一类，不要临时发明颜色：
  - 提交 = 主色深一档淡底 `.dsh-board__primary`（创建 / 保存 / 全部落卡 / 添加子任务 / 创建副本 / 撤销）：淡底 15%、边框 46%
  - 通过 = 绿色淡底 `.dsh-board__ghost--pass`（**只有**验收的「通过」）——这个看板叫「绿灯」，绿=放行，所以它不用主色，
    而是和红色的「打回」配成一对；绿色只用在放行这一件事上，别处不许借
  - 前进 = 主色淡底 `.dsh-board__ghost--go`（派给会话 / 推进 → / 拆解子任务 / 复查交付物 / 重试 / 恢复 / 重新打开）：淡底 9%、边框 34%
  - 破坏 = 红色淡底 `.dsh-board__ghost--danger`（删除项目 / 打回 / 丢弃草案 / 丢弃并采用 Host 版本 / 清空回收站 / 导入），
    以及图标 `.dsh-board__delete`（× 本身就是"移除"，静止即红）；破坏性的确认按钮用淡红 `.dsh-board__danger`（含「确认打回」）
  - 其余保持中性描边 `.dsh-board__ghost`（取消 / 收起 / 翻页 / 导出 / 归档 / 编辑草案 / 复制项目 / ← 退回），
    以及同一类的中性图标 `.dsh-board__move`（项目栏的上移/下移箭头：只挪位置，不算推进工作）
  - **提交与前进共用同一个蓝**，靠深度和字重分开（15% vs 9%）：主题色板里只有 blue / green / amber / red 四个语义色，
    紫（`state-done-primary`）与插件不协调、实心黑块又太抢眼，两者都试过被否，所以别再引入
  - **任何按钮都不做不透明实心块**（对话框的确认按钮也是淡底），颜色一律取主题 token
    （`state-business-primary` / `state-success-primary` / `state-error-primary`）+ `color-mix` 淡底，明暗主题都成立；
    客户端校验 `[66]` 会断言映射关系、断言"提交比前进更浓"、并检查"markup 里出现的每个类型样式表里都有规则"和"没有实心填充"
- 卡片详情里「阻塞」「需要我验收」是决策闸，不是装饰，各自带悬浮说明

## 实机验证

```powershell
# 重载插件（改完 client.js 后让页面用新代码）
# plugin_manager set_plugin target="include:dsh-greenlight:board"，先 false 再 true

# 读看板状态：必须带 x-greenlight 头
GET  http://127.0.0.1:9540/greenlight/state

# 写操作：409 时用响应里的 board.revision 重试
POST http://127.0.0.1:9540/greenlight/ops
     { "revision": <n>, "ops": [ ... ] }
```

- **UIA 坐标**：元素的 `BoundingRectangle` 只有在 `ScrollItemPattern.ScrollIntoView()` 之后才是屏幕坐标；点击前确认目标窗口在前台（`GetForegroundWindow`）
- **截图**：先让截图进程 DPI-aware（`SetProcessDPIAware()`），否则 200% 缩放的屏幕上 `GetSystemMetrics` 会给逻辑分辨率、`CopyFromScreen` 只拿到半分辨率图；面板左边界用像素探测当场量（找面板圆角/分隔线），不要照抄某个像素常数；截图只截插件面板，必须避开 DSH 左侧会话栏（那里有真实会话标题）
- **文档截图**：只能用临时合成示例项目拍，拍完立刻删除

## 已知坑

- **测试里的假 React**：`useEffect` 只在挂载时跑一次，不随依赖重跑 → 派生状态不要依赖 effect，直接从数据推导（例：拆解等待态用 `splitting && plan === null`）
- **客户端 flush 的 revision 竞态**：POST 响应在队列非空时不会 `adopt`，`revisionRef` 不更新，连发两个 op 会撞 409 然后重发；测试里要留足等待，别用固定短等待断言最终状态（用 `waitFor` 轮询要断言的状态）
- **客户端校验里 `mount()` 会先卸载上一页**：跑上一页 effect 的 cleanup（停轮询、关 SSE、把待写的资料冲出去）。
  以前不卸载，老页面的轮询会继续往 `localStorage` 镜像里写「没有本地覆盖」的 board，「没保存的文本还在不在」
  这类断言就会随机失败——看着像产品 bug，其实是两页同时在跑
- **`adopt` 会把「还没写回 Host 的本地编辑」盖掉**：轮询只跳过「队列非空」，而项目资料躺在 debounce 窗口里时队列是空的 →
  一次 `revision` 轮询就会把旧文本塞回输入框，表现就是「打着字光标跳」。所以资料文本在 `adopt` 里由 `heldMaterialsRef`
  保护（Host 回显一模一样的文本才释放；项目消失、`discardStuck` 也会释放）；卡片标题同理，由 `heldTitlesRef` 按 `taskId` 保护。
  动 `adopt` 时别把这两段保护丢了，客户端校验 `[68]`（资料）与 `[68b]`（标题）会先打字、再让另一个写者推一次 revision 来验它
- **客户端校验里的 `findElement` 找不到时返回 `null`**（不是 `undefined`）→ 新写的断言按 `=== null` 比较，否则「控件已经消失」会被判成失败。
  同理 `findIn(...)` 找不到时返回 `undefined`，拿它给 `childText()` 之前要判真值，别只判 `!== null`
- **只有面板看得见 Sessions**：Host 没有会话概念，所以「会话在提交之后又跑过」这个判断只能由客户端做，
  它写的是普通的 `task.patch {staleAt}`。代价有两处：①两处时间戳（Host 记的 `submittedAt`、面板记的本轮
  起点）必须来自同一台机器的时钟；②**只有看板页打开着的时候才能观测到 running→idle**——关掉面板期间结束的
  那一轮不会补记（会话快照里没有「最后活动时间」这类字段可用，只能看跳变）。所以修这类问题时先确认面板当时
  是开着的
- **老卡片没有 `submittedAt`**：字段是后加的，已有看板上每张卡都是 0，判定第一条就过不去，看上去像「功能没用」。
  所以 `deriveSubmittedAt`（Host 与客户端各一份，必须一致）从「这份报告的痕迹」反推：`acceptance.at` →
  `acceptedAt` → 有完成说明时的 `updatedAt`，都没有才是 0。**改判定的前置条件时记得这两份兜底一起改**，
  否则面板读到的仍是 0
- **标记的观测放在页面级**（`GreenlightPage` 里那个 effect），不是某个项目的卡片列表里：卡片在别的项目里也要能
  被标记。而「会话停了 → 移到待验收」仍留在选中项目的 effect 里（那是列操作，只对当前项目有意义）
- **`isReportOutdated` 抽成纯函数**：假 React 的 effect 只在挂载时跑一次，跑不出真实的 running→idle 变化，
  所以「要不要打标记」的判定单独测（`__test` 里导出），effect 只负责把判定接到 `actions.markStale`
- **假 Host 的种子要先 `normalizeBoard`**：`mount({ seedHost })` 把文档原样交给宿主层，而真实路由读盘时会规范化。手写的瘦种子常缺 `task.deliverables` 之类的字段：带子任务的复制会读取它并在宿主层抛错，客户端只看到网络失败、一直重试，断言永远等不到副本。种子先过一次 `hostBoard.normalizeBoard(...)`
- **客户端 `normalizeProject` 比宿主瘦**：没有 `gates`、`anchor` 的时间戳等字段 → 读之前必须容错
- **DSH 的 `SessionSummary` 没有 `archived` 字段**，归档的会话仍在列表里；权威归档集合是 `workspaces.list.getSnapshot().archivedSessionIds`
- **`app.asar` 是单文件**：PowerShell 的 `Test-Path` 进不去，只能用以 `ELECTRON_RUN_AS_NODE=1` 启动的 node 读
- **PowerShell 5.1**：没有三参 `String.Replace`；多行 here-string 很容易匹配不上 → 改源码优先用编辑工具逐处替换
- **验证交付物**：相对路径需要根目录才能定位；没有根目录时如实转人工，不要假装校验过
- **看板页会周期性重挂载**：本地 UI 状态（滚动位置、复制面板开合、选中的项目）会被重置，重挂载后选中项目回到列表第一个 → 截图/UI 验证要「点完立刻拍」，并且每一张都要回看是不是示例项目（别把真实项目拍进去）

## 发布

见 [`PUBLISHING.md`](./PUBLISHING.md)。摘要：只有用户明确说「发版」才发；改版本 → 写 CHANGELOG → 跑两套测试 → 提交 → `git tag -a vX.Y.Z` → `push --tags` → CI 用 Trusted Publishing 发布并自动建 GitHub Release；发完下载 registry 上的 tarball 校验内容与隐私。

## 隐私

仓库和 npm 包都面向外部：

- 不提交任何真实项目的数据、标题、截图
- 文档图片一律用合成示例项目
- 提交前扫一遍真实项目关键词；仓库的 `.git/hooks/pre-commit` 会走本地 denylist
- 路径里不要写死本机用户名，用 `<用户目录>` 之类的占位