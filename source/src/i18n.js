import { readCachedPreferences } from "./preferences.js";

const SUPPORTED_LANGS = new Set(["zh", "en", "ja"]);

export function normalizeLang(lang) {
  return SUPPORTED_LANGS.has(lang) ? lang : "zh";
}

let currentLang = normalizeLang(readCachedPreferences().lang);

export const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
export const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];

const DICT = {
  zh: {
    "sidebar.aria": "导航与存档",
    "sidebar.openSettings": "打开设置",
    "sidebar.viewsAria": "视图快捷导航",
    "sidebar.viewsHeading": "视图",
    "nav.entry": "状态录入",
    "nav.week": "周走势",
    "nav.month": "月走势",
    "nav.year": "年走势",
    "sidebar.overviewAria": "存档概览",
    "sidebar.overviewHeading": "概览",
    "stat.today": "今日记录",
    "stat.composite": "今日指数",
    "stat.total": "累计记录",
    "stat.days": "记录天数",
    "stat.since": "始于",
    "stat.latest": "最近记录",
    "stat.latestToday": "今天",
    "sidebar.dataAria": "同步与设置",
    "sidebar.dataHeading": "数据",
    "sync.unconfigured": "未配置",
    "sync.invalidConfig": "本机同步配置已损坏。请断开同步，或重新填写连接信息并保存。",
    "sync.configured": "已配置",
    "sync.syncNow": "立即同步",
    "sidebar.settingsTitle": "打开设置",
    "sidebar.settings": "设置",

    "entry.sectionAria": "今日状态",
    "entry.title": "状态录入",
    "entry.dayAria": "记录日期",
    "entry.dayToday": "今天",
    "entry.dayYesterday": "昨天",
    "entry.dayTwoAgo": "前天",
    "entry.dayMore": "更早日期",
    "entry.submit": "提交",
    "entry.deleted": "已删除记录",
    "entry.alreadyDeleted": "这条记录已删除",
    "snapshot.title": "今日状态快照",
    "snapshot.meta": "近 14 日波动与 7 日基线",
    "snapshot.empty": "提交首条记录后，此处将显示状态指数与近 14 日状态快照",
    "snapshot.heroLabel": "状态指数",
    "snapshot.today": "今日",
    "snapshot.headMetric": "指标",
    "snapshot.head14d": "近 14 日",
    "snapshot.headToday": "今日",
    "snapshot.headDelta": "较 7 日",
    "snapshot.no7d": "暂无 7 日基线",
    "snapshot.noTodayPending": "今日尚未记录 · 较近 7 日基线待更新",
    "snapshot.noToday": "今日尚未记录",
    "snapshot.no7dRecords": "近 7 日无记录",
    "snapshot.heroSparkAria": "状态指数",

    "log.todayTitle": "今日明细",
    "log.empty": "今日尚无记录",
    "log.time": "时间",
    "log.entryDate": "所属日期",
    "log.entryDateShort": "日期",
    "log.move": "改日期",
    "log.moveShort": "改期",
    "log.changeDate": "调整所属日期",
    "log.dateChanged": "所属日期已调整",
    "log.invalidDate": "请选择今天或更早的有效日期。",
    "log.dateStale": "记录已变更或删除，请关闭后查看最新明细。",
    "log.submitTime": "提交时间",
    "log.submitTimeShort": "提交",
    "log.delete": "删除",
    "log.deleteShort": "删",

    "trend.title": "走势分析",
    "trend.tabsAria": "走势周期",
    "trend.tabWeek": "周",
    "trend.tabMonth": "月",
    "trend.tabYear": "年",
    "trend.pickPeriod": "选择历史周期",
    "trend.historyAria": "历史周期",
    "trend.prev": "上一期",
    "trend.prevTitle": "上一期（←）",
    "trend.next": "下一期",
    "trend.nextTitle": "下一期（→）",
    "trend.currentTitle": "返回当前周期（T）",
    "trend.compositeTitle": "状态指数",
    "trend.compositeAria": "状态指数走势，评分 1 至 5",
    "trend.freqTitle": "记录频次",
    "trend.freqAria": "记录频次，单位为条",
    "trend.distTitle": "评分分布",
    "trend.distMode": "评分分布显示形式",
    "trend.distModeRing": "单项圆环",
    "trend.distMetric": "选择评分指标",
    "trend.distAll": "六项指标概览",
    "trend.distWeeks": "近四周分布",
    "trend.distPrevPage": "上一页",
    "trend.distNextPage": "下一页",
    "trend.overviewTitle": "记录频次与评分分布",
    "trend.compareTitle": "指标对照走势",
    "trend.selectMetric": "请至少选择一项指标",
    "trend.heatmap": "日历热力图",
    "trend.dailyMean": "日均",
    "data.unsupportedVersion": "不支持此存档版本",
    "trend.compareAria": "所选指标的均值走势，评分 1 至 5",
    "trend.detailTitle": "详细走势",
    "trend.overallTitle": "总体",
    "trend.overallScoring": "评分方式",
    "trend.overallGuide": "总体评分说明",
    "trend.overallGuideIntro": "每条 1–5 分（负面越少分越高），归一化 x'=(x−1)/4。周期均值按有效有记录日等权，空白日不补值并跳过。",
    "trend.guideEqual": "今天整体过得怎样？0.4×身心 + 0.3×产出 + 0.3×劳逸。",
    "trend.guideWellbeing": "身体和心情撑得住吗？0.5×身心均值 + 0.5×身心最低项（精神/身体/负面）。例：5/5/1 → 2.33。",
    "trend.guideOutput": "今天做成了多少事？1 + 4×[1−(1−工作')(1−学习')]。例：工作5+学习1 → 5.00，3+3 → 4.00。",
    "trend.guideRhythm": "休息和任务量匹配吗？理想自由 F*=max(0.5, 1−产出')，缺自由扣 4×差值，多出扣 2×差值。例：满产+自由3 → 5.00，零产+自由1 → 1.00。",
    "trend.guideBaseline": "比平常好还是差？3 + 2×(当日综合−此前最多 28 个有记录日中位数)，限 1–5；跳空计日，不足 7 天留空。",
    "trend.guideStability": "最近起伏大不大？5 − 2×σ，取近 14 自然日内最近最多 7 个有记录日的综合分标准差，限 1–5；不足 3 天留空。",
    "trend.overallEqual": "综合",
    "trend.overallWellbeing": "身心",
    "trend.overallOutput": "产出",
    "trend.overallRhythm": "劳逸",
    "trend.overallBaseline": "基线",
    "trend.overallStability": "稳定",
    "trend.insufficientData": "数据不足",
    "trend.overallNeedBaseline": "历史数据不足（需此前至少 7 个有记录日）",
    "trend.overallNeedStability": "近期数据不足（需近 14 日内至少 3 个有记录日）",
    "trend.overallChartType": "图表形式",
    "trend.overallLine": "折线图",
    "trend.overallBar": "柱状图",
    "trend.overallStripe": "条纹图",
    "trend.overallHeatmap": "日历热力图",
    "trend.overallAria": "总体，评分 1 至 5",
    "trend.copy": "复制状态摘要",
    "trend.copied": "已复制",
    "trend.copyFailed": "复制失败",
    "trend.periodRecords": "本期记录明细",
    "trend.emptyPeriod": "本期暂无记录",
    "trend.emptyShort": "暂无记录",
    "trend.mean": "均值",
    "trend.upcoming": "尚未到期",
    "trend.noRecord": "无记录",

    "delta.emptyTitle": "上期没有记录",
    "delta.flat": "持平",
    "delta.posUp": "改善",
    "delta.posDown": "回落",
    "delta.neuUp": "增多",
    "delta.neuDown": "减少",

    "settings.title": "设置",
    "settings.closeAria": "关闭设置",
    "settings.close": "关闭",
    "settings.appearance": "外观",
    "settings.themeAria": "主题",
    "theme.dark": "月光暗色",
    "theme.light": "暖纸浅色",
    "theme.business": "蓝白商务",
    "theme.pinkblue": "粉蓝配色",
    "theme.system": "跟随系统",
    "settings.language": "语言",
    "settings.sound": "音效",
    "custom.title": "自定义状态",
    "custom.add": "添加自定义状态",
    "custom.manage": "添加 / 管理自定义状态",
    "custom.manageShort": "添加 / 管理",
    "custom.edit": "编辑",
    "custom.save": "保存修改",
    "custom.delete": "彻底删除",
    "custom.deleteNote": "此问题及历次答案将从存档和同步设备中删除，原有六项记录会保留。",
    "custom.unavailable": "该问题已删除。",
    "custom.question": "问题",
    "custom.previous": "上一项",
    "custom.next": "下一项",
    "custom.template": "记录类型与预设",
    "custom.binary": "是或否",
    "custom.ordinal3": "程度 · 三档",
    "custom.ordinal5": "程度 · 五档",
    "custom.amount": "数量 · 五档",
    "custom.category": "平级类别",
    "custom.option": "选项",
    "custom.color": "颜色",
    "custom.contrast": "套用对比色",
    "custom.shades": "套用明暗色阶",
    "custom.more": "添加选项",
    "custom.less": "移除末项",
    "custom.create": "创建",
    "custom.archive": "归档",
    "custom.archived": "已归档",
    "custom.empty": "还没有自定义状态。可以添加一个问题，随每次记录选填。",
    "custom.archiveNote": "归档后暂停录入，保留历史答案和走势。之后可以恢复录入。",
    "custom.restore": "恢复录入",
    "custom.restoreNote": "此问题将重新出现在录入页，沿用原来的选项和历史答案。",
    "custom.stale": "问题已更新，请关闭后重新打开。",
    "custom.yes": "有",
    "custom.no": "没有",
    "custom.optionError": "请填写问题和互不重复的选项。",
    "custom.failed": "保存失败，请重试。",
    "custom.invalid": "自定义状态格式无效",
    "custom.invalidAnswers": "自定义状态答案无效",
    "custom.conflict": "自定义状态编号冲突",
    "custom.imported": "已合并自定义状态",
    "custom.dailyMean": "每日平均档位",
    "custom.dailyLast": "每日最后一次填写",
    "custom.emptyPeriod": "本期未填写此项",
    "custom.compare": "添加自定义对照",
    "custom.compareNote": "对照图将档位等距换算到 1–5，选项占比 0%–100% 对应 1–5。未填写的日期留空。",
    "custom.points": "个百分点",
    "custom.matrix": "各类别出现次数 · 颜色越深，次数越多",
    "custom.frequency": "填写频次",
    "custom.distribution": "选项分布",
    "custom.overview": "全部自定义项分布",
    "custom.answers": "填写次数",
    "custom.days": "已填天数",
    "custom.noAnswer": "未填",
    "custom.colors": "绿|红|蓝|金|紫|浅阶 1|浅阶 2|中阶 3|深阶 4|深阶 5",
    "custom.ordinal": "程度",
    "custom.categoryHint": "自定义 2–5 个选项",
    "custom.cross": "对照六项指标",
    "custom.crossNote": "圆点是选择该项的记录在各指标上的均值，竖线是本期全部记录的均值。Δ 为各选项之间的最大差，差距最大的一行加粗。空心点表示不足 3 条，仅供参考。",
    "custom.crossEmpty": "本期至少两个选项有记录后，才能对照六项指标。",
    "custom.crossBase": "本期全部",
    "custom.crossGap": "选项间最大差",
    "custom.thisPeriod": "本期",
    "custom.crossCustom": "交叉对照自定义项",
    "custom.crossCustomTarget": "选择对照的自定义项",
    "custom.crossCustomNote": "每行显示选择左侧选项的记录中，对照项的分布比例与条数。",
    "custom.crossCustomEmpty": "本期至少两个选项与该对照项同时有记录后，才能交叉对照。",
    "settings.trendModules": "自定义组件",
    "settings.reorderModules": "调整顺序",
    "settings.resetModules": "恢复默认顺序",
    "settings.moveModuleUp": "上移",
    "settings.moveModuleDown": "下移",
    "settings.swipe": "页面滑动",
    "settings.swipeLabel": "左右滑动切换视图",
    "settings.window": "窗口",
    "settings.resetWindow": "恢复默认窗口大小",
    "settings.windowReset": "已恢复默认窗口大小",
    "settings.windowResetFailed": "无法恢复默认窗口大小",
    "settings.preferencesReadFailed": "无法读取本机偏好",
    "settings.preferencesSaveFailed": "无法保存本机偏好",

    "sync.heading": "云端同步",
    "sync.server": "服务器地址",
    "sync.folder": "目录",
    "sync.account": "账号",
    "sync.password": "应用密码",
    "sync.passphrase": "加密口令",
    "sync.savedPlaceholder": "已保存",
    "sync.show": "显示",
    "sync.hide": "隐藏",
    "sync.showPassword": "显示应用密码",
    "sync.hidePassword": "隐藏应用密码",
    "sync.showPassphrase": "显示加密口令",
    "sync.hidePassphrase": "隐藏加密口令",
    "sync.auto": "自动同步",
    "sync.saveTest": "保存并测试",
    "sync.devices": "云端设备",
    "sync.rotateKey": "更换口令",
    "sync.disconnect": "断开同步",
    "sync.ownDevice": "本机 · ",
    "sync.undecryptable": "无法解密",
    "sync.remove": "移除",
    "sync.syncing": "同步中…",
    "sync.synced": "已同步",
    "sync.paused": "同步已暂停",
    "sync.otherWindow": "其他窗口正在同步",
    "sync.changedRetry": "云端记录已变化，请重新确认",
    "sync.spaceChangedRetry": "云端空间已变化，请重新保存并测试",
    "sync.localBroken": "本地存档读取失败，无法同步",
    "sync.confirmDeleteTitle": "确认同步删除",
    "sync.removeDeviceTitle": "移除设备",
    "sync.removeUndecryptable": "确认放弃这个无法解密的云端文件？",
    "sync.removeSnapshot": "移除此设备的云端快照？",
    "sync.recoverKeyTitle": "恢复旧口令",
    "sync.recoverKeyMsg": "检测到未结束的口令更换。确认其他设备已停止更换，并恢复旧口令？",
    "sync.recoverSpaceTitle": "恢复同步空间",
    "sync.recoverSpaceMsg": "云端设备目录已丢失或为空。使用本机数据重新建立快照？",
    "sync.createSpaceTitle": "创建同步空间",
    "sync.createSpaceMsg": "在所填目录中创建新的加密空间？",
    "sync.disconnectTitle": "断开同步",
    "sync.disconnectMsg": "清除此设备保存的同步配置？本地记录会保留。",
    "sync.rotateTitle": "更换加密口令",
    "sync.rotateMsg": "请先同步其他设备。更换后，各设备需要输入新口令。",
    "sync.newPassphraseAria": "新加密口令",

    "data.heading": "数据与备份",
    "data.deleteAll": "删除全部数据",
    "data.deleteLocal": "将永久删除本机的全部记录、自定义状态和自动备份。当前未连接同步，云端数据和已导出的文件会保留。",
    "data.deleteCloud": "将永久删除本机的全部记录、自定义状态和自动备份，清除下方同步目录内所有设备的快照并断开同步。其他设备的本地副本和已导出的文件会保留。重新连接前请先检查其他设备，避免旧数据回传。",
    "data.deleteContinue": "继续",
    "data.deletePrompt": "此操作无法撤销。请输入小写 delete 确认删除。",
    "data.deleting": "正在删除，请勿关闭应用…",
    "data.deleteBusy": "正在同步，请稍后再试",
    "data.deleteChanged": "存档已变化，请重新确认删除",
    "data.deleteFailed": "删除未完成，请检查后重试。",
    "data.deletedLocal": "已删除本机数据和自动备份",
    "data.deletedCloud": "已删除本机数据、自动备份和云端快照，已断开同步",
    "data.openDir": "打开存档位置",
    "data.openDirTitle": "在资源管理器中打开存档文件夹",
    "data.export": "导出明文 JSON",
    "data.exportTitle": "导出全部记录为 JSON 文件",
    "data.import": "导入数据",
    "data.importTitle": "从 JSON 文件导入并合并记录",
    "update.heading": "应用更新",
    "update.check": "检查更新",
    "update.auto": "启动时检查 GitHub 更新（每天一次）",
    "update.notes": "查看 GitHub 发布说明",
    "update.checking": "正在检查更新…",
    "update.latest": "已是最新版本。",
    "update.available": "发现新版本，建议先保存并同步记录。",
    "update.download": "下载更新",
    "update.downloading": "正在下载并校验签名…",
    "update.verified": "签名已验证。安装会关闭并重新启动应用。",
    "update.verifiedAndroid": "安装包与签名已验证，将直接覆盖更新并保留现有数据。",
    "update.install": "安装并重启",
    "update.installAndroid": "安装更新",
    "update.needPermission": "请先在系统设置中允许 Saltlog 安装未知应用，授权后返回再次点击「安装更新」。",
    "update.installingAndroid": "已调起系统更新，请在弹出窗口确认覆盖安装；完成后会自动清理安装包。",
    "update.cancelled": "已取消安装，可再次点击「安装更新」。",
    "update.storage": "设备存储空间不足，请清理空间后再试。",
    "update.packageMismatch": "当前安装包标识或签名与正式版不一致，无法直接覆盖更新，请前往 GitHub 查看。",
    "update.busy": "请等保存和同步完成后再试。",
    "update.failed": "更新失败，请重新检查或前往 GitHub 查看。",
    "update.openFailed": "无法打开浏览器。",
    "data.securityHeading": "存储与安全",
    "privacy.enable": "设置启动密码",
    "privacy.disable": "关闭启动密码",
    "privacy.enableHint": "每次冷启动时验证。请牢记密码，忘记后无法在应用内找回。",
    "privacy.disableHint": "请输入当前启动密码。",
    "privacy.unlock": "解锁 Saltlog",
    "privacy.unlockHint": "输入启动密码后读取本机存档。",
    "privacy.export": "导出加密备份",
    "privacy.exportHint": "设置独立的备份密码，至少 8 个字符。换设备时需要此密码，忘记后无法恢复。",
    "privacy.exported": "加密备份已导出",
    "privacy.import": "打开加密备份",
    "privacy.importHint": "输入导出时设置的备份密码。",
    "privacy.password": "密码",
    "privacy.repeat": "再次输入密码",
    "privacy.mismatch": "两次输入的密码不一致",
    "privacy.short": "密码至少需要 8 个字符",
    "privacy.limit": "导入文件超过 32 MiB",
    "privacy.nativeOnly": "请使用 Windows 或 Android 应用导入加密备份",
    "data.nativeNote": "本机存档和备份加密保存，保留上一版及最近 3 份每日备份。换设备或卸载前请导出备份。普通 JSON 未加密。",
    "data.browserNote": "浏览器本地存储",
    "data.readErrNote": "存档读取失败。请检查原存档后重新打开。",
    "data.readErrFeedback": "存档读取失败，请打开设置检查",
    "data.openedDir": "已打开存档文件夹",
    "data.exportPicker": "导出状态记录",
    "data.importPicker": "导入状态记录",
    "data.exported": "已导出 JSON",
    "data.importUnreadable": "导入失败：无法读取文件",
    "data.importBadFormat": "导入失败：格式不正确",
    "data.importBusy": "正在保存，请稍后重新导入",
    "store.invalidList": "记录列表格式不正确",
    "store.invalidContent": "记录内容或编号异常",
    "store.invalidTombstones": "删除标记格式不正确",
    "store.txAborted": "浏览器存档事务已中止",
    "store.needIndexedDb": "浏览器存档需要 IndexedDB，请启用浏览器站点存储",
    "store.duplicateId": "记录编号重复，请重试",

    "kb.heading": "快捷键",
    "kb.views": "切换录入与走势",
    "kb.prevNext": "上期与下期",
    "kb.current": "返回本期",
    "kb.submit": "提交记录",

    "dialog.cancel": "取消",
    "dialog.confirm": "确认",
    "dialog.deleteTitle": "删除记录",
    "dialog.delete": "删除"
  },
  en: {
    "sidebar.aria": "Navigation & Archive",
    "sidebar.openSettings": "Open Settings",
    "sidebar.viewsAria": "View Navigation",
    "sidebar.viewsHeading": "Views",
    "nav.entry": "Entry",
    "nav.week": "Weekly",
    "nav.month": "Monthly",
    "nav.year": "Yearly",
    "sidebar.overviewAria": "Archive Overview",
    "sidebar.overviewHeading": "Overview",
    "stat.today": "Today",
    "stat.composite": "Today Index",
    "stat.total": "Total",
    "stat.days": "Days Logged",
    "stat.since": "Since",
    "stat.latest": "Latest entry",
    "stat.latestToday": "Today",
    "sidebar.dataAria": "Sync & Settings",
    "sidebar.dataHeading": "Data",
    "sync.unconfigured": "Not set",
    "sync.invalidConfig": "The local sync configuration is damaged. Disconnect or re-enter and save the connection details.",
    "sync.configured": "Configured",
    "sync.syncNow": "Sync Now",
    "sidebar.settingsTitle": "Open Settings",
    "sidebar.settings": "Settings",

    "entry.sectionAria": "Today's State",
    "entry.title": "State Entry",
    "entry.dayAria": "Entry date",
    "entry.dayToday": "Today",
    "entry.dayYesterday": "Yesterday",
    "entry.dayTwoAgo": "2d ago",
    "entry.dayMore": "Earlier dates",
    "entry.submit": "Submit",
    "entry.deleted": "Entry deleted",
    "entry.alreadyDeleted": "Entry already deleted",
    "snapshot.title": "Today's Snapshot",
    "snapshot.meta": "14-day volatility & 7-day baseline",
    "snapshot.empty": "Submit your first entry to view the state index and 14-day snapshot",
    "snapshot.heroLabel": "State Index",
    "snapshot.today": "Today",
    "snapshot.headMetric": "Metric",
    "snapshot.head14d": "Last 14d",
    "snapshot.headToday": "Today",
    "snapshot.headDelta": "vs 7d",
    "snapshot.no7d": "No 7d baseline",
    "snapshot.noTodayPending": "No entry today · 7d comparison pending",
    "snapshot.noToday": "No entry today",
    "snapshot.no7dRecords": "No entries in last 7 days",
    "snapshot.heroSparkAria": "State Index",

    "log.todayTitle": "Today's Log",
    "log.empty": "No entries today",
    "log.time": "Time",
    "log.entryDate": "Entry Date",
    "log.entryDateShort": "Date",
    "log.move": "Date",
    "log.moveShort": "Date",
    "log.changeDate": "Change entry date",
    "log.dateChanged": "Entry date updated",
    "log.invalidDate": "Choose a valid date up to and including today.",
    "log.dateStale": "This entry has changed or been deleted. Close to see the latest entries.",
    "log.submitTime": "Submitted",
    "log.submitTimeShort": "Time",
    "log.delete": "Delete",
    "log.deleteShort": "Del",

    "trend.title": "Trend Analysis",
    "trend.tabsAria": "Trend Period",
    "trend.tabWeek": "Week",
    "trend.tabMonth": "Month",
    "trend.tabYear": "Year",
    "trend.pickPeriod": "Select period",
    "trend.historyAria": "Period history",
    "trend.prev": "Previous period",
    "trend.prevTitle": "Previous period (←)",
    "trend.next": "Next period",
    "trend.nextTitle": "Next period (→)",
    "trend.currentTitle": "Return to current period (T)",
    "trend.compositeTitle": "State Index",
    "trend.compositeAria": "State index trend, scale 1 to 5",
    "trend.freqTitle": "Entry Frequency",
    "trend.freqAria": "Entry frequency count",
    "trend.distTitle": "Rating Distribution",
    "trend.distMode": "Distribution view",
    "trend.distModeRing": "Single-metric ring",
    "trend.distMetric": "Choose rating metric",
    "trend.distAll": "All six metrics",
    "trend.distWeeks": "Four-week distribution",
    "trend.distPrevPage": "Previous page",
    "trend.distNextPage": "Next page",
    "trend.overviewTitle": "Entry Frequency & Rating Distribution",
    "trend.compareTitle": "Metric Comparison",
    "trend.selectMetric": "Select at least one metric",
    "trend.heatmap": "Calendar heatmap",
    "trend.dailyMean": "Daily mean",
    "data.unsupportedVersion": "Unsupported archive version",
    "trend.compareAria": "Mean trend comparison, scale 1 to 5",
    "trend.detailTitle": "Detailed Trends",
    "trend.overallTitle": "Overall",
    "trend.overallScoring": "Scoring method",
    "trend.overallGuide": "How overall scores work",
    "trend.overallGuideIntro": "Scores range 1–5 (fewer negative thoughts score higher), normalized via x'=(x−1)/4. Period means weight valid recorded days equally and skip empty days.",
    "trend.guideEqual": "How was the day overall? 0.4×Vital + 0.3×Output + 0.3×Pace.",
    "trend.guideWellbeing": "Are body and mind holding up? 0.5×mean + 0.5×min of mental, physical & negative. Ex: 5/5/1 → 2.33.",
    "trend.guideOutput": "How much got done? 1 + 4×[1−(1−work')(1−study')]. Ex: 5+1 → 5.00, 3+3 → 4.00.",
    "trend.guideRhythm": "Does rest match workload? Ideal free F*=max(0.5, 1−output'); shortage costs 4×gap, excess costs 2×gap. Ex: max output + mid free → 5.00.",
    "trend.guideBaseline": "Better or worse than usual? 3 + 2×(day All − median of up to 28 prior recorded days), clamped 1–5; skips empty days, needs ≥7 days.",
    "trend.guideStability": "How steady is recent state? 5 − 2×σ of up to 7 recent recorded days within 14 calendar days, clamped 1–5; needs ≥3 days.",
    "trend.overallEqual": "All",
    "trend.overallWellbeing": "Vital",
    "trend.overallOutput": "Output",
    "trend.overallRhythm": "Pace",
    "trend.overallBaseline": "Base",
    "trend.overallStability": "Steady",
    "trend.insufficientData": "Not enough data",
    "trend.overallNeedBaseline": "Not enough history (needs at least 7 prior recorded days)",
    "trend.overallNeedStability": "Not enough recent data (needs at least 3 recorded days within 14 days)",
    "trend.overallChartType": "Chart type",
    "trend.overallLine": "Line chart",
    "trend.overallBar": "Bar chart",
    "trend.overallStripe": "Yearly stripes",
    "trend.overallHeatmap": "Calendar heatmap",
    "trend.overallAria": "Overall, scores from 1 to 5",
    "trend.copy": "Copy status summary",
    "trend.copied": "Copied",
    "trend.copyFailed": "Copy failed",
    "trend.periodRecords": "Period Entries",
    "trend.emptyPeriod": "No entries in this period",
    "trend.emptyShort": "No entries",
    "trend.mean": "Mean",
    "trend.upcoming": "Upcoming",
    "trend.noRecord": "No entries",

    "delta.emptyTitle": "No entries in previous period",
    "delta.flat": "Flat",
    "delta.posUp": "Improved",
    "delta.posDown": "Declined",
    "delta.neuUp": "More",
    "delta.neuDown": "Less",

    "settings.title": "Settings",
    "settings.closeAria": "Close Settings",
    "settings.close": "Close",
    "settings.appearance": "Appearance",
    "settings.themeAria": "Theme",
    "theme.dark": "Moonlight Dark",
    "theme.light": "Warm Light",
    "theme.business": "Business Blue",
    "theme.pinkblue": "Pastel Pink-Blue",
    "theme.system": "System",
    "settings.language": "Language",
    "settings.sound": "Sound effects",
    "custom.title": "Custom states",
    "custom.add": "Add custom state",
    "custom.manage": "Add / manage custom states",
    "custom.manageShort": "Add / manage",
    "custom.edit": "Edit",
    "custom.save": "Save changes",
    "custom.delete": "Delete permanently",
    "custom.deleteNote": "This deletes the question and its past answers from your archive and synced devices. The six built-in ratings stay in your entries.",
    "custom.unavailable": "This question has been deleted.",
    "custom.question": "Question",
    "custom.previous": "Previous item",
    "custom.next": "Next item",
    "custom.template": "Type and preset",
    "custom.binary": "Yes or no",
    "custom.ordinal3": "Rating · 3 levels",
    "custom.ordinal5": "Rating · 5 levels",
    "custom.amount": "Amount · 5 levels",
    "custom.category": "Categories",
    "custom.option": "Option",
    "custom.color": "Color",
    "custom.contrast": "Apply contrasting colors",
    "custom.shades": "Apply tonal scale",
    "custom.more": "Add option",
    "custom.less": "Remove last option",
    "custom.create": "Create",
    "custom.archive": "Archive",
    "custom.archived": "Archived",
    "custom.empty": "Add a question to answer optionally with each entry.",
    "custom.archiveNote": "Hide this question from new entries and keep its answers and trends. You can restore it later.",
    "custom.restore": "Restore",
    "custom.restoreNote": "Show this question on the entry form again with its original options and history.",
    "custom.stale": "This question has changed. Close and reopen it.",
    "custom.yes": "Yes",
    "custom.no": "No",
    "custom.optionError": "Enter a question and a distinct label for each option.",
    "custom.failed": "Could not save. Please try again.",
    "custom.invalid": "Invalid custom state definition",
    "custom.invalidAnswers": "Invalid custom state answer",
    "custom.conflict": "Conflicting custom state definitions share an ID",
    "custom.imported": "Custom states merged",
    "custom.dailyMean": "Daily average rating",
    "custom.dailyLast": "Last answer per recorded day",
    "custom.emptyPeriod": "No answers in this period",
    "custom.compare": "Compare a custom state",
    "custom.compareNote": "This chart scales ratings to 1–5 and option shares from 0–100% to 1–5. Unanswered dates are blank.",
    "custom.points": "pp",
    "custom.matrix": "Category counts · Darker cells indicate more entries",
    "custom.frequency": "Answer frequency",
    "custom.distribution": "Answer distribution",
    "custom.overview": "All custom state distributions",
    "custom.answers": "Answers",
    "custom.days": "Recorded days",
    "custom.noAnswer": "Unanswered",
    "custom.colors": "Green|Red|Blue|Gold|Purple|Tint 1|Tint 2|Tint 3|Tint 4|Tint 5",
    "custom.ordinal": "Rating",
    "custom.categoryHint": "2–5 options of your own",
    "custom.cross": "Compared with the six ratings",
    "custom.crossNote": "Each dot is the average rating on entries with that answer; the tick marks the average of all entries this period. Δ is the largest gap between answers, and the row with the widest gap is bold. Hollow dots have fewer than 3 entries.",
    "custom.crossEmpty": "Answer at least two options this period to compare them with the six ratings.",
    "custom.crossBase": "All entries",
    "custom.crossGap": "Largest gap between answers",
    "custom.thisPeriod": "This period",
    "custom.crossCustom": "Cross-compare with another custom state",
    "custom.crossCustomTarget": "Custom state to compare against",
    "custom.crossCustomNote": "Each row shows how the paired custom state distributes across entries that chose that option.",
    "custom.crossCustomEmpty": "At least two options need overlapping answers with this custom state to compare.",
    "settings.trendModules": "Customize modules",
    "settings.reorderModules": "Reorder",
    "settings.resetModules": "Restore default order",
    "settings.moveModuleUp": "Move up",
    "settings.moveModuleDown": "Move down",
    "settings.swipe": "Page Swipe",
    "settings.swipeLabel": "Swipe left or right to switch views",
    "settings.window": "Window",
    "settings.resetWindow": "Restore Default Size",
    "settings.windowReset": "Default window size restored",
    "settings.windowResetFailed": "Could not restore the default window size",
    "settings.preferencesReadFailed": "Could not load local preferences",
    "settings.preferencesSaveFailed": "Could not save local preferences",

    "sync.heading": "Cloud Sync",
    "sync.server": "Server URL",
    "sync.folder": "Folder",
    "sync.account": "Account",
    "sync.password": "App Password",
    "sync.passphrase": "Encryption Passphrase",
    "sync.savedPlaceholder": "Saved",
    "sync.show": "Show",
    "sync.hide": "Hide",
    "sync.showPassword": "Show app password",
    "sync.hidePassword": "Hide app password",
    "sync.showPassphrase": "Show encryption passphrase",
    "sync.hidePassphrase": "Hide encryption passphrase",
    "sync.auto": "Auto sync",
    "sync.saveTest": "Save & Test",
    "sync.devices": "Cloud Devices",
    "sync.rotateKey": "Change Passphrase",
    "sync.disconnect": "Disconnect",
    "sync.ownDevice": "This device · ",
    "sync.undecryptable": "Cannot decrypt",
    "sync.remove": "Remove",
    "sync.syncing": "Syncing…",
    "sync.synced": "Synced",
    "sync.paused": "Sync paused",
    "sync.otherWindow": "Another window is syncing",
    "sync.changedRetry": "Cloud records changed; please confirm again",
    "sync.spaceChangedRetry": "Cloud space changed; please save and test again",
    "sync.localBroken": "Failed to read local archive; sync unavailable",
    "sync.confirmDeleteTitle": "Confirm Sync Deletion",
    "sync.removeDeviceTitle": "Remove Device",
    "sync.removeUndecryptable": "Discard this undecryptable cloud file?",
    "sync.removeSnapshot": "Remove this device's cloud snapshot?",
    "sync.recoverKeyTitle": "Restore Previous Passphrase",
    "sync.recoverKeyMsg": "Detected an unfinished passphrase rotation. Confirm other devices stopped rotating and restore the old passphrase?",
    "sync.recoverSpaceTitle": "Restore Sync Space",
    "sync.recoverSpaceMsg": "Cloud device directory is missing or empty. Rebuild snapshot from this device?",
    "sync.createSpaceTitle": "Create Sync Space",
    "sync.createSpaceMsg": "Create a new encrypted sync space in this folder?",
    "sync.disconnectTitle": "Disconnect Sync",
    "sync.disconnectMsg": "Clear saved sync settings on this device? Local entries will be kept.",
    "sync.rotateTitle": "Change Passphrase",
    "sync.rotateMsg": "Sync other devices first. After changing, each device will need the new passphrase.",
    "sync.newPassphraseAria": "New encryption passphrase",

    "data.heading": "Data & Backup",
    "data.deleteAll": "Delete all data",
    "data.deleteLocal": "Permanently delete all entries, custom statuses and automatic backups on this device. Sync is disconnected. Cloud data and exported files will remain.",
    "data.deleteCloud": "Permanently delete all entries, custom statuses and automatic backups on this device. All device snapshots in the folder below will be removed and sync disconnected. Exports and local copies on other devices remain. Review those copies before reconnecting to avoid uploading old data.",
    "data.deleteContinue": "Continue",
    "data.deletePrompt": "This cannot be undone. Type delete in lowercase to confirm.",
    "data.deleting": "Deleting… Keep the app open.",
    "data.deleteBusy": "Sync in progress. Try again shortly.",
    "data.deleteChanged": "The archive has changed. Confirm deletion again.",
    "data.deleteFailed": "Deletion incomplete. Check the details and try again.",
    "data.deletedLocal": "Local data and automatic backups deleted.",
    "data.deletedCloud": "Local data, automatic backups and cloud snapshots deleted. Sync disconnected.",
    "data.openDir": "Open Data Folder",
    "data.openDirTitle": "Open archive folder in file manager",
    "data.export": "Export plain JSON",
    "data.exportTitle": "Export all entries as a JSON file",
    "data.import": "Import Data",
    "data.importTitle": "Import and merge entries from a JSON file",
    "update.heading": "App updates",
    "update.check": "Check for updates",
    "update.auto": "Check GitHub on startup once a day",
    "update.notes": "View release notes on GitHub",
    "update.checking": "Checking for updates…",
    "update.latest": "You’re up to date.",
    "update.available": "An update is available. Save and sync your entries first.",
    "update.download": "Download update",
    "update.downloading": "Downloading and verifying signature…",
    "update.verified": "Signature verified. Installation will close and restart the app.",
    "update.verifiedAndroid": "APK and signature verified. Updating will replace this app in place and keep your data.",
    "update.install": "Install and restart",
    "update.installAndroid": "Install update",
    "update.needPermission": "Allow Saltlog to install unknown apps in system settings, then return and tap Install update.",
    "update.installingAndroid": "System updater opened. Confirm the in-place update; the downloaded APK is cleaned up automatically.",
    "update.cancelled": "Installation cancelled. Tap Install update to try again.",
    "update.storage": "Not enough storage space to install the update.",
    "update.packageMismatch": "This build's package ID or signature does not match the release APK. Check GitHub instead.",
    "update.busy": "Wait for saving and syncing to finish.",
    "update.failed": "Update failed. Check again or visit GitHub.",
    "update.openFailed": "Could not open your browser.",
    "data.securityHeading": "Storage & Security",
    "privacy.enable": "Set startup password",
    "privacy.disable": "Remove startup password",
    "privacy.enableHint": "Required on cold start. Keep this password safe. The app cannot recover it.",
    "privacy.disableHint": "Enter your current startup password.",
    "privacy.unlock": "Unlock Saltlog",
    "privacy.unlockHint": "Enter your startup password to open your records.",
    "privacy.export": "Export encrypted backup",
    "privacy.exportHint": "Choose a separate password of at least 8 characters. You need it to restore the backup on another device. It cannot be recovered.",
    "privacy.exported": "Encrypted backup exported",
    "privacy.import": "Open encrypted backup",
    "privacy.importHint": "Enter the password used to export this backup.",
    "privacy.password": "Password",
    "privacy.repeat": "Repeat password",
    "privacy.mismatch": "Passwords do not match",
    "privacy.short": "Use at least 8 characters",
    "privacy.limit": "Import exceeds 32 MiB",
    "privacy.nativeOnly": "Use the Windows or Android app to import encrypted backups",
    "data.nativeNote": "Local files are encrypted. The previous version and up to 3 daily backups are kept. Export before switching devices or uninstalling. Plain JSON is unencrypted.",
    "data.browserNote": "Browser local storage",
    "data.readErrNote": "Failed to read archive. Please inspect the archive file and reopen.",
    "data.readErrFeedback": "Failed to read archive; check Settings",
    "data.openedDir": "Opened data folder",
    "data.exportPicker": "Export entries",
    "data.importPicker": "Import entries",
    "data.exported": "Exported JSON",
    "data.importUnreadable": "Import failed: unable to read file",
    "data.importBadFormat": "Import failed: invalid format",
    "data.importBusy": "Save in progress; please retry import shortly",
    "store.invalidList": "Invalid records list format",
    "store.invalidContent": "Invalid record content or ID",
    "store.invalidTombstones": "Invalid tombstone format",
    "store.txAborted": "Browser archive transaction aborted",
    "store.needIndexedDb": "Browser archive requires IndexedDB; please enable site storage",
    "store.duplicateId": "Duplicate record ID; please retry",

    "kb.heading": "Shortcuts",
    "kb.views": "Switch entry & views",
    "kb.prevNext": "Previous / next period",
    "kb.current": "Current period",
    "kb.submit": "Submit entry",

    "dialog.cancel": "Cancel",
    "dialog.confirm": "Confirm",
    "dialog.deleteTitle": "Delete Entry",
    "dialog.delete": "Delete"
  },
  ja: {
    "sidebar.aria": "ナビゲーションとアーカイブ",
    "sidebar.openSettings": "設定を開く",
    "sidebar.viewsAria": "ビュー切替",
    "sidebar.viewsHeading": "ビュー",
    "nav.entry": "状態記録",
    "nav.week": "週次推移",
    "nav.month": "月次推移",
    "nav.year": "年次推移",
    "sidebar.overviewAria": "アーカイブ概要",
    "sidebar.overviewHeading": "概要",
    "stat.today": "今日の記録",
    "stat.composite": "今日の指数",
    "stat.total": "累計記録",
    "stat.days": "記録日数",
    "stat.since": "開始日",
    "stat.latest": "最終記録",
    "stat.latestToday": "今日",
    "sidebar.dataAria": "同期と設定",
    "sidebar.dataHeading": "データ",
    "sync.unconfigured": "未設定",
    "sync.invalidConfig": "端末の同期設定が壊れています。同期を解除するか、接続情報を入力し直して保存してください。",
    "sync.configured": "設定済み",
    "sync.syncNow": "今すぐ同期",
    "sidebar.settingsTitle": "設定を開く",
    "sidebar.settings": "設定",

    "entry.sectionAria": "今日の状態",
    "entry.title": "状態記録",
    "entry.dayAria": "記録日",
    "entry.dayToday": "今日",
    "entry.dayYesterday": "昨日",
    "entry.dayTwoAgo": "一昨日",
    "entry.dayMore": "それ以前",
    "entry.submit": "送信",
    "entry.deleted": "記録を削除しました",
    "entry.alreadyDeleted": "この記録は既に削除されています",
    "snapshot.title": "今日のスナップショット",
    "snapshot.meta": "直近14日の推移と7日基準",
    "snapshot.empty": "最初の記録を送信すると、状態指数と直近14日のスナップショットが表示されます",
    "snapshot.heroLabel": "状態指数",
    "snapshot.today": "今日",
    "snapshot.headMetric": "指標",
    "snapshot.head14d": "直近14日",
    "snapshot.headToday": "今日",
    "snapshot.headDelta": "7日比",
    "snapshot.no7d": "7日基準なし",
    "snapshot.noTodayPending": "本日の記録なし · 7日比較待ち",
    "snapshot.noToday": "本日の記録なし",
    "snapshot.no7dRecords": "直近7日の記録なし",
    "snapshot.heroSparkAria": "状態指数",

    "log.todayTitle": "今日の明細",
    "log.empty": "今日の記録はまだありません",
    "log.time": "時刻",
    "log.entryDate": "対象日",
    "log.entryDateShort": "日付",
    "log.move": "日付変更",
    "log.moveShort": "日付",
    "log.changeDate": "対象日を変更",
    "log.dateChanged": "対象日を変更しました",
    "log.invalidDate": "今日以前の有効な日付を選択してください。",
    "log.dateStale": "記録が変更または削除されました。閉じて最新の明細を確認してください。",
    "log.submitTime": "送信時刻",
    "log.submitTimeShort": "送信",
    "log.delete": "削除",
    "log.deleteShort": "削",

    "trend.title": "推移分析",
    "trend.tabsAria": "集計期間",
    "trend.tabWeek": "週",
    "trend.tabMonth": "月",
    "trend.tabYear": "年",
    "trend.pickPeriod": "期間を選択",
    "trend.historyAria": "過去の期間",
    "trend.prev": "前の期間",
    "trend.prevTitle": "前の期間（←）",
    "trend.next": "次の期間",
    "trend.nextTitle": "次の期間（→）",
    "trend.currentTitle": "現在の期間に戻る（T）",
    "trend.compositeTitle": "状態指数",
    "trend.compositeAria": "状態指数の推移（1〜5評価）",
    "trend.freqTitle": "記録頻度",
    "trend.freqAria": "記録件数",
    "trend.distTitle": "評価分布",
    "trend.distMode": "評価分布の表示形式",
    "trend.distModeRing": "単項リング",
    "trend.distMetric": "評価項目を選択",
    "trend.distAll": "全6項目の一覧",
    "trend.distWeeks": "直近4週間の分布",
    "trend.distPrevPage": "前のページ",
    "trend.distNextPage": "次のページ",
    "trend.overviewTitle": "記録頻度と評価分布",
    "trend.compareTitle": "指標比較推移",
    "trend.selectMetric": "指標を1つ以上選択してください",
    "trend.heatmap": "カレンダーヒートマップ",
    "trend.dailyMean": "日平均",
    "data.unsupportedVersion": "未対応のアーカイブ形式です",
    "trend.compareAria": "選択指標の平均推移（1〜5評価）",
    "trend.detailTitle": "詳細推移",
    "trend.overallTitle": "全体",
    "trend.overallScoring": "算出方式",
    "trend.overallGuide": "全体スコアの見方",
    "trend.overallGuideIntro": "1〜5点（ネガティブ思考が少ないほど高得点）、正規化 x'=(x−1)/4。期間平均は有効な記録日を等重みで集計し、空白日はスキップします。",
    "trend.guideEqual": "全体の調子はどうか。0.4×心身 + 0.3×成果 + 0.3×緩急。",
    "trend.guideWellbeing": "心身は持ちこたえているか。心身3項目の 0.5×平均 + 0.5×最低点。例：5/5/1 → 2.33。",
    "trend.guideOutput": "どれだけ進められたか。1 + 4×[1−(1−仕事')(1−学習')]。例：5+1 → 5.00、3+3 → 4.00。",
    "trend.guideRhythm": "休息と作業量は釣り合うか。理想自由 F*=max(0.5, 1−成果')。不足は 4×差、超過は 2×差を減点。例：最大成果+自由3 → 5.00。",
    "trend.guideBaseline": "普段より良いか悪いか。3 + 2×(当日総合−直前最大28記録日の中央値)、1〜5点。空白日はスキップ、7日未満は空欄。",
    "trend.guideStability": "最近の振れ幅は小さいか。5 − 2×σ（直近14暦日内の最新最大7記録日の総合標準偏差）、1〜5点。3日未満は空欄。",
    "trend.overallEqual": "総合",
    "trend.overallWellbeing": "心身",
    "trend.overallOutput": "成果",
    "trend.overallRhythm": "緩急",
    "trend.overallBaseline": "基準",
    "trend.overallStability": "安定",
    "trend.insufficientData": "データ不足",
    "trend.overallNeedBaseline": "履歴データ不足（直前までに記録日が7日以上必要）",
    "trend.overallNeedStability": "直近データ不足（直近14日以内に記録日が3日以上必要）",
    "trend.overallChartType": "グラフ形式",
    "trend.overallLine": "折れ線グラフ",
    "trend.overallBar": "棒グラフ",
    "trend.overallStripe": "年次ストライプ図",
    "trend.overallHeatmap": "カレンダーヒートマップ",
    "trend.overallAria": "全体（1〜5評価）",
    "trend.copy": "状態サマリーをコピー",
    "trend.copied": "コピー済み",
    "trend.copyFailed": "コピー失敗",
    "trend.periodRecords": "この期間の明細",
    "trend.emptyPeriod": "この期間の記録はありません",
    "trend.emptyShort": "記録なし",
    "trend.mean": "平均",
    "trend.upcoming": "未到来",
    "trend.noRecord": "記録なし",

    "delta.emptyTitle": "前期の記録はありません",
    "delta.flat": "横ばい",
    "delta.posUp": "改善",
    "delta.posDown": "低下",
    "delta.neuUp": "増加",
    "delta.neuDown": "減少",

    "settings.title": "設定",
    "settings.closeAria": "設定を閉じる",
    "settings.close": "閉じる",
    "settings.appearance": "外観",
    "settings.themeAria": "テーマ",
    "theme.dark": "ムーンライトダーク",
    "theme.light": "ウォームライト",
    "theme.business": "ビジネスブルー",
    "theme.pinkblue": "ピンクブルー",
    "theme.system": "システム設定",
    "settings.language": "言語",
    "settings.sound": "効果音",
    "custom.title": "カスタム状態",
    "custom.add": "カスタム状態を追加",
    "custom.manage": "カスタム状態の追加・管理",
    "custom.manageShort": "追加・管理",
    "custom.edit": "編集",
    "custom.save": "変更を保存",
    "custom.delete": "完全に削除",
    "custom.deleteNote": "この質問と過去の回答を保存データと同期先から削除します。標準の6項目の記録は残ります。",
    "custom.unavailable": "この質問は削除されました。",
    "custom.question": "質問",
    "custom.previous": "前の項目",
    "custom.next": "次の項目",
    "custom.template": "種類とプリセット",
    "custom.binary": "はい・いいえ",
    "custom.ordinal3": "程度・3段階",
    "custom.ordinal5": "程度・5段階",
    "custom.amount": "量・5段階",
    "custom.category": "カテゴリー",
    "custom.option": "選択肢",
    "custom.color": "色",
    "custom.contrast": "色相で区別",
    "custom.shades": "濃淡で区別",
    "custom.more": "選択肢を追加",
    "custom.less": "最後の選択肢を外す",
    "custom.create": "作成",
    "custom.archive": "アーカイブ",
    "custom.archived": "アーカイブ済み",
    "custom.empty": "質問を追加すると、記録のたびに任意で回答できます。",
    "custom.archiveNote": "入力を一時停止します。過去の回答と推移は残り、後から入力を再開できます。",
    "custom.restore": "入力を再開",
    "custom.restoreNote": "元の選択肢と回答履歴を保ったまま、この質問を入力画面に再表示します。",
    "custom.stale": "質問が更新されました。閉じてもう一度開いてください。",
    "custom.yes": "はい",
    "custom.no": "いいえ",
    "custom.optionError": "質問と、重複しない選択肢を入力してください。",
    "custom.failed": "保存できませんでした。もう一度お試しください。",
    "custom.invalid": "カスタム状態の形式が無効です",
    "custom.invalidAnswers": "カスタム状態の回答が無効です",
    "custom.conflict": "カスタム状態のIDが競合しています",
    "custom.imported": "カスタム状態を統合しました",
    "custom.dailyMean": "日ごとの平均段階",
    "custom.dailyLast": "記録日の最後の回答",
    "custom.emptyPeriod": "この期間の回答はありません",
    "custom.compare": "カスタム状態を比較",
    "custom.compareNote": "比較グラフでは段階を均等に1～5に換算し、選択率0～100%を1～5で示します。未回答の日は空欄です。",
    "custom.points": "ポイント",
    "custom.matrix": "カテゴリー別の回数 · 色が濃いほど多い",
    "custom.frequency": "回答頻度",
    "custom.distribution": "選択肢の分布",
    "custom.overview": "すべてのカスタム状態の分布",
    "custom.answers": "回答回数",
    "custom.days": "回答日数",
    "custom.noAnswer": "未回答",
    "custom.colors": "緑|赤|青|金|紫|濃淡 1|濃淡 2|濃淡 3|濃淡 4|濃淡 5",
    "custom.ordinal": "程度",
    "custom.categoryHint": "選択肢を 2～5 個自由に設定",
    "custom.cross": "6項目との比較",
    "custom.crossNote": "点はその回答を選んだ記録の各項目の平均、縦線は今期の全記録の平均です。Δ は回答間の最大差で、最も差が大きい行を太字にします。白抜きの点は3件未満です。",
    "custom.crossEmpty": "今期2つ以上の選択肢に回答があると、6項目と比較できます。",
    "custom.crossBase": "全記録",
    "custom.crossGap": "回答間の最大差",
    "custom.thisPeriod": "今期",
    "custom.crossCustom": "他のカスタム状態とクロス比較",
    "custom.crossCustomTarget": "比較するカスタム状態",
    "custom.crossCustomNote": "各行は左の選択肢を選んだ記録での、比較対象の分布と件数です。",
    "custom.crossCustomEmpty": "今期2つ以上の選択肢で比較対象との共通回答があると、クロス比較できます。",
    "settings.trendModules": "表示項目の設定",
    "settings.reorderModules": "並べ替え",
    "settings.resetModules": "既定の順序に戻す",
    "settings.moveModuleUp": "上へ移動",
    "settings.moveModuleDown": "下へ移動",
    "settings.swipe": "ページスワイプ",
    "settings.swipeLabel": "左右スワイプでビューを切替",
    "settings.window": "ウィンドウ",
    "settings.resetWindow": "既定のサイズに戻す",
    "settings.windowReset": "既定のウィンドウサイズに戻しました",
    "settings.windowResetFailed": "既定のウィンドウサイズに戻せませんでした",
    "settings.preferencesReadFailed": "端末設定を読み込めませんでした",
    "settings.preferencesSaveFailed": "端末設定を保存できませんでした",

    "sync.heading": "クラウド同期",
    "sync.server": "サーバーURL",
    "sync.folder": "フォルダ",
    "sync.account": "アカウント",
    "sync.password": "アプリパスワード",
    "sync.passphrase": "暗号化パスフレーズ",
    "sync.savedPlaceholder": "保存済み",
    "sync.show": "表示",
    "sync.hide": "非表示",
    "sync.showPassword": "アプリパスワードを表示",
    "sync.hidePassword": "アプリパスワードを非表示",
    "sync.showPassphrase": "暗号化パスフレーズを表示",
    "sync.hidePassphrase": "暗号化パスフレーズを非表示",
    "sync.auto": "自動同期",
    "sync.saveTest": "保存してテスト",
    "sync.devices": "クラウド端末",
    "sync.rotateKey": "パスフレーズ変更",
    "sync.disconnect": "同期を解除",
    "sync.ownDevice": "この端末 · ",
    "sync.undecryptable": "復号できません",
    "sync.remove": "削除",
    "sync.syncing": "同期中…",
    "sync.synced": "同期済み",
    "sync.paused": "同期を一時停止しました",
    "sync.otherWindow": "別ウィンドウで同期中です",
    "sync.changedRetry": "クラウドの記録が更新されました。再度確認してください",
    "sync.spaceChangedRetry": "クラウド領域が変更されました。再度保存してテストしてください",
    "sync.localBroken": "ローカルデータの読み込みに失敗したため同期できません",
    "sync.confirmDeleteTitle": "同期削除の確認",
    "sync.removeDeviceTitle": "端末を削除",
    "sync.removeUndecryptable": "復号できないこのクラウドファイルを破棄しますか？",
    "sync.removeSnapshot": "この端末のクラウドスナップショットを削除しますか？",
    "sync.recoverKeyTitle": "旧パスフレーズを復元",
    "sync.recoverKeyMsg": "未完了のパスフレーズ変更を検出しました。他端末の変更が停止していることを確認し、旧パスフレーズを復元しますか？",
    "sync.recoverSpaceTitle": "同期領域を復元",
    "sync.recoverSpaceMsg": "クラウド上の端末フォルダが失われているか空です。この端末のデータから再構築しますか？",
    "sync.createSpaceTitle": "同期領域を作成",
    "sync.createSpaceMsg": "指定したフォルダに新しい暗号化同期領域を作成しますか？",
    "sync.disconnectTitle": "同期を解除",
    "sync.disconnectMsg": "この端末に保存された同期設定を消去しますか？ローカル記録は保持されます。",
    "sync.rotateTitle": "暗号化パスフレーズを変更",
    "sync.rotateMsg": "先に他端末を同期してください。変更後、各端末で新しいパスフレーズの入力が必要です。",
    "sync.newPassphraseAria": "新しい暗号化パスフレーズ",

    "data.heading": "データとバックアップ",
    "data.deleteAll": "全データを削除",
    "data.deleteLocal": "この端末の全記録、カスタム状態、自動バックアップを完全に削除します。同期は未接続です。クラウドのデータと書き出したファイルは残ります。",
    "data.deleteCloud": "この端末の全記録、カスタム状態、自動バックアップと、下記の同期先にある全端末のスナップショットを完全に削除し、同期を解除します。他の端末のローカルデータと書き出したファイルは残ります。再接続前に古いデータが再送されないか確認してください。",
    "data.deleteContinue": "次へ",
    "data.deletePrompt": "元に戻せません。確認のため半角小文字で delete と入力してください。",
    "data.deleting": "削除中です。アプリを閉じないでください…",
    "data.deleteBusy": "同期中です。しばらくしてから再試行してください。",
    "data.deleteChanged": "保存内容が変わりました。削除を再度確認してください。",
    "data.deleteFailed": "削除が完了していません。内容を確認して再試行してください。",
    "data.deletedLocal": "端末のデータと自動バックアップを削除しました。",
    "data.deletedCloud": "端末のデータ、自動バックアップ、クラウドのスナップショットを削除し、同期を解除しました。",
    "data.openDir": "保存フォルダを開く",
    "data.openDirTitle": "ファイルマネージャーで保存フォルダを開く",
    "data.export": "平文 JSON を書き出す",
    "data.exportTitle": "全記録を JSON ファイルとして書き出す",
    "data.import": "データを読み込む",
    "data.importTitle": "JSON ファイルから記録を読み込み統合する",
    "update.heading": "アプリの更新",
    "update.check": "更新を確認",
    "update.auto": "起動時に GitHub を確認（1日1回）",
    "update.notes": "GitHub でリリース情報を見る",
    "update.checking": "更新を確認中…",
    "update.latest": "最新版です。",
    "update.available": "新しいバージョンがあります。先に保存と同期をお勧めします。",
    "update.download": "更新をダウンロード",
    "update.downloading": "ダウンロードして署名を確認中…",
    "update.verified": "署名を確認しました。インストール時にアプリが再起動します。",
    "update.verifiedAndroid": "APK と署名を確認しました。データを保持したまま上書き更新します。",
    "update.install": "インストールして再起動",
    "update.installAndroid": "更新をインストール",
    "update.needPermission": "システム設定で Saltlog に提供元不明アプリのインストールを許可し、戻ってからもう一度「更新をインストール」を押してください。",
    "update.installingAndroid": "システムの更新画面を開きました。上書きインストールを確定してください。完了後に一時ファイルは自動削除されます。",
    "update.cancelled": "インストールをキャンセルしました。もう一度「更新をインストール」を押して再試行できます。",
    "update.storage": "端末の空き容量が不足しているため更新をインストールできません。",
    "update.packageMismatch": "このビルドのアプリIDまたは署名が正式版 APK と一致しないため上書き更新できません。GitHub をご確認ください。",
    "update.busy": "保存と同期の完了後に再試行してください。",
    "update.failed": "更新できません。再確認するか GitHub をご覧ください。",
    "update.openFailed": "ブラウザーを開けません。",
    "data.securityHeading": "保存とセキュリティ",
    "privacy.enable": "起動パスワードを設定",
    "privacy.disable": "起動パスワードを解除",
    "privacy.enableHint": "アプリ起動時に確認します。忘れるとアプリ内で復旧できません。",
    "privacy.disableHint": "現在の起動パスワードを入力してください。",
    "privacy.unlock": "Saltlog のロックを解除",
    "privacy.unlockHint": "起動パスワードを入力して記録を開きます。",
    "privacy.export": "暗号化バックアップを書き出す",
    "privacy.exportHint": "専用のパスワードを8文字以上で設定してください。他の端末での復元に必要です。忘れると復旧できません。",
    "privacy.exported": "暗号化バックアップを書き出しました",
    "privacy.import": "暗号化バックアップを開く",
    "privacy.importHint": "書き出し時に設定したパスワードを入力してください。",
    "privacy.password": "パスワード",
    "privacy.repeat": "パスワードの再入力",
    "privacy.mismatch": "パスワードが一致しません",
    "privacy.short": "8文字以上で入力してください",
    "privacy.limit": "読み込むファイルが32 MiBを超えています",
    "privacy.nativeOnly": "暗号化バックアップは Windows または Android アプリで読み込んでください",
    "data.nativeNote": "端末内の記録とバックアップは暗号化され、前回版と直近3日分を保持します。機種変更や削除の前に書き出してください。通常の JSON は暗号化されません。",
    "data.browserNote": "ブラウザローカルストレージ",
    "data.readErrNote": "データの読み込みに失敗しました。保存ファイルを確認して開き直してください。",
    "data.readErrFeedback": "データの読み込みに失敗しました。設定を確認してください",
    "data.openedDir": "保存フォルダを開きました",
    "data.exportPicker": "記録を書き出す",
    "data.importPicker": "記録を読み込む",
    "data.exported": "JSON を書き出しました",
    "data.importUnreadable": "読み込み失敗：ファイルを読めませんでした",
    "data.importBadFormat": "読み込み失敗：形式が正しくありません",
    "data.importBusy": "保存中です。しばらくしてから再度読み込んでください",
    "store.invalidList": "記録リストの形式が正しくありません",
    "store.invalidContent": "記録内容または ID が不正です",
    "store.invalidTombstones": "削除マーカーの形式が正しくありません",
    "store.txAborted": "ブラウザの保存処理が中断されました",
    "store.needIndexedDb": "ブラウザ保存には IndexedDB が必要です。サイトストレージを有効にしてください",
    "store.duplicateId": "記録 ID が重複しています。もう一度お試しください",

    "kb.heading": "ショートカット",
    "kb.views": "記録と推移を切替",
    "kb.prevNext": "前期・次期へ移動",
    "kb.current": "現在の期間へ戻る",
    "kb.submit": "記録を送信",

    "dialog.cancel": "キャンセル",
    "dialog.confirm": "確認",
    "dialog.deleteTitle": "記録を削除",
    "dialog.delete": "削除"
  }
};

