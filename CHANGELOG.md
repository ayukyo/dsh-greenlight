# Changelog

All notable changes to this project are documented here.

## 0.4.22

**卡片会说出自己的结论已经旧了，点一下就让会话同步**

卡片进了「待验收」，人往往还在那个会话里继续聊：新结论在对话里，卡片上留着的还是上一次提交时的说法。
以前这没有任何提示——验收人读的是旧材料，而且看不出它是旧的。

- **卡片记住上次提交是什么时候**：`task.submit` 现在记 `submittedAt`。老卡片没有这个字段，就从「这份报告
  留下的痕迹」反推（验收判定时刻 → 通过时刻 → 有完成说明时的最后修改），否则每张老卡的判断第一步就短路
  ——这正是第一版看着「没用」的原因
- **提交之后会话又跑过一轮，卡片就自己说出来**：一处是面板看到的 running→idle（即时、准确），一处是 Host 的
  慢速兜底——60 秒一次，只 `stat` 会话日志的修改时间，不读内容；没绑会话、没提交过、已标记、已验收的卡完全
  不做 IO。提交本身也是一次工具调用，它的结果写在报告之后，所以判断留了 60 秒宽限，不然每张卡一提交就把
  自己标成过时
- **一个按钮，不是两个**：「信息过时-同步」这个 chip 本身就是控件（悬浮说明写清原因与点击后果）。点它往绑定
  会话发一句提示词，要求用 `greenlight_task_submit` 重新提交最新结论，卡片移回「进行中」；**旧内容一字不改**
  ——那是「当时声称了什么」的证据
- **只在没人已经在处理时出现**：卡片在进行中、或那个会话正在跑，都不显示这个按钮（标记仍留着），否则点一次
  把卡移回进行中后按钮还在原地，会被反复点。等会话停下却没有重新提交，卡片回到待验收并重新带上警告，那才是
  这个请求又有用的时候
- **已经验收的卡不再标**：人已经决定了，之后再跑的是新工作，不是旧结论过时；已被旧规则误标的那张用
  `task.patch {staleAt: 0}` 撤销了，标记现在也能从同一个入口退休
- **派活提示词补了一句**：提交之后若又有新结论或改动，请再调一次 `greenlight_task_submit` 更新，并写清哪些
  旧结论已经被取代
- 客户端校验补到 751 项，宿主测试 134 项（新增 `host/test/session-activity.test.js` 6 项与报告时间戳 2 项）

## 0.4.21

**两个工具不再被自己的返回值卡住；截图换成现在的样子**

Host 在把结果交给模型之前，会拿每个工具的 `output.schema` 校验一遍。于是「声明比实际更严」不是显示问题：
调用会直接失败。有两个工具一直这样——读项目、读写验收设置——agent 收到的是一句 `invalid output`，
而写入其实已经落地了，最难查的那种。

- **`greenlight_project`**：补声明了它本来就返回的 `acceptanceMode` / `acceptanceRules` / `rootDir`；
  没有拆解草案时不再返回 `plan: null`（改成不返回 `plan` 键），schema 里 `plan` 依然是对象
- **`greenlight_acceptance`**：输出 schema 与渲染都补上 `requireVerifiedClaim` / `requiredLayers`，
  读设置时多两行「需要至少一条验证项」「必须覆盖的层级」
- **新增宿主测试 `host/test/tool-schema.test.js`**：跑全部 16 个工具，用一个最小的 JSON Schema 校验器
  （type / required / properties / additionalProperties / items / enum）逐个校验返回值并跑一次 render。
  把两处修复分别回退，这条测试都会失败——不是空测
- **文档截图重拍**：`docs/board.png`、`docs/columns.png` 还是 0.4.19 之前的画面（实心黑按钮、
  已经删掉的说明块、折叠卡上还没有动作行）。这次用临时合成项目「示例：文档站迁移」重拍，
  收起项目栏后再截、裁掉 DSH 左侧会话栏，拍完删掉合成项目，真实看板数据没有动；
  README 的图片说明也改成画面上实际存在的东西

## 0.4.20

**折叠卡上就能干活；改标题不再每敲一下就存**

两件每天都在硌手的事。派活、验收、挪列这些一天点十几次的控件全藏在「详情」后面：卡片一收起来就只剩状态和标题，
想派个活得先把卡展开，派活失败的错误还留在展开区里——等于没人看见。改子任务标题则是另一个极端，
每敲一个字符就写回一次看板，打字的时候卡片在抖，光标还可能被一次看板轮询顶回旧名字。

