/**
 * Greenlight board — browser half.
 *
 * The left sidebar entry and the page it opens are separate registrations:
 * `sidebar.panellist` supplies the icon inside the sidebar's own row button
 * (the shell owns that button, its label, and its selected state), and `main`
 * keyed by the same id supplies the page. `ctx.layout.selectPanel(null)` — the
 * page's Back control — returns to the Conversation, and the sidebar's session
 * list stays reachable the whole time.
 *
 * Data model: projects, each holding subtasks and a shared memory log. A
 * subtask starts from a description and gets a title derived from it (the
 * title stays editable, and once the subtask owns a Session the Session's own
 * title can name it instead). Every subtask carries a completion percentage
 * and a blocked flag; a project's completion is the average of its subtasks
 * and its color follows that average (green / yellow / red), with any blocked
 * subtask forcing red. Memory entries belong to the project — subtasks of one
 * project share that context — and an entry may name the subtask it came from.
 *
 * A subtask can own one real Session: creating it goes through
 * `ctx.sessions.create`, opening it goes through `ctx.uiWorkspace.openSession`,
 * and its title plus running state are read from the Session list. The board's
 * own document stays in this browser's local storage and is never read from a
 * Session, a Host service, or a model request.
 */

window.__ModuleLoader__.load({
  id: 'dsh-greenlight',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Client locale namespace owned by this plugin. */
    const NS = 'greenlight'
    /** Package identity: prefixes the slot ids this plugin owns. */
    const PACKAGE_NAME = 'dsh-greenlight'
    /** Shared by the sidebar entry and the main page it opens; package-prefixed like the Loader row. */
    const PANEL_ID = PACKAGE_NAME + ':board'
    /** Local storage key of the board document (kept across versions so it migrates in place). */
    const STORAGE_KEY = 'dsh.greenlight.v1'
    /** Document version written back to storage; it mirrors the Host document shape. */
    const DOC_VERSION = 12
    /** Subtask priorities, low to high. */
    const PRIORITIES = ['low', 'normal', 'high', 'urgent']
    /** How long a removed card stays restorable (mirrors the Host rule). */
    const TRASH_KEEP_MS = 7 * 24 * 60 * 60 * 1000
    /** Interval of the opt-in auto dispatcher. */
    const AUTO_DISPATCH_MS = 20000
    /** How long the board waits for a split request to come back as a draft. */
    const SPLIT_TIMEOUT_MS = 600000

    /** Local key remembering whether auto dispatch is on. */
    const AUTO_DISPATCH_KEY = 'dsh.greenlight.autoDispatch'
    /** Host route that returns the authoritative board. */
    /** Verification layers, coarsest to strictest; mirrors the Host vocabulary. */
    const LAYERS = ['static', 'unit', 'build', 'host', 'physical']

    /** Host route that serves the current board document. */
    const HOST_STATE_PATH = '/greenlight/state'
    /** Host route that applies queued operations. */
    /** Host route that serves cold-stored cards. */
    const HOST_ARCHIVE_PATH = '/greenlight/archive'

    /** Host route that applies queued operations. */
    const HOST_OPS_PATH = '/greenlight/ops'
    /** Header the Host requires on writes; a cross-origin page cannot set it silently. */
    const HOST_GUARD_HEADER = 'x-greenlight'
    /** Operations merged into one pending write instead of queueing behind it. */
    const COALESCED_OPS = ['task.patch', 'project.rename', 'project.setMaterials']
    /** Wait before a queued batch is sent, so a typing burst costs one request. */
    const FLUSH_DELAY_MS = 140
    /**
     * Wait after the last materials keystroke before the text is written to the
     * Host. This is deliberately a "you stopped writing" window rather than a
     * "you paused for a moment" one: project material is prose, a save lands
     * between two sentences, and every save is a whole block replaced. Leaving
     * the field writes immediately (a blur is a finished thought), so the wait
     * only costs anything while the box still has the caret.
     */
    const MATERIALS_DEBOUNCE_MS = 1200
    /**
     * Wait after the last title keystroke before the name is written to the Host.
     * A title is one short line rather than a page of prose, but it is edited the
     * same way - one character at a time - and writing it on every keystroke made
     * the card stutter: each character became an operation, a Host revision and a
     * layout round trip. Same window as the materials text, because the rule the
     * user asked for is the same one: save when the writing stops, not when the
     * caret pauses. Leaving the field writes immediately.
     */
    const TITLE_DEBOUNCE_MS = 1200
    /** Retry delays after a transport failure, in milliseconds. */
    const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000]
    /** How often this surface checks the Host document without a live stream. */
    const POLL_INTERVAL_MS = 4000
    /** Host route that streams revision notifications. */
    const HOST_EVENTS_PATH = '/greenlight/events'
    /** Poll interval while a live event stream is connected. */
    const SSE_FALLBACK_POLL_MS = 15000
    /** How long a deleted card can be restored. */
    const UNDO_WINDOW_MS = 8000
    /** Subtask columns, in board order. */
    const STATUS_ORDER = ['backlog', 'todo', 'running', 'review', 'done', 'failed']
    /** Cards a column renders before the rest wait behind a "show more" button. */
    const PAGE = 25
    // Sorting and lane folding are board-level preferences, remembered per browser.
    
const SORT_MODES = ['default', 'priority', 'due', 'updated']
    
const SORT_KEY = 'dsh.greenlight.sort'
    
const LANES_KEY = 'dsh.greenlight.collapsedLanes'
    
const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 }
    /** Columns a card flows through when advanced; `failed` is a resting column. */
    const ADVANCE_PATH = ['backlog', 'todo', 'running', 'review', 'done']
    /** Longest title derived from a description. */
    const MAX_DERIVED_TITLE = 120
    /** How many Sessions the "link an existing Session" menu lists. */
    const SESSION_OPTION_LIMIT = 60
    /** A draft plan holds at most this many items; the Host accepts no more. */
    const MAX_PLAN_ITEMS = 50
    /** A draft item title is bounded like a subtask title. */
    const MAX_PLAN_TITLE = 200
    /** How much of an item note the draft card shows before cutting it. */
    const PLAN_NOTE_PREVIEW = 80