// Rust returns application errors alongside OS details, file names and device IDs.
const nativeErrorsEn = new Map([
  ["Android 无法保护或读取此设备的数据", "Android could not protect or read data on this device"],
  ["Windows 无法保护或读取此用户的数据", "Windows could not protect or read data for this user"],
  ["Windows 数据为空", "Windows returned empty data"],
  ["请重新输入同步凭据", "Enter the sync password and passphrase again"],
  ["本机存档超过 128 MiB", "Local archive exceeds 128 MiB"],
  ["无法读取本机加密存档，请在原设备上导出备份", "Cannot read this device-bound file. Export a backup on the original device."],
  ["请先解锁应用", "Unlock the app first"],
  ["启动密码不正确或锁文件已损坏", "Incorrect startup password or damaged lock file"],
  ["备份口令不正确或文件已损坏", "Incorrect backup password or damaged file"],
  ["无法读取或更新启动密码", "Cannot read or update the startup password"],
  ["密码至少需要 8 个字符", "Use at least 8 characters"],
  ["导入文件超过 32 MiB", "Import exceeds 32 MiB"],
  ["存档已变化，请重新确认删除", "The archive has changed. Confirm deletion again."],
  ["请输入小写 delete 确认删除", "Type delete in lowercase to confirm"],
  ["清理自动备份失败", "Could not remove automatic backups"],
  ["服务器未提供强 ETag，无法安全删除", "A strong ETag is required for safe deletion"],
  ["正在删除云端数据，请在原设备重试删除全部数据", "Cloud deletion is pending. Retry Delete all data on the original device"],
  ["云端空间已更换，请检查本机数据后重新连接", "The vault has been replaced. Review local data before reconnecting"],
  ["自定义状态格式无效", "Invalid custom state definition"],
  ["自定义状态编号冲突", "Conflicting custom state definitions share an ID"],
  ["自定义状态答案无效", "Invalid custom state answer"],
  ["不同记录使用了相同编号，同步已暂停", "Sync paused because two different entries share the same ID"],
  ["不支持此存档版本", "Unsupported archive version"],
  ["存档格式不正确", "Invalid archive format"],
  ["记录编号重复，请重试", "Duplicate entry ID. Please try again"],
  ["记录列表格式不正确", "Invalid entry list"],
  ["记录内容或编号异常", "Invalid entry content or ID"],
  ["待删除的记录已变化，请重新同步确认", "The entries to delete have changed. Sync again to confirm"],
  ["删除标记编号无效", "Invalid deleted entry ID"],
  ["删除标记格式不正确", "Invalid deletion markers"],
  ["同步记录格式无效", "Invalid synced entry"],
  ["同步记录缺少编号", "A synced entry is missing its ID"],
  ["无效的目标文件路径", "Invalid destination path"],
  ["不支持的同步空间格式", "Unsupported sync vault format"],
  ["加密口令错误或同步空间校验失败", "Incorrect encryption passphrase or vault verification failed"],
  ["加密失败", "Encryption failed"],
  ["密文格式无效", "Invalid encrypted data format"],
  ["密文认证失败", "Encrypted data could not be authenticated"],
  ["密钥缓存不可用", "Key cache unavailable"],
  ["密钥派生失败", "Key derivation failed"],
  ["派生参数无效", "Invalid key derivation parameters"],
  ["随机数格式无效", "Invalid nonce format"],
  ["同步空间格式无效", "Invalid sync vault format"],
  ["同步文件标识异常", "Invalid sync file identifier"],
  ["系统随机数不可用", "System random number generator unavailable"],
  ["请选择其他文件。导出文件不能覆盖应用存档或备份。", "Choose a different file. The export would overwrite an application archive or backup."],
  ["无效的导出路径", "Invalid export path"],
  ["Android 存档位于应用私有目录，请使用导出数据保存 JSON 备份", "Android stores entries in app-private storage. Use Export to save a JSON backup"],
  ["不能移除本机或无效的设备", "This device or an invalid device cannot be removed"],
  ["当前系统尚未提供凭据存储", "Credential storage is unavailable on this platform"],
  ["服务器不支持条件写入，无法安全创建或更换同步空间", "The server must support conditional writes to create or replace a sync vault"],
  ["服务器未提供轮换标记的 ETag", "The server did not return an ETag for the rotation marker"],
  ["服务器未提供强 ETag，无法安全更换口令", "Changing the passphrase requires a strong ETag from the server"],
  ["服务器未提供强 ETag，无法安全移除设备", "Removing a device requires a strong ETag from the server"],
  ["服务器未提供强 ETag，无法恢复", "Recovery requires a strong ETag from the server"],
  ["另一项同步操作正在进行，请稍后再试", "Another sync is in progress. Try again later"],
  ["轮换期间发现批量删除，请先完成同步确认", "Multiple deletions were detected during rotation. Sync and confirm them first"],
  ["配置或同步文件格式无效", "Invalid configuration or sync file format"],
  ["凭据格式无效", "Invalid credential format"],
  ["凭据过长", "Credentials are too long"],
  ["凭据序列化失败", "Could not serialize credentials"],
  ["请输入不同的新口令", "Enter a different passphrase"],
  ["请输入加密口令", "Enter an encryption passphrase"],
  ["请先配置同步", "Set up sync first"],
  ["请先完成同步并确认删除", "Sync and confirm the deletions first"],
  ["请先完成同步再移除该设备", "Finish syncing before removing this device"],
  ["设备文件已变化，请刷新列表", "The device file has changed. Refresh the list"],
  ["同步空间已变化，请重新操作", "The sync vault has changed. Try again"],
  ["同步任务中断", "Sync was interrupted"],
  ["同步请求中断", "Sync request was interrupted"],
  ["无法启动同步请求", "Could not start the sync request"],
  ["无法计算快照摘要", "Could not calculate the snapshot hash"],
  ["新空间校验失败", "New vault verification failed"],
  ["云端空间已不存在。请在设置中重新连接并确认创建", "The remote vault no longer exists. Reconnect in Settings and confirm its creation"],
  ["云端口令已变更，请重新连接", "The remote passphrase has changed. Reconnect to continue"],
  ["云端设备目录已清空，请在设置中重新连接并确认恢复", "The remote device directory is empty. Reconnect in Settings to confirm recovery"],
  ["云端正在更换口令。如果操作已中断，可在设置中保存并测试以恢复", "The remote passphrase is being changed. If rotation was interrupted, use Save & Test in Settings to recover it"],
  ["Windows 凭据为空", "The Windows credential is empty"],
  ["Windows 无法保护或读取此用户的凭据", "Windows could not protect or read this user's credentials"],
  ["服务器地址无效", "Invalid server URL"],
  ["目录无效", "Invalid directory"],
  ["目录项缺少路径", "A directory entry is missing its path"],
  ["请检查目录名、账号和应用密码", "Check the folder name, account, and app password"],
  ["请求参数无效", "Invalid request parameters"],
  ["请输入不含账号和查询参数的 HTTPS 地址", "Enter an HTTPS URL without credentials or query parameters"],
  ["设备编号格式异常", "Invalid device ID"],
  ["设备路径与同步服务器不符", "The device path does not match the sync server"],
  ["同步快照超过 32 MiB，已暂停上传", "Upload paused because the sync snapshot exceeds 32 MiB"],
  ["无法连接同步服务器或请求超时", "Could not connect to the sync server, or the request timed out"],
  ["无效的设备路径", "Invalid device path"],
  ["云端路径无效", "Invalid remote path"],
  ["云端路径越界", "The requested path is outside the remote directory"],
  ["云端设备目录不存在，请在设置中重新连接", "The remote device directory is missing. Reconnect in Settings"],
  ["云端文件已变化，请重新同步", "The remote file has changed. Sync again"],
  ["云端响应读取失败或文件过大", "The remote response could not be read or is too large"],
  ["WebDAV 目录的上级路径不存在或当前路径冲突", "The WebDAV parent directory is missing or the current path conflicts"],
  ["WebDAV 目录格式异常", "Invalid WebDAV directory format"],
  ["WebDAV 目录响应无效", "Invalid WebDAV directory response"],
  ["WebDAV 账号或应用密码无效，或没有访问权限", "Invalid WebDAV credentials or insufficient permissions"],
  ["按日备份失败", "Daily backup failed"],
  ["上一版备份失败", "Previous-version backup failed"],
  ["存档解析失败", "Could not parse the archive"],
  ["读取存档失败", "Could not read the archive"],
  ["无法打开存档锁", "Could not open the archive lock"],
  ["无法锁定存档", "Could not lock the archive"],
  ["写入存档失败", "Could not write the archive"],
  ["序列化失败", "Serialization failed"],
  ["保存任务失败", "Save failed"],
  ["导出任务失败", "Export failed"],
  ["导出刷新失败", "Could not flush the export file"],
  ["导出写入失败", "Could not write the export file"],
  ["导出序列化失败", "Could not serialize the export"],
  ["导入任务失败", "Import failed"],
  ["读取导入文件失败", "Could not read the import file"],
  ["删除任务失败", "Delete failed"],
  ["无法创建存档目录", "Could not create the archive directory"],
  ["无法打开导出文件", "Could not open the export file"],
  ["无法打开文件夹", "Could not open the folder"],
  ["无法获取存档目录", "Could not locate the archive directory"]
]);