- **折叠卡多了一行动作**，从左到右：退回 `←`、推进 `→`（左退右进，跟列的方向一致）、重新打开（仅失败的卡）、
  工作区下拉（仅未绑会话时）、派给会话 / 打开会话、通过 · 打回（仅待验收时）。待验收的卡没有箭头——
  打回要带原因，所以那里是绿/红一对
- **展开区只剩数据**：字段、会话行、验证项表单、事件、完成说明。原来那条控件横条连同它的 CSS 一起删掉了，
  不留空容器——展开一张卡是为了看内容，不是为了找按钮
- **派活失败的错误跟按钮待在一起**：报错落在折叠卡动作行下面，不用展开才知道那一下没成功
- **子任务标题改成「停手再存」**：与「项目资料」同一条规则——本地镜像每个字符都更新（卡片要显示正在打的字），
  写回看板只有一个 `task.patch`，停手 1.2 秒才发；离开输入框、页面卸载立刻写。
  打字途中 agent 或另一个窗口推来的看板不会把旧标题塞回光标下
- **折叠卡不再显示任务说明**：它以前在标题下面渲染成一条带边框的只读文本，看着像第二个不可编辑的标题。
  说明仍然是卡片的数据——展开后可编辑，派活提示词也照带
- 客户端校验补到 721 项：折叠动作行的行内顺序与左退右进、展开后不出现第二套控件、折叠卡上的派活失败提示、
  标题停手才存与光标保护、折叠卡不外露说明

## 0.4.19

**项目栏自己排；项目资料写完了才存**

两个日常用起来硌手的地方：项目列表以前只能按新建顺序排，动不了；项目资料以前每停 0.6 秒就把整段写回看板，
而且打字途中会被一次看板轮询把你正写的句子换回旧版本，光标跟着跳。

- **项目栏可以手动排序**：每个项目行右侧一上一下两个箭头，顺序就是你看板的顺序（存的就是项目列表本身，
  不按新建时间），刷新、换窗口、重启都还在；到顶/到底那一侧的箭头是禁用态，不会点了没反应
- **项目资料的自动保存改成「停手再存」**：最后一次输入后 1.2 秒写入，离开输入框立刻写入（离开输入框 =
  这句话说完了）；并修掉了「光标跳」的根因 —— 轮询会把 Host 上的旧文本写回输入框，现在还没被 Host
  回显的本地文本会被保住，同时别人（agent 或另一个窗口）后来的写入照样能落地
- 同版本带上了按钮配色：控件按「这一下做什么」分五类上色（提交 / 通过 / 前进 / 破坏 / 中性），
  没有实心黑块，挨在一起的按钮不再长得一样，明暗主题都成立
- 客户端校验补了项目栏排序与光标保护两组；并修了「换页不卸载上一页」导致的隔离问题
  （老页面的轮询会继续写本地镜像，让「没保存的文本还在不在」这类断言随机失败）

## 0.4.18

**复制项目：镜像与 Host 对齐**

复制项目时把「验收设置」取消勾选，此前的客户端镜像仍会带上来源项目的验收方式、验收规则与阶段闸
（Host 端 `project.copy` 会重置为空项目默认值），取消勾选后页面可能短暂显示并不该带走的设置。
现在两侧用同一套默认值：验收方式回到自动、验收规则回到默认、要求层级与根目录留空、
阶段闸回到关闭；新增客户端检查覆盖这条路径。

## 0.4.17

**项目复制（可选复制内容）**

项目标题行新增**「复制项目」**：勾选要带走的部分，填个新名字，就得到一份新项目，
省掉重新填资料、重设验收规则、重敲子任务的过程。

可选复制的内容：

| 项 | 带过去什么 |
|---|---|
| 项目资料 | 整段共享提示词 |
| 子任务 | 每张卡的定义（标题、说明、优先级、截止、标签、交付物） |
| 验收设置 | 验收方式、验收规则、要求层级、阶段闸、根目录 |
| 项目记忆 | 记忆条目（指向已复制卡片的链接会跟着改指） |
| 决策锚点 | 需求摘要、关键决策、风险、计划偏离 |

复制过去的子任务一律**重置成「待规划」**：状态、进度、绑定的会话、完成说明、验证项、
验收结论、轨迹全部清空。副本是"同一套活的重来一遍"，不会继承别人的完成状态。

默认五项全选，取消勾选即不复制。新项目会立刻打开。

## 0.4.16

**板内一键拆解子任务 + 草案落进「待规划」**

### 「添加子任务」旁边多了「拆解子任务」
以前让 AI 拆解要跨界面：在「项目资料」写好背景 → 切到对话 → 说一遍拆解要求 → 等 AI 写草案 →
切回看板确认。现在这一步回到看板上：