// One memory entry can be a paragraph; the list shows the opening of it and the
// rest on demand. The list itself is paged so a long history does not bury the board.
const MEMORY_PREVIEW = 120
const MEMORY_PAGE = 6
    /** Longest materials text a project holds; the Host truncates at the same length. */
    const MAX_MATERIALS_LENGTH = 20000

    const zh = {
      'panel.label': '绿灯看板',
      'page.title': '绿灯看板',
      'page.subtitle': '按项目拆任务，每个子任务可绑定一个主会话。能核对的自动通过（绿灯），核不了的才转人工（黄灯）；项目内资料与记忆。',
      'page.back': '返回对话',
      'sync.connecting': '连接中…',
      'sync.synced': '已同步',
      'sync.pending': '同步中…',
      'sync.offline': '离线，稍后重试',
      'sync.local': '本地模式',
      'sync.conflict': '有改动未同步',
      'sync.conflictHint': '%s 条改动与 Host 冲突，未写入',
      'sync.retry': '重试',
      'sync.discard': '丢弃并采用 Host 版本',
      'sync.recovered': '检测到损坏的看板文件：已另存备份，并以空看板启动',
      'task.dispatchBadWorkspace': '绑定的工作区已不存在，未发送提示词',
      'rail.title': '项目',
      'rail.collapse': '收起项目栏',
      'rail.expand': '展开项目栏',
      'rail.countUnit': '个子任务',
      'rail.new': '新建项目',
      'rail.create': '创建',
      'rail.missingName': '请先填写项目名称',
      'rail.moveUp': '上移',
      'rail.moveDown': '下移',
      'rail.moveUpHint': '往上挪一格（项目栏用你排的顺序，不按新建时间）',
      'rail.moveDownHint': '往下挪一格（项目栏用你排的顺序，不按新建时间）',
      'detail.empty': '左侧还没有项目。先在左侧新建一个项目，再往里添加子任务。',
      'detail.name': '项目名称',
      'detail.untitled': '未命名项目',
      'detail.progress': '完成度',
      'detail.deleteProject': '删除项目',
      'detail.copyProject': '复制项目',
      'detail.copySuffix': '副本',
      'detail.copyName': '新项目名称',
      'detail.copyMaterials': '项目资料',
      'detail.copyTasks': '子任务',
      'detail.copySettings': '验收设置',
      'detail.copyMemory': '项目记忆',
      'detail.copyAnchor': '决策锚点',
      'detail.copyConfirm': '创建副本',
      'detail.copyCancel': '取消',
      'detail.deleteProjectConfirm': '删除项目「%s」？\n\n该项目下的子任务和项目记忆都会一起删除。',
      'materials.section': '项目资料',
      'materials.placeholder': '例：docs/需求.md、接口文档链接、先评审再实现',
      'materials.saved': '已保存',
      'materials.typing': '输入中…',
      'plan.section': '拆解草案',
      'plan.countUnit': '项',
      'plan.apply': '全部落卡',
      'plan.discard': '丢弃草案',
      'plan.edit': '编辑草案',
      'plan.save': '保存草案',
      'plan.cancel': '取消编辑',
      'plan.addItem': '添加一项',
      'plan.itemTitle': '任务标题',
      'plan.itemNote': '说明（可选）',
      'plan.summary': '拆解说明',
      'plan.deleteItem': '删除这一项',
      'plan.saveFailed': '草案至少需要一项非空标题',
      'plan.split': '拆解子任务',
      'plan.splittingShort': '拆解中…',
      'plan.splitting': 'AI 正在拆解，草案写好后会出现在这里（也可以打开新会话看它的过程）。',
      'plan.splitHint': '把输入框里的内容交给 AI，分析成多条子任务草案',
      'plan.splitFailed': '拆解失败',
      'plan.splitTimeout': '等了 10 分钟还没收到草案。可以打开新会话看看 AI 在做什么，或再点一次',
      'plan.splitUnavailable': '当前环境没有会话服务，无法发起拆解',
      'confirm.discardPlan': '丢弃拆解草案？',
      'confirm.discardPlanBody': '草案会被清空，之后可以让 AI 重新生成。',
      'confirm.discardPlanAction': '丢弃',
      'tone.red': '异常',
      'tone.yellow': '推进中',
      'tone.green': '顺利',
      'tone.idle': '未开始',
      'task.section': '子任务',
      'task.sectionHint': '每个子任务可以拥有一个主会话',
      'task.describe': '任务描述（自动生成标题）',
      'task.add': '添加子任务',
      'task.empty': '这个项目还没有子任务。',
      'task.title': '子任务标题',
      'task.untitled': '未命名子任务',
      'task.note': '任务说明（可选）',
      'task.blocked': '阻塞',
      'task.blockedHint': '标记后：项目显示为异常、不参与自动派发、不会自动验收通过',
      'task.requireHuman': '需要我验收',
      'task.requireHumanHint': '勾选后：即使自动验收的规则都满足，也要你点「通过」才完成',
      'task.requireHumanChip': '待我验收',
      'task.staleSync': '信息过时-同步',
      'task.staleSyncing': '同步中…',
      'task.staleHint': '这张卡的完成说明早于会话的最后一轮：提交之后会话又跑过，结论可能已经变了。点这里让会话把最新结论重新提交到这张卡（旧内容会保留）',
      'task.resubmitNoSession': '这张卡还没有绑定会话，先绑定或派活',
      'task.resubmitFailed': '发不出同步的提示词',
      'task.delete': '删除子任务',
      'task.linkedMemory': '条记忆',
      'task.done': '已完成',
      'status.backlog': '待规划',
      'status.todo': '待办',
      'status.running': '进行中',
      'status.review': '待验收',
      'status.done': '已完成',
      'status.failed': '已失败',
      'column.empty': '空',
      'column.more': '显示更多（还剩 %s 张）',
      'task.advance': '推进到下一列',
      'task.confirmReview': '通过',
      'task.acceptedAuto': '自动通过',
      'task.acceptedHuman': '人工通过',
      'task.acceptanceBlocked': '自动验收未通过',
      'project.acceptance': '验收方式',
      'project.modeAuto': '全自动验收',
      'project.modeAutoDebt': '自动验收，未验证转人工',
      'project.modeHuman': '全部人工验收',
      'project.modeHint.auto': '规则全部满足就自动通过，有未验证事项也照样通过',
      'project.modeHint.autoDebt': '规则全部满足就自动通过；只要还有未验证事项，就交给你决定',
      'project.modeHint.human': '所有完成都需人工点「通过」',
      'rules.title': '自动验收规则',
      'rules.requireEvidence': '需要完成说明',
      'rules.requireDeliverables': '需要交付物',
      'rules.verifyDeliverables': '校验交付物文件',
      'rules.requireSession': '需要绑定会话',
      'rules.missing': '交付物缺失',
      'task.deliverables': '交付物',
      'task.detailsHidden': '详情已折叠：%s',
      'task.detailEvidence': '完成说明 %s 字',
      'task.detailReason': '验收说明 %s 字',
      'task.detailClaims': '验证项 %s 条',
      'task.detailDeliverables': '交付物 %s 个',
      'task.detailDebt': '未验证 %s 项',
      'task.detailsShow': '展开详情',
      'task.detailsHide': '收起详情',
      'task.details': '详情',
      'task.collapseDetails': '收起',
      'task.evidence': '完成说明',
      'task.next': '下一步',
      'task.nextPlaceholder': '下一步做什么',
      'task.claims': '验证项',
      'task.claimAdd': '记录验证',
      'task.claimOutcome': '结论',
      'task.claimPass': '通过',
      'task.claimFail': '失败',
      'task.claimUnverified': '未验证',
      'task.claimSubmit': '加入',
      'task.archive': '归档',
      'archive.title': '归档区',
      'archive.empty': '还没有归档的卡片',
      'archive.hint': '验收通过的卡片点标题行的「归档」移到这里；归档不删除，随时可以恢复',
      'archive.restore': '恢复',
      'archive.count': '张',
      'task.claimWhat': '验证了什么',
      'task.claimHow': '怎么验证的',
      'task.claimLayer': '层级',
      'task.debt': '验证债',
      'task.layer.static': '静态',
      'task.layer.unit': '单测',
      'task.layer.build': '构建',
      'task.layer.host': '本机',
      'task.layer.physical': '真机',
      'task.events': '轨迹',
      'anchor.title': '决策锚点',
      'anchor.digest': '需求摘要',
      'anchor.decisions': '关键决策',
      'anchor.risks': '未解决风险',
      'board.recheck': '复查交付物',
      'task.rejectReview': '打回',
      'task.rejectReason': '打回原因（必填）',
      'task.rejectSubmit': '确认打回',
      'task.rejectCancel': '取消',
      'task.reopen': '重新打开',
      'task.dispatch': '派给会话',
      'task.dispatching': '派发中…',
      'task.dispatchFailed': '派活失败',
      'task.dispatchDone': '已派发',
      'task.reviewHint': '执行方不能自己结账：需要人点通过才完成',
      'undo.deleted': '已删除「%s」',
      'confirm.cancel': '取消',
      'confirm.delete': '删除',
      'confirm.archive': '归档',
      'confirm.purge': '清空',
      'confirm.deleteProject': '删除项目「%s」？',
      'confirm.deleteProjectBody': '项目下的子任务、项目记忆和项目资料会一起删除，无法撤销。',
      'confirm.projectTasks': '子任务：%s 个',
      'confirm.projectMemory': '项目记忆：%s 条',
      'confirm.deleteTask': '删除子任务「%s」？',
      'confirm.deleteTaskBody': '删除后会进入回收站，可以恢复。',
      'confirm.deleteMemory': '删除这条项目记忆？',
      'confirm.purgeTrash': '清空回收站？',
      'confirm.purgeTrashBody': '回收站里的子任务会被永久删除，无法恢复。',
      'confirm.import': '导入会覆盖当前看板？',
      'confirm.importBody': '当前看板上的所有项目和子任务会被导入文件替换。建议先导出备份。',
      'confirm.importCount': '导入后将包含：%s 个项目',
      'confirm.importAction': '覆盖导入',
      'confirm.archiveTask': '把「%s」移入归档？',
      'confirm.archiveTaskBody': '归档的卡片会离开看板，之后可以在底部归档区恢复。',
      'confirm.discard': '丢弃未同步的改动？',
      'confirm.discardBody': '这些改动还没有写入 Host，丢弃后无法找回。',
      'confirm.discardAction': '丢弃',
      'task.archiveHint': '移入归档区，可随时恢复',
      'trash.hintCount': '%s 张卡片在这里，可以恢复。',
      'task.nextLabelHint': '下一步',
      'undo.action': '撤销',
      'undo.hint': '撤销后卡片回到原列',
      'task.priority': '优先级',
      'priority.low': '低',
      'priority.normal': '普通',
      'priority.high': '高',
      'priority.urgent': '紧急',
      'task.due': '截止',
      'task.overdue': '逾期',
      'task.back': '退回上一列',
      'filter.search': '搜索任务…',
      'filter.all': '全部',
      'filter.overdue': '只看逾期',
      'filter.blocked': '只看阻塞',
      'filter.clear': '清除筛选',
      'filter.result': '筛选后 %s 项',
      'filter.sort': '排序',
      'sort.default': '默认顺序',
      'sort.priority': '按优先级',
      'sort.due': '按截止日期',
      'sort.updated': '按最近更新',
      'column.collapse': '收起这条泳道',
      'column.expand': '展开这条泳道',
      'filter.none': '没有符合条件的任务',
      'task.tags': '标签',
      'task.tagsPlaceholder': '用逗号分隔',
      'trash.section': '回收站',
      'trash.hint': '删除的卡片保留 7 天，可恢复',
      'trash.empty': '回收站是空的',
      'trash.restore': '恢复',
      'trash.purge': '清空回收站',
      'export.action': '导出',
      'import.action': '导入',
      'import.confirm': '导入会替换当前看板，确定吗？',
      'import.failed': '导入失败：文件不是有效的看板数据',
      'auto.toggle': '自动派发',
      'auto.hint': '每隔 20 秒把「待办」且已绑定会话的卡片派出去',
      'task.session': '主会话',
      'task.sessionNone': '尚未绑定主会话',
      'task.switchSession': '切换会话',
      'task.workspace': '工作区',
      'task.workspaceAuto': '自动（Host 列表第一个）',
      'task.workspaceHint': '这次派活会在这个工作区里新建会话',
      'task.sessionGone': '会话已归档',
      'task.sessionGoneHint': '该子会话已被归档，无法打开；请重新绑定一个会话',
      'task.noSessions': '暂无可关联的会话',
      'task.openSession': '打开会话',
      'task.running': '运行中',
      'task.idle': '空闲',
      'task.contextMissing': '这个会话还没收到看板上下文（资料、卡片 id），点「派给会话」发送',
      'memory.section': '项目记忆',
      'memory.hint': '同一项目的子任务共享这段上下文；条目可关联到某个子任务。',
      'memory.placeholder': '记录约定、结论、待确认点…',
      'memory.link': '关联子任务',
      'memory.noLink': '不关联子任务',
      'memory.add': '记录',
      'memory.empty': '还没有记忆条目。',
      'memory.delete': '删除记忆',
      'memory.edit': '点击编辑',
      'memory.save': '保存',
      'memory.expand': '展开全文',
      'memory.collapse': '收起',
      'memory.more': '显示更多（还剩 %s 条）',
      'memory.hidden': '已截断',
    }

    const en = {
      'panel.label': 'Greenlight Board',
      'page.title': 'Greenlight Board',
      'page.subtitle': 'Work splits into projects and subtasks, each subtask can own a main Session. What can be checked closes itself on a green light; what cannot asks a human. Projects share materials and memory.',
      'page.back': 'Back to conversation',
      'sync.connecting': 'Connecting…',
      'sync.synced': 'Synced',
      'sync.pending': 'Syncing…',
      'sync.offline': 'Offline, retrying',
      'sync.local': 'Local only',
      'sync.conflict': 'Unsynced changes',
      'sync.conflictHint': '%s changes conflict with the Host and were not written',
      'sync.retry': 'Retry',
      'sync.discard': 'Discard and take the Host version',
      'sync.recovered': 'The board file could not be read: it was set aside as a backup and the board started empty',
      'task.dispatchBadWorkspace': 'The pinned workspace no longer exists; nothing was sent',
      'rail.title': 'Projects',
      'rail.collapse': 'Collapse the project rail',
      'rail.expand': 'Expand the project rail',
      'rail.countUnit': 'subtasks',
      'rail.new': 'New project',
      'rail.create': 'Create',
      'rail.missingName': 'Enter a project name first',
      'rail.moveUp': 'Move up',
      'rail.moveDown': 'Move down',
      'rail.moveUpHint': 'Move one place up (the rail keeps your order, not the order projects were created)',
      'rail.moveDownHint': 'Move one place down (the rail keeps your order, not the order projects were created)',
      'detail.empty': 'No projects yet. Create one on the left, then add subtasks to it.',
      'detail.name': 'Project name',
      'detail.untitled': 'Untitled project',
      'detail.progress': 'Completion',
      'detail.deleteProject': 'Delete project',
      'detail.copyProject': 'Copy project',
      'detail.copySuffix': 'copy',
      'detail.copyName': 'New project name',
      'detail.copyMaterials': 'Project materials',
      'detail.copyTasks': 'Subtasks',
      'detail.copySettings': 'Acceptance settings',
      'detail.copyMemory': 'Project memory',
      'detail.copyAnchor': 'Decision anchor',
      'detail.copyConfirm': 'Create copy',
      'detail.copyCancel': 'Cancel',
      'detail.deleteProjectConfirm': 'Delete the project "%s"?\n\nIts subtasks and project memory are deleted with it.',
      'materials.section': 'Project materials',
      'materials.placeholder': 'e.g. docs/spec.md, an API doc link, review before implementing',
      'materials.saved': 'Saved',
      'materials.typing': 'Typing…',
      'plan.section': 'Draft plan',
      'plan.countUnit': 'items',
      'plan.apply': 'Create all cards',
      'plan.discard': 'Discard draft',
      'plan.edit': 'Edit draft',
      'plan.save': 'Save draft',
      'plan.cancel': 'Cancel editing',
      'plan.addItem': 'Add item',
      'plan.itemTitle': 'Card title',
      'plan.itemNote': 'Note (optional)',
      'plan.summary': 'What this plan covers',
      'plan.deleteItem': 'Remove this item',
      'plan.saveFailed': 'A draft needs at least one non-empty title',
      'plan.split': 'Split into subtasks',
      'plan.splittingShort': 'Splitting…',
      'plan.splitting': 'The agent is splitting this. The draft lands here when it is done (open the new Session to watch it).',
      'plan.splitHint': 'Hand the text to an agent and get several subtask drafts back',
      'plan.splitFailed': 'Split failed',
      'plan.splitTimeout': 'No draft after ten minutes. Open the new Session to see what the agent is doing, or try again',
      'plan.splitUnavailable': 'No Session service in this environment, so the split cannot start',
      'confirm.discardPlan': 'Discard the draft plan?',
      'confirm.discardPlanBody': 'The draft is cleared; the AI can generate a new one later.',
      'confirm.discardPlanAction': 'Discard',
      'tone.red': 'At risk',
      'tone.yellow': 'In progress',
      'tone.green': 'On track',
      'tone.idle': 'Not started',
      'task.section': 'Subtasks',
      'task.sectionHint': 'each subtask can own one main Session',
      'task.describe': 'Describe the task (title is derived)',
      'task.add': 'Add subtask',
      'task.empty': 'This project has no subtasks yet.',
      'task.title': 'Subtask title',
      'task.untitled': 'Untitled subtask',
      'task.note': 'Task description (optional)',
      'task.blocked': 'Blocked',
      'task.blockedHint': 'While checked: the project reads abnormal, auto dispatch skips the card, and auto acceptance never passes it',
      'task.requireHuman': 'Needs my acceptance',
      'task.requireHumanHint': 'While checked: even when every automatic rule passes, the card waits for your 通过 click',
      'task.requireHumanChip': 'Awaiting me',
      'task.staleSync': 'Out of date · sync',
      'task.staleSyncing': 'Syncing…',
      'task.staleHint': 'The report on this card predates the Session\u2019s last round: it kept working after submitting, so the conclusions may have moved on. Click to ask it to submit the newest conclusions to this card (the old text is kept)',
      'task.resubmitNoSession': 'This card has no Session yet; bind or dispatch one first',
      'task.resubmitFailed': 'Could not send the sync request',
      'task.delete': 'Delete subtask',
      'task.linkedMemory': 'memory entries',
      'task.done': 'Done',
      'status.backlog': 'Backlog',
      'status.todo': 'To do',
      'status.running': 'In progress',
      'status.review': 'In review',
      'status.done': 'Done',
      'status.failed': 'Failed',
      'column.empty': 'Empty',
      'column.more': 'Show %s more',
      'task.advance': 'Move to the next column',
      'task.confirmReview': 'Accept',
      'task.acceptedAuto': 'Auto-accepted',
      'task.acceptedHuman': 'Accepted by you',
      'task.acceptanceBlocked': 'Automatic acceptance failed',
      'project.acceptance': 'Acceptance',
      'project.modeAuto': 'Fully automatic',
      'project.modeAutoDebt': 'Automatic, unverified comes to me',
      'project.modeHuman': 'All manual',
      'project.modeHint.auto': 'Every rule met closes the card, even with unverified items left',
      'project.modeHint.autoDebt': 'Every rule met closes the card; anything unverified comes to you',
      'project.modeHint.human': 'Every completion needs your approval',
      'rules.title': 'Automatic acceptance rules',
      'rules.requireEvidence': 'Requires a completion note',
      'rules.requireDeliverables': 'Requires deliverables',
      'rules.verifyDeliverables': 'Verifies deliverable files',
      'rules.requireSession': 'Requires a Session',
      'rules.missing': 'Missing deliverables',
      'task.deliverables': 'Deliverables',
      'task.detailsHidden': 'Details collapsed: %s',
      'task.detailEvidence': 'note %s chars',
      'task.detailReason': 'review note %s chars',
      'task.detailClaims': '%s checks',
      'task.detailDeliverables': '%s deliverables',
      'task.detailDebt': '%s unverified',
      'task.detailsShow': 'Show details',
      'task.detailsHide': 'Hide details',
      'task.details': 'Details',
      'task.collapseDetails': 'Collapse',
      'task.evidence': 'Completion note',
      'task.next': 'Next',
      'task.nextPlaceholder': 'What happens next',
      'task.claims': 'Checks',
      'task.claimAdd': 'Record a check',
      'task.claimOutcome': 'Outcome',
      'task.claimPass': 'pass',
      'task.claimFail': 'fail',
      'task.claimUnverified': 'unverified',
      'task.claimSubmit': 'Add',
      'task.archive': 'Archive',
      'archive.title': 'Archive',
      'archive.empty': 'Nothing archived yet',
      'archive.hint': 'Accepted cards move here with Archive on the card; archiving deletes nothing and can be undone',
      'archive.restore': 'Restore',
      'archive.count': 'cards',
      'task.claimWhat': 'What you checked',
      'task.claimHow': 'How you checked it',
      'task.claimLayer': 'Layer',
      'task.debt': 'Unverified',
      'task.layer.static': 'static',
      'task.layer.unit': 'unit',
      'task.layer.build': 'build',
      'task.layer.host': 'host',
      'task.layer.physical': 'device',
      'task.events': 'History',
      'anchor.title': 'Decision anchor',
      'anchor.digest': 'Requirement',
      'anchor.decisions': 'Key decisions',
      'anchor.risks': 'Open risks',
      'board.recheck': 'Recheck deliverables',
      'task.rejectReview': 'Reject',
      'task.rejectReason': 'Reason for rejection (required)',
      'task.rejectSubmit': 'Reject',
      'task.rejectCancel': 'Cancel',
      'task.reopen': 'Reopen',
      'task.dispatch': 'Dispatch to Session',
      'task.dispatching': 'Dispatching…',
      'task.dispatchFailed': 'Dispatch failed',
      'task.dispatchDone': 'Dispatched',
      'task.reviewHint': 'The runner cannot close its own card: a human accepts it',
      'undo.deleted': 'Deleted “%s”',
      'confirm.cancel': 'Cancel',
      'confirm.delete': 'Delete',
      'confirm.archive': 'Archive',
      'confirm.purge': 'Empty',
      'confirm.deleteProject': 'Delete the project "%s"?',
      'confirm.deleteProjectBody': 'Its subtasks, project memory and materials are deleted with it. This cannot be undone.',
      'confirm.projectTasks': 'Subtasks: %s',
      'confirm.projectMemory': 'Memory entries: %s',
      'confirm.deleteTask': 'Delete the subtask "%s"?',
      'confirm.deleteTaskBody': 'It moves to the trash and can be restored.',
      'confirm.deleteMemory': 'Delete this project memory entry?',
      'confirm.purgeTrash': 'Empty the trash?',
      'confirm.purgeTrashBody': 'Trashed subtasks are deleted permanently and cannot be restored.',
      'confirm.import': 'Importing replaces the whole board?',
      'confirm.importBody': 'Every project and subtask on this board is replaced by the imported file. Export a backup first.',
      'confirm.importCount': 'The file contains %s project(s)',
      'confirm.importAction': 'Replace and import',
      'confirm.archiveTask': 'Move "%s" to the archive?',
      'confirm.archiveTaskBody': 'The card leaves the board and can be restored from the archive section later.',
      'confirm.discard': 'Discard unsynced changes?',
      'confirm.discardBody': 'These changes were never written to the Host and cannot be recovered.',
      'confirm.discardAction': 'Discard',
      'task.archiveHint': 'Move to the archive; it can be restored',
      'trash.hintCount': '%s card(s) held here, restorable.',
      'task.nextLabelHint': 'Next',
      'undo.action': 'Undo',
      'undo.hint': 'Undo puts the card back in its column',
      'task.priority': 'Priority',
      'priority.low': 'Low',
      'priority.normal': 'Normal',
      'priority.high': 'High',
      'priority.urgent': 'Urgent',
      'task.due': 'Due',
      'task.overdue': 'Overdue',
      'task.back': 'Move back a column',
      'filter.search': 'Search subtasks…',
      'filter.all': 'All',
      'filter.overdue': 'Overdue only',
      'filter.blocked': 'Blocked only',
      'filter.clear': 'Clear filters',
      'filter.result': '%s matching',
      'filter.sort': 'Sort',
      'sort.default': 'Default order',
      'sort.priority': 'By priority',
      'sort.due': 'By due date',
      'sort.updated': 'By last update',
      'column.collapse': 'Fold this lane',
      'column.expand': 'Unfold this lane',
      'filter.none': 'No subtask matches',
      'task.tags': 'Tags',
      'task.tagsPlaceholder': 'comma separated',
      'trash.section': 'Trash',
      'trash.hint': 'Removed cards stay restorable for 7 days',
      'trash.empty': 'Trash is empty',
      'trash.restore': 'Restore',
      'trash.purge': 'Empty trash',
      'export.action': 'Export',
      'import.action': 'Import',
      'import.confirm': 'Importing replaces the current board. Continue?',
      'import.failed': 'Import failed: the file is not a valid board document',
      'auto.toggle': 'Auto dispatch',
      'auto.hint': 'Every 20s, dispatches todo cards that already own a Session',
      'task.session': 'Main Session',
      'task.sessionNone': 'No main Session yet',
      'task.switchSession': 'Switch Session',
      'task.workspace': 'Workspace',
      'task.workspaceAuto': 'Automatic (first in the Host list)',
      'task.workspaceHint': 'This dispatch creates its Session in that Workspace',
      'task.sessionGone': 'Session archived',
      'task.sessionGoneHint': 'That Session has been archived and cannot be opened; bind another one.',
      'task.noSessions': 'No Session to link',
      'task.openSession': 'Open Session',
      'task.running': 'Running',
      'task.idle': 'Idle',
      'task.contextMissing': 'This Session has not received the board context (materials, card id) yet - press Dispatch to send it',
      'memory.section': 'Project memory',
      'memory.hint': 'Subtasks in this project share this context; an entry can be linked to one subtask.',
      'memory.placeholder': 'Record an agreement, a conclusion, an open question…',
      'memory.link': 'Link subtask',
      'memory.noLink': 'No linked subtask',
      'memory.add': 'Record',
      'memory.empty': 'No memory entries yet.',
      'memory.delete': 'Delete memory entry',
      'memory.edit': 'Click to edit',
      'memory.save': 'Save',
      'memory.expand': 'Show all',
      'memory.collapse': 'Collapse',
      'memory.more': 'Show %s more',
      'memory.hidden': 'Truncated',
    }

    /*
     * Page styles, rendered inside the page component so unmounting removes
     * them. Only `--dsw-*` theme tokens carry color, so the board follows the
     * host's light and dark palettes; sizes and spacing are the host's scale.
     */
    const CSS = `
.dsh-board {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
}
.dsh-board *,
.dsh-board *::before,
.dsh-board *::after {
  box-sizing: border-box;
}
.dsh-board__head {
  flex: none;
  padding: calc(var(--dsh-frame-top-clearance, 0px) + 24px) 32px 14px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-board__headInner,
.dsh-board__body {
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
}
.dsh-board__headInner {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-board__titleRow {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.dsh-board__mark {
  display: inline-flex;
  flex: none;
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__title {
  margin: 0;
  min-width: 0;
  font-size: 17px;
  line-height: 24px;
  font-weight: 600;
}
.dsh-board__back {
  flex: none;
  margin-left: auto;
  height: 28px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.dsh-board__subtitle {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-board__body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}
.dsh-board__rail {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 8px;
  width: 244px;
  min-height: 0;
  padding: 14px 12px 18px 32px;
  border-right: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-board__railHead {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 0 2px;
}
/* One control, one place: the rail toggle lives in the header and never moves. */
.dsh-board__railToggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  margin-right: 2px;
  border: 0.5px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  cursor: pointer;
}
.dsh-board__railToggle:hover {
  border-color: var(--dsw-alias-border-l2);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-board__railToggle[aria-expanded='true'] {
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__railTitle {
  font-size: 12px;
  line-height: 18px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__railCount {
  font-size: 11px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.dsh-board__railList {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
}
.dsh-board__project {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
/* The selected project's ground is the row, not the button: the two arrange
   controls have to sit on the same card as the project they move. */
.dsh-board__projectRow[data-active='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-board__projectTop {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.dsh-board__projectName {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-board__projectMeta {
  padding-left: 14px;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.dsh-board__dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary);
}
.dsh-board__dot[data-tone='red'] {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-board__dot[data-tone='yellow'] {
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-board__dot[data-tone='green'] {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-board__railForm {
  display: flex;
  gap: 6px;
}
.dsh-board__railInput {
  flex: 1 1 auto;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: var(--dsw-specific-input-major);
  color: inherit;
  font: inherit;
  font-size: 12px;
}
.dsh-board__railInput::placeholder,
.dsh-board__input::placeholder,
.dsh-board__taskNote::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-board__railGrow {
  flex: none;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.dsh-board__detail {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
  min-height: 0;
  padding: 16px 32px 48px 24px;
  overflow-y: auto;
}
.dsh-board__projectTitleRow {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-left: -6px;
}
.dsh-board__projectTitle {
  flex: 1 1 auto;
  min-width: 0;
  height: 34px;
  padding: 0 6px;
  border: 0.5px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 16px;
  line-height: 22px;
  font-weight: 600;
}
.dsh-board__progressRow {
  display: flex;
  align-items: center;
  gap: 10px;
}
.dsh-board__bar {
  flex: 1 1 auto;
  height: 6px;
  min-width: 0;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  overflow: hidden;
}
.dsh-board__barFill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--dsw-alias-state-warn-primary);
  transition: width 120ms ease;
}
.dsh-board__bar[data-tone='red'] .dsh-board__barFill {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-board__bar[data-tone='green'] .dsh-board__barFill {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-board__bar[data-tone='idle'] .dsh-board__barFill {
  background: var(--dsw-alias-label-tertiary);
}
.dsh-board__percent {
  flex: none;
  min-width: 38px;
  font-size: 12px;
  line-height: 18px;
  text-align: right;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
.dsh-board__pill {
  flex: none;
  padding: 1px 9px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.dsh-board__pill[data-tone='red'] {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__pill[data-tone='yellow'] {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-board__pill[data-tone='green'] {
  color: var(--dsw-alias-state-success-primary);
}
.dsh-board__section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.dsh-board__sectionHead {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.dsh-board__sectionTitle {
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-board__sectionHint {
  min-width: 0;
  font-size: 11px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-board__form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.dsh-board__input {
  flex: 1 1 200px;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: var(--dsw-specific-input-major);
  color: inherit;
  font: inherit;
  font-size: 13px;
}
.dsh-board__select {
  flex: none;
  max-width: 190px;
  height: 34px;
  padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: var(--dsw-specific-input-major);
  color: inherit;
  font: inherit;
  font-size: 12px;
}
/* Commit is the deepest step of the board's own accent, not a black slab and not
   a new hue. The palette here is blue / green / amber / red and nothing else that
   belongs next to them (violet was tried and read as foreign), so "this is the
   button the form is finally for" is the same blue as "move work on", one depth
   darker and a weight heavier. The two blues are the only pair that share a hue:
   commit at 15% fill / 46% edge against forward's 9% / 34%. */
.dsh-board__primary {
  flex: none;
  height: 34px;
  padding: 0 14px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 46%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 15%, transparent);
  color: var(--dsw-alias-state-business-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-board__shared {
  display: block;
  width: 100%;
  /* Six whole lines, and it grows with the text up to a cap: a fixed box cut the
     seventh line in half at its bottom edge. */
  min-height: 128px;
  max-height: 340px;
  overflow-y: auto;
  field-sizing: content;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 10px;
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  resize: vertical;
}
.dsh-board__shared::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
/* The materials line reports the local save state; it never leaves this page. */
.dsh-board__materialsState {
  margin-left: auto;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
}
.dsh-board__tasks {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.dsh-board__task {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 11px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-card-fill);
}
.dsh-board__task[data-blocked='true'] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dsh-board__task[data-done='true'] .dsh-board__taskTitle {
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__taskTop {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-board__taskTitle {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  padding: 0 6px;
  border: 0.5px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
}
.dsh-board__check {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-board__taskPercent {
  flex: none;
  min-width: 36px;
  font-size: 11px;
  line-height: 16px;
  text-align: right;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
.dsh-board__sessionRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-top: 2px;
}
.dsh-board__sessionLabel {
  flex: none;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
/* The switch control is the row's one place that names the Session, so it takes
   the width the title span used to, and truncates a long title the same way. */
.dsh-board__sessionRow select {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 46%;
  padding: 2px 6px;
  font-size: 12px;
  line-height: 18px;
  text-overflow: ellipsis;
}
.dsh-board__sessionTitle {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 46%;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-board__chip {
  flex: none;
  /* A chip can hold a task title, and titles are long now: without a cap the
     nowrap chip pushes whatever sits beside it down to a sliver. */
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 1px 7px;
  border-radius: 6px;
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.dsh-board__memoryMeta .dsh-board__chip {
  max-width: 160px;
}
.dsh-board__chip[data-live='true'] {
  color: var(--dsw-alias-state-success-primary);
}
.dsh-board__delete {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.dsh-board__ghost {
  flex: none;
  height: 26px;
  padding: 0 9px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
}
.dsh-board__destructiveRow:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__destructiveRow:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-board__ghost.dsh-board__ghost--danger {
  color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent);
}
.dsh-board__ghost.dsh-board__ghost--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__nextLabel {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
}
.dsh-board__ghost:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-board__ghost:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-board__primary:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 64%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 22%, transparent);
}
.dsh-board__delete:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-state-error-primary);
}
/* Destructive confirmation: only the dialog's accept button uses this. It is a
   red tint like every other control - a solid red slab would be the only opaque
   block left on the page, and the dialog around it already says what it does. */
.dsh-board__danger {
  flex: none;
  height: 34px;
  padding: 0 14px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, transparent);
  color: var(--dsw-alias-state-error-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  cursor: pointer;
}
.dsh-board__danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 58%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent);
}
.dsh-board__backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.32);
}
.dsh-board__dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(420px, 100%);
  padding: 18px;
  border-radius: 14px;
  background: var(--dsw-alias-card-fill);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.24);
}
.dsh-board__dialogTitle {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-board__dialogBody {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  white-space: pre-line;
}
.dsh-board__dialogList {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__dialogActions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}
.dsh-board__dialogActions .dsh-board__ghost {
  height: 34px;
  padding: 0 14px;
  font-size: 13px;
  border-radius: 8px;
}
.dsh-board__error {
  margin: 0;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__memoryList {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-board__memoryItem {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-card-fill);
  min-width: 0;
}
.dsh-board__memoryText {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-board__memoryText--editable {
  cursor: text;
}
.dsh-board__memoryMeta {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  max-width: 46%;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.dsh-board__empty {
  /* Same weight as an empty lane: an empty section is a line, not a monument. */
  margin: 0;
  padding: 6px 10px;
  border: 0.5px dashed var(--dsw-alias-border-l3);
  border-radius: 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}
.dsh-board__center {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  padding: 40px 24px;
}
.dsh-board__input:focus-visible,
.dsh-board__railInput:focus-visible,
.dsh-board__select:focus-visible,
.dsh-board__taskNote:focus-visible,
.dsh-board__shared:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -1px;
}
.dsh-board__projectTitle:focus-visible,
.dsh-board__taskTitle:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -1px;
}
.dsh-board__primary:focus-visible,
.dsh-board__ghost:focus-visible,
.dsh-board__back:focus-visible,
.dsh-board__delete:focus-visible,
.dsh-board__railGrow:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
@media (hover: hover) {
  .dsh-board__back:hover,
  .dsh-board__ghost:hover:not(:disabled),
  .dsh-board__railGrow:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
  .dsh-board__project:hover:not([data-active='true']) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .dsh-board__delete:hover {
    background: var(--dsw-alias-interactive-bg-hover-danger);
    color: var(--dsw-alias-state-error-primary);
  }
  .dsh-board__projectTitle:hover,
  .dsh-board__taskTitle:hover {
    border-color: var(--dsw-alias-border-l2);
  }
}
@media (max-width: 900px) {
  .dsh-board__body {
    flex-direction: column;
  }
  .dsh-board__rail {
    width: auto;
    border-right: 0;
    border-bottom: 0.5px solid var(--dsw-alias-border-l1);
    padding: 12px 20px 14px;
    max-height: 220px;
  }
  .dsh-board__detail {
    padding: 14px 20px 40px;
  }
  .dsh-board__head {
    padding-left: 20px;
    padding-right: 20px;
  }
}

/* ------------------------------------------------------------- polish layer */
.dsh-board__headInner {
  gap: 8px;
}
.dsh-board__title {
  font-size: 18px;
  line-height: 26px;
  letter-spacing: -0.01em;
}
.dsh-board__subtitle {
  max-width: 780px;
  line-height: 19px;
}
.dsh-board__back {
  height: 26px;
  padding: 0 12px;
  border-radius: 999px;
  margin-left: 8px;
}
.dsh-board__pill--sync {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
.dsh-board__banner {
  margin: 10px 32px 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--dsw-alias-card-fill);
  color: var(--dsw-alias-state-warn-primary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-board__banner--conflict {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__rail {
  width: 252px;
  gap: 10px;
  padding: 16px 12px 20px 32px;
}
.dsh-board__railHead {
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;
}
.dsh-board__railTitle {
  font-size: 11px;
  line-height: 16px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-board__railCount {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  font-size: 10px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__railList {
  gap: 3px;
  padding-right: 2px;
}
.dsh-board__project {
  position: relative;
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  gap: 3px;
  padding: 9px 10px 9px 13px;
  border-radius: 10px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
.dsh-board__project::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 10px;
  bottom: 10px;
  width: 2px;
  border-radius: 2px;
  background: transparent;
  transition: background-color 120ms ease;
}
/* The row is the card, not the button: the two arrange controls have to sit on
   the same ground as the project they move, and a control cannot live inside a
   button. Selection colour therefore lives here. */
.dsh-board__projectRow {
  position: relative;
  display: flex;
  align-items: stretch;
  gap: 2px;
  border-radius: 10px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
.dsh-board__projectRow[data-active='true'] {
  background: var(--dsw-alias-card-fill);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2);
}
.dsh-board__projectRow[data-active='true'] .dsh-board__project::before {
  background: var(--dsw-alias-state-business-primary);
}
/* Arrange by hand: one control per direction, quiet until the row is hovered or
   selected. They stay in the tab order at all times, so the rail can be arranged
   without a mouse. Ends are disabled instead of clamping: a click that cannot
   move anything should not look like it did. */
.dsh-board__projectMove {
  display: flex;
  flex: none;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  padding-right: 3px;
  opacity: 0.4;
  transition: opacity 120ms ease;
}
.dsh-board__projectRow:hover .dsh-board__projectMove,
.dsh-board__projectRow[data-active='true'] .dsh-board__projectMove,
.dsh-board__projectRow:focus-within .dsh-board__projectMove {
  opacity: 1;
}
.dsh-board__move {
  width: 18px;
  height: 17px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 10px;
  line-height: 15px;
  cursor: pointer;
}
.dsh-board__move:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-board__move:disabled {
  opacity: 0.3;
  cursor: default;
}
.dsh-board__projectName {
  font-weight: 500;
}
.dsh-board__projectMeta {
  font-size: 10.5px;
  line-height: 15px;
}
.dsh-board__railForm {
  gap: 6px;
  padding-top: 4px;
}
.dsh-board__railInput {
  height: 32px;
}
.dsh-board__railGrow {
  width: 32px;
  height: 32px;
  border-radius: 9px;
}
.dsh-board__detail {
  gap: 14px;
  padding: 16px 32px 56px 24px;
}
.dsh-board__hero {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  background: var(--dsw-alias-card-fill);
}
.dsh-board__card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
}
.dsh-board__projectTitleRow {
  gap: 10px;
  margin-left: -8px;
}
.dsh-board__projectTitle {
  height: 36px;
  padding: 0 8px;
  font-size: 17px;
  line-height: 24px;
  letter-spacing: -0.01em;
}
.dsh-board__progressRow {
  gap: 12px;
}
.dsh-board__bar {
  height: 8px;
}
.dsh-board__percent {
  min-width: 44px;
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
}
.dsh-board__pill {
  padding: 2px 10px;
  font-weight: 500;
}
.dsh-board__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-board__stat {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 22px;
  white-space: nowrap;
}
.dsh-board__stat::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary);
}
.dsh-board__stat[data-tone='green']::before {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-board__stat[data-tone='red']::before {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-board__stat[data-tone='business']::before {
  background: var(--dsw-alias-state-business-primary);
}
.dsh-board__sectionHead {
  align-items: center;
  gap: 8px;
}
.dsh-board__sectionTitle {
  font-size: 13px;
  line-height: 20px;
}
.dsh-board__sectionHint {
  font-size: 11px;
  line-height: 17px;
}
.dsh-board__shared {
  min-height: 104px;
  padding: 12px 14px;
  border-radius: 12px;
  line-height: 1.6;
}
.dsh-board__form {
  gap: 8px;
}
.dsh-board__input,
.dsh-board__select {
  height: 36px;
  border-radius: 9px;
}
.dsh-board__primary {
  height: 36px;
  padding: 0 16px;
  border-radius: 9px;
  font-weight: 600;
}
.dsh-board__tasks {
  gap: 10px;
}
.dsh-board__task {
  position: relative;
  gap: 9px;
  padding: 12px 14px 12px 17px;
  border-radius: 12px;
  transition: border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease;
}
.dsh-board__task:hover {
  border-color: var(--dsw-alias-border-l3);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.06);
}
.dsh-board__task:focus-within {
  border-color: var(--dsw-alias-border-l3);
  box-shadow: 0 0 0 2px var(--dsw-alias-interactive-bg-hover);
}
.dsh-board__badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.dsh-board__badge[data-tone='warn'] {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-board__badge[data-tone='error'] {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__badge[data-tone='ok'] {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
  color: var(--dsw-alias-state-success-primary);
}
.dsh-board__task::before {
  content: '';
  position: absolute;
  left: 6px;
  top: 14px;
  bottom: 14px;
  width: 3px;
  border-radius: 3px;
  background: var(--dsw-alias-border-l3);
}
.dsh-board__task[data-tone='yellow']::before {
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-board__task[data-tone='green']::before {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-board__task[data-tone='red']::before {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-board__task[data-blocked='true'] {
  background: var(--dsw-alias-card-fill);
}
.dsh-board__taskTitle {
  height: 28px;
  font-size: 13.5px;
  font-weight: 500;
}
.dsh-board__sessionRow {
  margin-top: 2px;
  padding-top: 9px;
  border-top: 0.5px dashed var(--dsw-alias-border-l2);
  gap: 8px;
}
.dsh-board__sessionLabel {
  font-size: 10.5px;
  letter-spacing: 0.02em;
}
.dsh-board__sessionTitle {
  font-weight: 500;
}
.dsh-board__ghost {
  border-radius: 7px;
}
.dsh-board__chip {
  border-radius: 7px;
}
.dsh-board__memoryItem {
  align-items: center;
  padding: 10px 12px;
  border-color: var(--dsw-alias-border-l2);
}
.dsh-board__memoryMeta {
  gap: 8px;
  font-size: 10.5px;
}
.dsh-board__empty {
  padding: 18px 14px;
  border-radius: 12px;
}
.dsh-board__center {
  padding: 56px 24px;
}
@media (hover: hover) {
  .dsh-board__task:hover {
    border-color: var(--dsw-alias-border-l3);
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-board__barFill,
  .dsh-board__task,
  .dsh-board__project,
  .dsh-board__project::before,
  .dsh-board__projectRow,
  .dsh-board__projectMove {
    transition: none;
  }
}
@media (max-width: 900px) {
  .dsh-board__hero,
  .dsh-board__card {
    padding: 14px;
    border-radius: 12px;
  }
  .dsh-board__detail {
    gap: 12px;
  }
}

/* ------------------------------------------------------- status columns */
.dsh-board__columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
  padding-bottom: 4px;
}
.dsh-board__column {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  /* A lane grows with its cards and the page scrolls; paging keeps a lane short
     enough that it never needs a height cap of its own. */
  padding: 8px;
  border-radius: 12px;
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-board__column[data-status='review'] {
  background: var(--dsw-alias-card-fill);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2);
}
.dsh-board__columnHead {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
}
.dsh-board__columnHead {
  /* The head folds the lane, so it is a control, not a label. */
  cursor: pointer;
  user-select: none;
}
.dsh-board__columnHead:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);
  outline-offset: 2px;
  border-radius: 8px;
}
/* The chevron points right when the lane is folded, down when it is open. */
.dsh-board__chevron {
  flex: none;
  width: 12px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 1;
  transform: rotate(90deg);
  transition: transform 120ms ease;
}
.dsh-board__chevron:not([data-open='true']) {
  transform: rotate(0deg);
}
.dsh-board__column[data-collapsed='true'] {
  padding: 6px 12px;
}
.dsh-board__column[data-collapsed='true'] .dsh-board__columnHead {
  padding-bottom: 0;
  border-bottom-color: transparent;
}
@media (hover: hover) {
  .dsh-board__columnHead:hover .dsh-board__columnTitle {
    color: var(--gl-state, var(--dsw-alias-label-primary));
  }
}
.dsh-board__columnTitle {
  font-size: 11px;
  line-height: 16px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}
.dsh-board__count {
  margin-left: auto;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  font-size: 10px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.dsh-board__cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 36px;
  min-width: 0;
  /* No scroll container of its own: a wheel over the cards drives the page, the
     way it does everywhere else. An inner scroller that swallows the wheel until
     it hits its own end reads as "the page is stuck". */
  overflow: visible;
  padding-right: 2px;
}
.dsh-board__columnEmpty {
  /* One slim line, not a box: five empty lanes should cost five lines, not five
     blocks that push the lanes with work off the screen. */
  margin: 0;
  padding: 4px 8px;
  border: 0.5px dashed var(--dsw-alias-border-l2);
  border-radius: 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}
.dsh-board__rejectRow {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-board__reviewReason {
  margin: 0;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-state-error-primary);
  overflow-wrap: anywhere;
}
.dsh-board__acceptedNote {
  margin: 0;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-state-success-primary);
}
.dsh-board__acceptanceRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
/* The copy panel is a small form under the title row, not a modal dialog. */
.dsh-board__copyPanel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-board__copyNameRow {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-board__copyNameRow .dsh-board__input {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-board__copyParts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.dsh-board__rules {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
  min-width: 0;
}
.dsh-board__ruleLabel {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.dsh-board__evidence,
.dsh-board__deliverables {
  margin: 0;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.dsh-board__missing {
  color: var(--dsw-alias-state-error-primary);
}
/* The Workspace choice and the button that uses it read as one control pair. */
.dsh-board__workspacePick {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-board__workspacePick .dsh-board__sessionLabel {
  white-space: nowrap;
}
.dsh-board__archiveHint {
  margin: 0 0 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
}
.dsh-board__archiveList {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.dsh-board__archiveRow {
  display: flex;
  align-items: center;
  gap: 6px;
  justify-content: space-between;
}
.dsh-board__claimForm > summary,
.dsh-board__events > summary {
  cursor: pointer;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  list-style: none;
}
.dsh-board__claimForm > summary::-webkit-details-marker,
.dsh-board__events > summary::-webkit-details-marker {
  display: none;
}
.dsh-board__claimForm > summary::before,
.dsh-board__events > summary::before {
  content: '\u25B8';
  display: inline-block;
  width: 12px;
  color: var(--dsw-alias-label-tertiary);
  transition: transform 120ms ease;
}
.dsh-board__claimForm[open] > summary::before,
.dsh-board__events[open] > summary::before {
  transform: rotate(90deg);
}
.dsh-board__claimForm > summary:hover,
.dsh-board__events > summary:hover {
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__claimForm form {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.dsh-board__claimForm .dsh-board__input--compact {
  flex: 1 1 120px;
  min-width: 0;
}
.dsh-board__claims,
.dsh-board__debt {
  margin: 0;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.dsh-board__debt {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-board__nextRow {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-board__events {
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__events ul {
  margin: 4px 0 0;
  padding-left: 16px;
}
.dsh-board__toast {
  position: sticky;
  bottom: 12px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 10px;
  width: fit-content;
  max-width: calc(100% - 64px);
  margin: 0 32px 12px;
  padding: 8px 10px 8px 14px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-card-fill);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
}
.dsh-board__toastText {
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.dsh-board__toastHint {
  flex: none;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-board__taskFields {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-board__select--compact {
  height: 26px;
  padding: 0 6px;
  font-size: 11px;
}
.dsh-board__dueDate,
.dsh-board__tags {
  flex: 1 1 90px;
  min-width: 0;
  height: 26px;
  font-size: 11px;
}
.dsh-board__input--compact {
  flex: 1 1 120px;
  height: 30px;
  font-size: 12px;
}
.dsh-board__ghost[data-active='true'] {
  border-color: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-state-business-primary);
}
.dsh-board__dueDate[data-overdue='true'] {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__chip--overdue {
  background: transparent;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
@media (max-width: 1200px) {
  .dsh-board__columns {
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  }
}
@media (max-width: 900px) {
  .dsh-board__columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
/* ------------------------------------------------------- colour and depth
   The board used to paint one surface everywhere: white section, white card,
   white column, and a grey chip for every state that was not done. Nothing
   separated at a glance, and the six columns were indistinguishable.

   Two rules fix that. Every level gets its own ground - the page stays bare,
   sections sit on a raised surface, columns are tinted by their state, cards
   are the brightest thing on screen. And every state gets exactly one hue,
   carried by the card's spine, its status pill, the column head and the count,
   so a colour means one thing wherever it appears. */
.dsh-board {
  --gl-backlog: var(--dsw-alias-label-tertiary);
  --gl-todo: var(--dsw-alias-state-business-primary);
  --gl-running: var(--dsw-alias-state-business-primary);
  --gl-review: var(--dsw-alias-state-warn-primary);
  --gl-done: var(--dsw-alias-state-success-primary);
  --gl-failed: var(--dsw-alias-state-error-primary);
  --gl-hairline: var(--dsw-alias-border-l2);
}
/* A card and a column publish the hue of their own state. */
.dsh-board__task[data-status='backlog'],
.dsh-board__column[data-status='backlog'] { --gl-state: var(--gl-backlog); }
.dsh-board__task[data-status='todo'],
.dsh-board__column[data-status='todo'] { --gl-state: var(--gl-todo); }
.dsh-board__task[data-status='running'],
.dsh-board__column[data-status='running'] { --gl-state: var(--gl-running); }
.dsh-board__task[data-status='review'],
.dsh-board__column[data-status='review'] { --gl-state: var(--gl-review); }
.dsh-board__task[data-status='done'],
.dsh-board__column[data-status='done'] { --gl-state: var(--gl-done); }
.dsh-board__task[data-status='failed'],
.dsh-board__column[data-status='failed'] { --gl-state: var(--gl-failed); }

/* Sections are the raised level: they hold the columns, so they stay quiet. */
.dsh-board__card {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  background: color-mix(in srgb, var(--dsw-alias-card-fill) 55%, transparent);
}
.dsh-board__sectionTitle {
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

/* Columns: tinted by state, with the hue repeated in the head rule and count. */
.dsh-board__column {
  background: color-mix(in srgb, var(--gl-state, var(--dsw-alias-label-tertiary)) 4%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--gl-state, var(--gl-hairline)) 16%, transparent);
  padding: 8px 8px 10px;
}
.dsh-board__columnTitle {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.dsh-board__column[data-status] .dsh-board__dot {
  background: var(--gl-state);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gl-state) 22%, transparent);
}
.dsh-board__column[data-status] .dsh-board__count {
  background: color-mix(in srgb, var(--gl-state) 16%, transparent);
  color: color-mix(in srgb, var(--gl-state) 78%, var(--dsw-alias-label-primary));
  font-weight: 600;
}

/* Cards are the front level: brightest surface, a state spine, a real border. */
.dsh-board__task {
  border: 1px solid var(--gl-hairline);
  border-left: 3px solid var(--gl-state, var(--gl-hairline));
  background: var(--dsw-alias-card-fill);
  box-shadow: 0 1px 2px color-mix(in srgb, #0f172a 6%, transparent);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.dsh-board__task:hover {
  border-color: color-mix(in srgb, var(--gl-state, var(--gl-hairline)) 40%, var(--gl-hairline));
  box-shadow: 0 3px 10px color-mix(in srgb, #0f172a 10%, transparent);
}
/* The old inset sliver is replaced by the spine above. */
.dsh-board__task::before {
  display: none;
}
/* A blocked card says so with the border, not with a second spine. */
.dsh-board__task[data-blocked='true'] {
  border-color: var(--dsw-alias-state-error-primary);
  border-left-color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 4%, var(--dsw-alias-card-fill));
}

/* The status pill is filled, so the state is legible before the text is read. */
.dsh-board__pill {
  padding: 1px 8px;
  border-radius: 999px;
  font-weight: 600;
}
.dsh-board__pill[data-status='backlog'] {
  background: color-mix(in srgb, var(--gl-backlog) 16%, transparent);
  color: color-mix(in srgb, var(--gl-backlog) 80%, var(--dsw-alias-label-primary));
}
.dsh-board__pill[data-status='todo'] {
  background: color-mix(in srgb, var(--gl-todo) 14%, transparent);
  color: var(--gl-todo);
}
.dsh-board__pill[data-status='running'] {
  background: color-mix(in srgb, var(--gl-running) 18%, transparent);
  color: var(--gl-running);
}
.dsh-board__pill[data-status='review'] {
  background: color-mix(in srgb, var(--gl-review) 18%, transparent);
  color: color-mix(in srgb, var(--gl-review) 85%, var(--dsw-alias-label-primary));
}
.dsh-board__pill[data-status='done'] {
  background: color-mix(in srgb, var(--gl-done) 16%, transparent);
  color: var(--gl-done);
}
.dsh-board__pill[data-status='failed'] {
  background: color-mix(in srgb, var(--gl-failed) 16%, transparent);
  color: var(--gl-failed);
}
/* The bar under the title follows the same hue. */
.dsh-board__task .dsh-board__barFill {
  background: var(--gl-state, var(--dsw-alias-label-tertiary));
}
.dsh-board__task[data-blocked='true'] .dsh-board__barFill {
  background: var(--dsw-alias-state-error-primary);
}

/* Long detail reads as one quiet block instead of a pile of grey lines. */
.dsh-board__evidence,
.dsh-board__claims,
.dsh-board__deliverables {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  border-left: 2px solid color-mix(in srgb, var(--gl-state, var(--gl-hairline)) 45%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 6%, transparent);
  color: var(--dsw-alias-label-secondary);
}
.dsh-board__detailCollapsed {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 8%, transparent);
}
.dsh-board__detailCollapsed .dsh-board__sectionHint {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-board__detailCollapsed .dsh-board__ghost {
  flex: none;
  margin-left: auto;
}
/* An empty column is a placeholder, not a state: keep it quiet. */
.dsh-board__column:has(.dsh-board__columnEmpty) {
  background: transparent;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-border-l1) 60%, transparent);
}
.dsh-board__column:has(.dsh-board__columnEmpty) .dsh-board__columnHead {
  /* Nothing scrolls under an empty column's head, so it stays see-through. */
  background: transparent;
  border-bottom-color: color-mix(in srgb, var(--dsw-alias-border-l2) 55%, transparent);
}
.dsh-board__columnEmpty {
  border: 1px dashed color-mix(in srgb, var(--dsw-alias-border-l2) 70%, transparent);
  border-radius: 8px;
}
.dsh-board__detailCollapsed .dsh-board__sectionHint {
  margin: 0;
}
.dsh-board__badge[data-tone='warn'] {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 18%, transparent);
}
.dsh-board__badge[data-tone='error'] {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent);
}
.dsh-board__badge[data-tone='ok'] {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 18%, transparent);
}
/* ------------------------------------------------------- lanes, not columns
   Six narrow columns side by side squeezed every title down to a few characters
   and made the reader scan horizontally for a card that is usually in one of two
   states. The states stack instead: one full-width lane each, top to bottom in
   workflow order, and the cards inside a lane are wide enough to show a whole
   title and its chips. */
.dsh-board__columns {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.dsh-board__column {
  width: 100%;
  max-height: none;
  padding: 10px 12px 12px;
}
.dsh-board__columnHead {
  position: static;
  background: transparent;
  backdrop-filter: none;
  padding: 0 2px 10px;
  border-bottom: 2px solid color-mix(in srgb, var(--gl-state, var(--gl-hairline)) 45%, transparent);
  /* The head is a real <button> so it can be folded from the keyboard: strip the
     control chrome and let it read exactly like the label it replaced. */
  width: 100%;
  border-top: 0;
  border-left: 0;
  border-right: 0;
  border-radius: 0;
  color: inherit;
  font: inherit;
  text-align: left;
}
.dsh-board__cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(460px, 1fr));
  gap: 10px;
  align-content: start;
  /* The lane grows with its cards and the page scrolls: paging (25 per lane)
     keeps the DOM bounded, so a lane never needs a scrollbar of its own. */
  max-height: none;
  overflow: visible;
  padding-right: 2px;
}
@media (max-width: 760px) {
  .dsh-board__cards {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* --------------------------------------------------------- compact cards
   A column holds dozens of cards, so a card shows a few short rows by default:
   its state and title, the action row (← / →, the Workspace a dispatch would join,
   the dispatch itself, plus the review decision when the card waits for one), one
   line of chips, a progress bar when there is one, and the control that opens the
   rest. Everything else - priority, dates, tags, the Session row, the check form,
   the next step - waits unfolded. The task description is not here at all: it only
   exists in the field behind the details, never as a read-only block on the card. */
.dsh-board__taskCompact {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
/* The pill, the title, the fold control and the delete control share one line. */
.dsh-board__taskCompact .dsh-board__taskTop {
  gap: 6px;
}
.dsh-board__taskCompact .dsh-board__taskTop .dsh-board__pill {
  flex: none;
}
/* The title owns a full row inside a folded card and grows to fit it. */
/* The title is text until it is clicked: text wraps to whatever height it needs,
   so a long name can never be cut off, whatever the card width. */
.dsh-board__taskCompact .dsh-board__taskTitle {
  display: block;
  width: 100%;
  /* The base rule pins the title to one 26px line because it used to be an input.
     As text it must take the height its wrapping needs, or it spills over the
     row below it. */
  height: auto;
  min-height: 0;
  padding: 2px 4px;
  border-radius: 6px;
  line-height: 1.35;
  font-size: 13px;
  font-weight: 600;
  cursor: text;
  outline-offset: 1px;
}
.dsh-board__taskCompact .dsh-board__taskTitle:hover {
  /* A hint that the text is clickable, not an input field: at full strength the
     fill made the title look editable before anyone clicked it. */
  background: color-mix(in srgb, var(--dsw-alias-interactive-bg-hover) 55%, transparent);
}
.dsh-board__taskCompact .dsh-board__taskTitle:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);
}
.dsh-board__taskCompact .dsh-board__taskTitle--editing {
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  resize: none;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-board__taskCompact .dsh-board__taskTop {
  gap: 6px;
  /* A title that wraps to three lines must not pull the state pill and the
     controls onto their own vertical centres. */
  align-items: flex-start;
}
.dsh-board__taskCompact .dsh-board__taskTop .dsh-board__delete {
  margin-left: auto;
}
.dsh-board__taskCompact .dsh-board__taskTop .dsh-board__ghost {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
}
/* On the title line the field takes what is left instead of the whole row: the
   state leads, the title fills, the fold control and the delete button close it,
   so the four of them stay on one line. */
.dsh-board__taskCompact .dsh-board__taskTop .dsh-board__taskTitle {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}
.dsh-board__taskCompact .dsh-board__taskTop .dsh-board__delete {
  margin-left: 0;
}
.dsh-board__chip--gone {
  /* Archived reads as a warning, not as a missing detail: DSH itself treats an
     archived conversation as something you cannot open right now. */
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-board__chip--stale {
  /* "The report may be out of date" is a warning about the card's own text, so it
     borrows the warning tone the archived Session chip uses - never the red of a
     failure, because nothing failed, and never green, which this board reserves
     for the human's pass. */
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, transparent);
  color: var(--dsw-alias-state-warn-primary);
  font-weight: 500;
}
.dsh-board__chip--action {
  /* This chip is also the control that fixes what it reports, so it has to read as
     clickable: same warning tone, but a pointer, a hover that deepens the tint, and
     the browser's own focus ring. The pair "warning + the action for it" stays one
     element, which is what keeps a folded card to a single row. */
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  padding: 2px 8px;
  border-radius: 999px;
  transition: background 120ms ease;
}
.dsh-board__chip--action:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 20%, transparent);
}
.dsh-board__chip--action:disabled {
  cursor: default;
  opacity: 0.6;
}
.dsh-board__chipRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
/* A Session chip carries the running/idle dot: the folded card still says
   whether the Session working on it is alive. */
.dsh-board__chip--session {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 65%;
}
.dsh-board__chip--session .dsh-board__sessionTitle {
  /* A Session title is the card's identity, not a badge: a normal one has to read
     in full, and only a genuinely long one earns the ellipsis. */
  max-width: 300px;
  font-size: 11px;
  line-height: 16px;
  color: inherit;
  font-weight: 500;
}
.dsh-board__taskBar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-board__taskBar .dsh-board__bar {
  height: 4px;
}
.dsh-board__taskActions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh-board__taskActions .dsh-board__ghost {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
}
/* Paging a column: the button sits under the last rendered card. */
.dsh-board__cards .dsh-board__more {
  flex: none;
  width: 100%;
  height: 26px;
}

/* ------------------------------------------------------------ button types
   The board puts a lot of controls shoulder to shoulder, and they all used to
   be the same grey outline: 通过 next to 打回, 全部落卡 next to 丢弃草案, 重试
   next to 丢弃并采用 Host 版本. A control's job is now also its colour, so the
   wrong one is recognised before its label is read:

     commit        blue, one step deeper   what the form is finally for (创建 / 保存 /
                                           全部落卡 / 添加子任务 / 撤销)
     pass (green)  success tint             the board's own green light: 通过 on a card
                                           waiting for review
     forward (go)  blue, light tint         moves work on (派给会话 / 推进 / 重试 /
                                           恢复 / 复查交付物 / 拆解子任务)
     destructive   error tint               removes or replaces something (删除 / 打回 /
                                           丢弃 / 清空回收站 / 导入 / 确认打回)
     quiet         plain outline            cancel, fold, paging, export, archive

   Commit and forward deliberately share the product's blue: the palette has no
   other hue that belongs beside blue/green/red, and the two roles are told apart
   by depth and weight (15% fill against 9%) rather than by a foreign colour.
   Nothing here is an opaque slab - the dialog's accept included - because a page
   of soft controls reads calmer and a single black block pulled the eye away
   from the cards. Green is spent on one thing only (accepting), so a review card
   reads as a red/green pair. Every colour comes from a theme token, so light and
   dark both work; the icon controls carry the same colours at icon size: ×
   removes, → moves on. */
.dsh-board__ghost.dsh-board__ghost--go {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 9%, transparent);
  color: var(--dsw-alias-state-business-primary);
}
.dsh-board__ghost.dsh-board__ghost--go:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 52%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 15%, transparent);
  color: var(--dsw-alias-state-business-primary);
}
.dsh-board__ghost.dsh-board__ghost--pass {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 38%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent);
  color: var(--dsw-alias-state-success-primary);
}
.dsh-board__ghost.dsh-board__ghost--pass:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 56%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 17%, transparent);
  color: var(--dsw-alias-state-success-primary);
}
.dsh-board__ghost.dsh-board__ghost--danger {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__ghost.dsh-board__ghost--danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 52%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
/* The one create control in the rail is a commit too: same blue, one step deeper
   than the forward tint, so the rail's only create action reads as the commit. */
.dsh-board__railGrow {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 48%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 17%, transparent);
  color: var(--dsw-alias-state-business-primary);
}
.dsh-board__railGrow:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 66%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 24%, transparent);
  color: var(--dsw-alias-state-business-primary);
}
/* × is the remove icon everywhere it appears (a card, a memory entry, a draft
   item): it reads red before it is pointed at, and fills in on hover. */
.dsh-board__delete {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-board__delete:hover {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
/* The card's everyday controls ride the folded card, one row, in the order of
   what they are for: moving the card along its columns (← then →, left is back
   and right is forward; plus 重新打开 on a failed card), the Workspace the click
   would create the Session in (only while the card has no Session), dispatch (it
   is what a card is clicked for all day), then the two answers of a card waiting
   for review. The decision is what such a card waits for, so the two answers are
   told apart by colour instead of two identical outlines. */
.dsh-board__cardActions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.dsh-board__cardActions .dsh-board__ghost {
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 11px;
  line-height: 16px;
}
/* The Workspace pick rides that row too when the card has no Session yet: the
   choice and the button that uses it are one pair, and both stay folded so the
   pair can be used without opening anything. A long Workspace name is cut here
   instead of pushing the dispatch control off the row. */
.dsh-board__cardActions .dsh-board__workspacePick {
  min-width: 0;
}
.dsh-board__cardActions .dsh-board__workspacePick select {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 170px;
}
`

    /* ------------------------------------------------------------------ data */

    /**
     * Build a locally unique id.
     * @param prefix - character naming the entity kind.
     * @returns a locally unique id.
     */
    function createId(prefix) {
      return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    }

    /**
     * Clamp a number into the completion range.
     * @param value - candidate percentage.
     * @param fallback - value used when the candidate is not a finite number.
     * @returns an integer from 0 to 100.
     */
    function clampPercent(value, fallback) {
      const number = typeof value === 'number' && isFinite(value) ? value : fallback
      return Math.max(0, Math.min(100, Math.round(number)))
    }

    /**
     * Read the stored board document.
     * @returns the raw stored string, or '' when storage is empty or unavailable.
     */
    function readStored() {
      try {
        const value = window.localStorage.getItem(STORAGE_KEY)
        return typeof value === 'string' ? value : ''
      } catch (error) {
        return ''
      }
    }

    /**
     * Persist the board document. Storage can be unavailable (for example in a
     * browser that blocks site data); the board keeps working for this view.
     * @param raw - serialized board document.
     */
    function writeStored(raw) {
      try {
        window.localStorage.setItem(STORAGE_KEY, raw)
      } catch (error) {
        /* the in-memory board remains the source of truth for this view */
      }
    }

    /**
     * Keep a copy of the browser document before it is replaced by the Host's.
     * @param raw - serialized board document.
     */
    function writeStoredBackup(raw) {
      try {
        window.localStorage.setItem(STORAGE_KEY + '.backup', raw)
      } catch (error) {
        /* the copy is a convenience, not a requirement */
      }
    }

    /**
     * Identity of a patchable operation, used to coalesce repeated edits.
     * @param op - board operation.
     * @returns a stable key.
     */
    function opKey(op) {
      if (op === null || typeof op !== 'object') return ''
      const parts = [op.type, op.projectId, op.taskId, op.memoryId]
      return parts.map(part => (typeof part === 'string' ? part : '')).join('|')
    }

    /**
     * Derive a short title from a free-form description: the first non-blank
     * line, without a list marker, cut at the first sentence break and bounded
     * to a readable length. This is the board's "recognize a title" step; the
     * field stays editable and a bound Session's title can replace it.
     * @param text - the description the user typed.
     * @returns the derived title, or '' when the text holds nothing usable.
     */
    function deriveTitle(text) {
      if (typeof text !== 'string') return ''
      const lines = text.split(/\r?\n/)
      let candidate = ''
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index].trim()
        if (line !== '') {
          candidate = line
          break
        }
      }
      if (candidate === '') return ''
      candidate = candidate.replace(/^[-*+•]\s*/, '')
      candidate = candidate.replace(/^\d+\s*[.、)）]\s*/, '')
      const sentence = candidate.split(/[。！？!?；;]/)[0]
      if (sentence !== undefined && sentence.trim() !== '') candidate = sentence
      candidate = candidate.replace(/\s+/g, ' ').trim()
      // A pasted link is part of the description, not part of the name.
      candidate = candidate.split(/\s*https?:\/\//)[0].trim()
      if (candidate.length > MAX_DERIVED_TITLE) candidate = candidate.slice(0, MAX_DERIVED_TITLE).trim()
      return candidate
    }

    /**
     * Parse one stored subtask. A blank title is kept (the card shows its
     * placeholder and the field is restored on blur), so clearing a field while
     * editing never destroys the record.
     * @param item - candidate from the stored document.
     * @returns a normalized subtask, or null when the entry is unusable.
     */
    /**
     * When a card's last report was filed.
     *
     * Mirrors the Host's fallback on purpose: a document written before
     * `submittedAt` existed has no stamp, and the report time is recoverable from
     * the verdict attached to that report. Without the fallback the panel would
     * read 0 for every card on an existing board and never warn about any of them.
     * @param item - candidate subtask.
     * @returns the report time, or 0 when the card was never reported.
     */
    function derivedSubmittedAt(item) {
      if (typeof item.submittedAt === 'number' && isFinite(item.submittedAt) && item.submittedAt > 0) {
        return item.submittedAt
      }
      const acceptance = item.acceptance !== null && typeof item.acceptance === 'object' && typeof item.acceptance.at === 'number'
        ? item.acceptance.at
        : 0
      if (acceptance > 0) return acceptance
      if (typeof item.acceptedAt === 'number' && isFinite(item.acceptedAt) && item.acceptedAt > 0) return item.acceptedAt
      if (typeof item.evidence !== 'string' || item.evidence.trim() === '') return 0
      return typeof item.updatedAt === 'number' && isFinite(item.updatedAt) && item.updatedAt > 0 ? item.updatedAt : 1
    }

    function normalizeTask(item) {
      if (item === null || typeof item !== 'object') return null
      if (typeof item.title !== 'string') return null
      return {
        id: typeof item.id === 'string' && item.id !== '' ? item.id : createId('t'),
        title: item.title,
        titleSource: item.titleSource === 'auto' ? 'auto' : 'manual',
        note: typeof item.note === 'string' ? item.note : '',
        status: STATUS_ORDER.includes(item.status) ? item.status : 'todo',
        progress: clampPercent(item.progress, 0),
        priority: PRIORITIES.includes(item.priority) ? item.priority : 'normal',
        dueDate: typeof item.dueDate === 'string' ? item.dueDate : '',
        tags: asStringList(item.tags),
        blocked: item.blocked === true,
        reviewReason: typeof item.reviewReason === 'string' ? item.reviewReason : '',
        evidence: typeof item.evidence === 'string' ? item.evidence : '',
        deliverables: Array.isArray(item.deliverables) ? item.deliverables.filter(entry => typeof entry === 'string') : [],
        requireHuman: item.requireHuman === true,
        nextAction: typeof item.nextAction === 'string' ? item.nextAction : '',
        claims: Array.isArray(item.claims) ? item.claims.filter(claim => claim !== null && typeof claim === 'object') : [],
        pendingVerification: Array.isArray(item.pendingVerification) ? item.pendingVerification.filter(entry => typeof entry === 'string') : [],
        reviews: Array.isArray(item.reviews) ? item.reviews : [],
        events: Array.isArray(item.events) ? item.events : [],
        acceptedBy: item.acceptedBy === 'auto' || item.acceptedBy === 'human' ? item.acceptedBy : '',
        acceptedAt: typeof item.acceptedAt === 'number' && isFinite(item.acceptedAt) ? item.acceptedAt : 0,
        // When the executor last reported the card, and whether a later round of
        // its Session made that report older than the conversation. Both are read
        // straight through: the panel only writes the second one. A card written
        // before `submittedAt` existed gets the time of the verdict that was
        // attached to its report - the same fallback the Host applies, or the
        // staleness check would never fire for any card on an existing board.
        submittedAt: derivedSubmittedAt(item),
        staleAt: typeof item.staleAt === 'number' && isFinite(item.staleAt) && item.staleAt > 0
          ? item.staleAt
          : 0,
        acceptance: item.acceptance !== null && typeof item.acceptance === 'object' && Array.isArray(item.acceptance.reasons)
          ? item.acceptance
          : null,
        verification: item.verification !== null && typeof item.verification === 'object'
          ? {
            checked: item.verification.checked === true,
            missing: Array.isArray(item.verification.missing) ? item.verification.missing.filter(entry => typeof entry === 'string') : [],
            unresolved: Array.isArray(item.verification.unresolved) ? item.verification.unresolved.filter(entry => typeof entry === 'string') : [],
          }
          : null,
        sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
        workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : '',
        agentPreset: typeof item.agentPreset === 'string' ? item.agentPreset : '',
        // 0 means the bound Session never received the board context. A document
        // from before the field existed is read the same way the Host reads it:
        // a card that already has a Session and has moved past todo was
        // dispatched, so it offers "open" rather than "dispatch again".
        contextSentAt: (() => {
          if (typeof item.contextSentAt === 'number' && isFinite(item.contextSentAt) && item.contextSentAt >= 0) return item.contextSentAt
          const bound = typeof item.sessionId === 'string' && item.sessionId !== ''
          const started = typeof item.status === 'string' && item.status !== '' && item.status !== 'todo' && item.status !== 'backlog'
          if (!bound || !started) return 0
          return typeof item.updatedAt === 'number' && isFinite(item.updatedAt) ? item.updatedAt : 1
        })(),
        createdAt: typeof item.createdAt === 'number' && isFinite(item.createdAt) ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === 'number' && isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
      }
    }

    /**
     * Keep a bounded list of non-empty strings from untrusted input.
     * @param value - candidate list.
     * @returns the cleaned list.
     */
    function asStringList(value) {
      if (!Array.isArray(value)) return []
      const list = []
      for (const candidate of value) {
        if (typeof candidate !== 'string' || candidate === '') continue
        if (list.includes(candidate)) continue
        list.push(candidate)
      }
      return list
    }

    /**
     * Parse one stored memory entry.
     * @param item - candidate from the stored document.
     * @returns a normalized entry, or null when the entry is unusable.
     */
    function normalizeMemory(item) {
      if (item === null || typeof item !== 'object') return null
      const text = typeof item.text === 'string' ? item.text : ''
      if (text.trim() === '') return null
      return {
        id: typeof item.id === 'string' && item.id !== '' ? item.id : createId('m'),
        text,
        taskId: typeof item.taskId === 'string' ? item.taskId : '',
        createdAt: typeof item.createdAt === 'number' && isFinite(item.createdAt) ? item.createdAt : Date.now(),
      }
    }

    /**
     * Render one line of the materials text from a structured entry of an older
     * document: `- 名称：value`, with the description appended in parentheses
     * when there is one. A blank value keeps only the name.
     * @param name - the entry name, already trimmed and known to be non-empty.
     * @param value - the entry value.
     * @param description - the optional description.
     * @returns one line of the materials text.
     */
    function materialsLine(name, value, description) {
      let line = '- ' + name
      if (typeof value === 'string' && value !== '') line += '：' + value
      if (typeof description === 'string' && description.trim() !== '') line += '（' + description.trim() + '）'
      return line
    }

    /**
     * Read a project's materials text, folding the structured fields of an
     * older document into it.
     *
     * Version 11 and earlier kept a `references` list; a version-9 document also
     * kept a free-text `shared` block and a `sharedEntries` list that were folded
     * into that list. Version 12 has one multi-line text, so every old entry
     * becomes one line, in the order the old arrays held it. A document that
     * already carries a non-empty text keeps it as-is, which makes the migration
     * idempotent when a migrated document is read back.
     * @param item - raw stored project.
     * @returns the materials text, bounded by MAX_MATERIALS_LENGTH.
     */
    function migrateMaterials(item) {
      const existing = typeof item.materials === 'string' ? item.materials : ''
      if (existing.trim() !== '') return existing.slice(0, MAX_MATERIALS_LENGTH)
      const lines = []
      // The version-9 free text became a note named 项目说明, kept first: that is
      // where the project read it. A note carries no description parens.
      const sharedText = typeof item.shared === 'string' ? item.shared : ''
      if (sharedText.trim() !== '') lines.push(materialsLine('项目说明', sharedText, ''))
      const source = Array.isArray(item.references) ? item.references : []
      for (let index = 0; index < source.length; index += 1) {
        const entry = source[index]
        if (entry === null || typeof entry !== 'object') continue
        const name = typeof entry.name === 'string' ? entry.name.trim() : ''
        if (name === '') continue
        // A note is convention text, never a probe target: it is rendered like
        // any other line but keeps no description parens.
        const note = entry.kind === 'note'
        lines.push(materialsLine(name,
          typeof entry.value === 'string' ? entry.value : '',
          note ? '' : (typeof entry.description === 'string' ? entry.description : '')))
      }
      // A version-9 shared entry carried a path where a link carries its value.
      const legacySource = Array.isArray(item.sharedEntries) ? item.sharedEntries : []
      for (let index = 0; index < legacySource.length; index += 1) {
        const entry = legacySource[index]
        if (entry === null || typeof entry !== 'object') continue
        const name = typeof entry.name === 'string' ? entry.name.trim() : ''
        if (name === '') continue
        lines.push(materialsLine(name,
          typeof entry.path === 'string' ? entry.path : '',
          typeof entry.description === 'string' ? entry.description : ''))
      }
      const text = lines.join('\n')
      return text.length > MAX_MATERIALS_LENGTH ? text.slice(0, MAX_MATERIALS_LENGTH) : text
    }

    /**
     * Parse a stored draft plan.
     *
     * A draft is a proposal, not work: it lives only until the human accepts it
     * (`plan.apply`) or throws it away (`plan.discard`). Only the fields the Host
     * defines are kept, so a hand-edited document cannot smuggle extra state
     * into the board through the draft.
     * @param item - candidate from the stored document.
     * @returns a normalized plan, or null when there is no usable draft.
     */
    function normalizePlan(item) {
      if (item === null || typeof item !== 'object') return null
      const source = Array.isArray(item.items) ? item.items : []
      const items = []
      for (let index = 0; index < source.length && items.length < MAX_PLAN_ITEMS; index += 1) {
        const entry = source[index]
        if (entry === null || typeof entry !== 'object') continue
        const title = typeof entry.title === 'string' ? entry.title.trim() : ''
        if (title === '' || title.length > MAX_PLAN_TITLE) continue
        items.push({
          title,
          note: typeof entry.note === 'string' ? entry.note : '',
          priority: PRIORITIES.includes(entry.priority) ? entry.priority : 'normal',
          tags: asStringList(entry.tags),
          deliverables: Array.isArray(entry.deliverables) ? entry.deliverables.filter(value => typeof value === 'string') : [],
        })
      }
      if (items.length === 0) return null
      return {
        id: typeof item.id === 'string' && item.id !== '' ? item.id : createId('plan-'),
        summary: typeof item.summary === 'string' ? item.summary : '',
        createdAt: typeof item.createdAt === 'number' && isFinite(item.createdAt) ? item.createdAt : Date.now(),
        items,
      }
    }

    /**
     * Normalize the acceptance rules of one project.
     * @param value - candidate rules.
     * @returns the rules with every default filled in.
     */
    function normalizeRules(value) {
      const source = value !== null && typeof value === 'object' ? value : {}
      return {
        requireEvidence: typeof source.requireEvidence === 'boolean' ? source.requireEvidence : true,
        requireDeliverables: typeof source.requireDeliverables === 'boolean' ? source.requireDeliverables : false,
        verifyDeliverables: typeof source.verifyDeliverables === 'boolean' ? source.verifyDeliverables : true,
        requireSession: typeof source.requireSession === 'boolean' ? source.requireSession : false,
        blockOnDebt: typeof source.blockOnDebt === 'boolean' ? source.blockOnDebt : true,
      }
    }

    /**
     * Parse one stored project. A blank name is kept for the same reason a
     * blank subtask title is: editing must not drop the record under the
     * cursor.
     * @param item - candidate from the stored document.
     * @returns a normalized project, or null when the entry is unusable.
     */
    function normalizeProject(item) {
      if (item === null || typeof item !== 'object') return null
      if (typeof item.name !== 'string') return null
      const tasks = []
      const taskSource = Array.isArray(item.tasks) ? item.tasks : []
      for (let index = 0; index < taskSource.length; index += 1) {
        const task = normalizeTask(taskSource[index])
        if (task !== null) tasks.push(task)
      }
      const memory = []
      const memorySource = Array.isArray(item.memory) ? item.memory : []
      for (let index = 0; index < memorySource.length; index += 1) {
        const entry = normalizeMemory(memorySource[index])
        if (entry !== null) memory.push(entry)
      }
      // A link to a subtask that no longer exists is dropped, never rendered as a dangling id.
      // Trashed cards still count, so restoring one brings its memory links back.
      const known = {}
      for (let index = 0; index < tasks.length; index += 1) known[tasks[index].id] = true
      const trashSource = Array.isArray(item.trash) ? item.trash : []
      const trash = []
      for (let index = 0; index < trashSource.length; index += 1) {
        const record = trashSource[index]
        if (record === null || typeof record !== 'object') continue
        const task = normalizeTask(record.task)
        if (task === null) continue
        known[task.id] = true
        trash.push({
          task,
          index: typeof record.index === 'number' && isFinite(record.index) ? Math.max(0, Math.floor(record.index)) : 0,
          deletedAt: typeof record.deletedAt === 'number' && isFinite(record.deletedAt) ? record.deletedAt : Date.now(),
        })
      }
      for (let index = 0; index < memory.length; index += 1) {
        if (memory[index].taskId !== '' && known[memory[index].taskId] !== true) memory[index].taskId = ''
      }
      // Version 12 folds the structured materials of older documents into one
      // multi-line text, in memory, so what gets written back is already v12 and
      // no reference list, card reference or draft reference survives.
      const plan = normalizePlan(item.plan)
      return {
        id: typeof item.id === 'string' && item.id !== '' ? item.id : createId('p'),
        name: item.name,
        acceptanceMode: item.acceptanceMode === 'human' ? 'human' : 'auto',
        acceptanceRules: normalizeRules(item.acceptanceRules),
        requiredLayers: Array.isArray(item.requiredLayers) ? item.requiredLayers.filter(entry => typeof entry === 'string') : [],
        anchor: item.anchor !== null && typeof item.anchor === 'object' ? item.anchor : { digest: '', decisions: [], risks: [], deviations: [] },
        lastCheckAt: typeof item.lastCheckAt === 'number' ? item.lastCheckAt : 0,
        rootDir: typeof item.rootDir === 'string' ? item.rootDir : '',
        materials: migrateMaterials(item),
        plan,
        tasks,
        memory,
        trash,
        createdAt: typeof item.createdAt === 'number' && isFinite(item.createdAt) ? item.createdAt : Date.now(),
      }
    }

    /**
     * Migrate the earlier flat task list (`status: queued | doing | done`) into
     * one project, so an existing board keeps its work after the upgrade.
     * @param list - legacy task array.
     * @returns a board document holding those tasks in a single project.
     */
    function migrateLegacyTasks(list) {
      const tasks = []
      for (let index = 0; index < list.length; index += 1) {
        const item = list[index]
        if (item === null || typeof item !== 'object') continue
        const title = typeof item.title === 'string' ? item.title : ''
        if (title.trim() === '') continue
        const status = item.status === 'done' ? 'done' : item.status === 'doing' ? 'doing' : 'queued'
        const progress = status === 'done' ? 100 : status === 'doing' ? 50 : 0
        const session = typeof item.session === 'string' ? item.session.trim() : ''
        tasks.push({
          id: typeof item.id === 'string' && item.id !== '' ? item.id : createId('t'),
          title,
          titleSource: 'manual',
          note: session === '' ? '' : session,
          status: status === 'doing' ? 'running' : status === 'done' ? 'done' : 'todo',
          progress,
          priority: 'normal',
          dueDate: '',
          tags: [],
          blocked: false,
          requireHuman: false,
          evidence: '',
          deliverables: [],
          acceptedBy: '',
          acceptedAt: 0,
          acceptance: null,
          reviewReason: '',
          sessionId: '',
          workspaceId: '',
          agentPreset: '',
          createdAt: typeof item.createdAt === 'number' && isFinite(item.createdAt) ? item.createdAt : Date.now(),
          updatedAt: Date.now(),
        })
      }
      if (tasks.length === 0) return { version: DOC_VERSION, projects: [] }
      return {
        version: DOC_VERSION,
        projects: [{
          id: createId('p'),
          name: '默认项目',
          acceptanceMode: 'auto',
          plan: null,
          materials: '',
          tasks,
          memory: [],
          trash: [],
          createdAt: Date.now(),
        }],
      }
    }

    /**
     * Parse a stored document of any earlier version into projects.
     * @param raw - serialized board document.
     * @returns the board projects, in creation order.
     */
    function parseProjects(raw) {
      if (raw === '') return []
      let document
      try {
        document = JSON.parse(raw)
      } catch (error) {
        return []
      }
      if (document === null || typeof document !== 'object') return []
      if (Array.isArray(document)) return migrateLegacyTasks(document).projects
      if (Array.isArray(document.projects)) {
        const projects = []
        for (let index = 0; index < document.projects.length; index += 1) {
          const project = normalizeProject(document.projects[index])
          if (project !== null) projects.push(project)
        }
        return projects
      }
      if (Array.isArray(document.tasks)) return migrateLegacyTasks(document.tasks).projects
      return []
    }

    /**
     * Serialize projects for storage.
     * @param projects - the projects to keep.
     * @returns the stored document string.
     */
    function serializeProjects(projects) {
      return JSON.stringify({ version: DOC_VERSION, projects })
    }

    /**
     * Board state backed by the Host document, with this browser's local
     * storage kept as a mirror and as the fallback when the Host route is not
     * reachable (for example an install whose Host half is disabled).
     *
     * Writes are fire-and-forget for the UI: the local mirror updates at once,
     * operations queue in order, a short burst coalesces into one request, and
     * the Host's returned board replaces the mirror on every acknowledgement.
     * A stale revision is rebased once against the returned board.
     *
     * @returns the current projects, a local commit function, and the sync handle.
     */
    function useBoard() {
      const [raw, setRaw] = React.useState(readStored)
      const projects = React.useMemo(() => parseProjects(raw), [raw])
      const [archived, setArchived] = React.useState([])
      const [status, setStatus] = React.useState('connecting')
      const [recovered, setRecovered] = React.useState(false)
      const [stuck, setStuck] = React.useState(0)
      const revisionRef = React.useRef(-1)
      const queueRef = React.useRef([])
      const timerRef = React.useRef(null)
      const busyRef = React.useRef(false)
      const rebasesRef = React.useRef(0)
      const retriesRef = React.useRef(0)
      // Forward reference: flush may be entered while a send is in flight and needs to
      // schedule the next pass, but scheduleFlush itself depends on flush.
      const scheduleFlushRef = React.useRef(() => {})
      // Cold storage is read on demand, so a write to it needs a reload *after* the ops
      // reach the Host: reloading at enqueue time raced the flush and showed the
      // archive as it was before the write.
      const afterFlushRef = React.useRef([])

      // Project material text this browser typed but the Host has not echoed
      // back yet, per project. See adopt() for why the mirror needs it.
      const heldMaterialsRef = React.useRef(new Map())
      // Card titles this browser typed but the Host has not echoed back yet, per
      // task id. Same reason as the materials text: the write waits out the
      // typing burst, so a poll landing inside that window would otherwise put
      // the older title back under a caret that is still in the field.
      const heldTitlesRef = React.useRef(new Map())

      const commit = React.useCallback((next) => {
        const serialized = serializeProjects(next)
        writeStored(serialized)
        setRaw(serialized)
      }, [])

      /**
       * Load the cold-storage document.
       *
       * It is read on demand rather than polled: archived cards do not change
       * while the board is open, and keeping them out of the poll is the point.
       * @returns the archived projects.
       */
      const loadArchive = React.useCallback(async () => {
        try {
          const response = await fetch(HOST_ARCHIVE_PATH, { cache: 'no-store', headers: { accept: 'application/json' } })
          if (!response.ok) return
          const body = await response.json()
          const projects = body !== null && body !== undefined && Array.isArray(body.projects) ? body.projects : []
          setArchived(projects)
        } catch (error) {
          /* the panel still works without cold storage */
        }
      }, [])

      /**
       * Replace the mirror with a board the Host returned.
       *
       * The board is a photograph of the Host *before* this browser's unsent
       * work. For the material box that is the difference between a calm
       * autosave and a caret that jumps: the poll skips a queue that still has
       * operations in it, but text sitting in the idle window is only in the
       * mirror, so a poll landing there used to put the older text back into the
       * box while the user was still typing in it. A project with a held text
       * keeps that text; the hold ends as soon as a board arrives carrying
       * exactly it (the write landed) or the project is gone, so a later write
       * from anywhere else still wins.
       * @param board - Host board document.
       */
      const adopt = React.useCallback((board) => {
        if (board === null || typeof board !== 'object') return
        if (typeof board.revision === 'number' && isFinite(board.revision)) revisionRef.current = board.revision
        const incoming = Array.isArray(board.projects) ? board.projects : []
        let list = incoming
        const held = heldMaterialsRef.current
        if (held.size > 0) {
          list = incoming.map((project) => {
            if (!held.has(project.id)) return project
            const text = held.get(project.id)
            if (project.materials === text) {
              held.delete(project.id)
              return project
            }
            return { ...project, materials: text }
          })
          for (const id of Array.from(held.keys())) {
            if (!incoming.some(project => project.id === id)) held.delete(id)
          }
        }
        // The same protection for a card title still inside its typing window: a
        // board that predates the write must not put the older name back under
        // the caret. Tasks are keyed by id, which is unique across projects.
        const heldTitles = heldTitlesRef.current
        if (heldTitles.size > 0) {
          const seenTasks = new Set()
          list = list.map((project) => {
            const tasks = Array.isArray(project.tasks) ? project.tasks : []
            let touched = false
            const nextTasks = tasks.map((task) => {
              if (task === null || typeof task !== 'object' || typeof task.id !== 'string') return task
              seenTasks.add(task.id)
              if (!heldTitles.has(task.id)) return task
              const title = heldTitles.get(task.id)
              if (task.title === title) {
                // The write landed: the hold ends, so a later rename from anyone
                // else still wins.
                heldTitles.delete(task.id)
                return task
              }
              touched = true
              return { ...task, title }
            })
            return touched ? { ...project, tasks: nextTasks } : project
          })
          for (const id of Array.from(heldTitles.keys())) {
            if (!seenTasks.has(id)) heldTitles.delete(id)
          }
        }
        const serialized = JSON.stringify({ version: DOC_VERSION, projects: list })
        writeStored(serialized)
        setRaw(serialized)
      }, [])

      /** Run the callbacks that were waiting for the queue to reach the Host. */
      const runAfterFlush = React.useCallback(() => {
        const waiting = afterFlushRef.current
        afterFlushRef.current = []
        for (const callback of waiting) callback()
      }, [])

      /** Send whatever is queued, then settle the status. */
      const flush = React.useCallback(async () => {
        // A send is already in flight: come back once it is done instead of dropping
        // this pass, or work queued while a POST is open would sit unsent until some
        // unrelated event happened to trigger the next flush.
        if (busyRef.current) {
          scheduleFlushRef.current(FLUSH_DELAY_MS)
          return
        }
        if (typeof fetch !== 'function') {
          setStatus('local')
          return
        }
        const queued = queueRef.current
        if (queued.length === 0) {
          setStatus('synced')
          // Nothing to send, so anything waiting on a flush has already waited long
          // enough: an empty queue is the definition of flushed.
          runAfterFlush()
          return
        }
        busyRef.current = true
        queueRef.current = []
        try {
          const response = await fetch(HOST_OPS_PATH, {
            method: 'POST',
            cache: 'no-store',
            headers: { 'content-type': 'application/json', [HOST_GUARD_HEADER]: '1' },
            body: JSON.stringify({ revision: revisionRef.current, ops: queued }),
          })
          if (response.status === 409 || response.status === 412) {
            const body = await response.json().catch(() => null)
            if (body !== null && body !== undefined) adopt(body.board)
            rebasesRef.current += 1
            if (rebasesRef.current <= 1) {
              queueRef.current = queued.concat(queueRef.current)
              setStatus('pending')
              scheduleFlush(FLUSH_DELAY_MS)
              return
            }
            // The Host keeps winning: keep the queued work so the user can retry or
            // discard it, and say so instead of claiming the board is synced.
            queueRef.current = queued.concat(queueRef.current)
            rebasesRef.current = 0
            setStuck(queueRef.current.length)
            setStatus('conflict')
            return
          }
          if (response.status === 403 || response.status === 404) {
            // The Host half is not mounted in this profile: stay local.
            queueRef.current = []
            setStatus('local')
            return
          }
          if (!response.ok) throw new Error('board ops failed: HTTP ' + response.status)
          const body = await response.json()
          // Adopt only when nothing is still waiting: otherwise this response
          // predates the user's newer edits and would revert them on screen.
          if (queueRef.current.length === 0) {
            adopt(body.board)
          }
          rebasesRef.current = 0
          retriesRef.current = 0
          if (queueRef.current.length > 0) {
            setStatus('pending')
            scheduleFlush(FLUSH_DELAY_MS)
          } else {
            setStatus('synced')
            // Everything queued has reached the Host: now it is safe to read the
            // surfaces that are loaded on demand (cold storage).
            runAfterFlush()
          }
        } catch (error) {
          queueRef.current = queued.concat(queueRef.current)
          setStatus('offline')
          const delay = RETRY_DELAYS_MS[Math.min(retriesRef.current, RETRY_DELAYS_MS.length - 1)]
          retriesRef.current += 1
          scheduleFlush(delay)
        } finally {
          busyRef.current = false
        }
      }, [adopt, runAfterFlush])

      /** @param delay - milliseconds to wait before the next flush. */
      const scheduleFlush = React.useCallback((delay) => {
        if (timerRef.current !== null) return
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          void flush()
        }, delay)
      }, [flush])
      // Published after the declaration so `flush` can reach it without a cycle.
      scheduleFlushRef.current = scheduleFlush

      /**
       * Queue operations for the Host. Same-target field writes replace the
       * pending one instead of queueing behind it, so typing costs one op.
       * @param ops - operations to queue.
       */
      const enqueue = React.useCallback((ops, afterFlush) => {
        if (typeof afterFlush === 'function') afterFlushRef.current.push(afterFlush)
        if (!Array.isArray(ops) || ops.length === 0) return
        for (const op of ops) {
          if (op === null || typeof op !== 'object') continue
          if (COALESCED_OPS.includes(op.type)) {
            const key = opKey(op)
            const index = queueRef.current.findIndex(entry => opKey(entry) === key)
            if (index >= 0) {
              const pending = queueRef.current[index]
              if (op.type === 'task.patch' && pending.type === 'task.patch') {
                // Field-level merge: editing three controls on one card must
                // reach the Host as one patch that carries all three fields.
                queueRef.current[index] = { ...pending, patch: { ...pending.patch, ...op.patch } }
              } else {
                queueRef.current[index] = op
              }
              continue
            }
          }
          queueRef.current.push(op)
        }
        setStatus('pending')
        scheduleFlush(FLUSH_DELAY_MS)
      }, [scheduleFlush])

      // First load: adopt the Host board, or seed the Host from this browser's
      // document when the Host document is still empty.
      React.useEffect(() => {
        let cancelled = false
        const load = async () => {
          if (typeof fetch !== 'function') {
            if (!cancelled) setStatus('local')
            return
          }
          try {
            const response = await fetch(HOST_STATE_PATH, { cache: 'no-store', headers: { accept: 'application/json' } })
            if (!response.ok) {
              if (!cancelled) setStatus('local')
              return
            }
            const body = await response.json()
            if (cancelled) return
            if (body !== null && body !== undefined && body.recovered === true) setRecovered(true)
            const board = body === null || body === undefined ? null : body.board
            const hostProjects = board !== null && board !== undefined && Array.isArray(board.projects) ? board.projects : []
            const localProjects = parseProjects(readStored())
            if (hostProjects.length === 0 && localProjects.length > 0) {
              // One-time migration: keep a copy of the browser document first.
              try {
                writeStoredBackup(readStored())
              } catch (error) {
                /* the copy is a convenience, not a requirement */
              }
              revisionRef.current = board !== null && board !== undefined && typeof board.revision === 'number'
                ? board.revision
                : 0
              queueRef.current = [{
                type: 'board.import',
                document: { version: DOC_VERSION, projects: localProjects },
              }]
              setStatus('pending')
              void flush()
              return
            }
            adopt(board)
            setStatus('synced')
          } catch (error) {
            if (!cancelled) setStatus('local')
          }
        }
        void load()
        return () => {
          cancelled = true
        }
      }, [adopt, flush])

      // Another window on the same origin follows this one through storage.
      React.useEffect(() => {
        const onStorage = (event) => {
          if (event.key !== STORAGE_KEY) return
          setRaw(typeof event.newValue === 'string' ? event.newValue : '')
        }
        window.addEventListener('storage', onStorage)
        return () => {
          window.removeEventListener('storage', onStorage)
          if (timerRef.current !== null) {
            clearTimeout(timerRef.current)
            timerRef.current = null
          }
        }
      }, [])

      // Follow the Host document so a change made elsewhere — another window,
      // or an agent calling greenlight_* — appears here without a reload.
      // Skipped while this surface has unsent work, so a poll never overwrites
      // an edit the user just made.
      React.useEffect(() => {
        if (typeof fetch !== 'function') return undefined
        let stopped = false
        const poll = async () => {
          if (stopped || busyRef.current || queueRef.current.length > 0) return
          try {
            const response = await fetch(HOST_STATE_PATH, { cache: 'no-store', headers: { accept: 'application/json' } })
            if (!response.ok || stopped) return
            const body = await response.json()
            if (stopped || body === null || body === undefined) return
            if (body.recovered === true) setRecovered(true)
            const revision = typeof body.revision === 'number' ? body.revision : revisionRef.current
            if (revision > revisionRef.current) adopt(body.board)
          } catch (error) {
            /* keep the current mirror; the next tick retries */
          }
        }

        // A live stream turns every Host revision into an immediate re-read;
        // the interval stays as a slow fallback and as the only mechanism when
        // EventSource is unavailable.
        let source = null
        if (typeof EventSource === 'function') {
          try {
            source = new EventSource(HOST_EVENTS_PATH)
            source.addEventListener('revision', () => { void poll() })
            source.onerror = () => { /* the interval keeps the mirror fresh */ }
          } catch (error) {
            source = null
          }
        }
        const interval = source === null ? POLL_INTERVAL_MS : SSE_FALLBACK_POLL_MS
        const timer = setInterval(() => { void poll() }, interval)
        return () => {
          stopped = true
          clearInterval(timer)
          if (source !== null && typeof source.close === 'function') source.close()
        }
      }, [adopt])

      return [projects, commit, {
        enqueue,
        status,
        recovered,
        stuck,
        archived,
        loadArchive,
        setArchived,
        /**
         * Keep a project's material text locally until the Host echoes it back.
         * @param projectId - the project the text belongs to.
         * @param materials - the text as it stands in the box.
         */
        holdMaterials: (projectId, materials) => {
          heldMaterialsRef.current.set(projectId, materials)
        },
        /**
         * Keep a card's title locally until the Host echoes it back.
         * @param taskId - the card the title belongs to.
         * @param title - the title as it stands in the field.
         */
        holdTitle: (taskId, title) => {
          heldTitlesRef.current.set(taskId, title)
        },
        /** Retry the work that a conflict left unsent. */
        retryStuck: () => {
          setStuck(0)
          setStatus('pending')
          scheduleFlush(FLUSH_DELAY_MS)
        },
        /** Drop the unsent work and take the Host's board as truth. */
        discardStuck: async () => {
          queueRef.current = []
          // "Discard" means the Host wins, so the locally held text - the project
          // materials and any card title still inside its typing window - goes
          // with the rest of the unsent work.
          heldMaterialsRef.current.clear()
          heldTitlesRef.current.clear()
          setStuck(0)
          try {
            const response = await fetch(HOST_STATE_PATH, { cache: 'no-store', headers: { accept: 'application/json' } })
            if (response.ok) {
              const body = await response.json()
              if (body !== null && body !== undefined) adopt(body.board)
            }
          } catch (error) {
            /* keep the mirror; the next poll retries */
          }
          setStatus('synced')
        },
      }]
    }

    /**
     * Follow the Session Controller's list without polling. Effects are the
     * only subscription point, so a render never installs a listener.
     * @param sessions - the Session Controller service, when this profile has one.
     * @returns the latest list snapshot, or null while the service is absent.
     */
    function useSessionsSnapshot(sessions) {
      const read = () => {
        if (sessions === undefined || sessions === null) return null
        try {
          return sessions.list.getSnapshot()
        } catch (error) {
          return null
        }
      }
      const [snapshot, setSnapshot] = React.useState(read)
      React.useEffect(() => {
        if (sessions === undefined || sessions === null) return undefined
        return sessions.list.subscribe(() => { setSnapshot(read()) })
      }, [sessions])
      return snapshot
    }