const nativeErrorsJa = new Map([
  ["Android 无法保护或读取此设备的数据", "Android でこの端末のデータを保護または読み取りできません"],
  ["Windows 无法保护或读取此用户的数据", "Windows でこのユーザーのデータを保護または読み取りできません"],
  ["Windows 数据为空", "Windows から空のデータが返されました"],
  ["请重新输入同步凭据", "同期のパスワードとパスフレーズを再入力してください"],
  ["本机存档超过 128 MiB", "端末の記録が128 MiBを超えています"],
  ["无法读取本机加密存档，请在原设备上导出备份", "元の端末でバックアップを書き出してください。この暗号化ファイルは開けません。"],
  ["请先解锁应用", "アプリのロックを解除してください"],
  ["启动密码不正确或锁文件已损坏", "起動パスワードが違うかロックファイルが破損しています"],
  ["备份口令不正确或文件已损坏", "バックアップのパスワードが違うかファイルが破損しています"],
  ["无法读取或更新启动密码", "起動パスワードを読み取りまたは更新できません"],
  ["密码至少需要 8 个字符", "8文字以上で入力してください"],
  ["导入文件超过 32 MiB", "読み込むファイルが32 MiBを超えています"],
  ["存档已变化，请重新确认删除", "保存内容が変わりました。削除を再度確認してください。"],
  ["请输入小写 delete 确认删除", "確認のため半角小文字で delete と入力してください"],
  ["清理自动备份失败", "自動バックアップを削除できませんでした"],
  ["服务器未提供强 ETag，无法安全删除", "安全な削除に必要な強い ETag がありません"],
  ["正在删除云端数据，请在原设备重试删除全部数据", "クラウドデータの削除が未完了です。元の端末で全データの削除を再試行してください"],
  ["云端空间已更换，请检查本机数据后重新连接", "同期領域が置き換わりました。端末のデータを確認してから再接続してください"],
  ["自定义状态格式无效", "カスタム状態の形式が無効です"],
  ["自定义状态编号冲突", "カスタム状態のIDが競合しています"],
  ["自定义状态答案无效", "カスタム状態の回答が無効です"],
  ["不同记录使用了相同编号，同步已暂停", "異なる記録に同じ ID が使われているため同期を一時停止しました"],
  ["不支持此存档版本", "未対応のアーカイブ形式です"],
  ["存档格式不正确", "アーカイブ形式が正しくありません"],
  ["记录编号重复，请重试", "記録 ID が重複しています。もう一度お試しください"],
  ["记录列表格式不正确", "記録リストの形式が正しくありません"],
  ["记录内容或编号异常", "記録内容または ID が不正です"],
  ["待删除的记录已变化，请重新同步确认", "削除対象の記録が変更されました。再度同期して確認してください"],
  ["删除标记编号无效", "削除マーカーの ID が無効です"],
  ["删除标记格式不正确", "削除マーカーの形式が正しくありません"],
  ["同步记录格式无效", "同期記録の形式が無効です"],
  ["同步记录缺少编号", "同期記録に ID がありません"],
  ["无效的目标文件路径", "出力先ファイルパスが無効です"],
  ["不支持的同步空间格式", "未対応の同期領域形式です"],
  ["加密口令错误或同步空间校验失败", "暗号化パスフレーズが違うか、同期領域の検証に失敗しました"],
  ["加密失败", "暗号化に失敗しました"],
  ["密文格式无效", "暗号文の形式が無効です"],
  ["密文认证失败", "暗号データの認証に失敗しました"],
  ["密钥缓存不可用", "鍵キャッシュを利用できません"],
  ["密钥派生失败", "鍵導出に失敗しました"],
  ["派生参数无效", "鍵導出パラメータが無効です"],
  ["随机数格式无效", "ナンスの形式が無効です"],
  ["同步空间格式无效", "同期領域の形式が無効です"],
  ["同步文件标识异常", "同期ファイルの識別子が不正です"],
  ["系统随机数不可用", "システムの乱数生成器を利用できません"],
  ["请选择其他文件。导出文件不能覆盖应用存档或备份。", "別のファイルを選択してください。アプリの保存データやバックアップは上書きできません。"],
  ["无效的导出路径", "書き出し先パスが無効です"],
  ["Android 存档位于应用私有目录，请使用导出数据保存 JSON 备份", "Android のデータはアプリ専用領域に保存されます。JSON 書き出しでバックアップしてください"],
  ["不能移除本机或无效的设备", "この端末または無効な端末は削除できません"],
  ["当前系统尚未提供凭据存储", "このプラットフォームでは認証情報の保存を利用できません"],
  ["服务器不支持条件写入，无法安全创建或更换同步空间", "サーバーが条件付き書き込みに対応していないため、同期領域を安全に作成・変更できません"],
  ["服务器未提供轮换标记的 ETag", "サーバーから更新マーカーの ETag が返されませんでした"],
  ["服务器未提供强 ETag，无法安全更换口令", "パスフレーズを安全に変更するにはサーバーの強い ETag が必要です"],
  ["服务器未提供强 ETag，无法安全移除设备", "端末を安全に削除するにはサーバーの強い ETag が必要です"],
  ["服务器未提供强 ETag，无法恢复", "復元にはサーバーの強い ETag が必要です"],
  ["另一项同步操作正在进行，请稍后再试", "別の同期処理が進行中です。しばらくしてからお試しください"],
  ["轮换期间发现批量删除，请先完成同步确认", "変更中に一括削除を検出しました。先に同期して確認してください"],
  ["配置或同步文件格式无效", "設定または同期ファイルの形式が無効です"],
  ["凭据格式无效", "認証情報の形式が無効です"],
  ["凭据过长", "認証情報が長すぎます"],
  ["凭据序列化失败", "認証情報のシリアライズに失敗しました"],
  ["请输入不同的新口令", "現在とは異なるパスフレーズを入力してください"],
  ["请输入加密口令", "暗号化パスフレーズを入力してください"],
  ["请先配置同步", "先に同期を設定してください"],
  ["请先完成同步并确认删除", "先に同期を完了し、削除を確認してください"],
  ["请先完成同步再移除该设备", "この端末を削除する前に同期を完了してください"],
  ["设备文件已变化，请刷新列表", "端末ファイルが変更されました。一覧を更新してください"],
  ["同步空间已变化，请重新操作", "同期領域が変更されました。もう一度お試しください"],
  ["同步任务中断", "同期処理が中断されました"],
  ["同步请求中断", "同期リクエストが中断されました"],
  ["无法启动同步请求", "同期リクエストを開始できませんでした"],
  ["无法计算快照摘要", "スナップショットのハッシュを計算できませんでした"],
  ["新空间校验失败", "新しい同期領域の検証に失敗しました"],
  ["云端空间已不存在。请在设置中重新连接并确认创建", "クラウド同期領域が存在しません。設定で再接続して作成を確認してください"],
  ["云端口令已变更，请重新连接", "クラウドのパスフレーズが変更されました。再接続してください"],
  ["云端设备目录已清空，请在设置中重新连接并确认恢复", "クラウドの端末フォルダが空です。設定で再接続して復元を確認してください"],
  ["云端正在更换口令。如果操作已中断，可在设置中保存并测试以恢复", "クラウドでパスフレーズ変更中です。中断された場合は設定で「保存してテスト」を実行して復元してください"],
  ["Windows 凭据为空", "Windows の認証情報が空です"],
  ["Windows 无法保护或读取此用户的凭据", "Windows でこのユーザーの認証情報を保護または読み取れませんでした"],
  ["服务器地址无效", "サーバー URL が無効です"],
  ["目录无效", "フォルダが無効です"],
  ["目录项缺少路径", "フォルダ項目にパスがありません"],
  ["请检查目录名、账号和应用密码", "フォルダ名・アカウント・アプリパスワードを確認してください"],
  ["请求参数无效", "リクエストパラメータが無効です"],
  ["请输入不含账号和查询参数的 HTTPS 地址", "認証情報やクエリパラメータを含まない HTTPS URL を入力してください"],
  ["设备编号格式异常", "端末 ID の形式が不正です"],
  ["设备路径与同步服务器不符", "端末パスが同期サーバーと一致しません"],
  ["同步快照超过 32 MiB，已暂停上传", "同期スナップショットが 32 MiB を超えたためアップロードを一時停止しました"],
  ["无法连接同步服务器或请求超时", "同期サーバーに接続できないか、リクエストがタイムアウトしました"],
  ["无效的设备路径", "無効な端末パスです"],
  ["云端路径无效", "クラウドパスが無効です"],
  ["云端路径越界", "要求されたパスがクラウドフォルダの範囲外です"],
  ["云端设备目录不存在，请在设置中重新连接", "クラウドの端末フォルダが見つかりません。設定で再接続してください"],
  ["云端文件已变化，请重新同步", "クラウドのファイルが更新されました。再度同期してください"],
  ["云端响应读取失败或文件过大", "クラウド応答の読み取りに失敗したか、サイズが大きすぎます"],
  ["WebDAV 目录的上级路径不存在或当前路径冲突", "WebDAV の親フォルダが存在しないか、パスが競合しています"],
  ["WebDAV 目录格式异常", "WebDAV フォルダ形式が不正です"],
  ["WebDAV 目录响应无效", "WebDAV フォルダ応答が無効です"],
  ["WebDAV 账号或应用密码无效，或没有访问权限", "WebDAV のアカウントまたはアプリパスワードが無効か、アクセス権限がありません"],
  ["按日备份失败", "日次バックアップに失敗しました"],
  ["上一版备份失败", "前回版のバックアップに失敗しました"],
  ["存档解析失败", "データの解析に失敗しました"],
  ["读取存档失败", "データの読み込みに失敗しました"],
  ["无法打开存档锁", "データロックを開けませんでした"],
  ["无法锁定存档", "データをロックできませんでした"],
  ["写入存档失败", "データの書き込みに失敗しました"],
  ["序列化失败", "シリアライズに失敗しました"],
  ["保存任务失败", "保存に失敗しました"],
  ["导出任务失败", "書き出しに失敗しました"],
  ["导出刷新失败", "書き出しファイルのフラッシュに失敗しました"],
  ["导出写入失败", "ファイルへの書き出しに失敗しました"],
  ["导出序列化失败", "書き出しデータのシリアライズに失敗しました"],
  ["导入任务失败", "読み込みに失敗しました"],
  ["读取导入文件失败", "読み込みファイルの読み取りに失敗しました"],
  ["删除任务失败", "削除に失敗しました"],
  ["无法创建存档目录", "保存フォルダを作成できませんでした"],
  ["无法打开导出文件", "書き出しファイルを開けませんでした"],
  ["无法打开文件夹", "フォルダを開けませんでした"],
  ["无法获取存档目录", "保存フォルダを取得できませんでした"]
]);