- 在「任务描述」框里贴上需求（一段话就行），点右边的**「拆解子任务」**
- 插件新建一个会话，把「项目资料 + 你贴的内容 + 项目里已有的卡片标题 + 输出要求」作为提示词发过去
- 看板立刻显示「拆解中…」，AI 写完草案后自动出现（看板本来就在轮询，不需要刷新）
- 草案可以照旧先「编辑草案」再「全部落卡」

输入框空着时按钮是灰的；点完之后等待态显示在草案区，细节都在草案区里说清。

提示词里带上了 projectId、项目资料、已有卡片标题（避免重复）和「用 `greenlight_plan_set` 写草案
而不是直接建卡」的要求，所以 agent 不需要再问一遍背景。

等待上限是 10 分钟；草案一到，等待提示立刻消失（不会出现"草案已到但仍说超时"的矛盾状态）。

### 草案落卡改成进「待规划」
「全部落卡」以前把卡片放进「待办」，也就是直接进入自动派发的候选队列。现在落到**「待规划」**：

- 草案确认 ≠ 立刻开跑：先落在规划里，你看过、拖到「待办」之后才会被自动派发
- 「待规划」因此有了明确用途：它是"已确认但还没排期"的位置
- 手工新建的卡、`greenlight_task_create` 默认仍然进「待办」，不受影响

### 顺带
- `greenlight_plan_apply` 的描述同步说明卡片进 backlog 列
## 0.4.15

**验收方式收成一个答案 + 去掉项目根目录输入框 + 文档截图跟上新布局**

### 验收方式变成三档
「验收方式」原本是两档（自动 / 人工）再加一个独立的「有未验证事项就转人工」开关——
后者其实回答的是同一个问题：这台机器能替我判到什么程度。现在合成一个下拉：

| 档位 | 含义 |
|---|---|
| 全自动验收 | 规则全满足就通过，有未验证事项也照样通过 |
| 自动验收，未验证转人工（默认） | 规则全满足就通过；只要还有未验证事项，就交给你决定 |
| 全部人工验收 | 所有完成都要人点「通过」 |

- 选档时下拉右边会跟着显示该档的具体后果
- 数据仍存 `acceptanceMode` + `blockOnDebt` 两个字段，但一次点击同时写入，走同一个 op，
  已有项目不用迁移（原来的「自动 + 转人工」会正确读成中间那档）
- 「有未验证事项就转人工」不再作为独立开关出现

### 去掉「项目根目录」输入框
路径约定本来就写在「项目资料」里（agent 会读那段文字），再给一个只能人填、机器才认的
输入框是两套记法。所以：

- 界面上的「项目根目录」输入框整行移除（连带三条死样式）
- `rootDir` 字段仍保留：老项目已设的值不动，`greenlight_acceptance` 工具仍可写它
- 交付物写绝对路径最稳；相对路径没有根目录时仍然如实转人工，不会假装校验过

### 文档截图跟上新布局
`docs/board.png` 和 `docs/columns.png` 之前还是「三列横排 + 进度滑条」的旧界面，
现在换成当前版本：整宽纵向泳道、卡片的状态徽章/备注/优先级、项目概览与三档验收方式。
截图取自一个临时合成示例项目，拍完即删。
## 0.4.14

**会话行收敛成一个控件 + 派发可选工作区 + 子任务卡片瘦身**

### 会话行只问一次"用哪个会话"
「解除关联」和「关联已有会话」原本是两个控件，却在回答同一个问题，现在合成一个
**「切换会话」下拉**：

- 选别的会话 → 直接切换
- 选「尚未绑定主会话」→ 解绑
- 选当前那个 → 什么都不做

会话名也只在下拉里出现一次。之前是"左边一段标题 + 右边下拉里同一个标题"，重复。

顺手删掉两个多余入口：

- **「新建主会话」**：卡片上的「派给会话」本来就是"没会话就新建一个再派活"，
  单独再放一个"只建不派"的按钮，等于把同一件事拆成两半让人点两次
- **「用会话标题命名」**：会话标题本来就会显示，不需要一个按钮去改卡片标题

「派给会话 / 打开会话」的悬浮提示也去掉了——按钮文字已经说清要做什么；只有
「会话已归档」这个状态保留说明，因为那种"看着点不动"的按钮才需要解释。

### 派发时能指定工作区
之前新建会话永远落在 Host 工作区列表的第一个，无法指定。现在：

- 卡片上「派给会话」左边就是**「工作区」下拉**：`自动（Host 列表第一个）` 或指定某个
- 选择持久化在卡片上（`task.workspaceId`），刷新、换会话都还在
- 只在"这次派活会新建会话"时出现（卡片还没绑会话）；已绑会话的卡片不会出现，
  免得让人以为能改掉已有会话的工作区

