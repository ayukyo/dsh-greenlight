[![npm version](https://img.shields.io/npm/v/dsh-greenlight.svg)](https://www.npmjs.com/package/dsh-greenlight)
[![npm downloads](https://img.shields.io/npm/dm/dsh-greenlight.svg)](https://www.npmjs.com/package/dsh-greenlight)
[![license](https://img.shields.io/npm/l/dsh-greenlight.svg)](./LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-%E2%89%A5%200.2.2--rc.3-4D6BFE)](https://github.com/deepseek-ai/deepseek-harness)

[English](./README.en.md) | 简体中文

# Greenlight · 绿灯看板

> **能核对的自动通过，核不了的才找人。**
> 一个带验收判断的项目看板：卡片自己证明完成，人只看证明不了的那几张。

DeepSeek Harness 插件。左栏增加「绿灯看板」入口：按项目拆分任务、每个子任务绑定一个主会话，
agent 用 `greenlight_*` 工具交活时附上**完成说明 / 验证项 / 交付物**，由 Host 判定是否放行。

<img alt="绿灯看板：标题右侧是项目栏开关；项目标题行的「复制项目」展开后可选要带走的部分（项目资料 / 子任务 / 验收设置 / 项目记忆 / 决策锚点），下面是验收方式、自动验收规则与一段多行「项目资料」" src="docs/board.png" width="900">

<img alt="同一页面向下：任务描述框右边是「添加子任务」与「拆解子任务」；草案落卡后卡片先进「待规划」，再按待办 / 进行中 … 排成整宽泳道，每张卡带状态徽章、标题、备注与优先级" src="docs/columns.png" width="900">

<img alt="AI 给出的拆解草案：三条待办、各自说明，下面「全部落卡 / 编辑草案 / 丢弃草案」" src="docs/draft.png" width="900">

<img alt="「项目资料」就是一段多行文本：文档路径、接口链接、约定都写在这里，右上角显示已保存" src="docs/materials.png" width="900">

## 为什么叫「绿灯」

大多数看板把所有验收都推给人：agent 说完成了，人得逐张点开判断。Greenlight 反过来——

| 情况 | 结果 |
|---|---|
| 证据齐、交付物真实存在、验证层级覆盖够 | **自动通过**（绿灯），人不用管 |
| 交付物缺失/为空、验证层级不够、有失败项、明确要求人工 | **转人工**（黄灯），并写明原因 |

人从"逐张验收"变成"只看例外"。这就是绿灯的含义，也是它和别的看板最大的区别。

## 功能

**验收判断（核心）**
- **交付物真实校验**：Host 在落盘前真的去磁盘上探；目录、空文件一律算缺失（写绝对路径最稳，路径约定写在「项目资料」里）
- **验证层级**：`static` 静态 / `unit` 单测 / `build` 构建 / `host` 本机 / `device` 真机｜项目可声明 `requiredLayers`，未覆盖不放行
- **验证项 claims**：每条 `{ 验证了什么, 怎么验证的, 层级, 结论 }`；`pass` 且写了"怎么验证的"才算覆盖，`fail` 直接阻断
- **三档验收方式**：全自动验收 / 自动验收但有未验证事项转人工（默认）/ 全部人工验收
- **可配置验收规则**：需要完成说明 / 需要交付物 / 校验交付物文件 / 需要绑定会话
- **验证债**：还没验证的事项显式记账，卡片和项目里都能看到
- **阶段闸**：项目可要求"进待验收前必须有完成说明/交付物"，闸门前移到每列拐点
- **验收分级**：阻断原因与提示分离，小问题只提示、不把整张卡丢给人

**从材料开工**
- 手里通常是源码、需求文档、接口文档和几个链接：这些就是「项目资料」里的一段文本，粘进去即保存
- 在「任务描述」框里贴一段需求，点旁边的**「拆解子任务」**：插件新建一个会话，把项目资料、
  这段内容、已有卡片标题和输出要求一起发过去，AI 用 `greenlight_plan_set` 交回**拆解草案**
  （只提案，不建卡）；也可以照旧在对话里让 AI 写，效果一样
- 草案可以**人工编辑**（改摘要、改标题/说明、删项、加项），确认后「全部落卡」才生成子任务；
  编辑保存会保留 AI 给的交付物与优先级
- 草案落卡进的是**「待规划」**：确认了但还没排期，拖到「待办」之后才会被自动派发

**复制项目当模板**
- 项目标题行的**「复制项目」**：勾选要带走的部分（项目资料 / 子任务 / 验收设置 / 项目记忆 /
  决策锚点），填个新名字，就得到一份新项目
- 复制过去的子任务一律**重置成「待规划」**：保留标题、说明、优先级、标签、交付物等定义，
  但清空状态、进度、绑定的会话、完成说明与验收结论——副本是"同一套活的重来一遍"，不是历史快照
- 项目记忆如果指向的卡片没被复制，那条记忆会保留但不再挂卡片

**协作与上下文**
- 项目 → 子任务两级；每个子任务可绑定一个主会话，支持一键派活
- 项目级**资料**就是一个多行文本框（文档路径、约定、链接都写在这一段里，输入即保存）、**项目记忆**
- **决策锚点**：需求摘要 / 关键决策 / 未解决风险 / 计划偏离，跨会话复用不再重读全文
- **下一步**：每张卡写"接下来做什么"，派活提示词直接沿用

**可追溯**
- 卡片**轨迹**：移动、验收、转人工、验证项、复评都有记录
- **独立复评**：第二意见记在卡片旁边，而不是散在聊天里
- **预览干跑**：agent 可先试一组操作会带来什么变化，不落盘

**日常使用**
- 六列看板 + 拖拽流转、搜索/筛选、优先级/截止/标签、任务模板
- **撤销**（8 秒）与**回收站**（7 天）；所有删除、归档、导入、清空都要二次确认
- **归档区**：完成的卡移入独立冷存储文件，可随时恢复
- 中英双语界面、SSE 实时刷新、JSON 导入导出

## 安装

```bash
dsh plugin --profile web add dsh-greenlight
```

或者直接从 npm 装（同一个包，插件页启用后生效）：

```bash
npm i dsh-greenlight
```

安装后**重启 `dsh web` 并刷新页面**，侧边栏出现「绿灯看板」即成功。无需 Token、无需 API Key、无需数据库。

> 官方 `@deepseek-ai/dsh-*` 包只写进 profile 的 `bundles` 列表；第三方插件按上面的 `plugin add` 安装即可。

卸载：`dsh plugin --profile web remove dsh-greenlight`（看板数据保留在数据目录，见下）。

## 快速开始

**1. 建项目、建卡**：左栏「+ 新建项目」→ 项目内输入任务描述（标题自动生成，可改）。

**2. 让 agent 干活**：把卡片「派给会话」，或直接在会话里说"做看板上的 xxx 任务"，agent 会调用工具：

```text
greenlight_overview                                  # 看板概览
greenlight_project        { projectId }              # 读项目（含验收规则与锚点）
greenlight_task_update    { projectId, taskId, ... } # 认领、改进度、写下一步
…… 真正干活 ……
greenlight_task_submit {
  projectId, taskId,
  evidence: "改了什么、怎么验的",
  claims: [{ what: "单测通过", how: "node --test 93 项", layer: "unit", outcome: "pass" }],
  deliverables: ["docs/report.md"],
  nextAction: "等复核"
}
```

**3. 看结果**：证据齐、交付物真实存在时卡片**自己进「已完成」**；否则落到「待验收」并写明原因，人再决定通过或打回。

## Agent 工具（16 个）

| 工具 | 作用 |
|---|---|
| `greenlight_overview` | 看板总览：项目、计数、需要处理的卡片 |
| `greenlight_project` | 读单个项目：任务、项目资料文本、拆解草案、验收规则、锚点 |
| `greenlight_materials` | 写项目的**资料文本**（文档路径、约定、链接都写在这一段里） |
| `greenlight_plan_set` | 写一份**拆解草案**（不建卡），等人确认 |
| `greenlight_plan_apply` | 把草案变成真实子任务（重名跳过） |
| `greenlight_task_create` | 建卡（标题、描述、优先级、截止、标签） |
| `greenlight_task_update` | 改卡：状态/进度/备注/阻塞/完成说明/交付物/下一步 |
| `greenlight_task_submit` | **交付**：完成说明 + 验证项 + 交付物 + 进度，由 Host 判定 |
| `greenlight_acceptance` | 读写项目验收方式与规则（自动化程度、层级要求） |
| `greenlight_preview` | 干跑一组操作，返回将发生的变化，不写盘 |
| `greenlight_recheck` | 复查交付物是否还有效，失效的打标记 |
| `greenlight_review` | 记录一次独立复评（结论 + 说明 + 由谁） |
| `greenlight_archive` | 冷存储：列出 / 归档 / 恢复已完成卡片 |
| `greenlight_memory_add` | 追加项目记忆 |
| `greenlight_session_attach` | 把卡片绑定到主会话 |
| `greenlight_trash` | 回收站：列出 / 恢复 / 清空 |

## 验收规则一览

项目级配置分两层：**验收方式**（三档，界面上的下拉）和**自动验收规则**（界面「自动验收规则」或 `greenlight_acceptance`）。

### 验收方式

| 方式 | 存的字段 | 作用 |
|---|---|---|
| 全自动验收 | `acceptanceMode=auto` + `blockOnDebt=关` | 规则全满足就自动通过，有未验证事项也照样通过 |
| 自动验收，未验证转人工（默认） | `acceptanceMode=auto` + `blockOnDebt=开` | 规则全满足就自动通过；只要还有未验证/待决策事项，就交给人决定 |
| 全部人工验收 | `acceptanceMode=human` | 所有完成都需人工点「通过」 |

界面上是一个下拉里的三档，一次点击同时写入这两半（`blockOnDebt` 是 agent 用 `pendingVerification` 声明的那部分债）。

### 自动验收规则

| 规则 | 默认 | 作用 |
|---|---|---|
| `requireEvidence` | 开 | 必须有完成说明 |
| `requireDeliverables` | 关 | 必须声明交付物 |
| `verifyDeliverables` | 开 | 声明的交付物必须真实存在（关掉则只当元数据） |
| `requireSession` | 关 | 必须绑定主会话 |
| `requireVerifiedClaim` | 关 | 至少一条带"怎么验证的"的通过项 |
| `requiredLayers` | 空 | 必须覆盖的验证层级 |

自动通过的完整条件：非人工模式、非"需人工"卡片（卡片上的「需要我验收」）、进度 100%、未阻塞、未失败，且以上规则全部满足（`blockOnDebt` 开时还要没有验证债）。
任一不满足 → 转人工，并在卡片上写明**具体原因**（例如"交付物不存在或为空：docs/report.md"）。

> `rootDir`（相对交付物的解析根目录）仍然是文档字段，但界面上不再提供输入框：
> 路径约定直接写在「项目资料」里，交付物写绝对路径最稳。

## 数据与存储

| 项 | 位置 |
|---|---|
| 看板文档 | `$DSH_HOME/greenlight/board.json`（默认 `~/.dsh/greenlight/board.json`） |
| 归档（冷存储） | 同目录 `board-archive.json` |
| 写入纪律 | 临时文件 → `fsync` → 回读比对 → 原子 rename；文件损坏自动另存备份，不覆盖原文件 |

- Host 持有权威文档，浏览器只是镜像，所以换浏览器/重启都在
- 相对交付物按项目「根目录」解析；没设根目录时不猜，直接转人工
- 想换位置：在 `cordis.patch.yml` 的插件行配置 `boardFile`

## 常见问题

**agent 能把卡片自己标成「已完成」吗？**
能，但**只有在核对通过时**。`greenlight_task_submit` 永远走验收：证据齐、交付物真实存在、层级够才自动完成，否则转人工。人手动移动的卡则记为"人工通过"。

**交付物路径怎么写？**
写绝对路径最稳。界面上不再有「项目根目录」输入框——路径约定直接写进「项目资料」（agent 会读到）。
没有根目录时相对路径无法定位，会一律转人工（原因里写明"无法定位交付物"），不会假装校验过。

**能完全不自动通过吗？**
能。验收方式切到「全部人工验收」，所有卡都要人点头。
想让机器先判、只把"还有没验证事项"的卡交给你，用默认的「自动验收，未验证转人工」。

**浏览器关了还跑吗？**
看板是状态面板，不跑后台任务；已派活的会话在 DSH 里继续跑，跑完通过工具回报。

**和 `dsh-taskboard` 有什么区别？**
后者把 done 永久锁给人类；Greenlight 让**机器先判、人只看例外**。喜欢"全部人工验收"用前者，想减少无意义点卡用后者。

**数据会不会丢？**
写入是原子 + fsync + 回读校验，损坏文件会被另存而不是覆盖。另外有 8 秒撤销和 7 天回收站。

## 开发

```bash
npm test          # 宿主单测（95 项通过 + 3 项 socket 用例在禁 loopback 时跳过）
npm run test:client   # 客户端渲染检查（317 项，无浏览器）
```

本地挂载：

```bash
dsh plugin --profile web add "link:D:/Projects/dsh-greenlight"
```

改动客户端后刷新页面；改动宿主侧后重启 `dsh web`。

发布与上架（npm 发布、四个社区市场的收录方式、来源字段）：见 [docs/PUBLISHING.md](./docs/PUBLISHING.md)。

## 兼容

- DeepSeek Harness ≥ `0.2.2-rc.3`
- Node.js ≥ 24.9.0
- 无原生依赖、无构建步骤、无网络请求

## License

[MIT](./LICENSE)