export function nativeMessage(error) {
  const raw = error instanceof Error ? error.message : String(error);
  if (currentLang === "zh") return raw;
  const table = currentLang === "ja" ? nativeErrorsJa : nativeErrorsEn;
  if (table.has(raw)) return table.get(raw);
  if (raw.includes("；")) return raw.split("；").map(nativeMessage).join(" · ");
  const colon = raw.indexOf(": ");
  if (colon !== -1 && table.has(raw.slice(0, colon))) {
    return table.get(raw.slice(0, colon)) + ": " + nativeMessage(raw.slice(colon + 2));
  }
  if (currentLang === "ja") {
    return raw
      .replace(/^设备 (.+) 的同步文件无法解密$/, "端末 $1 の同期ファイルを復号できません")
      .replace(/^设备 (.+) 的记录格式无效$/, "端末 $1 の記録形式が無効です")
      .replace(/^无法读取 (.+?)：/, "$1 を読み込めません：")
      .replace(/^无法保存 (.+?)：/, "$1 を保存できません：")
      .replace(/^HTTP (\d+)，稍后自动重试$/, "HTTP $1（後ほど自動再試行します）")
      .replace(/^WebDAV 返回 HTTP (\d+)$/, "WebDAV が HTTP $1 を返しました");
  }
  return raw
    .replace(/^设备 (.+) 的同步文件无法解密$/, "Could not decrypt the sync file for device $1")
    .replace(/^设备 (.+) 的记录格式无效$/, "Invalid entry format for device $1")
    .replace(/^无法读取 (.+?)：/, "Could not read $1: ")
    .replace(/^无法保存 (.+?)：/, "Could not save $1: ")
    .replace(/^HTTP (\d+)，稍后自动重试$/, "HTTP $1. Will retry automatically")
    .replace(/^WebDAV 返回 HTTP (\d+)$/, "WebDAV returned HTTP $1");
}