### 子任务卡片瘦身
- **去掉进度滑条和百分比**：状态（待办/进行中/待验收/完成）本来就说明了卡在哪一步，
  人工再拖一个 0–100 的滑条是重复记账。进度仍由执行的会话/工具上报，
  折叠卡上保留一条无数字的细进度条
- **「阻塞」「需要我验收」不再单独占一行**，并入「优先级 / 截止 / 标签」这一行
- 两个开关都补了**悬浮说明**，写清勾上后的实际后果：
  - 阻塞：项目显示异常、不参与自动派发、不会自动验收通过
  - 需要我验收：即使自动验收规则全部满足，也要你点「通过」才完成

### 显示细节
- 折叠卡上的会话标签之前被 110px 的宽度上限截断，正常长度的标题也会显示成
  `会话标题被截成…`；现在放宽到能完整显示正常标题，只有真长的才省略
- README 里"六列子任务"的说法改成"六个状态的纵向泳道"（布局早已改成整宽泳道）

### 修掉一个发送队列的滞留
发送请求进行中时再次触发 flush，原来直接返回、不重排下一次，于是发送期间新排队的
修改要等某个无关事件才会发出去。现在遇到"发送中"会重新排一次。
## 0.4.13

**会话归档判据修正 + 归档入口可发现 + 一批界面细节**

### 会话被归档后不再"跳出去"
之前判断"会话已归档"用的是"会话不在列表里"——但 DSH 的会话摘要没有 archived 字段，
归档的会话**仍然留在列表中**，所以那个判断永远不触发，卡片照旧显示会话名、点了还会跳走。

现在读 DSH 自己的权威集合 `workspaces.list.getSnapshot().archivedSessionIds`（DSH 侧边栏
拒绝打开归档会话用的就是它）：
- 卡片 chips 显示「会话已归档」（warning 色，替代会话名）
- 「打开会话」按钮变成「会话已归档」，点击**不跳转**，弹出提示「该子会话已被归档，无法打开；请重新绑定一个会话」
- 展开详情里的会话行同样显示归档态
- 取消归档后按钮自动恢复，无需刷新

### 归档入口终于找得到了
- 「归档」按钮从"展开详情里的小按钮"挪到**卡片标题行**，已完成卡片不用展开就能点
- 归档区加说明：「验收通过的卡片点标题行的『归档』移到这里；归档不删除，随时可以恢复」
- 规则不变：只有「已完成」的卡片可归档

### 修掉一个真 bug：归档后列表不刷新
归档操作排队、延迟发送，而"重新加载归档列表"在写入之前就执行了，导致归档区看不到刚归档的卡片。
现在队列加了 `afterFlush` 回调：归档/恢复列表的重载挂在"队列真正刷完"之后。

### 界面细节
- 项目根目录输入框补上**可见标签**（之前只有 placeholder，填了内容就不知道是什么）
- 项目资料框按内容增高（`field-sizing: content` + 上限），不再把第 7 行裁成半行
- 空泳道占位与各处空态统一收窄成一行细条（原来是大虚线框，5 个空泳道把有卡的挤出屏幕）
- 卡片标题 hover 灰底减淡，不再像输入框
- 去掉「会向该会话发送一条提示词，消耗对应额度」这句说明

### 测试
客户端 **571 项**、宿主 119 项全通过。新增 22 项断言，覆盖归档判据、归档入口、
归档列表刷新、以及各项界面细节的结构守卫。

## 0.4.12

**修 0.4.11 的三个界面 bug**

### 1. 点卡片上的任何按钮都会收起泳道
泳道头改成 `<button>` 时，右括号写到了末尾，卡片区被包进了按钮内部（DOM 上卡片成了按钮的后代），
点卡片里任何按钮都会冒泡到按钮的 `onClick`，触发折叠。
现在泳道头只包自己的箭头/状态名/计数，卡片区是它的**兄弟节点**。

### 2. 鼠标在子任务区滑不动
卡片区曾自带 `max-height: 62vh` + `overflow-y: auto` + `overscroll-behavior: contain`：
滚轮被内层盒子吞掉，滚到头又不许交给页面。
现在卡片区 `overflow: visible`，滚轮直接驱动页面滚动；每泳道仍只渲染 25 张（翻页控制 DOM 规模）。
同时删掉三处横排时代的死 CSS（列高上限、粘性泳道头、头部底色覆盖）。

### 3. 标题与下方按钮重叠
标题改成文本块后，旧规则里的 `height: 26px`（原输入框的单行高度）仍然生效，
换行后的文字溢出盒子，压到下面的按钮和 chips 上。现在标题 `height: auto` 按内容撑开，
顶行 `align-items: flex-start` 让 pill 和按钮跟首行对齐。