/**
 * The Sessions the workspace registry currently reports as archived.
 *
 * DSH keeps this set itself (`workspaces.list` -> `archivedSessionIds`), and its
 * own sidebar refuses to open those rows, so the board reads the same set instead
 * of guessing from a Session that merely stopped being listed.
 * @param workspaces - the Workspace service, when this profile has one.
 * @returns archived Session ids, empty when the service is absent.
 */
    function useArchivedSessionIds(workspaces) {
      const read = () => {
        if (workspaces === undefined || workspaces === null) return []
        if (workspaces.list === undefined || workspaces.list === null) return []
        try {
          const snapshot = workspaces.list.getSnapshot()
          return Array.isArray(snapshot.archivedSessionIds) ? snapshot.archivedSessionIds : []
        } catch (error) {
          return []
        }
      }
      const [ids, setIds] = React.useState(read)
      React.useEffect(() => {
        if (workspaces === undefined || workspaces === null) return undefined
        if (workspaces.list === undefined || workspaces.list === null) return undefined
        if (typeof workspaces.list.subscribe !== 'function') return undefined
        return workspaces.list.subscribe(() => { setIds(read()) })
      }, [workspaces])
      return ids
    }

/**
 * The Workspaces a new Session can join, as select options.
 *
 * DSH orders them itself (`workspaces.list` -> `items`), so the board offers that
 * order instead of inventing one.
 * @param workspaces - the Workspace service, when this profile has one.
 * @returns `{ id, label }` options, empty when the service is absent.
 */
    function useWorkspaceOptions(workspaces) {
      const read = () => {
        if (workspaces === undefined || workspaces === null) return []
        if (workspaces.list === undefined || workspaces.list === null) return []
        try {
          const snapshot = workspaces.list.getSnapshot()
          const items = snapshot === null || snapshot === undefined ? [] : snapshot.items
          if (!Array.isArray(items)) return []
          return items
            .filter(item => item !== null && item !== undefined && typeof item.workspaceId === 'string')
            .map(item => ({
              id: item.workspaceId,
              label: typeof item.title === 'string' && item.title !== ''
                ? item.title
                : (typeof item.path === 'string' && item.path !== '' ? item.path : item.workspaceId),
            }))
        } catch (error) {
          return []
        }
      }
      const [options, setOptions] = React.useState(read)
      React.useEffect(() => {
        if (workspaces === undefined || workspaces === null) return undefined
        if (workspaces.list === undefined || workspaces.list === null) return undefined
        if (typeof workspaces.list.subscribe !== 'function') return undefined
        return workspaces.list.subscribe(() => { setOptions(read()) })
      }, [workspaces])
      return options
    }

    /* --------------------------------------------------------------- derived */

    /**
     * A project's completion: the average of its subtask percentages.
     * @param project - project to measure.
     * @returns an integer from 0 to 100.
     */
    /**
     * The single acceptance choice a project's stored pair describes.
     *
     * Storage keeps `acceptanceMode` and `acceptanceRules.blockOnDebt` apart
     * because the Host verifies them separately, but to a reader they are one
     * decision, so the select shows exactly three states.
     * @param project - the project to read.
     * @returns `auto`, `autoDebt`, or `human`.
     */
    function acceptanceChoiceOf(project) {
      if (project.acceptanceMode === 'human') return 'human'
      return project.acceptanceRules.blockOnDebt === true ? 'autoDebt' : 'auto'
    }

    function projectPercent(project) {
      if (project.tasks.length === 0) return 0
      // A card counts in full only once it is actually done: work waiting in
      // review is capped just below 100, so the project bar cannot read 100%
      // while nothing has been accepted.
      let total = 0
      for (let index = 0; index < project.tasks.length; index += 1) {
        const task = project.tasks[index]
        total += task.status === 'done' ? 100 : Math.min(task.progress, 99)
      }
      return Math.round(total / project.tasks.length)
    }

    /**
     * The project's color band: any blocked subtask forces red, work waiting for a
     * human reads yellow, otherwise the average decides — red below 40%, yellow
     * below 80%, green at or above it. An empty project has no band.
     * @param project - project to classify.
     * @returns one of 'idle', 'red', 'yellow', 'green'.
     */
    function projectTone(project) {
      if (project.tasks.length === 0) return 'idle'
      let pendingReview = false
      for (let index = 0; index < project.tasks.length; index += 1) {
        if (project.tasks[index].blocked) return 'red'
        if (project.tasks[index].status === 'review') pendingReview = true
      }
      if (pendingReview) return 'yellow'
      const percent = projectPercent(project)
      if (percent >= 80) return 'green'
      if (percent >= 40) return 'yellow'
      return 'red'
    }

    /**
     * Read one Session summary from the list snapshot.
     * @param snapshot - Session list snapshot, or null when unavailable.
     * @param sessionId - Session to look up.
     * @returns the summary, or null when the Session is unknown or the service is absent.
     */
    function sessionSummaryOf(snapshot, sessionId) {
      if (snapshot === null || sessionId === '') return null
      const byId = snapshot.byId
      if (byId === undefined || byId === null) return null
      const summary = byId[sessionId]
      return summary === undefined ? null : summary
    }

    /**
     * The titles a subtask can be named after, newest Session first.
     * @param snapshot - Session list snapshot, or null.
     * @returns linkable Session options, bounded by SESSION_OPTION_LIMIT.
     */
    function sessionOptionsOf(snapshot) {
      const options = []
      if (snapshot === null) return options
      const ids = Array.isArray(snapshot.ids) ? snapshot.ids : []
      const byId = snapshot.byId || {}
      for (let index = 0; index < ids.length && options.length < SESSION_OPTION_LIMIT; index += 1) {
        const summary = byId[ids[index]]
        if (summary === undefined || summary === null) continue
        const label = typeof summary.displayTitle === 'string' && summary.displayTitle !== ''
          ? summary.displayTitle
          : String(summary.id)
        options.push({ id: String(summary.id), label, running: summary.running === true })
      }
      return options
    }

    /**
     * The Workspace a new Session should join: the first one the host lists.
     * @param workspaces - the Workspace Controller service, when present.
     * @returns a Workspace id, or '' when none is known.
     */
    function preferredWorkspaceId(workspaces) {
      if (workspaces === undefined || workspaces === null) return ''
      try {
        const snapshot = workspaces.list.getSnapshot()
        const items = snapshot === null || snapshot === undefined ? [] : snapshot.items
        if (!Array.isArray(items) || items.length === 0) return ''
        const first = items[0]
        return first !== undefined && typeof first.workspaceId === 'string' ? first.workspaceId : ''
      } catch (error) {
        return ''
      }
    }

    /**
     * Fill a localized template's `%s` placeholder.
     * @param template - localized text containing one `%s`.
     * @param value - replacement text.
     * @returns the filled text.
     */
    function fill(template, value) {
      return template.replace('%s', value)
    }

    /**
     * Cut text to a readable preview length.
     * @param text - text to shorten.
     * @param limit - maximum characters kept.
     * @returns the text, or its first `limit` characters followed by an ellipsis.
     */
    function truncateText(text, limit) {
      if (typeof text !== 'string' || text.length <= limit) return text
      return text.slice(0, limit) + '…'
    }

    /**
     * Read a human message from an unknown error.
     * @param error - thrown value.
     * @returns its message, or its string form.
     */
    function messageOf(error) {
      if (error === null || error === undefined) return ''
      if (typeof error === 'string') return error
      if (typeof error.message === 'string') return error.message
      return String(error)
    }

    /**
     * Whether the opt-in auto dispatcher is on for this browser.
     * @returns the stored flag.
     */