export function getLang() {
  return currentLang;
}

export function isEn() {
  return currentLang === "en";
}

export function isJa() {
  return currentLang === "ja";
}

export function localeTag() {
  if (currentLang === "en") return "en-US";
  if (currentLang === "ja") return "ja-JP";
  return "zh-CN";
}

export function setLang(lang) {
  currentLang = normalizeLang(lang);
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentLang === "zh" ? "zh-CN" : currentLang;
    document.documentElement.dataset.lang = currentLang;
  }
  return currentLang;
}

export function t(key) {
  return DICT[currentLang]?.[key] ?? DICT.zh[key] ?? key;
}

export function mLabel(m) {
  if (currentLang === "en") return m.labelEn;
  if (currentLang === "ja") return m.labelJa;
  return m.label;
}

export function mShort(m) {
  if (currentLang === "en") return m.shortEn;
  if (currentLang === "ja") return m.shortJa;
  return m.short;
}

export function mCompact(m) {
  if (currentLang === "en") return m.compactEn;
  if (currentLang === "ja") return m.compactJa;
  return m.compact;
}

export function mLevels(m) {
  if (currentLang === "en") return m.levelsEn;
  if (currentLang === "ja") return m.levelsJa;
  return m.levels;
}

export function fmtCount(n) {
  if (currentLang === "en") return `${n} ${n === 1 ? "entry" : "entries"}`;
  if (currentLang === "ja") return `${n} 件`;
  return `${n} 条`;
}