### 新增的结构守卫测试（防止同类问题再溜过去）
- 泳道头内部不得出现卡片，卡片区必须是泳道头的兄弟
- 卡片区不得是内层滚动容器（无 `overflow-y: auto` / `max-height` / `overscroll-behavior`）
- 标题规则必须有 `height: auto`，顶行必须 `align-items: flex-start`

客户端 551 项、宿主 119 项测试全通过。

## 0.4.11

**泳道可折叠、泳道内可排序，卡片开头不再浪费一行**

### 泳道折叠
- 点泳道头整条收起/展开；收起后只留头部（状态色 + 名称 + 计数），卡片区不渲染
- 头部是真正的 `<button>`：键盘、读屏、自动化三方行为一致，带 `aria-expanded` 和明确 `aria-label`
- 头部左侧箭头指示方向：展开向下、收起向右（120ms 过渡）
- 折叠状态记在 localStorage，刷新后保持

### 泳道内排序
- 筛选栏新增「排序」下拉：默认顺序 / 按优先级 / 按截止日期 / 按最近更新
- 按优先级：紧急 → 高 → 普通 → 低，同级按截止日期
- 按截止日期：最早的在前，**没有截止日期的排最后**
- 排序只影响显示，不改文档顺序；选择记在 localStorage

### 卡片密度
状态 pill 从独占一行改为**跟在标题前面同一行**，「详情」按钮也并入该行：

```
[待验收] 修复导出超时的问题   [详情] [×]
[通过] [打回]        ← 只有待验收卡有这一行
● 主会话 chip
████████ 100%
```

### 标题裁切的真正原因
标题原来是 `<textarea>`：输入框不会自己长高，行数只能猜，猜少了就裁掉。现在默认渲染成文本块
（按内容自然换行，**物理上不可能裁切**），点一下才变成输入框编辑，失焦保存。
另外，「收起详情」（卡片折叠）与「收起详情」（长文本折叠）文案撞车，前者改为「收起」。

## 0.4.10

**泳道纵向排布 + 标题完整显示**

六列横排时每列只有 ~210px，标题被挤成几个字；再加上标题本身在数据里就被截断，卡片上根本看不出这张卡是什么任务。

### 布局
- 六种状态改为**从上到下的纵向泳道**（工作流顺序），每条泳道占满整行
- 泳道内卡片按宽度栅格排布（`auto-fill, minmax(460px, 1fr)`），宽屏一行两三张，窄屏一张
- 泳道内部滚动（上限 `62vh`）+ 每泳道分批渲染 25 张
- 空泳道弱化为虚线占位，只有真正有卡片的泳道才染色
- **归档区移到页面最底部**（资料 → 草案 → 泳道 → 记忆 → 归档）

### 标题（根因修复）
- 派生标题上限 **30 → 120 字**：原来从描述生成标题时被硬截到 30 字，完整内容留在「说明」里
- 生成/修复标题时**丢掉粘贴进来的链接**（`https://…` 不进标题）
- **老数据自动修复**：标题恰为 30 字且是说明前缀的卡片，加载时从说明重新生成标题
  （手写标题不会恰好是自己说明的前缀，所以不会误改）
- 标题框按标题长度自适应 1~6 行，不再被固定高度截断
- 标题下增加一行「说明」预览（仅当说明不是标题前缀时显示）

### 顺手修掉的布局 bug
- 长标题让「项目记忆」里关联任务的 chip 变成超宽 `nowrap` 元素，把记忆正文挤成 31px 宽的竖排文字、
  还把页面撑到 4000+ px：现在 chip 限宽 220px（记忆区 160px）+ 省略号，关联标题再截 32 字

## 0.4.9

**卡片排版适配几十上百个子任务**

一张卡原来把十几行控件全摊开（优先级、日期、标签、会话行含 4 个按钮、记录验证、下一步、详情、
验收动作），一张卡 200~300px 高。栏目里几十张卡时：页面无限拉长、找不到重点、看板失去"一眼总览"。

参考 GitHub Projects / Linear 的做法改：

- **卡片默认只显示 4 行**：状态 pill + 标题、关键 chips（优先级/截止/阻塞/待我验收/会话运行态）、
  进度条（有进度才显示）、`详情` 按钮；**其余控件全部收进「详情」**，点开是原来那套完整表单，
  再点「收起详情」折回
- **审批动作不藏**：待验收卡片上的 `通过`/`打回` 留在紧凑态（那是等人决策的动作）
- **每列内部滚动 + 列头吸顶**：列高 `calc(100vh - 380px)`，页面不再被长列拉长
- **分批渲染**：每列先渲染 25 张，多出来的显示「显示更多（还剩 N 张）」
- **项目记忆同样收紧**：单条超过 120 字的默认截断 +「展开全文」；整区先显示 6 条 +「显示更多」

