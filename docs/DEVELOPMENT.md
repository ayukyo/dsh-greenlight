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
- `task`：`status`（`backlog` / `todo` / `running` / `review` / `done` / `failed`）、`progress`、`sessionId`、`workspaceId`、`contextSentAt`、`claims`、`acceptance`、`verification`、`nextAction`、`events`
- 旧版本文档在 `normalize*` 里就地迁移，写回时已经是当前版本；不要再加"读到旧版本就报错"的分支

## 产品约定（改动前先读，这些是刻意设计的）

- **六个状态是整宽纵向泳道**，不是横排多列；卡片宽度要够显示完整标题
- **派活按钮是一个控件随状态变文案**：`派给会话` → `打开会话` → `会话已归档`；不额外给 tooltip（归档态除外）
- **会话行只有一个「切换会话」下拉**：选别的会话=切换，选「尚未绑定主会话」=解绑
- **草案「全部落卡」进「待规划」**；**复制项目的子任务也重置为「待规划」**——确认 ≠ 开跑，拖到「待办」才进自动派发队列
- **「拆解子任务」每次点击新建一个会话**发提示词，草案由看板轮询（4 秒 / SSE `revision`）自动取回
- **「项目资料」= 所有子任务共享的提示词**：派活与拆解的提示词都会整段带上它
- **验收方式是一个三档下拉**：全自动 / 自动+未验证转人工 / 全部人工（存储上仍是 `acceptanceMode` + `blockOnDebt` 两个字段，一次点击同写）
- **卡片上不显示百分比数字**：进度只由执行会话上报，折叠卡上是一条无数字的细条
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