export function fmtTotalCount(n) {
  if (currentLang === "en") return `${n} ${n === 1 ? "entry" : "entries"}`;
  if (currentLang === "ja") return `計 ${n} 件`;
  return `共 ${n} 条`;
}

export function fmtDays(n) {
  if (currentLang === "en") return `${n} ${n === 1 ? "day" : "days"}`;
  if (currentLang === "ja") return `${n} 日`;
  return `${n} 天`;
}

const ZH_AGE_NUMBERS = ["", "一", "两", "三", "四", "五", "六", "七"];
const ZH_AGE_UNITS = { day: "天", week: "周", month: "个月" };

export function fmtRecordAgo(count, unit) {
  if (count === 0) return t("stat.latestToday");
  if (currentLang === "zh") return ZH_AGE_NUMBERS[count] + ZH_AGE_UNITS[unit] + "前";
  return new Intl.RelativeTimeFormat(localeTag()).format(-count, unit);
}

export function fmtLastRecordedAt({ days, year, month, day, sameYear, time }) {
  if (currentLang === "en") {
    if (days === 0) return `Logged today at ${time}`;
    if (days === 1) return `Logged yesterday at ${time}`;
    if (days === 2) return `Logged 2 days ago at ${time}`;
    const date = sameYear ? `${MONTHS_EN[month]} ${day}` : `${MONTHS_EN[month]} ${day}, ${year}`;
    return `Logged ${date} at ${time}`;
  }
  if (currentLang === "ja") {
    if (days === 0) return `今日 ${time} に記録`;
    if (days === 1) return `昨日 ${time} に記録`;
    if (days === 2) return `一昨日 ${time} に記録`;
    const date = sameYear ? `${month + 1}月${day}日` : `${year}年${month + 1}月${day}日`;
    return `${date} ${time} に記録`;
  }
  if (days === 0) return `今日记录于 ${time}`;
  if (days === 1) return `昨日记录于 ${time}`;
  if (days === 2) return `前日记录于 ${time}`;
  const date = sameYear ? `${month + 1}月${day}日` : `${year}年${month + 1}月${day}日`;
  return `${date}记录于 ${time}`;
}