## 0.4.8

**配色与层级重做：一眼能分出状态和层级**

原来全板一个表面：白色分区、白色卡片、白色栏目，所有非"已完成"的状态共用同一个灰 chip。
六个栏目长得一样，卡片和它的容器也长得一样，所以看上去"乱、看不出来"。

- **一个状态一个色**，并且每个色始终只表示一件事：
  `待规划` 中性灰 · `待办`/`进行中` 蓝 · `待验收` 琥珀 · `已完成` 绿 · `已失败` 红
- 同一种色出现在四处：卡片左侧的状态竖条、状态 pill（改为填充底色）、栏目头部的分隔线、
  栏目计数与圆点——颜色和状态因此可以互相对照
- **层级分开**：页面最裸，分区是浅灰抬升面，栏目按状态淡淡染色，卡片是最亮的一层（带描边与轻微投影，
  hover 抬起来）
- 空栏目不再染色（虚线占位），只有真有卡片的栏目才上色
- 进度条颜色跟随卡片状态；阻塞卡片改用红色描边 + 淡红底
- 长文本区（完成说明 / 验证项 / 交付物 / 验收说明）收进一个左侧带状态色的浅块里，
  连同 0.4.7 的折叠，卡片不再被一大段红字撑开
- 「验收说明」也纳入折叠（原来它单独摊在卡片上，是红字最长的一块）

## 0.4.7

**卡片上的长文本默认折叠，可展开、可再收起**

完成的卡片会摊开一大段：完成说明（真实项目里一两千字）、验证项、交付物、未验证项。一张卡就把整列占满，
后面的卡被挤到看不见。

- 详情的文字量超过阈值（合计 >200 字，或验证项 ≥3 条，或交付物 ≥4 个）时，**默认折叠**
- 折叠态只显示一行摘要：「详情已折叠：完成说明 1839 字 · 验证项 8 条 · 交付物 6 个」，加一个「展开详情」
- 展开后是原来的完整内容，底部有「收起详情」可以再折回去（按钮带 `aria-expanded`）
- 短卡片不受影响：内容少就不折叠，也没有多余按钮

## 0.4.6

**「派给会话」和「打开会话」合并成卡片上的一个按钮**

原来卡片中部有「派给会话」、会话行里另有一个「打开会话」，同一件事被拆成两个割裂的控件。
现在只有一个按钮，按状态换标签与行为：

- 还没绑定会话：「派给会话」→ 新建一个主会话 → 绑定到卡片 → 把派活提示词发进去 → 卡片置为进行中
- 已绑定会话但从未派过活（会话没收到看板上下文）：「派给会话」→ 直接把提示词发进已绑定的会话
- 已经派过活：「打开会话」→ 把界面切到那个会话（`uiWorkspace.openSession`），不重复发提示词
- 新建会话 + 派活是一个串行流程：派活使用新建返回的 sessionId；任一步失败都会在卡片上显示错误
- 会话行里的「打开会话」按钮删除（已合并到卡片按钮）；0.4.2 的「还没收到看板上下文」提示保留

**数据**
- 新增 `task.contextSentAt`：0 表示从没派过活，否则为派活成功的时间戳；数据版本保持 **12**
- 老文档里没有这个字段：卡片**已经绑定会话且不在「待规划/待办」**的，按"派过活"处理（否则现有卡片会全部
  退回「派给会话」、丢掉「打开会话」）；未绑会话或还停在待办的，仍算没派过

## 0.4.5

**「有未验证事项就转人工」改为默认勾选**

0.4.3 里它是默认关的，等于没解决问题：卡片带着"还没定的事"提交，照样自动判完成。

- `blockOnDebt` 默认改为 **true**：提交里只要还有 `pendingVerification`（agent 声明的未验证/待决策事项），
  自动验收就拒绝，卡片落「待验收」
- 想恢复旧行为（未验证只提示、不拦）可以把这一项关掉
- 老文档里没有这个字段的，读取时按默认 **开** 处理

配合上一条（0.4.4）：项目要显示 100%，必须所有卡片真正验收完。

## 0.4.4

**没验收的卡不再让项目显示 100%**

项目进度原本是「所有子任务 `progress` 的简单平均」。卡片退回「待验收」时 `progress` 仍是 100%，
于是项目条照样显示 100%（绿灯）——明明一件都还没验收。

- 规则改为：只有 `done` 的卡片计满 100；其余按自身进度、**最多计 99**
  → 项目只有在全部卡片都验收后才到 100%