/** localStorage key for the project rail collapse state. */
    const RAIL_KEY = 'dsh.greenlight.railCollapsed'

    /**
     * @returns whether the project rail starts collapsed.
     */
    function readRailCollapsed() {
      try {
        return window.localStorage.getItem(RAIL_KEY) === '1'
      } catch (error) {
        return false
      }
    }

    /**
     * @param collapsed - whether the rail is collapsed.
     */
    function writeRailCollapsed(collapsed) {
      try {
        window.localStorage.setItem(RAIL_KEY, collapsed ? '1' : '0')
      } catch (error) {
        /* the rail still toggles for this session */
      }
    }

    function readAutoFlag() {
      try {
        return window.localStorage.getItem(AUTO_DISPATCH_KEY) === '1'
      } catch (error) {
        return false
      }
    }

    /**
     * Persist the auto-dispatch preference.
     * @param on - desired state.
     */
    function writeAutoFlag(on) {
      try {
        window.localStorage.setItem(AUTO_DISPATCH_KEY, on ? '1' : '0')
      } catch (error) {
        /* the toggle is only a preference */
      }
    }

    /**
     * @returns the stored lane order, or the default one.
     */
    function readSortMode() {
      try {
        const stored = window.localStorage.getItem(SORT_KEY)
        return SORT_MODES.indexOf(stored) === -1 ? 'default' : stored
      } catch (error) {
        return 'default'
      }
    }

    /**
     * @param mode - one of {@link SORT_MODES}.
     */
    function writeSortMode(mode) {
      try {
        window.localStorage.setItem(SORT_KEY, mode)
      } catch (error) {
        /* sorting still works for this session */
      }
    }

    /**
     * @returns the statuses whose lane starts folded.
     */
    function readCollapsedLanes() {
      try {
        const raw = JSON.parse(window.localStorage.getItem(LANES_KEY) || '[]')
        return Array.isArray(raw) ? raw.filter(status => typeof status === 'string') : []
      } catch (error) {
        return []
      }
    }

    /**
     * @param lanes - statuses whose lane is folded.
     */
    function writeCollapsedLanes(lanes) {
      try {
        window.localStorage.setItem(LANES_KEY, JSON.stringify(lanes))
      } catch (error) {
        /* folding still works for this session */
      }
    }

    /**
     * Order the cards inside every lane.
     *
     * `default` keeps the stored order. The other modes put the work that needs a
     * decision first: high priority before low, and an early due date before a
     * late one, with cards that carry no due date last instead of first.
     * @param tasks - cards of one lane.
     * @param mode - one of {@link SORT_MODES}.
     * @returns a new array, or the input when the order does not change.
     */
    function sortTasks(tasks, mode) {
      if (mode === 'default' || tasks.length < 2) return tasks
      const dueValue = (task) => {
        if (typeof task.dueDate !== 'string' || task.dueDate === '') return Number.POSITIVE_INFINITY
        const parsed = Date.parse(task.dueDate)
        return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY
      }
      const rank = (task) => (PRIORITY_RANK[task.priority] === undefined ? PRIORITY_RANK.normal : PRIORITY_RANK[task.priority])
      const byPriority = (left, right) => (rank(left) - rank(right)) || (dueValue(left) - dueValue(right)) || (right.updatedAt - left.updatedAt)
      const byDue = (left, right) => (dueValue(left) - dueValue(right)) || (rank(left) - rank(right)) || (right.updatedAt - left.updatedAt)
      const byUpdated = (left, right) => (right.updatedAt - left.updatedAt)
      const compare = mode === 'priority' ? byPriority : mode === 'due' ? byDue : byUpdated
      return tasks.slice().sort(compare)
    }

    /**
     * Pick the next card the auto dispatcher should send: the first todo card
     * that already owns a Session and is not blocked.
     * @param project - project to scan.
     * @returns the subtask id, or '' when nothing is ready.
     */
    function pickAutoDispatchTask(project) {
      if (project === null || project === undefined || !Array.isArray(project.tasks)) return ''
      for (const task of project.tasks) {
        if (task.status === 'todo' && task.sessionId !== '' && task.blocked !== true) return task.id
      }
      return ''
    }

    /**
     * Colour band for the sync indicator.
     * @param status - sync status from the board hook.
     * @returns a tone understood by the pill styles.
     */
    function syncToneOf(status) {
      if (status === 'synced') return 'green'
      if (status === 'pending' || status === 'connecting') return 'yellow'
      if (status === 'offline' || status === 'conflict') return 'red'
      return 'idle'
    }

    /**
     * The next column a card advances into.
     * @param status - current column.
     * @returns the next column, or '' when the card is at the end of the path.
     */
    function nextStatusOf(status) {
      const index = ADVANCE_PATH.indexOf(status)
      if (index < 0 || index === ADVANCE_PATH.length - 1) return ''
      return ADVANCE_PATH[index + 1]
    }

    /**
     * The column a card steps back into.
     * @param status - current column.
     * @returns the previous column, or '' at the start of the path.
     */
    function previousStatusOf(status) {
      const index = ADVANCE_PATH.indexOf(status)
      if (index <= 0) return ''
      return ADVANCE_PATH[index - 1]
    }

    /**
     * Local calendar date as `YYYY-MM-DD`.
     * @returns today's date string.
     */
    function todayString() {
      const now = new Date()
      const month = String(now.getMonth() + 1).padStart(2, '0')
      const day = String(now.getDate()).padStart(2, '0')
      return now.getFullYear() + '-' + month + '-' + day
    }

    /**
     * Whether a card is past its due date and still open.
     * @param task - subtask to inspect.
     * @returns whether the card is overdue.
     */
    function isOverdue(task) {
      if (task.dueDate === '' || task.status === 'done') return false
      return task.dueDate < todayString()
    }

    /**
     * Colour band of one subtask, derived from its column and blocked flag.
     * @param task - subtask.
     * @returns 'idle' | 'yellow' | 'green' | 'red'.
     */
    function taskToneOf(task) {
      if (task.blocked) return 'red'
      if (task.status === 'done') return 'green'
      if (task.status === 'failed') return 'red'
      if (task.status === 'review' || task.status === 'running') return 'yellow'
      return 'idle'
    }

    /**
     * Whether a card should move into review because its Session stopped.
     *
     * The runner never closes its own card: a Session that was running and is
     * now idle only moves the card to `review`, where a human accepts it.
     * @param previousRunning - running state observed on the previous render.
     * @param currentRunning - running state observed now.
     * @param status - the card's current column.
     * @returns whether the card should move to review.
     */
    function shouldMoveToReview(previousRunning, currentRunning, status) {
      return previousRunning === true && currentRunning !== true && status === 'running'
    }

    /**
     * Build the prompt that asks an agent to split one paragraph into subtasks.
     *
     * The split happens in a Session the user never opened by hand, so the prompt
     * has to carry everything the agent cannot look up: which project, that
     * project's shared materials, the text being split, the titles already on the
     * board (so the draft does not repeat them), and the tool that writes a draft
     * instead of creating cards.
     * @param project - project the subtasks will belong to.
     * @param text - what the user typed into the subtask field.
     * @returns the prompt text.
     */
    function buildSplitPrompt(project, text) {
      const lines = [
        '请把下面这段需求拆解成看板上的子任务。',
        '',
        '项目：' + project.name + '（projectId：' + project.id + '）',
      ]
      if (project.materials !== '') {
        lines.push('', '项目资料（这是所有子任务共享的提示词）：', project.materials)
      }
      lines.push('', '要拆解的内容：', text)
      if (project.tasks.length > 0) {
        lines.push('', '项目里已有的卡片（标题不要重复）：')
        for (const task of project.tasks) lines.push('- ' + task.title)
      }
      lines.push(
        '',
        '要求：',
        '- 每条子任务标题简短明确，不超过 30 字；',
        '- 每条写一句说明，讲清这一步要产出什么、怎么算完成；',
        '- 用 greenlight_plan_set 把结果写成草案（projectId 用上面那个），不要直接建卡；',
        '- 按建议的执行顺序排列，草案确认后卡片会进「待规划」。',
      )
      return lines.join('\n')
    }

    /**
     * Build the prompt text that dispatches one subtask into its Session.
     *
     * The Session has no idea the board exists unless the prompt says so, and it
     * cannot call a tool for a card it cannot name: the ids are here so the agent
     * can update this exact card instead of guessing from the title.
     * @param task - subtask to dispatch.
     * @param project - project the subtask belongs to.
     * @returns the prompt text.
     */
    function buildDispatchPrompt(task, project) {
      const lines = [
        '请执行看板上的这个子任务。',
        '',
        '项目：' + project.name + '（projectId：' + project.id + '）',
        '卡片：' + task.title,
        'taskId：' + task.id,
      ]
      if (task.note !== '') lines.push('说明：' + task.note)
      if (project.materials !== '') {
        lines.push('', '项目资料：', project.materials)
      }
      const linked = project.memory.filter(entry => entry.taskId === task.id)
      if (linked.length > 0) {
        lines.push('', '相关项目记忆：')
        for (const entry of linked) lines.push('- ' + entry.text)
      }
      lines.push(
        '',
        '开工时先用 greenlight_task_update 把这张卡片置为 running（可同时写 nextAction）。',
        '完成后用 greenlight_task_submit 提交完成说明、验证项（claims）与交付物路径，让 Host 自动验收；',
        '不要自己把卡片标成 done。',
        // Submitting once is not the end of the work: a conversation usually goes on,
        // and the card would keep an older report that still looks current.
        '如果提交之后又有了新的结论或改动，请再调用一次 greenlight_task_submit 把完成说明、验证项与交付物更新到最新，',
        '并写清楚哪些旧结论已经被取代。',
        '需要补资料时用 greenlight_materials 写回项目资料；有结论时用 greenlight_memory_add 记进项目记忆。',
      )
      return lines.join('\n')
    }

    /**
     * Readable local time for a prompt, or '' when there is nothing to print.
     * @param at - epoch milliseconds, 0 when unset.
     * @returns the formatted time, or an empty string.
     */
    function describeWhen(at) {
      if (typeof at !== 'number' || !isFinite(at) || at <= 0) return ''
      try {
        return new Date(at).toLocaleString()
      } catch (error) {
        return ''
      }
    }

    /**
     * The prompt asking a Session to re-report a card whose current report is older
     * than the conversation.
     *
     * The card is not rewritten here: the executor is the one that knows what the
     * new conclusion is, so it submits again and the Host stamps a fresh report.
     * @param task - the card whose details may be out of date.
     * @param project - project holding it.
     * @returns the prompt text.
     */
    function buildResubmitPrompt(task, project) {
      const lines = [
        '看板上这张卡片的完成说明，是在会话继续之前写的，可能已经过时。',
        '',
        '项目：' + project.name + '（projectId：' + project.id + '）',
        '卡片：' + task.title,
        'taskId：' + task.id,
      ]
      const reportedAt = describeWhen(task.submittedAt)
      if (reportedAt !== '') lines.push('上次提交时间：' + reportedAt)
      if (task.evidence !== '') lines.push('', '上次的完成说明：', task.evidence)
      lines.push(
        '',
        '请把最近这轮的新结论与改动整理一下，再调用一次 greenlight_task_submit：',
        '完成说明（evidence）写最新的，验证项（claims）按实际验证情况重写，交付物（deliverables）用最新的路径；',
        '并说明哪些旧结论已经被取代。还没验证的事写进 pendingVerification，不要用一句完成说明盖过去。',
        '不要自己把卡片标成 done。',
      )
      return lines.join('\n')
    }

    /**
     * Whether a Session round began after the card's last report, which leaves the
     * details on the card describing an older state of the work.
     *
     * Only a browser can answer this: it is the surface that watches Sessions. The
     * two timestamps come from the same machine (the Host stores the report time,
     * the panel stamps the round start), so comparing them is meaningful.
     * @param previousRunning - the Session's running flag on the previous pass.
     * @param currentRunning - the Session's running flag now.
     * @param task - the card: its last report time and its current mark.
     * @param roundStartedAt - when the round that just ended began.
     * @returns whether the card should be marked as possibly out of date.
     */
    function isReportOutdated(previousRunning, currentRunning, task, roundStartedAt) {
      if (previousRunning !== true || currentRunning === true) return false
      // An accepted card has been decided already; a Session that keeps working
      // afterwards is new work, not an outdated verdict on this one.
      if (task.status === 'done') return false
      // Nothing was reported yet: there is no report to be out of date.
      if (!(task.submittedAt > 0)) return false
      if (task.staleAt > 0) return false
      if (!(roundStartedAt > 0)) return false
      return roundStartedAt > task.submittedAt
    }

    /**
     * Send one prompt into a Session, on the queue channel.
     *
     * Dispatch and "ask for a fresh report" differ only in the text they send, so
     * the transport lives here once: retain the Session, wait until it is ready,
     * queue the prompt, release it. A refusal is surfaced to the caller.
     * @param sessions - the Session Controller service.
     * @param sessionId - the Session to write into.
     * @param text - the prompt text.
     * @returns nothing; throws when the Session refuses the prompt.
     */
    async function promptSession(sessions, sessionId, text) {
      const parts = [{ type: 'text', text }]
      const send = async (reference) => {
        await reference.ready
        return reference.binding.session.prompt(parts, 'queue')
      }
      let outcome
      if (typeof sessions.using === 'function') {
        outcome = await sessions.using(sessionId, { source: 'greenlight' }, send)
      } else {
        const reference = sessions.retain(sessionId, { source: 'greenlight' })
        try {
          outcome = await send(reference)
        } finally {
          reference.release()
        }
      }
      if (outcome !== null && outcome !== undefined && outcome.ok === false) {
        const failure = outcome.error
        throw new Error(failure !== null && failure !== undefined && typeof failure.message === 'string'
          ? failure.message
          : 'prompt refused')
      }
    }

    /* ---------------------------------------------------------------- glyphs */

    /**
     * The Greenlight mark: a traffic light with the bottom lamp lit.
     *
     * One silhouette, three lamps, only "go" solid — it still reads at 16px and
     * says which way the board leans without relying on colour, which the
     * sidebar cannot promise.
     * @param props - requested square edge in pixels.
     * @returns the glyph element.
     */
    function BoardGlyph({ size }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      },
      h('rect', { key: 'body', x: 4.7, y: 1.5, width: 10.6, height: 17, rx: 5.3 }),
      h('circle', { key: 'stop', cx: 10, cy: 6.3, r: 1.85, fill: 'currentColor', fillOpacity: 0.22, stroke: 'none' }),
      h('circle', { key: 'wait', cx: 10, cy: 10, r: 1.85, fill: 'currentColor', fillOpacity: 0.45, stroke: 'none' }),
      h('circle', { key: 'go', cx: 10, cy: 13.9, r: 2.05, fill: 'var(--dsw-alias-state-success-primary)', stroke: 'none' }))
    }

    /**
     * The rail toggle: a panel with its left column marked when the rail is open.
     *
     * One icon in one place — collapsing must never move the control that brings
     * the rail back, so the button above always sits in the header.
     * @param props - `{ size, open }`.
     * @returns the glyph element.
     */
    function RailGlyph({ size, open }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      },
      h('rect', { key: 'frame', x: 2.6, y: 3.6, width: 14.8, height: 12.8, rx: 2.6 }),
      h('line', { key: 'split', x1: 8.2, y1: 3.8, x2: 8.2, y2: 16.2, opacity: open ? 1 : 0.45 }),
      open
        ? h('rect', { key: 'fill', x: 2.8, y: 3.8, width: 5.3, height: 12.4, rx: 2.4, fill: 'currentColor', stroke: 'none', opacity: 0.9 })
        : null)
    }

    /**
     * Sidebar entry icon. The shell draws the row button, the label, and the
     * selected fill around this glyph and passes the edge length it wants.
     * @param props - the sidebar's icon share.
     * @returns the icon element.
     */
    function SidebarPanelIcon({ size }) {
      return h(BoardGlyph, { size })
    }

    /* ------------------------------------------------------------- components */

    /**
     * One project row in the left rail: color dot, name, and its subtask count
     * with completion, plus the two controls that arrange the rail by hand.
     *
     * The row is not a button any more: a button cannot hold the move controls
     * (a control inside a control is invalid and swallows its own clicks), so
     * the row is a box and only the project itself is the select control.
     * @param props - the project, its place in the rail, and the callbacks.
     * @returns the row element.
     */
    function ProjectRow({ project, active, t, index, count, onSelect, onMove }) {
      const percent = projectPercent(project)
      const tone = projectTone(project)
      const move = (delta, label, hint, disabled) => h('button', {
        type: 'button',
        className: 'dsh-board__move',
        'data-dir': delta < 0 ? 'up' : 'down',
        disabled,
        title: hint,
        'aria-label': label,
        // A move while the row is disabled would be a no-op anyway; not firing it
        // keeps the rail from re-rendering on a click that does nothing.
        onClick: () => { if (!disabled) onMove(project.id, index + delta) },
      }, delta < 0 ? '\u2191' : '\u2193')
      return h('div', {
        className: 'dsh-board__projectRow',
        'data-active': active ? 'true' : undefined,
      },
      h('button', {
        type: 'button',
        className: 'dsh-board__project',
        'data-active': active ? 'true' : undefined,
        onClick: () => { onSelect(project.id) },
        title: project.name,
      },
      h('span', { className: 'dsh-board__projectTop' },
        h('span', { className: 'dsh-board__dot', 'data-tone': tone, 'aria-hidden': true }),
        h('span', { className: 'dsh-board__projectName' }, project.name)),
      h('span', { className: 'dsh-board__projectMeta' },
        String(project.tasks.length) + ' ' + t('rail.countUnit') + ' · ' + percent + '%')),
      h('div', { className: 'dsh-board__projectMove' },
        move(-1, t('rail.moveUp'), t('rail.moveUpHint'), index === 0),
        move(1, t('rail.moveDown'), t('rail.moveDownHint'), index === count - 1)))
    }

    /**
     * The project's completion bar, percentage, and color band pill.
     * @param props - the project to summarize.
     * @returns the summary row element.
     */
    function ProgressSummary({ project, t }) {
      const percent = projectPercent(project)
      const tone = projectTone(project)
      return h('div', { className: 'dsh-board__progressRow' },
        h('span', { className: 'dsh-board__bar', 'data-tone': tone, role: 'img', 'aria-label': t('detail.progress') + ' ' + percent + '%' },
          h('span', { className: 'dsh-board__barFill', style: { width: percent + '%' } })),
        h('span', { className: 'dsh-board__taskPercent' }, percent + '%'),
        h('span', { className: 'dsh-board__pill', 'data-tone': tone }, t('tone.' + tone)))
    }

    /**
     * The subtask's main-Session row: the bound Session with its title and
     * running state, or the controls that create or link one.
     * @param props - the subtask, its Session summary, and the Session actions.
     * @returns the row element.
     */
    function SessionRow({ task, summary, archived, t, options, actions }) {
      const bound = summary !== null
      const sessionTitle = bound ? (typeof summary.displayTitle === 'string' ? summary.displayTitle : String(summary.id)) : ''

      const controls = []
      if (bound) {
        // The select below already names the Session it points at, so the row does
        // not print the title a second time beside it. The state chip stays: it is
        // the only thing the select cannot say, and it carries the color the dot
        // used to.
        controls.push(archived === true
          ? h('span', { className: 'dsh-board__chip dsh-board__chip--gone', 'data-gone': 'true' }, t('task.sessionGone'))
          : h('span', { className: 'dsh-board__chip', 'data-live': summary.running === true ? 'true' : undefined },
            summary.running === true ? t('task.running') : t('task.idle')))
      }
      // One control for the whole question of which Session this card uses: the
      // empty choice unbinds, any other choice binds. Two controls (link + unbind)
      // made the row ask the same thing twice.
      const switchOptions = [{ id: '', label: t('task.sessionNone') }]
      const listsBound = task.sessionId !== '' && options.some(option => option.id === task.sessionId)
      if (task.sessionId !== '' && !listsBound) {
        // A bound Session the list does not carry (archived, or simply not loaded)
        // still has to appear, or the select would claim the card is unbound.
        switchOptions.push({ id: task.sessionId, label: sessionTitle === '' ? task.sessionId : sessionTitle })
      }
      for (const option of options) switchOptions.push(option)
      controls.push(h('select', {
        className: 'dsh-board__ghost',
        value: task.sessionId,
        'aria-label': t('task.switchSession'),
        title: t('task.switchSession'),
        onChange: (event) => {
          const value = event.target.value
          if (value === task.sessionId) return
          if (value === '') actions.unbindSession()
          else actions.linkSession(value)
        },
      }, switchOptions.map(option => h('option', { key: option.id, value: option.id }, option.label))))
      if (options.length === 0) {
        controls.push(h('span', { className: 'dsh-board__sessionLabel' }, t('task.noSessions')))
      }

      // Binding a Session is not the same as handing it the work: create-a-session
      // only writes the id onto the card, so the Session still knows nothing about
      // the materials, the memory or which card it belongs to. A card that is bound
      // but still in `todo` has never been dispatched, which is exactly that state.
      const needsContext = bound && task.status === 'todo'

      return h('div', null,
        h('div', { className: 'dsh-board__sessionRow' },
          h('span', { className: 'dsh-board__sessionLabel' }, t('task.session')),
          controls),
        needsContext
          ? h('p', { className: 'dsh-board__sectionHint dsh-board__contextHint', role: 'note' }, t('task.contextMissing'))
          : null)
    }

    /**
     * One status column: its head, its own scrolling card area, and a pager.
     *
     * A real project has dozens of cards in a column, so each column renders
     * one page and offers the rest behind a button; the count is per column.
     * @param props - the status, its cards, the locale seat, the drop callback, and the card renderer.
     * @returns the column element.
     */
    function StatusColumn({ status, items, t, onDrop, renderTaskCard, collapsed, onToggle }) {
      const [shown, setShown] = React.useState(PAGE)
      const visible = items.slice(0, shown)
      const remaining = items.length - visible.length

      return h('section', {
        className: 'dsh-board__column',
        'data-status': status,
        'data-collapsed': collapsed ? 'true' : undefined,
        onDragOver: (event) => {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
        },
        onDrop,
      },
      // The head folds the lane: a board with six lanes and hundreds of cards is
      // mostly lanes you are not reading, and each one costs a screenful.
      // A real button, not a div with role=button: the keyboard, a screen reader
      // and the automation tree then all agree on what it does. It spans the lane
      // width, so it is styled flat.
      h('button', {
        type: 'button',
        className: 'dsh-board__columnHead',
        onClick: () => { onToggle(status) },
        'aria-expanded': collapsed !== true,
        'aria-label': t('status.' + status) + ' · ' + (collapsed ? t('column.expand') : t('column.collapse')),
        title: collapsed ? t('column.expand') : t('column.collapse'),
      },
      h('span', { className: 'dsh-board__chevron', 'data-open': collapsed ? undefined : 'true', 'aria-hidden': true }, '\u203a'),
      h('span', { className: 'dsh-board__dot', 'data-tone': taskToneOf({ status, blocked: false }), 'aria-hidden': true }),
      h('span', { className: 'dsh-board__columnTitle' }, t('status.' + status)),
      h('span', { className: 'dsh-board__count' }, String(items.length))),
      // The cards are siblings of the head, never its children: inside the button
      // every click on a card would bubble up and fold the lane.
      collapsed ? null : h('div', { className: 'dsh-board__cards' },
        items.length === 0
          ? h('p', { className: 'dsh-board__columnEmpty' }, t('column.empty'))
          : visible.map(renderTaskCard),
        remaining === 0
          ? null
          : h('button', {
            type: 'button',
            className: 'dsh-board__ghost dsh-board__more',
            onClick: () => {
              setShown(shown + PAGE)
            },
          }, fill(t('column.more'), String(remaining)))))
    }

    /**
     * One subtask card: its column, title, advance/review/dispatch controls,
     * progress slider, blocked switch, description, and its main Session.
     * @param props - the subtask, its callbacks, and its Session state.
     * @returns the card element.
     */
    function TaskCard({
      task, t, linkedMemory, summary, sessionOptions, sessionError, sessionsAvailable, archivedSessionIds, workspaceOptions, actions,
    }) {
      const [rejecting, setRejecting] = React.useState(false)
      const [editingTitle, setEditingTitle] = React.useState(false)
      const [reason, setReason] = React.useState('')
      const [dispatchBusy, setDispatchBusy] = React.useState(false)
      const [resubmitBusy, setResubmitBusy] = React.useState(false)
      const [resubmitError, setResubmitError] = React.useState('')
      const [dispatchError, setDispatchError] = React.useState('')
      const [claimDraft, setClaimDraft] = React.useState({ what: '', how: '', layer: 'unit', outcome: 'pass' })
      // The card is folded by default: a column of forty cards must read as a
      // list, not as forty forms.
      const [expanded, setExpanded] = React.useState(false)
      // A finished card can carry a page of evidence and checks; the card keeps that
      // folded until someone asks for it, and can fold it again.
      const [detailOpen, setDetailOpen] = React.useState(false)

      const done = task.status === 'done'
      const tone = taskToneOf(task)
      const next = nextStatusOf(task.status)
      const previous = previousStatusOf(task.status)
      const inReview = task.status === 'review'
      const overdue = isOverdue(task)

      // How much text the finished card would put on screen, and a one-line
      // description of it for the collapsed state.
      const detailChars = task.evidence.length
        + task.reviewReason.length
        + task.deliverables.join('').length
        + task.claims.reduce((total, claim) => total + claim.what.length + claim.how.length, 0)
        + task.pendingVerification.join('').length
      const longDetail = detailChars > 200 || task.claims.length >= 3 || task.deliverables.length >= 4
      const detailParts = []
      if (task.evidence !== '') detailParts.push(fill(t('task.detailEvidence'), String(task.evidence.length)))
      if (task.reviewReason !== '') detailParts.push(fill(t('task.detailReason'), String(task.reviewReason.length)))
      if (task.claims.length > 0) detailParts.push(fill(t('task.detailClaims'), String(task.claims.length)))
      if (task.deliverables.length > 0) detailParts.push(fill(t('task.detailDeliverables'), String(task.deliverables.length)))
      if (task.pendingVerification.length > 0) detailParts.push(fill(t('task.detailDebt'), String(task.pendingVerification.length)))
      const detailDescriptor = detailParts.join(' · ')

      // One button carries both halves of the Session workflow: a card whose
      // Session holds the board context only needs the workspace switched to it,
      // while any other card (unbound, or bound but never dispatched) still needs
      // the dispatch prompt sent.
      const armed = task.sessionId !== '' && task.contextSentAt > 0
      // A card can outlive its Session: the conversation gets archived while the card
      // stays on the board. DSH keeps the authoritative set in the workspace
      // registry (`archivedSessionIds`), so the card reads that instead of
      // guessing from a Session that merely stopped being listed.
      const sessionArchived = task.sessionId !== ''
        && Array.isArray(archivedSessionIds)
        && archivedSessionIds.indexOf(task.sessionId) !== -1
      const activate = () => {
        if (sessionArchived) {
          setDispatchError(t('task.sessionGoneHint'))
          return
        }
        setDispatchBusy(true)
        setDispatchError('')
        const settle = async () => {
          try {
            await actions.openOrDispatch()
          } catch (error) {
            setDispatchError(messageOf(error))
          } finally {
            setDispatchBusy(false)
          }
        }
        void settle()
      }

      const submitReject = () => {
        const trimmed = reason.trim()
        if (trimmed === '') return
        actions.reject(trimmed)
        setRejecting(false)
        setReason('')
      }

      // Ask the Session for a fresh report. The card keeps its old text; what
      // changes is that the Session is told the report is behind the conversation.
      const askResubmit = () => {
        setResubmitBusy(true)
        setResubmitError('')
        const settle = async () => {
          try {
            await actions.resubmit()
          } catch (error) {
            setResubmitError(messageOf(error))
          } finally {
            setResubmitBusy(false)
          }
        }
        void settle()
      }

      // The folded card keeps one line of chips: what is worth knowing before
      // the card is opened. Everything else waits in the details.
      const metadataChips = []
      if (task.priority !== 'normal') {
        metadataChips.push(h('span', { key: 'priority', className: 'dsh-board__chip' }, t('priority.' + task.priority)))
      }
      if (task.dueDate !== '') {
        metadataChips.push(h('span', {
          key: 'due',
          className: overdue ? 'dsh-board__chip dsh-board__chip--overdue' : 'dsh-board__chip',
        }, task.dueDate))
      }
      if (task.blocked === true) {
        metadataChips.push(h('span', { key: 'blocked', className: 'dsh-board__chip' }, t('task.blocked')))
      }
      if (task.requireHuman === true) {
        metadataChips.push(h('span', { key: 'requireHuman', className: 'dsh-board__chip' }, t('task.requireHumanChip')))
      }
      // The report on this card is older than the conversation behind it, and the one
      // useful thing to do about that is ask for a fresh one: the chip itself is the
      // control that does it, so a folded card carries a single element instead of a
      // warning plus a button that repeats it. The text on the card is never
      // rewritten - only the Session is asked to report again.
      //
      // It is hidden while somebody is already on it: a card moved to 进行中 by this
      // very click, or a Session that is running right now, has a round in flight,
      // and offering the request again would only queue it twice. The mark itself
      // stays, so a Session that stops without re-reporting brings the card back to
      // 待验收 still wearing its warning - which is when the request is useful again.
      const sessionRunning = summary !== null && summary !== undefined && summary.running === true
      if (task.staleAt > 0 && task.status !== 'running' && !sessionRunning) {
        metadataChips.push(h('button', {
          key: 'stale',
          type: 'button',
          className: 'dsh-board__chip dsh-board__chip--stale dsh-board__chip--action',
          'data-stale': 'true',
          disabled: resubmitBusy || task.sessionId === '',
          title: t('task.staleHint'),
          onClick: askResubmit,
        }, resubmitBusy ? t('task.staleSyncing') : t('task.staleSync')))
      }
      // A bound Session is part of the card's state, not its detail: the folded
      // card carries its title and the running/idle dot.
      if (task.sessionId !== '') {
        const bound = summary !== null && summary !== undefined
        const running = bound && summary.running === true
        const sessionTitle = bound
          ? (typeof summary.displayTitle === 'string' && summary.displayTitle !== '' ? summary.displayTitle : String(summary.id))
          : task.sessionId
        // An archived Session is a fact about the card, not a missing detail: the
        // chip says it in place of the Session name nobody can open any more.
        metadataChips.push(h('span', {
          key: 'session',
          className: sessionArchived
            ? 'dsh-board__chip dsh-board__chip--gone'
            : 'dsh-board__chip dsh-board__chip--session',
          'data-live': running ? 'true' : undefined,
          'data-gone': sessionArchived ? 'true' : undefined,
          title: sessionArchived
            ? t('task.sessionGoneHint')
            : running ? t('task.running') : t('task.idle'),
        },
        sessionArchived
          ? h('span', { className: 'dsh-board__sessionTitle' }, t('task.sessionGone'))
          : [
            h('span', { key: 'dot', className: 'dsh-board__dot', 'data-tone': running ? 'green' : 'idle', 'aria-hidden': true }),
            h('span', { key: 'title', className: 'dsh-board__sessionTitle' }, sessionTitle),
          ]))
      }

      // A card with no progress and no running Session has nothing to draw.
      const showProgress = task.progress > 0 || task.status === 'running'

      /** @returns the control that opens (or folds) the details. */
      const detailsToggle = () => h('button', {
        type: 'button',
        className: 'dsh-board__ghost dsh-board__detailsToggle',
        'aria-expanded': expanded,
        onClick: () => { setExpanded(!expanded) },
      }, expanded ? t('task.collapseDetails') : t('task.details'))

      /**
       * The title reads as text and becomes a field when clicked.
       *
       * A field that is always a field has to guess its own height, and every
       * guess clipped a long title somewhere. Text wraps to whatever it needs.
       * @returns the title element.
       */
      const titleField = () => {
        if (editingTitle) {
          return h('textarea', {
            className: 'dsh-board__taskTitle dsh-board__taskTitle--editing',
            rows: Math.max(1, Math.min(8, Math.ceil(task.title.length / 20))),
            value: task.title,
            'aria-label': t('task.title'),
            placeholder: t('task.untitled'),
            autoFocus: true,
            onChange: (event) => { actions.title(event.target.value) },
            onBlur: (event) => {
              if (event.target.value.trim() === '') actions.title(t('task.untitled'))
              // A blur is a finished name: write it now instead of waiting out
              // the rest of the idle window.
              actions.saveTitle()
              setEditingTitle(false)
            },
          })
        }
        return h('div', {
          className: 'dsh-board__taskTitle',
          role: 'textbox',
          tabIndex: 0,
          title: task.titleSource === 'auto' ? t('task.describe') : t('task.title'),
          'aria-label': t('task.title'),
          onClick: () => { setEditingTitle(true) },
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              if (typeof event.preventDefault === 'function') event.preventDefault()
              setEditingTitle(true)
            }
          },
        }, task.title)
      }

      return h('article', {
        className: 'dsh-board__task',
        draggable: true,
        onDragStart: () => { actions.dragStart() },
        'data-done': done ? 'true' : undefined,
        'data-blocked': task.blocked ? 'true' : undefined,
        'data-tone': tone,
        'data-status': task.status,
      },
      // Folded, a card is a few short rows: state and title, the action row, one
      // line of chips, the progress bar when there is one, and the way into the
      // rest. The action row stays folded because it holds what a card in a
      // column is clicked for all day: moving it along the lanes, the Workspace a
      // dispatch would join, the dispatch itself (or opening the Session that
      // already runs it), and, on a card waiting for review, the decision.
      h('div', { className: 'dsh-board__taskCompact' },
        h('div', { className: 'dsh-board__taskTop' },
          // The state sits at the start of the title line instead of owning a row:
          // a folded card should lead with what it is about, and the lane already
          // says the state again in its head.
          h('span', { className: 'dsh-board__pill', 'data-tone': tone, 'data-status': task.status }, t('status.' + task.status)),
          titleField(),
          // A finished card can be put away from the card itself: the archive used to be
          // reachable only after expanding the details, which is why nobody found it.
          task.status === 'done'
            ? h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__archiveToggle',
              title: t('task.archiveHint'),
              onClick: () => { actions.archive() },
            }, t('task.archive'))
            : null,
          // The fold control rides the title line too, so a folded card is the
          // state, the title, the way in, and the delete button - one row.
          detailsToggle(),
          h('button', {
            type: 'button',
            className: 'dsh-board__delete',
            'aria-label': t('task.delete'),
            title: t('task.delete'),
            onClick: () => { actions.remove() },
          }, '\u00d7')),
        // The action row: moving the card along its columns, the Workspace a dispatch
        // would join, dispatch itself, then the review answers. All of them used to
        // wait behind the details toggle; they are what a card in a column is
        // clicked for, so they stay folded.
        h('div', { className: 'dsh-board__cardActions' },
          // The two arrows lead the row: they are about the card's place, not about
          // its Session, so they sit left of the Workspace. Left is back, right is
          // forward - the pair reads the way the columns move. A card in review has
          // no arrows - a rejection carries the reason instead, which is why the
          // review row ends in the green/red pair rather than a plain back.
          !inReview && previous !== ''
            ? h('button', {
              type: 'button',
              className: 'dsh-board__ghost',
              title: t('task.back'),
              onClick: () => { actions.back() },
            }, '\u2190')
            : null,
          !inReview && next !== ''
            ? h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--go',
              title: t('task.advance'),
              onClick: () => { actions.advance() },
            }, '\u2192')
            : null,
          // A failed card is repaired here too: reopening it belongs with the other
          // ways of moving it, and a card nobody can reopen without expanding it was
          // the same complaint as a dispatch button behind the fold.
          task.status === 'failed'
            ? h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--go',
              onClick: () => { actions.reopen() },
            }, t('task.reopen'))
            : null,
          // The Workspace only matters when this click would create the Session, so
          // the choice rides the same row as the button that creates it: one
          // control pair, one decision, and both on the folded card. A card that
          // already owns a Session keeps that Session's Workspace, and asking again
          // would imply the click could move it.
          task.sessionId === '' && workspaceOptions !== undefined && workspaceOptions.length > 0
            ? h('label', { className: 'dsh-board__workspacePick' },
              h('span', { className: 'dsh-board__sessionLabel' }, t('task.workspace')),
              h('select', {
                className: 'dsh-board__ghost',
                value: task.workspaceId === undefined ? '' : task.workspaceId,
                'aria-label': t('task.workspace'),
                title: t('task.workspaceHint'),
                onChange: (event) => { actions.workspace(event.target.value) },
              },
              h('option', { value: '' }, t('task.workspaceAuto')),
              workspaceOptions.map(option => h('option', { key: option.id, value: option.id }, option.label))))
            : null,
          h('button', {
            type: 'button',
            // Dispatch carries the same tint as the other go-buttons, never the
            // grey of a cancel.
            className: 'dsh-board__ghost dsh-board__ghost--go',
            disabled: dispatchBusy || (task.sessionId === '' && !sessionsAvailable),
            // No tooltip on the everyday states: "dispatch" and "open" say what
            // they do. Only the archived case needs a word, because a disabled-
            // looking control with no explanation is a puzzle.
            title: sessionArchived ? t('task.sessionGoneHint') : undefined,
            onClick: activate,
          }, sessionArchived
            ? t('task.sessionGone')
            : dispatchBusy ? t('task.dispatching') : armed ? t('task.openSession') : t('task.dispatch')),
          // Only a card in review pays for the two answers. Accept is this board's
          // own green light: green means the card is done, red means it goes back.
          // A filled black commit would read as "just another primary" next to the
          // red, and this is the one place the traffic-light metaphor is literal.
          inReview
            ? h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--pass',
              onClick: () => { actions.confirm() },
            }, t('task.confirmReview'))
            : null,
          inReview
            ? h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--danger',
              onClick: () => { setRejecting(!rejecting) },
            }, t('task.rejectReview'))
            : null),
        // Dispatch can fail (a missing Workspace, a Session that refuses the
        // prompt). The button is folded now, so the failure has to be folded with
        // it: an error page-side of the details toggle is an error nobody sees.
        dispatchError === ''
          ? null
          : h('p', { className: 'dsh-board__error', role: 'alert' }, t('task.dispatchFailed') + '：' + dispatchError),
        resubmitError === ''
          ? null
          : h('p', { className: 'dsh-board__error', role: 'alert' }, t('task.resubmitFailed') + '：' + resubmitError),
        // The description does not print on a folded card: it was a second block of
        // text under a title that already says what the card is about, and the user
        // asked for it to go. It is still the card's data - edited in the field
        // behind the details, carried by the dispatch prompt, and shown there.
        metadataChips.length === 0
          ? null
          : h('div', { className: 'dsh-board__chipRow' }, metadataChips),
        showProgress
          ? h('div', { className: 'dsh-board__taskBar' },
            h('span', {
              className: 'dsh-board__bar',
              role: 'progressbar',
              'aria-valuenow': task.progress,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
            }, h('span', { className: 'dsh-board__barFill', style: { width: task.progress + '%' } })))
          : null,
        // Rejecting is a decision, not a detail: the reason field opens right
        // under the folded card, next to the button that started it.
        rejecting
          ? h('div', { className: 'dsh-board__rejectRow' },
            h('input', {
              className: 'dsh-board__input',
              type: 'text',
              value: reason,
              placeholder: t('task.rejectReason'),
              'aria-label': t('task.rejectReason'),
              onChange: (event) => { setReason(event.target.value) },
            }),
            h('button', { type: 'button', className: 'dsh-board__danger', onClick: submitReject }, t('task.rejectSubmit')),
            h('button', { type: 'button', className: 'dsh-board__ghost', onClick: () => { setRejecting(false) } }, t('task.rejectCancel')))
          : null),
      expanded
        ? [
          // Everything the folded card holds back. The card's own controls are not
          // here any more: advancing, stepping back, reopening, the Workspace pick,
          // dispatch and the review answers all ride the action row on the folded
          // card, so opening a card is about its data, never about its controls.
          task.status === 'done' && task.acceptedBy !== ''
            ? h('p', { key: 'acceptedNote', className: 'dsh-board__acceptedNote' },
              task.acceptedBy === 'auto' ? t('task.acceptedAuto') : t('task.acceptedHuman'))
            : null,
          // A finished card is mostly text: a completion note, the checks behind it and
          // the files it produced. Left open, one card fills the column and pushes the
          // next one off screen, so the detail folds until it is asked for.
          longDetail && !detailOpen
            ? h('div', { key: 'collapsedDetail', className: 'dsh-board__detailCollapsed' },
              h('p', { className: 'dsh-board__sectionHint' }, fill(t('task.detailsHidden'), detailDescriptor)),
              h('button', {
                type: 'button',
                className: 'dsh-board__ghost',
                'aria-expanded': false,
                onClick: () => { setDetailOpen(true) },
              }, t('task.detailsShow')))
            : [
              task.reviewReason === ''
                ? null
                : h('p', { key: 'reviewReason', className: 'dsh-board__reviewReason' },
                  (task.acceptance !== null && task.acceptance.pass === false
                    ? t('task.acceptanceBlocked')
                    : t('task.rejectReason')) + '：' + task.reviewReason),
              task.evidence === ''
                ? null
                : h('p', { key: 'evidence', className: 'dsh-board__evidence' }, t('task.evidence') + '：' + task.evidence),
              task.deliverables.length === 0
                ? null
                : h('p', { key: 'deliverables', className: 'dsh-board__deliverables' },
                  t('task.deliverables') + '：' + task.deliverables.join('、'),
                  task.verification !== null && (task.verification.missing.length > 0 || task.verification.unresolved.length > 0)
                    ? h('span', { className: 'dsh-board__missing' },
                      '（' + t('rules.missing') + '：' + task.verification.missing.concat(task.verification.unresolved).join('、') + '）')
                    : null),
              task.claims.length === 0
                ? null
                : h('p', { key: 'claims', className: 'dsh-board__claims' },
                  t('task.claims') + '：' + task.claims.map(claim =>
                    (claim.outcome === 'pass' ? '✓' : claim.outcome === 'fail' ? '✗' : '?') + ' ' + claim.what
                    + (claim.layer === undefined ? '' : '（' + t('task.layer.' + claim.layer) + '）')).join('，')),
              task.pendingVerification.length === 0
                ? null
                : h('p', { key: 'debt', className: 'dsh-board__debt' },
                  h('span', { className: 'dsh-board__badge', 'data-tone': 'warn' }, t('task.debt') + ' ' + task.pendingVerification.length),
                  ' ' + task.pendingVerification.join('、')),
              longDetail
                ? h('button', {
                  key: 'hideDetail',
                  type: 'button',
                  className: 'dsh-board__ghost',
                  'aria-expanded': true,
                  onClick: () => { setDetailOpen(false) },
                }, t('task.detailsHide'))
                : null,
            ],
          h('details', { key: 'claimForm', className: 'dsh-board__claimForm' },
            h('summary', null, t('task.claimAdd')),
            h('form', {
              onSubmit: (event) => {
                event.preventDefault()
                const what = claimDraft.what.trim()
                if (what === '') return
                actions.addClaim({
                  what,
                  how: claimDraft.how.trim(),
                  layer: claimDraft.layer,
                  outcome: claimDraft.outcome,
                })
                setClaimDraft({ what: '', how: '', layer: 'unit', outcome: 'pass' })
              },
            },
            h('input', {
              className: 'dsh-board__input dsh-board__input--compact',
              type: 'text',
              value: claimDraft.what,
              placeholder: t('task.claimWhat'),
              'aria-label': t('task.claimWhat'),
              onChange: (event) => { setClaimDraft({ ...claimDraft, what: event.target.value }) },
            }),
            h('input', {
              className: 'dsh-board__input dsh-board__input--compact',
              type: 'text',
              value: claimDraft.how,
              placeholder: t('task.claimHow'),
              'aria-label': t('task.claimHow'),
              onChange: (event) => { setClaimDraft({ ...claimDraft, how: event.target.value }) },
            }),
            h('select', {
              className: 'dsh-board__select',
              value: claimDraft.layer,
              'aria-label': t('task.claimLayer'),
              onChange: (event) => { setClaimDraft({ ...claimDraft, layer: event.target.value }) },
            }, LAYERS.map(layer => h('option', { key: layer, value: layer }, t('task.layer.' + layer)))),
            h('select', {
              className: 'dsh-board__select',
              value: claimDraft.outcome,
              'aria-label': t('task.claimOutcome'),
              onChange: (event) => { setClaimDraft({ ...claimDraft, outcome: event.target.value }) },
            },
            h('option', { value: 'pass' }, t('task.claimPass')),
            h('option', { value: 'fail' }, t('task.claimFail')),
            h('option', { value: 'unverified' }, t('task.claimUnverified'))),
            h('button', { type: 'submit', className: 'dsh-board__ghost' }, t('task.claimSubmit')))),
          h('div', { key: 'nextRow', className: 'dsh-board__nextRow' },
            h('span', { className: 'dsh-board__sectionHint dsh-board__nextLabel' }, t('task.next')),
            h('input', {
              className: 'dsh-board__input dsh-board__input--compact',
              type: 'text',
              value: task.nextAction,
              placeholder: t('task.nextPlaceholder'),
              'aria-label': t('task.next'),
              onChange: (event) => { actions.nextAction(event.target.value) },
            })),
          task.events.length === 0
            ? null
            : h('details', { key: 'events', className: 'dsh-board__events' },
              h('summary', null, t('task.events') + ' ' + task.events.length),
              h('ul', null,
                task.events.slice(-8).map((event, index) =>
                  h('li', { key: index },
                    new Date(event.at).toLocaleString() + ' · ' + event.kind
                    + (event.from === '' ? '' : ' ' + event.from + '→' + event.to)
                    + (event.note === '' ? '' : ' · ' + event.note))))),
          h('div', { key: 'fields', className: 'dsh-board__taskFields' },
            h('select', {
              className: 'dsh-board__select dsh-board__select--compact',
              value: task.priority,
              'aria-label': t('task.priority'),
              title: t('task.priority'),
              onChange: (event) => { actions.priority(event.target.value) },
            },
            PRIORITIES.map(priority => h('option', { key: priority, value: priority }, t('priority.' + priority)))),
            h('input', {
              className: 'dsh-board__taskNote dsh-board__dueDate',
              type: 'date',
              value: task.dueDate,
              'aria-label': t('task.due'),
              title: overdue ? t('task.overdue') : t('task.due'),
              'data-overdue': overdue ? 'true' : undefined,
              onChange: (event) => { actions.dueDate(event.target.value) },
            }),
            overdue ? h('span', { className: 'dsh-board__chip dsh-board__chip--overdue' }, t('task.overdue')) : null,
            h('input', {
              className: 'dsh-board__taskNote dsh-board__tags',
              type: 'text',
              value: task.tags.join(', '),
              placeholder: t('task.tags'),
              'aria-label': t('task.tags'),
              title: t('task.tagsPlaceholder'),
              onChange: (event) => { actions.tags(event.target.value) },
            }),
            // How many memory entries point at this card is context, not state.
            linkedMemory > 0
              ? h('span', { className: 'dsh-board__chip' }, String(linkedMemory) + ' ' + t('task.linkedMemory'))
              : null,
            // The two decision guards ride the same row as the other card fields
            // instead of owning a row of their own.
            h('label', { className: 'dsh-board__check', title: t('task.blockedHint') },
              h('input', {
                type: 'checkbox',
                checked: task.blocked,
                'aria-label': t('task.blocked'),
                title: t('task.blockedHint'),
                onChange: (event) => { actions.blocked(event.target.checked) },
              }),
              t('task.blocked')),
            h('label', { className: 'dsh-board__check', title: t('task.requireHumanHint') },
              h('input', {
                type: 'checkbox',
                checked: task.requireHuman,
                'aria-label': t('task.requireHuman'),
                title: t('task.requireHumanHint'),
                onChange: (event) => { actions.requireHuman(event.target.checked) },
              }),
              t('task.requireHuman'))),
          h('input', {
            key: 'note',
            className: 'dsh-board__taskNote',
            type: 'text',
            value: task.note,
            placeholder: t('task.note'),
            'aria-label': t('task.note'),
            onChange: (event) => { actions.note(event.target.value) },
          }),
          h(SessionRow, {
            key: 'session',
            task,
            summary,
            archived: sessionArchived,
            t,
            options: sessionOptions,
            actions: {
              linkSession: actions.linkSession,
              unbindSession: actions.unbindSession,
              },
          }),
          sessionError === '' ? null : h('p', { key: 'sessionError', className: 'dsh-board__error', role: 'alert' }, sessionError),
          // A failed dispatch is reported next to the dispatch button, on the
          // folded card: see the action row above.
          // The fold control closes the unfolded block, where the reader ends up.
          h('div', { key: 'collapse', className: 'dsh-board__taskActions' }, detailsToggle())
        ]
        : null)
    }

    /**
     * One project memory entry: its text, optional linked subtask, time, and
     * delete control.
     * @param props - the entry, its linked subtask title, and callbacks.
     * @returns the entry element.
     */
    function MemoryItem({ entry, linkedTitle, t, onDelete, onSave }) {
      const [editing, setEditing] = React.useState(false)
      const [open, setOpen] = React.useState(false)
      const [draft, setDraft] = React.useState(entry.text)
      const stamp = new Date(entry.createdAt)
      const label = stamp.getFullYear() + '-' + String(stamp.getMonth() + 1).padStart(2, '0') + '-' + String(stamp.getDate()).padStart(2, '0')
        + ' ' + String(stamp.getHours()).padStart(2, '0') + ':' + String(stamp.getMinutes()).padStart(2, '0')

      const save = () => {
        const trimmed = draft.trim()
        if (trimmed !== '' && trimmed !== entry.text) onSave(trimmed)
        setEditing(false)
      }

      return h('div', { className: 'dsh-board__memoryItem' },
        editing
          ? h('input', {
            className: 'dsh-board__input dsh-board__input--compact',
            type: 'text',
            value: draft,
            'aria-label': t('memory.edit'),
            onChange: (event) => { setDraft(event.target.value) },
            onKeyDown: (event) => {
              if (event.key === 'Enter') save()
              if (event.key === 'Escape') { setDraft(entry.text); setEditing(false) }
            },
          })
          : h('span', {
            className: 'dsh-board__memoryText dsh-board__memoryText--editable',
            title: t('memory.edit'),
            onClick: () => { setDraft(entry.text); setEditing(true) },
          }, open || entry.text.length <= MEMORY_PREVIEW ? entry.text : entry.text.slice(0, MEMORY_PREVIEW) + '…'),
        entry.text.length > MEMORY_PREVIEW
          ? h('button', {
            type: 'button',
            className: 'dsh-board__ghost dsh-board__memoryToggle',
            'aria-expanded': open,
            onClick: () => { setOpen(!open) },
          }, open ? t('memory.collapse') : t('memory.expand'))
          : null,
        h('span', { className: 'dsh-board__memoryMeta' },
          linkedTitle === '' ? null : h('span', { className: 'dsh-board__chip' }, linkedTitle),
          h('span', null, label),
          editing
            ? h('button', { type: 'button', className: 'dsh-board__ghost', onClick: save }, t('memory.save'))
            : null,
          h('button', {
            type: 'button',
            className: 'dsh-board__delete',
            'aria-label': t('memory.delete'),
            title: t('memory.delete'),
            onClick: onDelete,
          }, '\u00d7')))
    }

    /**
     * The project detail pane: name, completion summary, subtasks with their
     * main Sessions, and shared memory.
     * @param props - the selected project, its update callbacks, Session data, and locale seat.
     * @returns the detail element.
     */
    function ProjectDetail({ project, t, actions, sessionsSnapshot, sessionsAvailable, archivedSessionIds, workspaceOptions, materialsTyping }) {
      const [describeDraft, setDescribeDraft] = React.useState('')
      const [memoryDraft, setMemoryDraft] = React.useState('')
      const [memoryLink, setMemoryLink] = React.useState('')
      const [memoryShown, setMemoryShown] = React.useState(MEMORY_PAGE)
      const [busyTaskId, setBusyTaskId] = React.useState('')
      const [sessionError, setSessionError] = React.useState('')
      // An AI draft is a proposal, not the truth: it is edited here before it can
      // become cards. The edit keeps the whole item list, so the tags and
      // deliverables on unchanged rows survive the save.
      const [planEditing, setPlanEditing] = React.useState(false)
      const [planDraft, setPlanDraft] = React.useState({ summary: '', items: [] })
      const [planError, setPlanError] = React.useState(false)

      const linkedCounts = React.useMemo(() => {
        const counts = {}
        for (let index = 0; index < project.memory.length; index += 1) {
          const taskId = project.memory[index].taskId
          if (taskId !== '') counts[taskId] = (counts[taskId] || 0) + 1
        }
        return counts
      }, [project])

      const titleById = React.useMemo(() => {
        const titles = {}
        for (let index = 0; index < project.tasks.length; index += 1) {
          titles[project.tasks[index].id] = project.tasks[index].title
        }
        return titles
      }, [project])

      const sessionOptions = React.useMemo(() => sessionOptionsOf(sessionsSnapshot), [sessionsSnapshot])
      const [filterText, setFilterText] = React.useState('')
      const [filterMode, setFilterMode] = React.useState('all')
      // Sorting and folding are view preferences: they never touch the document.
      const [sortMode, setSortMode] = React.useState(readSortMode)
      const [collapsedLanes, setCollapsedLanes] = React.useState(readCollapsedLanes)

      // Filtering is display-only: the board document is untouched, and a
      // filtered-out card can still be edited after clearing the filter.
      const visibleTasks = React.useMemo(() => {
        const needle = filterText.trim().toLowerCase()
        const filtered = project.tasks.filter((task) => {
          if (filterMode === 'overdue' && !isOverdue(task)) return false
          if (filterMode === 'blocked' && task.blocked !== true) return false
          if (needle === '') return true
          const haystack = [task.title, task.note, task.tags.join(' ')].join(' ').toLowerCase()
          return haystack.includes(needle)
        })
        return sortTasks(filtered, sortMode)
      }, [project, filterText, filterMode, sortMode])

      // One summary lookup per subtask, shared by the cards and the hero counters.
      const summaries = React.useMemo(() => {
        const map = {}
        for (let index = 0; index < project.tasks.length; index += 1) {
          const task = project.tasks[index]
          map[task.id] = sessionSummaryOf(sessionsSnapshot, task.sessionId)
        }
        return map
      }, [project, sessionsSnapshot])

      const counts = React.useMemo(() => {
        let done = 0
        let running = 0
        let blocked = 0
        for (let index = 0; index < project.tasks.length; index += 1) {
          const task = project.tasks[index]
          if (task.blocked) blocked += 1
          else if (task.progress >= 100) done += 1
          const summary = summaries[task.id]
          if (summary !== null && summary !== undefined && summary.running === true) running += 1
        }
        return { done, running, blocked }
      }, [project, summaries])

      const addTask = (event) => {
        event.preventDefault()
        const description = describeDraft.trim()
        if (description === '') return
        const title = deriveTitle(description) || t('task.untitled')
        actions.addTask(title, description)
        setDescribeDraft('')
      }

      // Splitting runs in its own Session, so the answer arrives later: the board
      // shows that it is waiting, and stops when the draft lands (or when the wait
      // has clearly gone nowhere).
      const [splitting, setSplitting] = React.useState(false)
      const [splitError, setSplitError] = React.useState('')
      // The wait is derived from the data, not tracked separately: the moment a
      // draft exists the notice has to be gone, whatever the state flag says.
      const waitingForDraft = splitting && project.plan === null
      React.useEffect(() => {
        if (!splitting) return undefined
        const timer = setTimeout(() => {
          setSplitting(false)
          setSplitError(t('plan.splitTimeout'))
        }, SPLIT_TIMEOUT_MS)
        return () => { clearTimeout(timer) }
      }, [splitting])

      const splitTasks = () => {
        const text = describeDraft.trim()
        if (text === '' || splitting) return
        setSplitting(true)
        setSplitError('')
        const settle = async () => {
          try {
            await actions.splitIntoSubtasks(project.id, text)
            setDescribeDraft('')
          } catch (error) {
            setSplitError(t('plan.splitFailed') + '：' + messageOf(error))
            setSplitting(false)
          }
        }
        void settle()
      }

      const addMemory = (event) => {
        event.preventDefault()
        const trimmed = memoryDraft.trim()
        if (trimmed === '') return
        actions.addMemory(trimmed, memoryLink)
        setMemoryDraft('')
        setMemoryLink('')
      }

      // Copying a project is a template decision, so the board asks which parts
      // travel before anything is written.
      const [copying, setCopying] = React.useState(false)
      const [copyName, setCopyName] = React.useState('')
      const [copyInclude, setCopyInclude] = React.useState({
        materials: true,
        tasks: true,
        settings: true,
        memory: true,
        anchor: true,
      })
      const startCopy = () => {
        setCopyName(project.name + ' ' + t('detail.copySuffix'))
        setCopyInclude({ materials: true, tasks: true, settings: true, memory: true, anchor: true })
        setCopying(true)
      }
      const cancelCopy = () => { setCopying(false) }
      const confirmCopy = () => {
        const name = copyName.trim() === '' ? project.name + ' ' + t('detail.copySuffix') : copyName.trim()
        actions.copyProject(name, copyInclude)
        setCopying(false)
      }
      const toggleCopyPart = (key, value) => {
        setCopyInclude(previous => ({ ...previous, [key]: value }))
      }

      /**
       * Open the draft for editing, seeded from what the AI produced.
       */
      const startPlanEdit = () => {
        const plan = project.plan
        if (plan === null) return
        setPlanEditing(true)
        setPlanError(false)
        setPlanDraft({
          summary: plan.summary,
          items: plan.items.map(item => ({
            title: item.title,
            note: item.note,
            priority: item.priority,
            tags: item.tags.slice(),
            deliverables: item.deliverables.slice(),
          })),
        })
      }

      const cancelPlanEdit = () => {
        setPlanEditing(false)
        setPlanError(false)
      }

      /**
       * Replace one field of one draft row.
       * @param index - row position.
       * @param field - 'title' or 'note'.
       * @param value - new text.
       */
      const editPlanItem = (index, field, value) => {
        setPlanDraft(previous => ({
          ...previous,
          items: previous.items.map((item, position) => (position === index ? { ...item, [field]: value } : item)),
        }))
        setPlanError(false)
      }

      const removePlanItem = (index) => {
        setPlanDraft(previous => ({
          ...previous,
          items: previous.items.filter((item, position) => position !== index),
        }))
        setPlanError(false)
      }

      const addPlanItem = () => {
        setPlanDraft(previous => ({
          ...previous,
          items: previous.items.concat([{
            title: '',
            note: '',
            priority: 'normal',
            tags: [],
            deliverables: [],
          }]),
        }))
      }

      // An empty title cannot become a card, so a draft whose rows are all blank
      // is refused here instead of being sent and rejected by the Host.
      const savePlanEdit = (event) => {
        event.preventDefault()
        const items = planDraft.items.filter(item => item.title.trim() !== '')
        if (items.length === 0) {
          setPlanError(true)
          return
        }
        actions.savePlan(planDraft.summary.trim(), items.map(item => ({ ...item, title: item.title.trim() })))
        setPlanEditing(false)
        setPlanError(false)
      }

      const projectArchive = (actions.archived || []).filter(entry => entry.projectId === project.id)

      const renderTaskCard = (task) => h(TaskCard, {
        key: task.id,
        task,
        t,
        linkedMemory: linkedCounts[task.id] || 0,
        summary: summaries[task.id] === undefined ? null : summaries[task.id],
        sessionOptions,
        sessionError: busyTaskId === '' && sessionError !== '' ? sessionError : '',
        sessionsAvailable,
        archivedSessionIds,
        workspaceOptions,
        actions: {
          // The title works like the materials text: the mirror takes every
          // keystroke, the Host hears one patch once the name stops changing.
          title: (value) => { actions.setTitle(task.id, value) },
          saveTitle: () => { actions.saveTitle() },
          blocked: (value) => { actions.updateTask(task.id, { blocked: value }) },
          requireHuman: (value) => { actions.updateTask(task.id, { requireHuman: value }) },
          note: (value) => { actions.updateTask(task.id, { note: value }) },
          priority: (value) => { actions.updateTask(task.id, { priority: value }) },
          nextAction: (value) => { actions.updateTask(task.id, { nextAction: value }) },
          addClaim: (claim) => { actions.addClaim(task.id, claim) },
          dueDate: (value) => { actions.updateTask(task.id, { dueDate: value }) },
          tags: (value) => {
            const tags = value.split(',').map(part => part.trim()).filter(part => part !== '')
            actions.updateTask(task.id, { tags })
          },
          remove: () => { actions.deleteTask(task.id) },
          openOrDispatch: () => actions.openOrDispatch(task.id),
          // "The report on file is older than the conversation": ask the Session to
          // report again, and let the card go back to 进行中 while it does.
          resubmit: () => actions.resubmit(task.id),
          linkSession: (sessionId) => { actions.updateTask(task.id, { sessionId }) },
          unbindSession: () => { actions.updateTask(task.id, { sessionId: '' }) },
          workspace: (value) => { actions.updateTask(task.id, { workspaceId: value }) },
          advance: () => { actions.moveTask(task.id, task.status) },
          back: () => { actions.moveTask(task.id, task.status, previousStatusOf(task.status)) },
          confirm: () => { actions.confirmReview(task.id) },
          reject: (reason) => { actions.rejectReview(task.id, reason) },
          reopen: () => { actions.reopenTask(task.id) },
          archive: () => actions.archiveTask(task.id),
          dragStart: () => { actions.dragStart(task.id, task.status) },
        },
      })

      // A Session that stopped running moves its card into review, never to done. This
      // only sees the open project, which is all a column move needs; the "this
      // report may be out of date" mark is observed page-wide instead, because it
      // has to fire for cards in projects nobody is looking at.
      const runningRef = React.useRef({})
      React.useEffect(() => {
        const previous = runningRef.current
        const current = {}
        for (const task of project.tasks) {
          if (task.sessionId === '') continue
          const summary = summaries[task.id]
          if (summary === null || summary === undefined) continue
          const running = summary.running === true
          current[task.id] = running
          if (shouldMoveToReview(previous[task.id], running, task.status)) {
            actions.moveTask(task.id, task.status, 'review')
          }
        }
        runningRef.current = current
      }, [project, summaries])

      const columns = STATUS_ORDER.map((status) => {
        const items = visibleTasks.filter(task => task.status === status)
        return h(StatusColumn, {
          key: status,
          status,
          items,
          t,
          onDrop: () => { actions.dropOn(status) },
          renderTaskCard,
          collapsed: collapsedLanes.indexOf(status) !== -1,
          onToggle: (lane) => {
            const next = collapsedLanes.indexOf(lane) === -1
              ? collapsedLanes.concat([lane])
              : collapsedLanes.filter(entry => entry !== lane)
            setCollapsedLanes(next)
            writeCollapsedLanes(next)
          },
        })
      })

      const memoryItems = project.memory.slice().sort((left, right) => right.createdAt - left.createdAt)
      const memoryVisible = memoryItems.slice(0, memoryShown)
      const memoryRows = memoryVisible.map(entry => h(MemoryItem, {
        key: entry.id,
        entry,
        t,
        linkedTitle: entry.taskId === '' ? '' : (titleById[entry.taskId] || '').slice(0, 32),
        onDelete: () => { actions.deleteMemory(entry.id) },
        onSave: (text) => { actions.updateMemory(entry.id, text) },
      }))

      const linkOptions = project.tasks.map(task => h('option', { key: task.id, value: task.id }, task.title))

      return h('section', { className: 'dsh-board__detail' },
        h('div', { className: 'dsh-board__hero' },
          h('div', { className: 'dsh-board__projectTitleRow' },
            h('input', {
              className: 'dsh-board__projectTitle',
              type: 'text',
              value: project.name,
              'aria-label': t('detail.name'),
              placeholder: t('detail.untitled'),
              title: t('detail.name'),
              onChange: (event) => { actions.renameProject(event.target.value) },
              onBlur: (event) => {
                if (event.target.value.trim() === '') actions.renameProject(t('detail.untitled'))
              },
            }),
            h('button', {
              type: 'button',
              className: 'dsh-board__ghost',
              onClick: () => { startCopy() },
            }, t('detail.copyProject')),
            h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--danger',
              onClick: () => { actions.deleteProject() },
            }, t('detail.deleteProject'))),
          copying
            ? h('div', { className: 'dsh-board__copyPanel' },
              h('label', { className: 'dsh-board__copyNameRow' },
                h('span', { className: 'dsh-board__sectionHint' }, t('detail.copyName')),
                h('input', {
                  className: 'dsh-board__input dsh-board__input--compact',
                  type: 'text',
                  value: copyName,
                  'aria-label': t('detail.copyName'),
                  onChange: (event) => { setCopyName(event.target.value) },
                })),
              h('div', { className: 'dsh-board__copyParts' },
                ...[
                  ['materials', 'detail.copyMaterials'],
                  ['tasks', 'detail.copyTasks'],
                  ['settings', 'detail.copySettings'],
                  ['memory', 'detail.copyMemory'],
                  ['anchor', 'detail.copyAnchor'],
                ].map(([key, labelKey]) =>
                  h('label', { className: 'dsh-board__ruleLabel', key },
                    h('input', {
                      type: 'checkbox',
                      checked: copyInclude[key] === true,
                      'aria-label': t(labelKey),
                      onChange: (event) => { toggleCopyPart(key, event.target.checked) },
                    }),
                    h('span', null, t(labelKey))))),
              h('div', { className: 'dsh-board__form' },
                h('button', { type: 'button', className: 'dsh-board__primary', onClick: confirmCopy }, t('detail.copyConfirm')),
                h('button', { type: 'button', className: 'dsh-board__ghost', onClick: cancelCopy }, t('detail.copyCancel'))))
            : null,
          h('div', { className: 'dsh-board__acceptanceRow' },
            h('span', { className: 'dsh-board__sectionHint' }, t('project.acceptance')),
            h('select', {
              className: 'dsh-board__select dsh-board__select--compact',
              // One control for the whole decision: the stored pair (mode, blockOnDebt)
              // reads back as exactly one of these three choices.
              value: acceptanceChoiceOf(project),
              'aria-label': t('project.acceptance'),
              onChange: (event) => { actions.setAcceptanceMode(event.target.value) },
            },
            h('option', { value: 'auto' }, t('project.modeAuto')),
            h('option', { value: 'autoDebt' }, t('project.modeAutoDebt')),
            h('option', { value: 'human' }, t('project.modeHuman'))),
            h('span', { className: 'dsh-board__sectionHint' },
              t('project.modeHint.' + acceptanceChoiceOf(project)))),
          project.acceptanceMode === 'human'
            ? null
            : h('div', { className: 'dsh-board__rules' },
              h('span', { className: 'dsh-board__sectionHint' }, t('rules.title')),
              ...[
                ['requireEvidence', 'rules.requireEvidence'],
                ['requireDeliverables', 'rules.requireDeliverables'],
                ['verifyDeliverables', 'rules.verifyDeliverables'],
                ['requireSession', 'rules.requireSession'],
              ].map(([key, labelKey]) =>
                h('label', { className: 'dsh-board__ruleLabel', key },
                  h('input', {
                    type: 'checkbox',
                    checked: project.acceptanceRules[key] === true,
                    'aria-label': t(labelKey),
                    onChange: (event) => { actions.setRule(key, event.target.checked) },
                  }),
                  h('span', null, t(labelKey))))),
          h(ProgressSummary, { project, t }),
          h('div', { className: 'dsh-board__stats' },
            h('span', { className: 'dsh-board__stat' },
              String(project.tasks.length) + ' ' + t('rail.countUnit')),
            h('span', { className: 'dsh-board__stat', 'data-tone': 'green' },
              t('task.done') + ' ' + String(counts.done)),
            counts.blocked === 0
              ? null
              : h('span', { className: 'dsh-board__stat', 'data-tone': 'red' },
                t('task.blocked') + ' ' + String(counts.blocked)),
            counts.running === 0
              ? null
              : h('span', { className: 'dsh-board__stat', 'data-tone': 'business' },
                t('task.running') + ' ' + String(counts.running)))),
        h('div', { className: 'dsh-board__card' },
          h('div', { className: 'dsh-board__sectionHead' },
            h('span', { className: 'dsh-board__sectionTitle' }, t('materials.section')),
            h('span', { className: 'dsh-board__materialsState', role: 'status' },
              materialsTyping ? t('materials.typing') : t('materials.saved'))),
          h('textarea', {
            className: 'dsh-board__shared',
            rows: 6,
            value: project.materials,
            placeholder: t('materials.placeholder'),
            'aria-label': t('materials.section'),
            onChange: (event) => { actions.setMaterials(event.target.value) },
            // Leaving the box is a finished thought, not a pause: write now.
            onBlur: () => { actions.saveMaterials() },
          }),
          h('button', {
            type: 'button',
            className: 'dsh-board__ghost dsh-board__ghost--go',
            onClick: () => { actions.recheck() },
          }, t('board.recheck'))),
        project.plan === null && !waitingForDraft
          ? null
          : h('div', { className: 'dsh-board__card' },
            h('div', { className: 'dsh-board__sectionHead' },
              h('span', { className: 'dsh-board__sectionTitle' }, t('plan.section')),
              h('span', { className: 'dsh-board__chip' },
                waitingForDraft
                  ? t('plan.splittingShort')
                  : String(project.plan.items.length) + ' ' + t('plan.countUnit'))),
            waitingForDraft
              // The request is out; the draft arrives with a later poll.
              ? h('p', { className: 'dsh-board__sectionHint', role: 'status' }, t('plan.splitting'))
              : planEditing
              ? h('form', { onSubmit: savePlanEdit },
                h('input', {
                  className: 'dsh-board__input dsh-board__input--compact',
                  type: 'text',
                  value: planDraft.summary,
                  placeholder: t('plan.summary'),
                  'aria-label': t('plan.summary'),
                  onChange: (event) => { setPlanDraft({ ...planDraft, summary: event.target.value }) },
                }),
                h('div', { className: 'dsh-board__memoryList' },
                  planDraft.items.map((entry, index) => h('div', { key: String(index), className: 'dsh-board__memoryItem' },
                    h('input', {
                      className: 'dsh-board__input dsh-board__input--compact',
                      type: 'text',
                      value: entry.title,
                      placeholder: t('plan.itemTitle'),
                      'aria-label': t('plan.itemTitle'),
                      onChange: (event) => { editPlanItem(index, 'title', event.target.value) },
                    }),
                    h('input', {
                      className: 'dsh-board__input dsh-board__input--compact',
                      type: 'text',
                      value: entry.note,
                      placeholder: t('plan.itemNote'),
                      'aria-label': t('plan.itemNote'),
                      onChange: (event) => { editPlanItem(index, 'note', event.target.value) },
                    }),
                    h('button', {
                      type: 'button',
                      className: 'dsh-board__delete',
                      'aria-label': t('plan.deleteItem'),
                      title: t('plan.deleteItem'),
                      onClick: () => { removePlanItem(index) },
                    }, '\u00d7')))),
                planError
                  ? h('p', { className: 'dsh-board__sectionHint', role: 'alert' }, t('plan.saveFailed'))
                  : null,
                h('div', { className: 'dsh-board__form' },
                  h('button', { type: 'button', className: 'dsh-board__ghost', onClick: addPlanItem }, t('plan.addItem')),
                  h('button', { type: 'submit', className: 'dsh-board__primary' }, t('plan.save')),
                  h('button', { type: 'button', className: 'dsh-board__ghost', onClick: cancelPlanEdit }, t('plan.cancel'))))
              : [
                project.plan.summary === ''
                  ? null
                  : h('p', { key: 'summary', className: 'dsh-board__sectionHint' }, project.plan.summary),
                h('div', { key: 'items', className: 'dsh-board__memoryList' },
                  project.plan.items.map((entry, index) => h('div', { key: String(index), className: 'dsh-board__memoryItem' },
                    h('span', { className: 'dsh-board__memoryText' }, entry.title),
                    entry.note === ''
                      ? null
                      : h('span', { className: 'dsh-board__sectionHint' }, truncateText(entry.note, PLAN_NOTE_PREVIEW))))),
                h('div', { key: 'controls', className: 'dsh-board__form' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-board__primary',
                    onClick: () => { actions.applyPlan() },
                  }, t('plan.apply')),
                  h('button', {
                    type: 'button',
                    className: 'dsh-board__ghost',
                    onClick: startPlanEdit,
                  }, t('plan.edit')),
                  h('button', {
                    type: 'button',
                    className: 'dsh-board__ghost dsh-board__ghost--danger',
                    onClick: () => { actions.discardPlan() },
                  }, t('plan.discard'))),
              ]),
        h('div', { className: 'dsh-board__card' },
          h('div', { className: 'dsh-board__sectionHead' },
            h('span', { className: 'dsh-board__sectionTitle' }, t('task.section')),
            h('span', { className: 'dsh-board__sectionHint' },
              String(project.tasks.length) + ' ' + t('rail.countUnit') + ' · ' + t('task.sectionHint'))),
          h('form', { className: 'dsh-board__form', onSubmit: addTask },
            h('input', {
              className: 'dsh-board__input',
              type: 'text',
              value: describeDraft,
              placeholder: t('task.describe'),
              'aria-label': t('task.describe'),
              onChange: (event) => { setDescribeDraft(event.target.value) },
            }),
            h('button', { type: 'submit', className: 'dsh-board__primary' }, t('task.add')),
            // Splitting is the same input, spent differently: hand the paragraph to
            // an agent and let it come back as a draft instead of one card.
            h('button', {
              type: 'button',
              // Splitting spends the same input in a different way - it creates a
              // Session - so it is a forward action, not a second "add".
              className: 'dsh-board__ghost dsh-board__ghost--go',
              disabled: waitingForDraft || describeDraft.trim() === '',
              title: t('plan.splitHint'),
              onClick: splitTasks,
            }, waitingForDraft ? t('plan.splittingShort') : t('plan.split'))),
          splitError === '' || project.plan !== null
            ? null
            : h('p', { className: 'dsh-board__error', role: 'alert' }, splitError),
          project.tasks.length === 0
            ? h('p', { className: 'dsh-board__empty' }, t('task.empty'))
            : h('div', null,
              h('div', { className: 'dsh-board__filters' },
                h('input', {
                  className: 'dsh-board__input dsh-board__input--compact',
                  type: 'text',
                  value: filterText,
                  placeholder: t('filter.search'),
                  'aria-label': t('filter.search'),
                  onChange: (event) => { setFilterText(event.target.value) },
                }),
                h('select', {
                  className: 'dsh-board__select dsh-board__select--compact',
                  value: filterMode,
                  'aria-label': t('filter.all'),
                  onChange: (event) => { setFilterMode(event.target.value) },
                },
                h('option', { value: 'all' }, t('filter.all')),
                h('option', { value: 'overdue' }, t('filter.overdue')),
                h('option', { value: 'blocked' }, t('filter.blocked'))),
                h('select', {
                  className: 'dsh-board__select dsh-board__select--compact',
                  value: sortMode,
                  'aria-label': t('filter.sort'),
                  title: t('filter.sort'),
                  onChange: (event) => {
                    setSortMode(event.target.value)
                    writeSortMode(event.target.value)
                  },
                },
                h('option', { value: 'default' }, t('sort.default')),
                h('option', { value: 'priority' }, t('sort.priority')),
                h('option', { value: 'due' }, t('sort.due')),
                h('option', { value: 'updated' }, t('sort.updated'))),
                (filterText === '' && filterMode === 'all')
                  ? null
                  : h('button', {
                    type: 'button',
                    className: 'dsh-board__ghost',
                    onClick: () => { setFilterText(''); setFilterMode('all') },
                  }, t('filter.clear')),
                (filterText === '' && filterMode === 'all')
                  ? null
                  : h('span', { className: 'dsh-board__sectionHint' }, fill(t('filter.result'), String(visibleTasks.length)))),
              visibleTasks.length === 0
                ? h('p', { className: 'dsh-board__empty' }, t('filter.none'))
                : h('div', { className: 'dsh-board__columns' }, columns))),
        project.trash.length === 0
          ? null
          : h('div', { className: 'dsh-board__card' },
            h('div', { className: 'dsh-board__sectionHead' },
              h('span', { className: 'dsh-board__sectionTitle' }, t('trash.section')),
              h('span', { className: 'dsh-board__sectionHint' },
                fill(t('trash.hintCount'), String(project.trash.length))),
              h('button', {
                type: 'button',
                className: 'dsh-board__ghost dsh-board__ghost--danger',
                onClick: () => { actions.purgeTrash() },
              }, t('trash.purge'))),
            h('div', { className: 'dsh-board__memoryList' },
              project.trash.map(record => h('div', { key: record.task.id, className: 'dsh-board__memoryItem' },
                h('span', { className: 'dsh-board__chip' }, t('status.' + record.task.status)),
                h('span', { className: 'dsh-board__memoryText' }, record.task.title),
                h('button', {
                  type: 'button',
                  className: 'dsh-board__ghost dsh-board__ghost--go',
                  onClick: () => { actions.restoreTask(record.task.id) },
                }, t('trash.restore')))))),
        h('div', { className: 'dsh-board__card' },
          h('div', { className: 'dsh-board__sectionHead' },
            h('span', { className: 'dsh-board__sectionTitle' }, t('memory.section')),
            h('span', { className: 'dsh-board__sectionHint' }, t('memory.hint'))),
          h('form', { className: 'dsh-board__form', onSubmit: addMemory },
            h('input', {
              className: 'dsh-board__input',
              type: 'text',
              value: memoryDraft,
              placeholder: t('memory.placeholder'),
              'aria-label': t('memory.section'),
              onChange: (event) => { setMemoryDraft(event.target.value) },
            }),
            h('select', {
              className: 'dsh-board__select',
              value: memoryLink,
              'aria-label': t('memory.link'),
              title: t('memory.link'),
              onChange: (event) => { setMemoryLink(event.target.value) },
            },
            h('option', { value: '' }, t('memory.noLink')),
            linkOptions),
            h('button', { type: 'submit', className: 'dsh-board__primary' }, t('memory.add'))),
          memoryRows.length === 0
            ? h('p', { className: 'dsh-board__empty' }, t('memory.empty'))
            : h('div', { className: 'dsh-board__memoryList' },
              memoryRows,
              memoryItems.length > memoryVisible.length
                ? h('button', {
                  type: 'button',
                  className: 'dsh-board__ghost dsh-board__memoryMore',
                  onClick: () => { setMemoryShown(memoryShown + MEMORY_PAGE) },
                }, fill(t('memory.more'), String(memoryItems.length - memoryVisible.length)))
                : null)),
        // The archive sits last: everything above it is live work, and a card that
        // was already put away should not push that work down the page.
        h('div', { className: 'dsh-board__card' },
          h('div', { className: 'dsh-board__sectionHead' },
            h('span', { className: 'dsh-board__sectionTitle' }, t('archive.title')),
            h('span', { className: 'dsh-board__sectionHint' },
              String(projectArchive.reduce((total, entry) => total + entry.tasks.length, 0)) + ' ' + t('archive.count'))),
          // Say what the section is for: an archive nobody can explain is an archive
          // nobody uses.
          h('p', { className: 'dsh-board__archiveHint' }, t('archive.hint')),
          projectArchive.length === 0
            ? h('p', { className: 'dsh-board__empty' }, t('archive.empty'))
            : h('div', null,
              projectArchive.map(entry => h('div', { key: entry.projectId, className: 'dsh-board__memoryItem' },
                h('span', { className: 'dsh-board__chip' }, entry.tasks.length + ' ' + t('archive.count')),
                h('div', { className: 'dsh-board__archiveList' },
                  entry.tasks.map(task => h('div', { key: task.id, className: 'dsh-board__archiveRow' },
                    h('span', { className: 'dsh-board__memoryText' }, task.title),
                    h('button', {
                      type: 'button',
                      className: 'dsh-board__ghost dsh-board__ghost--go',
                      'aria-label': t('archive.restore'),
                      onClick: () => { actions.restoreTask(entry.projectId, task.id) },
                    }, t('archive.restore'))))))))))
    }

    /**
     * The board page: project rail, project detail, and local persistence.
     * @param props - the locale `t` seat, the close callback, and the Host services the page uses.
     * @returns the page element.
     */
    function GreenlightPage({ t, closeBoard, services }) {
      const [projects, commit, sync] = useBoard()

      // Cold storage is not polled; it is read once per page open.
      React.useEffect(() => {
        if (sync.loadArchive !== undefined) void sync.loadArchive()
      }, [sync.loadArchive])
      const [selectedId, setSelectedId] = React.useState('')
      const [projectDraft, setProjectDraft] = React.useState('')
      const [missingProjectName, setMissingProjectName] = React.useState(false)
      const projectInputRef = React.useRef(null)
      const dragRef = React.useRef(null)
      const undoTimerRef = React.useRef(null)
      const importRef = React.useRef(null)
      const actionsRef = React.useRef(null)
      const autoBusyRef = React.useRef(false)
      const [undo, setUndo] = React.useState(null)
      const [autoOn, setAutoOn] = React.useState(readAutoFlag)
      const [railCollapsed, setRailCollapsed] = React.useState(readRailCollapsed)
      const toggleRail = React.useCallback(() => {
        setRailCollapsed(previous => {
          writeRailCollapsed(!previous)
          return !previous
        })
      }, [])
      // A pending destructive action, rendered as a modal until answered.
      const [confirming, setConfirming] = React.useState(null)
      /**
       * Ask before doing something that cannot be undone by accident.
       * @param spec - `{ title, body, confirmLabel, tone, options, onConfirm }`.
       */
      const askConfirm = (spec) => { setConfirming(spec) }
      const answerConfirm = (accepted) => {
        const pending = confirming
        setConfirming(null)
        if (accepted && pending !== null && typeof pending.onConfirm === 'function') pending.onConfirm()
      }
      const archivedSessionIds = useArchivedSessionIds(services === undefined || services === null ? undefined : services.workspaces)
      const workspaceOptions = useWorkspaceOptions(services === undefined || services === null ? undefined : services.workspaces)
      const sessionsSnapshot = useSessionsSnapshot(services === undefined ? undefined : services.sessions)
      // Without the Session Controller an unbound card has no Session to create,
      // so its merged button stays disabled instead of failing on click.
      const sessionsAvailable = services !== undefined && services !== null
        && services.sessions !== undefined && services.sessions !== null

      const selected = React.useMemo(() => {
        for (let index = 0; index < projects.length; index += 1) {
          if (projects[index].id === selectedId) return projects[index]
        }
        return projects.length > 0 ? projects[0] : null
      }, [projects, selectedId])

      const replaceProject = React.useCallback((projectId, updater) => {
        commit(projects.map(project => (project.id === projectId ? updater(project) : project)))
      }, [commit, projects])

      const addProject = (event) => {
        event.preventDefault()
        const name = projectDraft.trim()
        if (name === '') {
          setMissingProjectName(true)
          if (projectInputRef.current !== null) projectInputRef.current.focus()
          return
        }
        setMissingProjectName(false)
        const project = { id: createId('p'), name, plan: null, materials: '', tasks: [], memory: [], createdAt: Date.now() }
        commit(projects.concat([project]))
        sync.enqueue([{ type: 'project.add', id: project.id, name }])
        setProjectDraft('')
        setSelectedId(project.id)
      }

      const selectedProjectId = selected === null ? '' : selected.id

      // The materials text is written locally first, then sent once the typing
      // stops: one op per edit instead of one per keystroke. The pending write
      // carries the project it was typed into, so selecting another project in
      // the middle of a burst cannot misroute it.
      const materialsTimerRef = React.useRef(null)
      const materialsPendingRef = React.useRef(null)
      const [materialsTyping, setMaterialsTyping] = React.useState(false)

      /** Send the pending materials text, if any. */
      const flushMaterials = () => {
        const pending = materialsPendingRef.current
        if (pending === null) return
        materialsPendingRef.current = null
        sync.enqueue([{ type: 'project.setMaterials', projectId: pending.projectId, materials: pending.materials }])
      }

      /** Arm the debounce that writes the pending materials text to the Host. */
      const scheduleMaterialsWrite = (projectId, materials) => {
        if (materialsTimerRef.current !== null) clearTimeout(materialsTimerRef.current)
        const pending = materialsPendingRef.current
        // Typing in another project ends the previous burst: send that text now
        // instead of dropping it when this project's text takes its place.
        if (pending !== null && pending.projectId !== projectId) flushMaterials()
        materialsPendingRef.current = { projectId, materials }
        setMaterialsTyping(true)
        materialsTimerRef.current = setTimeout(() => {
          materialsTimerRef.current = null
          setMaterialsTyping(false)
          flushMaterials()
        }, MATERIALS_DEBOUNCE_MS)
      }

      // Leaving the page must not drop an edit still inside the debounce window:
      // send it once before the page goes away.
      React.useEffect(() => () => {
        if (materialsTimerRef.current !== null) clearTimeout(materialsTimerRef.current)
        materialsTimerRef.current = null
        flushMaterials()
      }, [])

      // A card title is edited the same way a materials text is, so it is saved
      // the same way: the mirror takes every character (the card has to show what
      // is being typed), and the operation leaves once the typing stops. The
      // pending write carries the card it belongs to, so folding one card and
      // opening another in the middle of a burst cannot misroute it.
      const titleTimerRef = React.useRef(null)
      const titlePendingRef = React.useRef(null)

      /** Send the pending card title, if any. */
      const flushTitle = () => {
        const pending = titlePendingRef.current
        if (pending === null) return
        titlePendingRef.current = null
        sync.enqueue([{
          type: 'task.patch',
          projectId: pending.projectId,
          taskId: pending.taskId,
          patch: { title: pending.title, titleSource: 'manual' },
        }])
      }

      /** Arm the debounce that writes the pending card title to the Host. */
      const scheduleTitleWrite = (projectId, taskId, title) => {
        if (titleTimerRef.current !== null) clearTimeout(titleTimerRef.current)
        const pending = titlePendingRef.current
        // Editing another card ends the previous burst: send that name now instead
        // of dropping it when this card's title takes its place.
        if (pending !== null && (pending.projectId !== projectId || pending.taskId !== taskId)) flushTitle()
        titlePendingRef.current = { projectId, taskId, title }
        titleTimerRef.current = setTimeout(() => {
          titleTimerRef.current = null
          flushTitle()
        }, TITLE_DEBOUNCE_MS)
      }

      // Same guard as the materials text: a page that goes away (another project,
      // the board closed) must not drop a name still inside its window.
      React.useEffect(() => () => {
        if (titleTimerRef.current !== null) clearTimeout(titleTimerRef.current)
        titleTimerRef.current = null
        flushTitle()
      }, [])

      /** Drop the undo offer and cancel its timer. */
      const dismissUndo = () => {
        setUndo(null)
        if (undoTimerRef.current !== null) {
          clearTimeout(undoTimerRef.current)
          undoTimerRef.current = null
        }
      }

      /** Offer to restore one deleted card for a short while. @param snapshot - the deleted card and its place. */
      const showUndo = (snapshot) => {
        if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current)
        setUndo(snapshot)
        undoTimerRef.current = setTimeout(() => {
          setUndo(null)
          undoTimerRef.current = null
        }, UNDO_WINDOW_MS)
      }

      const actions = {
        addClaim: (taskId, claim) => {
          const next = {
            what: claim.what,
            how: claim.how,
            layer: claim.layer,
            outcome: claim.outcome,
            at: Date.now(),
            id: createId('c'),
          }
          // Claims go through their own op so the Host records an audit event
          // and applies the same validation as the agent tools.
          replaceProject(selectedProjectId, project => ({
            ...project,
            tasks: project.tasks.map(entry => (entry.id === taskId
              ? { ...entry, claims: [...entry.claims, next], updatedAt: Date.now() }
              : entry)),
          }))
          sync.enqueue([{ type: 'task.claim', projectId: selectedProjectId, taskId, claim: next }])
        },
        archived: sync.archived,
        // The rail's order is the order of the project list, locally and on the
        // Host, so one move is one op. The index is clamped here too: the local
        // list and the Host's can differ for a moment while a write is in flight.
        moveProject: (projectId, toIndex) => {
          const from = projects.findIndex(project => project.id === projectId)
          if (from < 0) return
          const to = Math.max(0, Math.min(projects.length - 1, toIndex))
          if (to === from) return
          const next = projects.slice()
          const moved = next.splice(from, 1)[0]
          next.splice(to, 0, moved)
          commit(next)
          sync.enqueue([{ type: 'project.move', projectId, toIndex: to }])
        },
        renameProject: (value) => {
          if (selectedProjectId === '') return
          replaceProject(selectedProjectId, project => ({ ...project, name: value }))
          sync.enqueue([{ type: 'project.rename', projectId: selectedProjectId, name: value }])
        },
        // The materials card is one text field: the mirror changes on every keystroke
        // and the debounced write carries the whole text, so an edit is one op.
        setMaterials: (value) => {
          if (selectedProjectId === '') return
          const text = typeof value === 'string' ? value : ''
          const materials = text.length > MAX_MATERIALS_LENGTH ? text.slice(0, MAX_MATERIALS_LENGTH) : text
          replaceProject(selectedProjectId, project => ({ ...project, materials }))
          // This text is the user's until the Host echoes it back; a poll landing
          // inside the idle window must not put the older text back in the box.
          sync.holdMaterials(selectedProjectId, materials)
          scheduleMaterialsWrite(selectedProjectId, materials)
        },
        // Leaving the field is the user saying the text is what they meant: send
        // it now instead of waiting out the idle window.
        saveMaterials: () => {
          if (materialsTimerRef.current !== null) clearTimeout(materialsTimerRef.current)
          materialsTimerRef.current = null
          setMaterialsTyping(false)
          flushMaterials()
        },
        // A card title is the same deal in one line: the mirror follows the
        // keystrokes (the card must show what is being typed) and the Host hears
        // one patch once the name stops changing.
        setTitle: (taskId, value) => {
          if (selectedProjectId === '') return
          const title = typeof value === 'string' ? value : ''
          replaceProject(selectedProjectId, project => ({
            ...project,
            tasks: project.tasks.map(task => (task.id === taskId
              ? { ...task, title, titleSource: 'manual', updatedAt: Date.now() }
              : task)),
          }))
          // The name is the user's until the Host echoes it back: a poll landing
          // inside the idle window must not put the older name under the caret.
          sync.holdTitle(taskId, title)
          scheduleTitleWrite(selectedProjectId, taskId, title)
        },
        // Clicking away from the field is the user saying the name is what they
        // meant, so a blur writes at once instead of waiting out the window.
        saveTitle: () => {
          if (titleTimerRef.current !== null) clearTimeout(titleTimerRef.current)
          titleTimerRef.current = null
          flushTitle()
        },
        // The draft becomes cards on the Host; it clears the plan there and the
        // adopted board removes the card here.
        applyPlan: () => {
          if (selectedProjectId === '') return
          sync.enqueue([{ type: 'plan.apply', projectId: selectedProjectId }])
        },
        // A hand-edited draft overwrites the stored one; the Host keeps the
        // per-item detail the page does not edit (deliverables and tags).
        savePlan: (summary, items) => {
          if (selectedProjectId === '') return
          sync.enqueue([{ type: 'plan.set', projectId: selectedProjectId, summary, items }])
        },
        discardPlan: () => {
          if (selectedProjectId === '') return
          askConfirm({
            title: t('confirm.discardPlan'),
            body: t('confirm.discardPlanBody'),
            confirmLabel: t('confirm.discardPlanAction'),
            tone: 'danger',
            onConfirm: () => {
              sync.enqueue([{ type: 'plan.discard', projectId: selectedProjectId }])
            },
          })
        },
        // Acceptance is one decision, so it is one control: how much is decided
        // automatically, and whether an unverified card must come back to a human.
        // The two storage fields (mode + blockOnDebt) move together in one op.
        setAcceptanceMode: (value) => {
          if (selectedProjectId === '') return
          const nextMode = value === 'human' ? 'human' : 'auto'
          // Only the middle choice asks for a human on unverified work.
          const nextDebt = value === 'autoDebt'
          replaceProject(selectedProjectId, project => ({
            ...project,
            acceptanceMode: nextMode,
            acceptanceRules: { ...project.acceptanceRules, blockOnDebt: nextDebt },
          }))
          sync.enqueue([{
            type: 'project.setAcceptance',
            projectId: selectedProjectId,
            mode: nextMode,
            rules: { blockOnDebt: nextDebt },
          }])
        },
        setRule: (key, value) => {
          if (selectedProjectId === '') return
          replaceProject(selectedProjectId, project => ({
            ...project,
            acceptanceRules: { ...project.acceptanceRules, [key]: value },
          }))
          sync.enqueue([{
            type: 'project.setAcceptance',
            projectId: selectedProjectId,
            rules: { [key]: value },
          }])
        },
        restoreTask: (projectId, taskId) => { if (sync.restoreTask !== undefined) sync.restoreTask(projectId, taskId) },
        recheck: () => {
          if (selectedProjectId === '') return
          sync.enqueue([{ type: 'project.recheck', projectId: selectedProjectId }])
        },
        archiveTask: (taskId) => {
          if (selectedProjectId === '') return
          const project = projects.find(entry => entry.id === selectedProjectId)
          const target = project === undefined ? undefined : project.tasks.find(task => task.id === taskId)
          if (target === undefined) return
          askConfirm({
            title: fill(t('confirm.archiveTask'), target.title),
            body: t('confirm.archiveTaskBody'),
            confirmLabel: t('confirm.archive'),
            onConfirm: () => {
              // Archive mirrors what the Host does: drop the card here, keep it in
              // cold storage there.
              replaceProject(selectedProjectId, entry => ({
                ...entry,
                tasks: entry.tasks.filter(task => task.id !== taskId),
              }))
              sync.enqueue([{ type: 'board.archive', projectId: selectedProjectId, taskIds: [taskId] }], () => {
                if (sync.loadArchive !== undefined) void sync.loadArchive()
              })
              // The archive list reloads from the flush, not from here: reading it
              // now would race the write and show the section as it was before.
            },
          })
        },
        restoreTask: (projectId, taskId) => {
          sync.enqueue([{ type: 'board.restore', projectId, taskIds: [taskId] }], () => {
            if (sync.loadArchive !== undefined) void sync.loadArchive()
          })
          if (sync.setArchived !== undefined) {
            sync.setArchived(prev => prev.map(project => (project.projectId === projectId
              ? { ...project, tasks: project.tasks.filter(task => task.id !== taskId) }
              : project)))
          }
        },
        deleteProject: () => {
          if (selected === null) return
          const target = selected
          const taskCount = target.tasks.length
          const memoryCount = target.memory.length
          askConfirm({
            title: fill(t('confirm.deleteProject'), target.name),
            body: t('confirm.deleteProjectBody'),
            options: [
              fill(t('confirm.projectTasks'), String(taskCount)),
              fill(t('confirm.projectMemory'), String(memoryCount)),
            ],
            confirmLabel: t('confirm.delete'),
            tone: 'danger',
            onConfirm: () => {
              const removedId = target.id
              const remaining = projects.filter(project => project.id !== removedId)
              commit(remaining)
              sync.enqueue([{ type: 'project.remove', projectId: removedId }])
              setSelectedId(remaining.length > 0 ? remaining[0].id : '')
            },
          })
        },
        addTask: (title, note) => {
          if (selectedProjectId === '') return
          const task = {
            id: createId('t'),
            title,
            titleSource: 'auto',
            note: note === undefined ? '' : note,
            status: 'todo',
            progress: 0,
            blocked: false,
            sessionId: '',
            contextSentAt: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
          replaceProject(selectedProjectId, project => ({ ...project, tasks: project.tasks.concat([task]) }))
          sync.enqueue([{
            type: 'task.add',
            projectId: selectedProjectId,
            id: task.id,
            title: task.title,
            note: task.note,
            titleSource: 'auto',
            status: 'todo',
          }])
        },
        updateTask: (taskId, patch) => {
          if (selectedProjectId === '') return
          replaceProject(selectedProjectId, project => ({
            ...project,
            tasks: project.tasks.map(task => (task.id === taskId
              ? { ...task, ...patch, updatedAt: Date.now() }
              : task)),
          }))
          sync.enqueue([{ type: 'task.patch', projectId: selectedProjectId, taskId, patch }])
        },
        // Copy the open project as a template. The mirror gets the same document
        // the Host will build, so the new project opens at once; the Host op then
        // writes it for real under the id minted here.
        copyProject: (name, include) => {
          if (selectedProjectId === '') return
          const source = projects.find(entry => entry.id === selectedProjectId)
          if (source === undefined) return
          const copyId = createId('p')
          const parts = include === undefined || include === null ? {} : include
          const wanted = (key) => parts[key] !== false
          const now = Date.now()
          // The browser mirror keeps a thinner document than the Host does (no
          // gates, no anchor timestamps), so every read here tolerates absence.
          // Whatever the panel leaves out has to stay out here too: the mirror must
          // hold the document the Host is about to build (`emptyProject` in
          // host/board.js), or the copy briefly shows settings it will not keep.
          const copySettings = wanted('settings')
          const sourceGates = copySettings && source.gates !== undefined && source.gates !== null ? source.gates : {}
          const gateReview = sourceGates.review === undefined ? {} : sourceGates.review
          const gateDone = sourceGates.done === undefined ? {} : sourceGates.done
          const sourceAnchor = source.anchor === undefined || source.anchor === null ? {} : source.anchor
          const copy = {
            id: copyId,
            name: name === undefined || name === '' ? source.name + ' ' + t('detail.copySuffix') : name,
            acceptanceMode: copySettings ? source.acceptanceMode : 'auto',
            acceptanceRules: copySettings ? { ...source.acceptanceRules } : normalizeRules(undefined),
            requiredLayers: copySettings && Array.isArray(source.requiredLayers) ? source.requiredLayers.slice() : [],
            gates: {
              review: {
                requireEvidence: gateReview.requireEvidence === true,
                requireDeliverables: gateReview.requireDeliverables === true,
              },
              done: {
                requireEvidence: gateDone.requireEvidence === true,
                requireDeliverables: gateDone.requireDeliverables === true,
              },
            },
            anchor: wanted('anchor')
              ? {
                digest: typeof sourceAnchor.digest === 'string' ? sourceAnchor.digest : '',
                decisions: Array.isArray(sourceAnchor.decisions) ? sourceAnchor.decisions.map(entry => ({ ...entry })) : [],
                risks: Array.isArray(sourceAnchor.risks) ? sourceAnchor.risks.slice() : [],
                deviations: Array.isArray(sourceAnchor.deviations) ? sourceAnchor.deviations.slice() : [],
                updatedAt: typeof sourceAnchor.updatedAt === 'number' ? sourceAnchor.updatedAt : 0,
              }
              : { digest: '', decisions: [], risks: [], deviations: [], updatedAt: 0 },
            rootDir: copySettings ? source.rootDir : '',
            materials: wanted('materials') ? source.materials : '',
            plan: null,
            tasks: [],
            memory: [],
            trash: [],
            createdAt: now,
          }
          const idMap = {}
          if (wanted('tasks')) {
            for (const task of source.tasks) {
              const nextId = createId('t')
              idMap[task.id] = nextId
              copy.tasks.push({
                ...task,
                id: nextId,
                status: 'backlog',
                progress: 0,
                sessionId: '',
                workspaceId: '',
                contextSentAt: 0,
                evidence: '',
                acceptedBy: '',
                acceptedAt: 0,
                acceptance: null,
                verification: null,
                claims: [],
                pendingVerification: [],
                reviews: [],
                events: [],
                reviewReason: '',
                createdAt: now,
                updatedAt: now,
              })
            }
          }
          if (wanted('memory')) {
            for (const entry of source.memory) {
              copy.memory.push({
                id: createId('m'),
                text: entry.text,
                taskId: idMap[entry.taskId] === undefined ? '' : idMap[entry.taskId],
                createdAt: now,
              })
            }
          }
          commit(projects.concat([copy]))
          setSelectedId(copyId)
          sync.enqueue([{
            type: 'project.copy',
            sourceProjectId: source.id,
            id: copyId,
            name: copy.name,
            include: {
              materials: wanted('materials'),
              tasks: wanted('tasks'),
              settings: wanted('settings'),
              memory: wanted('memory'),
              anchor: wanted('anchor'),
            },
          }])
        },
        deleteTask: (taskId) => {
          if (selectedProjectId === '') return
          const project = projects.find(entry => entry.id === selectedProjectId)
          if (project === undefined) return
          const index = project.tasks.findIndex(task => task.id === taskId)
          const removed = index < 0 ? undefined : project.tasks[index]
          if (removed === undefined) return
          askConfirm({
            title: fill(t('confirm.deleteTask'), removed.title),
            body: t('confirm.deleteTaskBody'),
            confirmLabel: t('confirm.delete'),
            tone: 'danger',
            onConfirm: () => {
              replaceProject(selectedProjectId, entry => ({
                ...entry,
                tasks: entry.tasks.filter(task => task.id !== taskId),
                memory: entry.memory.map(memoryEntry => (memoryEntry.taskId === taskId ? { ...memoryEntry, taskId: '' } : memoryEntry)),
              }))
              sync.enqueue([{ type: 'task.remove', projectId: selectedProjectId, taskId }])
              showUndo({ projectId: selectedProjectId, task: removed, index })
            },
          })
        },
        undoDelete: () => {
          if (undo === null) return
          const snapshot = undo
          dismissUndo()
          const project = projects.find(entry => entry.id === snapshot.projectId)
          if (project === undefined) return
          const restored = snapshot.task
          const insertAt = Math.max(0, Math.min(snapshot.index, project.tasks.length))
          const nextTasks = project.tasks.slice()
          nextTasks.splice(insertAt, 0, restored)
          commit(projects.map(entry => (entry.id === snapshot.projectId ? { ...entry, tasks: nextTasks } : entry)))
          sync.enqueue([{
            type: 'task.add',
            projectId: snapshot.projectId,
            id: restored.id,
            title: restored.title,
            titleSource: restored.titleSource,
            note: restored.note,
            status: restored.status,
            progress: restored.progress,
            blocked: restored.blocked,
            reviewReason: restored.reviewReason,
            sessionId: restored.sessionId,
            workspaceId: restored.workspaceId,
            agentPreset: restored.agentPreset,
            contextSentAt: restored.contextSentAt,
            createdAt: restored.createdAt,
          }])
        },
        dragStart: (taskId, status) => {
          dragRef.current = { taskId, status }
        },
        dropOn: (status) => {
          const drag = dragRef.current
          dragRef.current = null
          if (drag === null || selectedProjectId === '') return
          if (drag.status === status) return
          actions.moveTask(drag.taskId, drag.status, status)
        },
        restoreTask: (taskId) => {
          if (selectedProjectId === '') return
          const project = projects.find(entry => entry.id === selectedProjectId)
          if (project === undefined) return
          const record = project.trash.find(entry => entry.task.id === taskId)
          if (record === undefined) return
          replaceProject(selectedProjectId, entry => {
            const tasks = entry.tasks.slice()
            const at = Math.max(0, Math.min(record.index, tasks.length))
            tasks.splice(at, 0, record.task)
            return { ...entry, tasks, trash: entry.trash.filter(candidate => candidate !== record) }
          })
          sync.enqueue([{ type: 'task.restore', projectId: selectedProjectId, taskId }])
        },
        purgeTrash: () => {
          if (selectedProjectId === '') return
          askConfirm({
            title: t('confirm.purgeTrash'),
            body: t('confirm.purgeTrashBody'),
            confirmLabel: t('confirm.purge'),
            tone: 'danger',
            onConfirm: () => {
              replaceProject(selectedProjectId, project => ({ ...project, trash: [] }))
              sync.enqueue([{ type: 'trash.purge', projectId: selectedProjectId, all: true }])
            },
          })
        },
        exportBoard: () => {
          const document = serializeProjects(projects)
          try {
            if (typeof Blob !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
            const blob = new Blob([document], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const anchor = window.document.createElement('a')
            anchor.href = url
            anchor.download = 'greenlight.json'
            anchor.click()
            URL.revokeObjectURL(url)
          } catch (error) {
            /* exporting is a convenience; the Host document remains the source */
          }
        },
        importBoard: (text) => {
          let document
          try {
            document = JSON.parse(text)
          } catch (error) {
            throw new Error(t('import.failed'))
          }
          const imported = parseProjects(JSON.stringify(document))
          if (imported.length === 0) throw new Error(t('import.failed'))
          askConfirm({
            title: t('confirm.import'),
            body: t('confirm.importBody'),
            options: [fill(t('confirm.importCount'), String(imported.length))],
            confirmLabel: t('confirm.importAction'),
            tone: 'danger',
            onConfirm: () => {
              commit(imported)
              setSelectedId(imported[0].id)
              sync.enqueue([{ type: 'board.replace', document: { version: DOC_VERSION, projects: imported } }])
            },
          })
        },
        toggleAuto: () => {
          const next = !autoOn
          setAutoOn(next)
          writeAutoFlag(next)
        },
        moveTask: (taskId, expectedStatus, targetStatus) => {
          if (selectedProjectId === '') return
          const project = projects.find(entry => entry.id === selectedProjectId)
          const task = project === undefined ? undefined : project.tasks.find(entry => entry.id === taskId)
          if (task === undefined) return
          const next = targetStatus === undefined ? nextStatusOf(task.status) : targetStatus
          if (next === '') return
          const patch = { status: next }
          if (next === 'done') patch.progress = 100
          replaceProject(selectedProjectId, entry => ({
            ...entry,
            tasks: entry.tasks.map(item => (item.id === taskId ? { ...item, ...patch, updatedAt: Date.now() } : item)),
          }))
          sync.enqueue([{
            type: 'task.move',
            projectId: selectedProjectId,
            taskId,
            status: next,
            expectedStatus,
            ...(patch.progress === undefined ? {} : { progress: patch.progress }),
          }])
        },
        confirmReview: (taskId) => {
          actions.moveTask(taskId, 'review', 'done')
        },
        rejectReview: (taskId, reason) => {
          if (selectedProjectId === '') return
          replaceProject(selectedProjectId, entry => ({
            ...entry,
            tasks: entry.tasks.map(item => (item.id === taskId
              ? { ...item, status: 'failed', reviewReason: reason, updatedAt: Date.now() }
              : item)),
            memory: entry.memory.concat([{
              id: createId('m'),
              text: '打回：' + reason,
              taskId,
              createdAt: Date.now(),
            }]),
          }))
          sync.enqueue([
            { type: 'task.patch', projectId: selectedProjectId, taskId, patch: { status: 'failed', reviewReason: reason } },
            {
              type: 'memory.add',
              projectId: selectedProjectId,
              id: createId('m'),
              text: '打回：' + reason,
              taskId,
            },
          ])
        },
        reopenTask: (taskId) => {
          actions.moveTask(taskId, 'failed', 'todo')
        },
        dispatch: async (taskId, createdSessionId) => {
          if (selectedProjectId === '' || services === undefined || services === null) throw new Error('no service')
          const project = projects.find(entry => entry.id === selectedProjectId)
          const task = project === undefined ? undefined : project.tasks.find(entry => entry.id === taskId)
          if (project === undefined || task === undefined) throw new Error('no task')
          // A Session just created by `openOrDispatch` is handed down: the card's
          // mirror already carries its id, but this closure still holds the list
          // from before the create, so re-reading it would find no Session.
          const sessionId = typeof createdSessionId === 'string' && createdSessionId !== '' ? createdSessionId : task.sessionId
          if (sessionId === '') throw new Error('no session')
          // Pin check: a task pinned to a workspace that is gone must fail
          // before a prompt is sent, never half-run.
          if (task.workspaceId !== '') {
            const workspaces = services.workspaces
            const items = workspaces === undefined || workspaces === null
              ? []
              : (workspaces.list.getSnapshot().items || [])
            const known = items.some(item => item.workspaceId === task.workspaceId)
            if (!known) throw new Error(t('task.dispatchBadWorkspace'))
          }
          const sessions = services.sessions
          if (sessions === undefined || sessions === null) throw new Error('no session service')
          const text = buildDispatchPrompt(task, project)
          // One transport for both prompts: dispatch and "ask for a fresh report"
          // differ only in what they say.
          await promptSession(sessions, sessionId, text)
          actions.moveTask(taskId, task.status, 'running')
          // The Session now holds the board context: record it on the card, both
          // in the mirror (the button switches at once) and on the Host. The
          // mirror write re-states the Session id and the move on purpose: this
          // closure still holds the list from before a Session created moments
          // ago, and a partial write would drop its binding.
          const sentAt = Date.now()
          replaceProject(selectedProjectId, entry => ({
            ...entry,
            tasks: entry.tasks.map(item => (item.id === taskId
              ? { ...item, sessionId, status: 'running', contextSentAt: sentAt, updatedAt: Date.now() }
              : item)),
          }))
          sync.enqueue([{ type: 'task.patch', projectId: selectedProjectId, taskId, patch: { contextSentAt: sentAt } }])
          return true
        },
        openOrDispatch: async (taskId) => {
          if (selectedProjectId !== '') {
            const project = projects.find(entry => entry.id === selectedProjectId)
            const task = project === undefined ? undefined : project.tasks.find(entry => entry.id === taskId)
            if (task === undefined) throw new Error('no task')
            // Already dispatched: switching to the Session is all that is left, and
            // sending the prompt again would ask it to start the work twice.
            if (task.sessionId !== '' && task.contextSentAt > 0) {
              actions.openSession(task.sessionId)
              return true
            }
            // Bound but never dispatched: the Session exists, so no new one is
            // created; the prompt goes straight into it.
            if (task.sessionId !== '') return actions.dispatch(taskId)
            // Never bound: create the Session first, then dispatch into the id it
            // returned. Either step failing throws, so the card can say so.
            const sessionId = await actions.createSession(taskId)
            if (typeof sessionId !== 'string' || sessionId === '') throw new Error('session create failed')
            return actions.dispatch(taskId, sessionId)
          }
          throw new Error('no project')
        },
        // The panel is the only surface that sees Sessions, so it is the one that
        // raises this flag: a round began after the card's last report, which makes
        // that report older than the work. Nothing on the card is rewritten - the
        // reader is told the text is old, and the executor is asked to re-report.
        markStale: (projectId, taskId, at) => {
          if (typeof projectId !== 'string' || projectId === '') return
          const when = typeof at === 'number' && isFinite(at) && at > 0 ? at : Date.now()
          replaceProject(projectId, entry => ({
            ...entry,
            tasks: entry.tasks.map(task => (task.id === taskId ? { ...task, staleAt: when } : task)),
          }))
          sync.enqueue([{ type: 'task.patch', projectId, taskId, patch: { staleAt: when } }])
        },
        // "Ask for a fresh report": the card keeps its old text (it is evidence of
        // what was claimed), the Session is asked to submit again, and the card goes
        // back to 进行中 so the run that follows lands in review the usual way.
        resubmit: async (taskId) => {
          if (selectedProjectId === '' || services === undefined || services === null) throw new Error('no service')
          const project = projects.find(entry => entry.id === selectedProjectId)
          const task = project === undefined ? undefined : project.tasks.find(entry => entry.id === taskId)
          if (project === undefined || task === undefined) throw new Error('no task')
          if (task.sessionId === '') throw new Error(t('task.resubmitNoSession'))
          const sessions = services.sessions
          if (sessions === undefined || sessions === null) throw new Error('no session service')
          await promptSession(sessions, task.sessionId, buildResubmitPrompt(task, project))
          if (task.status !== 'running') actions.moveTask(taskId, task.status, 'running')
          return true
        },
        createSession: async (taskId) => {
          if (services === undefined || services === null || services.sessions === undefined) return ''
          // A card may pin its Workspace; only fall back to the first Workspace in
          // the Host's list when it does not, so a dispatch stops landing wherever
          // the last Session happened to go.
          let pinned = ''
          if (selectedProjectId !== '') {
            const owner = projects.find(entry => entry.id === selectedProjectId)
            const target = owner === undefined ? undefined : owner.tasks.find(task => task.id === taskId)
            if (target !== undefined && typeof target.workspaceId === 'string') pinned = target.workspaceId
          }
          const workspaceId = pinned !== '' ? pinned : preferredWorkspaceId(services.workspaces)
          const request = workspaceId === '' ? {} : { workspaceId }
          const sessionId = await services.sessions.create(request)
          if (typeof sessionId !== 'string' || sessionId === '') return ''
          if (selectedProjectId !== '') {
            const project = projects.find(entry => entry.id === selectedProjectId)
            if (project !== undefined) {
              commit(projects.map(entry => (entry.id !== selectedProjectId ? entry : {
                ...entry,
                tasks: entry.tasks.map(task => (task.id === taskId
                  ? { ...task, sessionId, updatedAt: Date.now() }
                  : task)),
              })))
              sync.enqueue([{ type: 'task.patch', projectId: selectedProjectId, taskId, patch: { sessionId } }])
            }
          }
          if (services.uiWorkspace !== undefined && services.uiWorkspace !== null) {
            services.uiWorkspace.openSession(sessionId)
          }
          return sessionId
        },
        // Split one paragraph into subtask drafts. The work happens in a Session
        // created for this one request, so the board never has to explain itself
        // twice and the user can open that Session later to see what was asked.
        splitIntoSubtasks: async (projectId, text) => {
          if (services === undefined || services === null || services.sessions === undefined) {
            throw new Error(t('plan.splitUnavailable'))
          }
          const project = projects.find(entry => entry.id === projectId)
          if (project === undefined) throw new Error('no project')
          const workspaceId = preferredWorkspaceId(services.workspaces)
          const request = workspaceId === '' ? {} : { workspaceId }
          const sessionId = await services.sessions.create(request)
          if (typeof sessionId !== 'string' || sessionId === '') throw new Error(t('plan.splitFailed'))
          const parts = [{ type: 'text', text: buildSplitPrompt(project, text) }]
          const send = async (reference) => {
            await reference.ready
            return reference.binding.session.prompt(parts, 'queue')
          }
          let outcome
          if (typeof services.sessions.using === 'function') {
            outcome = await services.sessions.using(sessionId, { source: 'greenlight' }, send)
          } else {
            const reference = services.sessions.retain(sessionId, { source: 'greenlight' })
            try {
              outcome = await send(reference)
            } finally {
              reference.release()
            }
          }
          if (outcome !== null && outcome !== undefined && outcome.ok === false) {
            const failure = outcome.error
            throw new Error(failure !== null && failure !== undefined && typeof failure.message === 'string'
              ? failure.message
              : t('plan.splitFailed'))
          }
          return sessionId
        },
        openSession: (sessionId) => {
          if (services === undefined || services === null || services.uiWorkspace === undefined) return
          if (sessionId === '') return
          services.uiWorkspace.openSession(sessionId)
        },
        addMemory: (text, taskId) => {
          if (selectedProjectId === '') return
          const entry = {
            id: createId('m'),
            text,
            taskId: taskId === undefined ? '' : taskId,
            createdAt: Date.now(),
          }
          replaceProject(selectedProjectId, project => ({ ...project, memory: project.memory.concat([entry]) }))
          sync.enqueue([{
            type: 'memory.add',
            projectId: selectedProjectId,
            id: entry.id,
            text: entry.text,
            taskId: entry.taskId,
          }])
        },
        deleteMemory: (entryId) => {
          if (selectedProjectId === '') return
          const project = projects.find(entry => entry.id === selectedProjectId)
          const target = project === undefined ? undefined : project.memory.find(entry => entry.id === entryId)
          if (target === undefined) return
          askConfirm({
            title: t('confirm.deleteMemory'),
            body: target.text.length > 120 ? target.text.slice(0, 120) + '…' : target.text,
            confirmLabel: t('confirm.delete'),
            tone: 'danger',
            onConfirm: () => {
              replaceProject(selectedProjectId, entry => ({
                ...entry,
                memory: entry.memory.filter(memoryEntry => memoryEntry.id !== entryId),
              }))
              sync.enqueue([{ type: 'memory.remove', projectId: selectedProjectId, memoryId: entryId }])
            },
          })
        },
        updateMemory: (entryId, text) => {
          if (selectedProjectId === '') return
          replaceProject(selectedProjectId, project => ({
            ...project,
            memory: project.memory.map(entry => (entry.id === entryId ? { ...entry, text } : entry)),
          }))
          sync.enqueue([{ type: 'memory.patch', projectId: selectedProjectId, memoryId: entryId, text }])
        },
      }

      actionsRef.current = actions

      // Opt-in auto dispatch: one ready card per tick, never two at once.
      React.useEffect(() => {
        if (!autoOn) return undefined
        const timer = setInterval(() => {
          const current = actionsRef.current
          if (current === null || autoBusyRef.current) return
          const project = projects.find(entry => entry.id === selectedId) || projects[0]
          const taskId = pickAutoDispatchTask(project)
          if (taskId === '') return
          autoBusyRef.current = true
          Promise.resolve(current.dispatch(taskId))
            .catch(() => undefined)
            .finally(() => { autoBusyRef.current = false })
        }, AUTO_DISPATCH_MS)
        return () => clearInterval(timer)
      }, [autoOn, projects, selectedId])

      // Watching Sessions is this page's job, and it must watch every card on the
      // board - not just the open project's. When a round ends that began after the
      // card's last report, the report is older than the work, and the card says so
      // instead of letting a human judge text that has moved on. The mark only ever
      // adds a timestamp: nothing on the card is rewritten.
      const roundRunningRef = React.useRef({})
      const roundStartRef = React.useRef({})
      React.useEffect(() => {
        const previous = roundRunningRef.current
        const current = {}
        for (const entry of projects) {
          for (const task of entry.tasks) {
            if (task.sessionId === '') continue
            const summary = sessionSummaryOf(sessionsSnapshot, task.sessionId)
            if (summary === null || summary === undefined) continue
            const running = summary.running === true
            current[task.id] = running
            if (running && previous[task.id] !== true) roundStartRef.current[task.id] = Date.now()
            const roundStartedAt = roundStartRef.current[task.id]
            if (isReportOutdated(previous[task.id], running, task, roundStartedAt)) {
              const actor = actionsRef.current
              if (actor !== null) actor.markStale(entry.id, task.id, roundStartedAt)
            }
          }
        }
        roundRunningRef.current = current
      }, [projects, sessionsSnapshot])

      return h('div', { className: 'dsh-board' },
        h('style', { key: 'styles' }, CSS),
        h('header', { className: 'dsh-board__head' },
          h('div', { className: 'dsh-board__headInner' },
            h('div', { className: 'dsh-board__titleRow' },
              h('span', { className: 'dsh-board__mark', 'aria-hidden': true }, h(BoardGlyph, { size: 20 })),
              h('h1', { className: 'dsh-board__title' }, t('page.title')),
              h('button', {
                type: 'button',
                className: 'dsh-board__railToggle',
                'aria-expanded': railCollapsed ? 'false' : 'true',
                'aria-label': railCollapsed ? t('rail.expand') : t('rail.collapse'),
                title: railCollapsed ? t('rail.expand') : t('rail.collapse'),
                onClick: toggleRail,
              }, h(RailGlyph, { size: 18, open: !railCollapsed })),
              h('span', {
                className: 'dsh-board__pill dsh-board__pill--sync',
                'data-tone': syncToneOf(sync.status),
                title: t('sync.' + sync.status),
                role: 'status',
              }, t('sync.' + sync.status)),
              h('button', {
                type: 'button',
                className: 'dsh-board__ghost',
                title: t('auto.hint'),
                'data-active': autoOn ? 'true' : undefined,
                onClick: () => { actions.toggleAuto() },
              }, t('auto.toggle')),
              h('button', {
                type: 'button',
                className: 'dsh-board__ghost',
                onClick: () => { actions.exportBoard() },
              }, t('export.action')),
              h('button', {
                type: 'button',
                // Import replaces the whole board - the confirmation says so, and
                // the entry button carries the same red as the dialog's accept.
                className: 'dsh-board__ghost dsh-board__ghost--danger',
                onClick: () => {
                  const input = importRef.current
                  if (input !== null && typeof input.click === 'function') input.click()
                },
              }, t('import.action')),
              h('input', {
                ref: importRef,
                type: 'file',
                accept: 'application/json,.json',
                style: { display: 'none' },
                onChange: (event) => {
                  const file = event.target.files === undefined ? undefined : event.target.files[0]
                  if (file === undefined) return
                  try {
                    if (typeof file.text === 'function') {
                      void file.text().then((text) => {
                        try {
                          actions.importBoard(text)
                        } catch (error) {
                          /* reported through the board's own surface */
                        }
                      })
                    } else if (typeof FileReader === 'function') {
                      const reader = new FileReader()
                      reader.onload = () => {
                        try {
                          actions.importBoard(String(reader.result))
                        } catch (error) {
                          /* reported through the board's own surface */
                        }
                      }
                      reader.readAsText(file)
                    }
                  } catch (error) {
                    /* ignore an unreadable picker result */
                  }
                  event.target.value = ''
                },
              }),
              h('button', {
                type: 'button',
                className: 'dsh-board__back',
                onClick: closeBoard,
              }, t('page.back'))),
            h('p', { className: 'dsh-board__subtitle' }, t('page.subtitle')))),
        sync.recovered
          ? h('p', { className: 'dsh-board__banner', role: 'alert' }, t('sync.recovered'))
          : null,
        sync.stuck > 0
          ? h('div', { className: 'dsh-board__banner dsh-board__banner--conflict', role: 'alert' },
            h('span', null, fill(t('sync.conflictHint'), String(sync.stuck))),
            h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--go',
              onClick: () => { sync.retryStuck() },
            }, t('sync.retry')),
            h('button', {
              type: 'button',
              className: 'dsh-board__ghost dsh-board__ghost--danger',
              onClick: () => {
                askConfirm({
                  title: t('confirm.discard'),
                  body: t('confirm.discardBody'),
                  confirmLabel: t('confirm.discardAction'),
                  tone: 'danger',
                  onConfirm: () => { void sync.discardStuck() },
                })
              },
            }, t('sync.discard')))
          : null,
        h('div', { className: 'dsh-board__body' },
          railCollapsed ? null : h('aside', { className: 'dsh-board__rail' },
            h('div', { className: 'dsh-board__railHead' },
              h('span', { className: 'dsh-board__railTitle' }, t('rail.title')),
              h('span', { className: 'dsh-board__railCount' }, String(projects.length))),
            h('div', { className: 'dsh-board__railList' },
                projects.map((project, index) => h(ProjectRow, {
                  key: project.id,
                  project,
                  t,
                  index,
                  count: projects.length,
                  active: selected !== null && project.id === selected.id,
                  onSelect: (id) => { setSelectedId(id) },
                  onMove: (id, toIndex) => { actions.moveProject(id, toIndex) },
                }))),
            h('form', { className: 'dsh-board__railForm', onSubmit: addProject },
              h('input', {
                ref: projectInputRef,
                className: 'dsh-board__railInput',
                type: 'text',
                value: projectDraft,
                placeholder: t('rail.new'),
                'aria-label': t('rail.new'),
                onChange: (event) => {
                  setProjectDraft(event.target.value)
                  if (missingProjectName) setMissingProjectName(false)
                },
              }),
              h('button', { type: 'submit', className: 'dsh-board__railGrow', title: t('rail.create'), 'aria-label': t('rail.create') }, '+')),
            missingProjectName
              ? h('p', { className: 'dsh-board__sectionHint', role: 'alert' }, t('rail.missingName'))
              : null),
          selected === null
            ? h('div', { className: 'dsh-board__center' },
              h('p', { className: 'dsh-board__empty' }, t('detail.empty')))
            : h(ProjectDetail, {
              key: selected.id,
              project: selected,
              t,
              actions: { ...actions, archived: sync.archived || [] },
              sessionsSnapshot,
              sessionsAvailable,
              archivedSessionIds,
              workspaceOptions,
              materialsTyping,
            })),
        undo === null
          ? null
          : h('div', { className: 'dsh-board__toast', role: 'status' },
            h('span', { className: 'dsh-board__toastText' }, fill(t('undo.deleted'), undo.task.title)),
            h('span', { className: 'dsh-board__toastHint' }, t('undo.hint')),
            h('button', {
              type: 'button',
              className: 'dsh-board__primary',
              onClick: () => { actions.undoDelete() },
            }, t('undo.action')),
            h('button', {
              type: 'button',
              className: 'dsh-board__delete',
              'aria-label': t('undo.hint'),
              onClick: dismissUndo,
            }, '\u00d7')),
        confirming === null
          ? null
          : h(ConfirmDialog, {
            spec: confirming,
            t,
            onCancel: () => { answerConfirm(false) },
            onConfirm: () => { answerConfirm(true) },
          }))
    }

    /**
     * A destructive action, held until the user says yes.
     *
     * The board owns cards that are expensive to reconstruct, so every removal
     * passes through this dialog instead of firing on the first click. The
     * backdrop and Escape both cancel; only the explicit button confirms.
     * @param props - `{ spec, t, onCancel, onConfirm }`.
     * @returns the dialog element.
     */
    function ConfirmDialog({ spec, t, onCancel, onConfirm }) {
      React.useEffect(() => {
        const onKey = (event) => {
          if (event !== null && event !== undefined && (event.key === 'Escape' || event.key === 'Esc')) onCancel()
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('keydown', onKey)
          return () => { window.removeEventListener('keydown', onKey) }
        }
        return undefined
      }, [onCancel])
      const options = spec.options === undefined ? [] : spec.options
      return h('div', {
        className: 'dsh-board__backdrop',
        role: 'presentation',
        onClick: onCancel,
      },
      h('div', {
        className: 'dsh-board__dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': spec.title,
        onClick: (event) => { if (event !== null && typeof event.stopPropagation === 'function') event.stopPropagation() },
      },
      h('p', { className: 'dsh-board__dialogTitle' }, spec.title),
      spec.body === '' ? null : h('p', { className: 'dsh-board__dialogBody' }, spec.body),
      options.length === 0
        ? null
        : h('ul', { className: 'dsh-board__dialogList' },
          options.map((option, index) => h('li', { key: index }, option))),
      h('div', { className: 'dsh-board__dialogActions' },
        h('button', {
          type: 'button',
          className: 'dsh-board__ghost',
          onClick: onCancel,
        }, t('confirm.cancel')),
        h('button', {
          type: 'button',
          className: spec.tone === 'danger' ? 'dsh-board__danger' : 'dsh-board__primary',
          onClick: onConfirm,
        }, spec.confirmLabel))))
    }

    /* ------------------------------------------------------------------ host */

    /**
     * Services this Client entry needs before it activates.
     *
     * Session services are looked up instead of injected: a static `inject`
     * entry for a service the host no longer provides leaves the whole entry
     * stuck pending, which would take the board down on a host upgrade. The
     * board renders without them and only the Session controls degrade.
     */
    const inject = ['slots', 'locale', 'layout']

    /**
     * Register the sidebar entry, the page it opens, and the dictionary, all as
     * effects of this plugin: unloading removes the row and the page, and leaves
     * the Conversation selected when this plugin's page was the current one.
     * @param ctx - the Client root context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'greenlight: dictionaries')
      const t = ctx.locale.bind(NS)
      const optionalService = (name) => {
        try {
          return typeof ctx.get === 'function' ? ctx.get(name) : undefined
        } catch (error) {
          return undefined
        }
      }
      const services = {
        sessions: optionalService('sessions'),
        workspaces: optionalService('workspaces'),
        uiWorkspace: optionalService('uiWorkspace'),
      }

      // Leave this plugin's page on unload, but never reset a page the user chose
      // instead. Layout disposal or a missing main registry must not fail unload.
      ctx.effect(() => () => {
        try {
          if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null)
        } catch (error) {
          /* the layout service is already gone */
        }
      }, 'greenlight: leave panel')

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 20,
        label: () => t('panel.label'),
        locale: NS,
      }, SidebarPanelIcon))

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({
          closeBoard: () => {
            try {
              ctx.layout.selectPanel(null)
            } catch (error) {
              /* the layout service is already gone */
            }
          },
          services,
        }),
      }, GreenlightPage))
    }

    return { inject, apply }
  },
})