export function fmtCoverage(n) {
  if (currentLang === "en") return `${n} ${n === 1 ? "day" : "days"} covered`;
  if (currentLang === "ja") return `${n} 日記録`;
  return `覆盖 ${n} 天`;
}

export function fmtVsPrev(prev) {
  if (currentLang === "en") return `vs ${prev}`;
  if (currentLang === "ja") return `${prev}比`;
  return `较${prev}`;
}

export function currentPeriodName(view) {
  if (currentLang === "en") {
    return { week: "This Week", month: "This Month", year: "This Year" }[view];
  }
  if (currentLang === "ja") {
    return { week: "今週", month: "今月", year: "今年" }[view];
  }
  return { week: "本周", month: "本月", year: "本年" }[view];
}

export function trendViewTitle(view, isMobile) {
  if (!isMobile) return t("trend.title");
  if (currentLang === "en") {
    return { week: "Weekly", month: "Monthly", year: "Yearly" }[view];
  }
  if (currentLang === "ja") {
    return { week: "週次推移", month: "月次推移", year: "年次推移" }[view];
  }
  return { week: "周走势", month: "月走势", year: "年走势" }[view];
}

export function fmtDateline(d) {
  if (currentLang === "en") {
    return `${WEEKDAYS_EN[d.getDay()]}, ${MONTHS_EN[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  }
  if (currentLang === "ja") {
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAYS_JA[d.getDay()]}）`;
  }
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 周${WEEKDAYS_ZH[d.getDay()]}`;
}

export function fmtWeekday(dayIdx) {
  if (currentLang === "en") return WEEKDAYS_EN[dayIdx];
  if (currentLang === "ja") return WEEKDAYS_JA[dayIdx];
  return `周${WEEKDAYS_ZH[dayIdx]}`;
}

export function fmtPeriodWeekday(dayIdx) {
  if (currentLang === "en") return WEEKDAYS_EN[dayIdx];
  if (currentLang === "ja") return `${WEEKDAYS_JA[dayIdx]}曜`;
  return `周${WEEKDAYS_ZH[dayIdx]}`;
}

export function fmtRelativeWeekSubmit({ weekDiff, dayIdx, md, ymd, crossYear, hm }) {
  const datePart = crossYear ? ymd : md;
  if (currentLang === "en") {
    const wd = WEEKDAYS_EN[dayIdx];
    if (weekDiff === 0) return { full: `This ${wd} ${hm}`, compact: [`This ${wd}`, hm] };
    if (weekDiff === 1) return { full: `Next ${wd} ${hm}`, compact: [`Next ${wd}`, hm] };
    if (weekDiff === -1) return { full: `Prev ${wd} ${hm}`, compact: [`Prev ${wd}`, hm] };
    return { full: `Cross-wk ${datePart} ${hm}`, compact: ["Cross-wk", hm] };
  }
  if (currentLang === "ja") {
    const wd = WEEKDAYS_JA[dayIdx];
    if (weekDiff === 0) return { full: `今週${wd} ${hm}`, compact: [`今週${wd}`, hm] };
    if (weekDiff === 1) return { full: `翌週${wd} ${hm}`, compact: [`翌週${wd}`, hm] };
    if (weekDiff === -1) return { full: `前週${wd} ${hm}`, compact: [`前週${wd}`, hm] };
    return { full: `週跨ぎ ${datePart} ${hm}`, compact: ["週跨ぎ", hm] };
  }
  const wd = WEEKDAYS_ZH[dayIdx];
  if (weekDiff === 0) return { full: `本周${wd} ${hm}`, compact: [`本周${wd}`, hm] };
  if (weekDiff === 1) return { full: `下周${wd} ${hm}`, compact: [`下周${wd}`, hm] };
  if (weekDiff === -1) return { full: `上周${wd} ${hm}`, compact: [`上周${wd}`, hm] };
  return { full: `跨周 ${datePart} ${hm}`, compact: [`跨周${wd}`, hm] };
}

export function fmtMonth(mo) {
  return currentLang === "en" ? MONTHS_EN[mo - 1] : `${mo}月`;
}

export function fmtLastSynced(ts) {
  const when = new Date(ts).toLocaleString(localeTag());
  if (currentLang === "en") return `Last synced ${when}`;
  if (currentLang === "ja") return `最終同期 ${when}`;
  return `上次同步 ${when}`;
}

export function fmtSyncPausedDelete(count) {
  if (currentLang === "en") return `Sync paused: ${count} local entries pending deletion. Click Sync Now to confirm.`;
  if (currentLang === "ja") return `同期を一時停止しました。${count} 件の記録が削除待ちです。「今すぐ同期」で確認してください。`;
  return `同步已暂停，有 ${count} 条记录待删除。点击立即同步以确认。`;
}

export function fmtSyncConfirmDelete(count) {
  if (currentLang === "en") return `This sync will delete ${count} local entries. Continue?`;
  if (currentLang === "ja") return `この同期で本端末の記録 ${count} 件を削除します。続行しますか？`;
  return `此次同步将删除本机 ${count} 条记录。继续吗？`;
}

export function fmtBackupErrNote(errText) {
  if (currentLang === "en") return `Saved (${nativeMessage(errText)})`;
  if (currentLang === "ja") return `保存済み（${nativeMessage(errText)}）`;
  return `存档已保存，${errText}`;
}

export function fmtOpenDirPath(dir) {
  if (currentLang === "en") return `Open data folder: ${dir}`;
  if (currentLang === "ja") return `保存フォルダを開く：${dir}`;
  return `打开存档位置：${dir}`;
}

export function fmtOpFailed(op, err) {
  const detail = currentLang === "zh" ? String(err) : nativeMessage(err);
  const labels = {
    save: { zh: "保存失败：", en: "Save failed: ", ja: "保存失敗：" },
    open: { zh: "打开失败：", en: "Open failed: ", ja: "オープン失敗：" },
    export: { zh: "导出失败：", en: "Export failed: ", ja: "書き出し失敗：" },
    import: { zh: "导入失败：", en: "Import failed: ", ja: "読み込み失敗：" }
  };
  return `${labels[op][currentLang]}${detail}`;
}

export function fmtImportSummary(addedNew, restored, skipped, updated = 0) {
  if (currentLang === "en") return `Imported ${addedNew}, restored ${restored}${updated ? `, dates updated ${updated}` : ""} (skipped ${skipped})`;
  if (currentLang === "ja") return `${addedNew} 件を読み込み、${restored} 件を復元${updated ? `、${updated} 件の日付を更新` : ""}（${skipped} 件スキップ）`;
  return `导入 ${addedNew} 条，恢复 ${restored} 条${updated ? `，更新 ${updated} 条日期` : ""}（跳过 ${skipped} 条）`;
}

export function fmtMissingMetrics(metrics) {
  if (currentLang === "en") return `Unselected: ${metrics.map(mShort).join(", ")}`;
  if (currentLang === "ja") return `未選択：${metrics.map(mShort).join("・")}`;
  return `尚未选择：${metrics.map(m => m.short).join("、")}`;
}

export function fmtSavedAt(timeStr) {
  if (currentLang === "en") return `Saved ${timeStr}`;
  if (currentLang === "ja") return `記録済み ${timeStr}`;
  return `已记录 ${timeStr}`;
}

export function fmtEntryDayOption(d) {
  const m = d.getMonth() + 1;
  const day = d.getDate();
  if (currentLang === "en") return `${MONTHS_EN[d.getMonth()]} ${day} · ${WEEKDAYS_EN[d.getDay()]}`;
  if (currentLang === "ja") return `${m}月${day}日（${WEEKDAYS_JA[d.getDay()]}）`;
  return `${m}月${day}日 周${WEEKDAYS_ZH[d.getDay()]}`;
}

export function fmtDeletePrompt(dt) {
  if (currentLang === "en") return `Delete entry from ${dt}?`;
  if (currentLang === "ja") return `${dt} の記録を削除しますか？`;
  return `删除 ${dt} 的这条记录？`;
}

export function fmtPickPeriodAria(p) {
  if (currentLang === "en") return `Select period, ${p.label}${p.sub ? " " + p.sub : ""}`;
  if (currentLang === "ja") return `期間を選択、${p.label}${p.sub ? " " + p.sub : ""}`;
  return `选择历史周期，${p.label} ${p.sub}`;
}

export function fmtDailyAvgTip(label, meanStr, count) {
  if (currentLang === "en") return `${label} avg ${meanStr} (${fmtCount(count)})`;
  if (currentLang === "ja") return `${label} 日平均 ${meanStr}（${count} 件）`;
  return `${label} 日均 ${meanStr}（${count} 条）`;
}

export function fmt14dTrendAria(label) {
  if (currentLang === "en") return `${label} 14-day trend`;
  if (currentLang === "ja") return `${label} 直近14日推移`;
  return `${label} 近 14 日走势`;
}

export function fmt7dAvg(valStr) {
  if (currentLang === "en") return `7d avg ${valStr}`;
  if (currentLang === "ja") return `直近7日平均 ${valStr}`;
  return `近 7 日均值 ${valStr}`;
}

export function fmt7dBaselineTitle(valStr) {
  if (currentLang === "en") return `7-day baseline avg ${valStr}`;
  if (currentLang === "ja") return `直近7日基準平均 ${valStr}`;
  return `近 7 日基线均值 ${valStr}`;
}

export function fmtHeroSub(mStr, pStr, aStr) {
  if (currentLang === "en") return `Mental ${mStr} · Physical ${pStr} · Negative ${aStr}`;
  if (currentLang === "ja") return `精神 ${mStr} · 身体 ${pStr} · ネガ ${aStr}`;
  return `精神 ${mStr} · 身体 ${pStr} · 负面 ${aStr}`;
}

export function fmtCompositeTip(vStr, count, mStr, pStr, aStr) {
  if (currentLang === "en") return `State Index ${vStr} (${fmtCount(count)}) · Mental ${mStr} / Physical ${pStr} / Negative ${aStr}`;
  if (currentLang === "ja") return `状態指数 ${vStr}（${count} 件）· 精神 ${mStr} / 身体 ${pStr} / ネガ ${aStr}`;
  return `状态指数 ${vStr}（${count} 条）· 精神 ${mStr} / 身体 ${pStr} / 负面 ${aStr}`;
}

export function fmtFreqTip(n, future) {
  if (n) {
    if (currentLang === "en") return fmtCount(n);
    if (currentLang === "ja") return `${n} 件`;
    return `${n} 条记录`;
  }
  if (future) return t("trend.upcoming");
  if (currentLang === "en") return "0 entries";
  if (currentLang === "ja") return "0 件";
  return "0 条记录";
}

export function fmtDistTipHead(short, level, levelName) {
  if (currentLang === "en") return `${short} · L${level} (${levelName})`;
  if (currentLang === "ja") return `${short} · レベル${level}（${levelName}）`;
  return `${short} · ${level} 档（${levelName}）`;
}

export function fmtDistTipBody(count, pctStr) {
  if (currentLang === "en") return `${fmtCount(count)} (${pctStr}%)`;
  if (currentLang === "ja") return `${count} 件（${pctStr}%）`;
  return `${count} 条（${pctStr}%）`;
}

export function fmtDistAria(m, counts, levels) {
  if (currentLang === "en") return `${mLabel(m)}, ` + counts.map((n, j) => `${levels[j]} ${n}`).join(", ");
  if (currentLang === "ja") return `${mLabel(m)}、` + counts.map((n, j) => `${levels[j]} ${n} 件`).join("、");
  return `${m.label}，` + counts.map((n, j) => `${levels[j]} ${n} 条`).join("，");
}

export function fmtCorrTitle(val, n) {
  if (val != null) {
    if (currentLang === "en") return `Pearson correlation r = ${val} (sample size n = ${n})`;
    if (currentLang === "ja") return `ピアソン相関係数 r = ${val}（有効サンプル n = ${n}）`;
    return `皮尔逊相关系数 r = ${val}（有效样本 n = ${n}）`;
  }
  if (currentLang === "en") return `Insufficient sample (n = ${n}; requires at least 3 active buckets with variance)`;
  if (currentLang === "ja") return `有効サンプル不足（現在 n = ${n}、変動のある期間が3つ以上必要）`;
  return `有效样本不足（当前 n = ${n}，需至少 3 个有记录周期且存在波动）`;
}

export function fmtMetricChartAria(title, view, chartType = "") {
  if (chartType === "bar") {
    if (currentLang === "en") return { week: `${title} weekly bar trend`, month: `${title} monthly bar trend`, year: `${title} yearly bar trend` }[view];
    if (currentLang === "ja") return { week: `${title} 週次棒推移`, month: `${title} 月次棒推移`, year: `${title} 年次棒推移` }[view];
    return { week: `${title} 周柱状走势`, month: `${title} 月柱状走势`, year: `${title} 年柱状走势` }[view];
  }
  if (view === "year" && chartType === "line") {
    if (currentLang === "en") return `${title} yearly line trend`;
    if (currentLang === "ja") return `${title} 年次折れ線推移`;
    return `${title} 年折线走势`;
  }
  if (currentLang === "en") {
    return { week: `${title} weekly trend`, month: `${title} monthly trend`, year: `${title} yearly stripe trend` }[view];
  }
  if (currentLang === "ja") {
    return { week: `${title} 週次推移`, month: `${title} 月次推移`, year: `${title} 年次ストライプ推移` }[view];
  }
  return { week: `${title} 周走势`, month: `${title} 月走势`, year: `${title} 年条纹走势` }[view];
}

export function fmtDayWeekdayHead(dateKey, weekday) {
  return currentLang === "en" ? `${dateKey} (${weekday})` : `${dateKey}（${weekday}）`;
}

export function fmtLevelScore(levelName, score) {
  return currentLang === "en" ? `${levelName} (${score})` : `${levelName}（${score}）`;
}

export function fmtWeekDayTip(levels, rows, min, max, mean) {
  const n = rows.length;
  if (n === 1) return fmtLevelScore(levels[min - 1], min);
  if (currentLang === "en") {
    if (min === max) return `${levels[min - 1]} (${min}, ${fmtCount(n)})`;
    return `Avg ${mean.toFixed(2)} · Range ${min}–${max} (${fmtCount(n)})`;
  }
  if (currentLang === "ja") {
    if (min === max) return `${levels[min - 1]}（${min}、計 ${n} 件）`;
    return `日平均 ${mean.toFixed(2)} · 範囲 ${min}–${max}（${n} 件）`;
  }
  if (min === max) return `${levels[min - 1]}（${min}，共 ${n} 条）`;
  return `日均 ${mean.toFixed(2)} · 区间 ${min}–${max}（${n} 条）`;
}

export function fmtAvgCountTip(vStr, count) {
  if (currentLang === "en") return `Avg ${vStr} (${fmtCount(count)})`;
  if (currentLang === "ja") return `日平均 ${vStr}（${count} 件）`;
  return `日均 ${vStr}（${count} 条）`;
}

export function applyStaticI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach(node => {
    node.textContent = t(node.dataset.i18n);
  });
  root.querySelectorAll("[data-i18n-title]").forEach(node => {
    node.title = t(node.dataset.i18nTitle);
  });
  root.querySelectorAll("[data-i18n-aria]").forEach(node => {
    node.setAttribute("aria-label", t(node.dataset.i18nAria));
  });
}