- 项目色带：有「待验收」卡片就显示黄灯（原来只看平均值，会误报绿灯）
- 卡片上的进度条不变：它表达"这项工作做到哪了"，与"是否验收"是两件事

实测：一张卡在待验收、进度 100% 的项目，从 `100% / 绿` 变为 `99% / 黄`。

## 0.4.3

**让"还没决定"能拦住自动验收**

真实事故：一张「TB 单分析」卡，agent 提交了分析报告（8 条验证项全 pass、6 个交付物都在磁盘上），
自动验收直接判「已完成」——但人还没决定"要不要在这个子任务里修"。根因两条，都修了：

- **卡片级「需要我验收」开关补上了界面**：`task.requireHuman` 一直有效（置 true 必转人工），
  但界面上没有控件能打开它。现在卡片「阻塞」旁有复选框，勾上后卡片显示「待我验收」
- **新增项目规则 `blockOnDebt`（默认关）**：有未验证/待决策事项就转人工。
  以前 `verificationDebt` 只进 `warnings` 不阻断，卡片上明明记着"还有事没定"也照样自动通过
- `greenlight_acceptance` 可读写 `blockOnDebt`；`greenlight_task_update` 新增 `requireHuman` 参数
- `greenlight_task_submit` 描述引导 agent：还有没定的事、或某项没验证，要写进 `pendingVerification`，
  不要用一句完成说明盖过去

## 0.4.2

**绑定了会话但还没派活时，卡片会提示**
- 卡片会话行下方出现一行提示：「这个会话还没收到看板上下文（资料、卡片 id），点「派给会话」发送」
- 判据是「已绑定会话 + 卡片还在待办」：`新建主会话` 只把 id 写到卡片上，不会给会话任何上下文，
  卡片就一直停在这里；点一次「派给会话」后卡片进入「进行中」，提示自动消失
- 起因：真实使用时用「新建主会话」绑卡，会话里手打需求就开始干活，看板资料与记忆完全没被用上，
  卡片也一直停在待办

## 0.4.1

**派活提示词补上看板上下文**
- 提示词现在带 `projectId` 与 `taskId`：会话里的 agent 能直接更新**这一张**卡，
  不用靠标题去猜哪张是它
- 明确告诉它该调哪些工具：开工 `greenlight_task_update`（置 running）、
  交付 `greenlight_task_submit`（完成说明 + 验证项 + 交付物）、补资料 `greenlight_materials`、
  记结论 `greenlight_memory_add`，并写明**不要自己把卡片标成 done**
- 起因：真实项目里用「新建主会话」绑定卡片后，会话里的 agent 完全不知道看板存在，
  卡片一直停在「待办」。现在「派给会话」这条路径会把卡片 id 和工具说明一并送过去

## 0.4.0

**项目资料简化成一个文本框**
- 「项目资料」现在就是一个多行文本框：文档路径、约定、链接都写在这一段里，**输入即保存**
  （本地立即生效，600ms 防抖后写 Host，连续输入只发一次）
- 删除：资料条目列表、`链接/约定/其它` 三种类型、行内编辑、「扫描材料」、失效标记、
  卡片上的「引用资料」chips、`greenlight_reference` 与 `greenlight_intake` 两个工具
- 新增 `greenlight_materials`：agent 直接写整段资料文本
- 工具 17 → **16**

**数据**
- 数据版本 11 → **12**：`project.materials` 为一段文本；`project.references`、`task.refs`、
  `plan.items[].refs` 移除
- 旧文档（v9/v10/v11）读取时把条目合并成文本行，不丢内容；已有非空文本则保持原样

## 0.3.0

**从材料开工**
- 材料入口：在「项目资料」里粘贴本地路径或链接（一行一个）→「扫描材料」。
  目录递归展开，自动跳过 `.git`、`node_modules`、`dist`、`build`、`out`、`target`、
  `coverage`、`.next`、`vendor`、`__pycache__`；每个输入目录最多收 200 个文件；
  路径按项目根目录记为相对路径；扫不到的报「未找到」，已存在的报「跳过重复」
- AI 拆解：agent 读材料后用 `greenlight_intake` 把文件/链接收进项目资料，
  再用 `greenlight_plan_set` 写一份**拆解草案**——草案只是提案，不建卡
- 草案卡片（位于项目资料与子任务之间）：显示摘要、每项标题/说明/引用数，可
  **编辑**（改摘要、改标题与说明、删项、加项，保存走 `plan.set`）、
  **全部落卡**（`plan.apply`，重名任务自动跳过）、**丢弃草案**（需确认）
- 编辑保存会保留界面上看不到的字段（`refs` / `deliverables` / `tags` / `priority`），
  所以 AI 给的引用不会因为改了个标题就丢

**工具**
- 新增 `greenlight_intake`（扫描路径/链接，默认 dryRun 只报告）、`greenlight_plan_set`、
  `greenlight_plan_apply`；工具总数 14 → **17**

**数据**
- 数据版本 10 → **11**：`project.plan`（null 或草案）；老文档读取时自动补 `null`
- `POST /greenlight/ops` 响应新增可选的 `results` 数组（intake 的 added/missing/skipped、
  plan.apply 的 created/skippedTitles），旧客户端忽略即可

## 0.2.1

发布链路本身的变化，功能与 0.2.0 一致。

- 发布改由 GitHub Actions 用 **Trusted Publishing**（OIDC）完成：推 `v*` tag 即发布，
  不再需要长期 npm token，也不需要 2FA 验证码
- 发布带 **provenance** 证明（npm 页面上可见来源），消费者可验证这个包确实由本仓库的
  这条工作流构建
- 工作流会先校验 tag 与 `package.json` 版本一致，再跑宿主与客户端两套测试，最后才发布

## 0.2.0

**Typed references (breaking)**
- The free-text shared body and the reference-entry list are one typed list now:
  `project.references[]` holds `link` entries (a path or URL the Host re-checks, marks stale
  and cards can point at) and `note` entries (convention text that is never probed), plus a third
  `other` kind for anything that fits neither (an external system, a verbal agreement): free text,
  also never re-checked
- Old documents migrate on read: `project.shared` becomes a `note` named 项目说明 at the top,
  `project.sharedEntries` becomes `link` entries that keep their ids, so card `refs` keep working
- Tools: `greenlight_shared_set` and `greenlight_shared_entry` are replaced by
  `greenlight_reference` (list / add / update / remove); the tool count drops from 15 to 14
- The Host still accepts the old operation names (`project.setShared`, `sharedEntry.*`) so an
  older client does not break mid-upgrade

**Board**
- The panel is called 绿灯看板 / Greenlight Board, with a traffic-light mark whose green lamp is lit
- The project rail collapses from a single icon beside the title; collapsed it renders nothing at
  all, the content takes the full width, and the state is remembered per browser
- A reference row can be edited in place (kind, name, value, description) instead of only
  added and deleted
- The empty project rail no longer prints a hint; the new-project field is the affordance

**Fixes**
- A batch that patched deliverables and submitted in one request probed against the document from
  before the patch, so the deliverables looked unverifiable (probes now follow batch order)
- Whole-document imports and replacements park the previous file first
  (`board.json.backup-<stamp>-before-replace`, newest ten kept)
- Restoring archived cards rebuilt a project without its `references`
- Socket integration tests skip instead of failing on hosts that deny loopback TCP

## 0.1.0

First public release.

**Acceptance engine**
- Automatic acceptance: a card closes itself when its evidence, claims and deliverables check out;
  anything unverifiable escalates to a human with a concrete reason
- Real deliverable verification against the filesystem: relative paths resolve against the project
  root, directories and empty files count as missing, an unset root escalates instead of guessing
- Verification layers (`static` / `unit` / `build` / `host` / `device`) with per-project
  `requiredLayers`, so "it compiled" never looks like "it ran on the device"
- Per-card claims `{ what, how, layer, outcome }`; a passing claim must say how it was checked
- Configurable rules: require evidence, require deliverables, verify deliverables, require a Session,
  require a verified claim
- Verification debt: unverified items stay visible instead of silently disappearing
- Acceptance verdicts split blockers from warnings, so small gaps do not escalate whole cards
- Column gates can require evidence or deliverables before a card enters review

**Board**
- Projects → subtasks; each subtask can own a main Session and be dispatched with one click
- Per-project shared notes, reference entries and memory; references are re-probed and flagged stale
- Decision anchor: requirement digest, key decisions, open risks, deviations
- Per-card next action, reused as the opening line of a dispatch prompt
- Card history (moves, acceptances, escalations, claims, reviews) and independent review records
- `greenlight_preview` dry-runs operations without writing anything
- Six columns with drag and drop, search and filters, priority, due date, tags, templates
- 8-second undo, 7-day trash, and confirmation for every delete, archive, import and purge
- Cold-storage archive in a separate file, restorable at any time
- Chinese and English UI, SSE live updates, JSON import/export
- 15 `greenlight_*` tools for agents

**Storage**
- Atomic writes: temp file, `fsync`, read-back comparison, rename
- Corrupt documents are preserved as a backup instead of being overwritten
- Serialized mutations with revision checks, so concurrent writes cannot lose updates

**Tests**
- 93 host tests and 259 client render checks