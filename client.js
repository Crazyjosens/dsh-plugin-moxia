window.__ModuleLoader__.load({
  id: 'dsh-plugin-moxia',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { Fragment, useEffect, useMemo, useRef, useState } = React

    const PACKAGE = 'dsh-plugin-moxia'
    const CHANNEL = '/dsh-plugin-moxia'
    const NS = 'novelMaterials'
    const STATUSES = ['draft', 'ready', 'used']
    const LEVELS = ['scene', 'arc', 'book']
    const LEVEL_TABS = ['book', 'arc', 'scene']
    const STAGES = ['开局', '上升', '冲突', '转折', '高潮', '收束', '通用']
    const STORY_STAGES = ['开局', '上升', '冲突', '转折', '高潮', '收束']
    const HOOK_POSITIONS = ['章首', '章中', '章末', '跨章']
    const TAG_GROUPS = [
      { label: '情绪与关系', tags: ['暧昧', '吃醋', '修罗场', '反差', '嘴硬心软', '边界感', '孤独', '童年创伤', '信任崩塌', '告白', '情敌', '女追男'] },
      { label: '冲突与桥段', tags: ['信息差', '误会', '打脸', '反杀', '英雄救美', '身份反转', '权力反转', '反套路', '契约', '赌约', '同居', '假系统'] },
      { label: '结构与风格', tags: ['日常细节', '伏笔', '章末钩子', '长线换挡', '轻喜剧', '爽点'] },
    ]
    const TAG_VOCABULARY = TAG_GROUPS.flatMap(group => group.tags)
    const CHARACTER_TAGS = ['暧昧', '吃醋', '修罗场', '反差', '嘴硬心软', '边界感', '孤独', '童年创伤', '信任崩塌', '告白', '情敌', '女追男']
    const HOOK_TAGS = ['伏笔', '章末钩子', '长线换挡']

    const ZH = {
      'tab.title': '墨匣',
      'studio.tabTitle': '作品创作',
      'nav.materials': '素材库',
      'nav.studio': '作品创作',
      'nav.label': '墨匣功能分区',
      'guide.description': '积累并拆解素材，管理作品、大纲、正文版本与长篇记忆，在创作工作台中完成写稿、审稿与导出',
      'header.add': '新增素材',
      'header.random': '随机灵感',
      'header.refresh': '刷新',
      'header.count': '共 {count} 张',
      'header.workspace': '工作区：{title}',
      'header.fileHint': '保存在工作区 {file}，会话中的 AI 可直接读取',
      'header.results': '显示 {shown} / {total} 张',
      'search.placeholder': '搜索标题、摘句、技法、来源…',
      'filter.type': '全部类型',
      'filter.tag': '全部标签',
      'filter.status': '全部状态',
      'filter.clear': '清除筛选',
      'filter.uncategorized': '未分类',
      'status.draft': '待整理',
      'status.ready': '可用',
      'status.used': '已用',
      'stats.title': '类型与标签统计',
      'stats.types': '类型',
      'stats.tags': '标签',
      'stats.empty': '暂无',
      'stats.statusLine': '待整理 {draft} · 可用 {ready} · 已用 {used}',
      'stats.hint': '点击类型或标签即可筛选',
      'card.edit': '编辑',
      'card.delete': '删除',
      'card.confirmDelete': '确认删除',
      'card.cancel': '取消',
      'card.expand': '展开详情',
      'card.collapse': '收起详情',
      'card.updatedAt': '更新于 {date}',
      'card.source': '来源信息',
      'card.breakdown': '场景拆解',
      'card.variation': '自己的变体',
      'card.excerpt': '短摘句',
      'card.tags': '标签',
      'card.sourceTitle': '书名 / 作品',
      'card.sourceAuthor': '作者',
      'card.sourceLocation': '章节 / 位置',
      'card.sourceNote': '来源备注',
      'card.noDetails': '暂无更多内容',
      'field.goal': '目标',
      'field.obstacle': '阻碍',
      'field.cost': '代价',
      'field.informationGap': '信息差',
      'field.emotionalBeat': '情绪节拍',
      'field.technique': '可借鉴技法',
      'inspiration.title': '灵感卡',
      'inspiration.again': '再抽一张',
      'inspiration.close': '收起',
      'inspiration.fromFiltered': '从当前筛选结果中抽取',
      'inspiration.fromAll': '从全部素材中抽取',
      'empty.title': '素材库还是空的',
      'empty.body': '记录第一张拆书素材卡：来源、场景拆解、自己的变体，之后就能按层级、标签和适用阶段检索，也能随机抽一张找灵感。',
      'empty.action': '新增第一张素材卡',
      'empty.archivedTitle': '归档里还没有素材卡',
      'empty.trashTitle': '回收站是空的',
      'empty.backActive': '回到在库',
      'empty.levelArchivedTitle': '这个层级的归档里还没有素材卡',
      'empty.levelTrashTitle': '这个层级的回收站里没有素材卡',
      'empty.levelBodyInactive': '换一个层级标签页看看，或回到在库继续使用素材卡。',
      'noResults.title': '没有符合筛选条件的素材卡',
      'noResults.body': '换个关键词，或清除筛选后再试。',
      'noResults.clear': '清除筛选',
      'loading': '正在读取素材库…',
      'error.load': '读取素材库失败：{message}',
      'error.retry': '重试',
      'error.save': '保存失败：{message}',
      'error.delete': '删除失败：{message}',
      'error.unknown': '未知错误',
      'form.createTitle': '新增素材卡',
      'form.editTitle': '编辑素材卡',
      'form.back': '返回素材库',
      'form.cancel': '取消',
      'form.save': '保存',
      'form.saving': '保存中…',
      'form.title': '标题',
      'form.titlePlaceholder': '给这张素材卡起个名字',
      'form.titleRequired': '请填写标题',
      'form.type': '类型',
      'form.typePlaceholder': '如：场景 / 角色 / 悬念',
      'form.status': '状态',
      'form.tags': '标签',
      'form.tagsHint': '从下方受控词表中选择；人名、地名、机构名、作品名和单次事件不能作为标签。',
      'form.stage': '适用阶段',
      'form.stageHint': '可多选；不选或选「通用」表示任何阶段都能用。',
      'form.tagsLegacy': '这些旧标签不在受控词表内，请点击移除后再保存：',
      'form.tagsBlocked': '还有不在受控词表内的旧标签，请先移除（人名、地名等不能作为标签）。',
      'form.sourceSection': '来源信息',
      'form.sourceTitle': '书名 / 作品',
      'form.sourceAuthor': '作者',
      'form.sourceLocation': '章节 / 页码 / 位置',
      'form.sourceNote': '来源备注',
      'form.breakdownSection': '场景拆解',
      'form.breakdownHint': '可选；哪一项有想法就写哪一项',
      'form.goal': '目标',
      'form.obstacle': '阻碍',
      'form.cost': '代价',
      'form.informationGap': '信息差',
      'form.emotionalBeat': '情绪节拍',
      'form.technique': '可借鉴技法',
      'form.variation': '自己的变体',
      'form.variationPlaceholder': '如果换到自己的故事里，可以怎样改写？',
      'form.excerpt': '短摘句（可选）',
      'form.excerptPlaceholder': '一句原文摘录',
      'header.import': '导入 TXT',
      'import.title': '导入 TXT',
      'import.back': '返回素材库',
      'import.file': 'TXT 文件',
      'import.fileHint': '支持 UTF-8 / GBK / UTF-16 编码；原始文件会保存在当前工作区根目录。',
      'import.fileChoose': '选择 TXT 文件…',
      'import.fileNone': '尚未选择文件',
      'import.bookTitle': '书名',
      'import.bookTitlePlaceholder': '默认取文件名，可修改',
      'import.author': '作者（可选）',
      'import.note': '来源备注（可选）',
      'import.notePlaceholder': '如：公版书 / 作者授权 / 网上免费公开文本',
      'import.targets': '导入后生成',
      'import.cards': '拆书素材卡（进入「待整理」）',
      'import.skill': '写作 skill（可点名调用）',
      'import.skillHint': 'skill 以原书书名为标题；DSH 调用名只支持小写英文/数字/连字符，中文书名自动转拼音。skill 会包含语言风格和「大纲结构」（卷/阶段划分、主线升级阶梯、套路组合顺序）两部分。拆解的素材卡也会区分全书大纲、卷级套路和场景三层。',
      'import.confirm': '我确认有权使用这份文本（公版、作者授权或公开许可）。',
      'import.submit': '提交导入',
      'import.submitting': '导入中…',
      'import.error': '导入失败：{message}',
      'import.needFile': '请选择一个 TXT 文件。',
      'import.needTarget': '请至少勾选「素材卡」或「skill」中的一项。',
      'import.needConfirm': '请先确认有权使用这份文本。',
      'import.needTitle': '请填写书名。',
      'import.tooLarge': '文件超过 30 MB 上限。',
      'import.done': '已导入《{title}》。对我说「拆解《{title}》」，我会按提交时的选择生成。',
      'source.title': '已导入 TXT',
      'source.pending': '待拆解',
      'source.processing': '拆解中',
      'source.done': '已拆解',
      'source.failed': '失败',
      'source.cards': '素材卡',
      'source.skill': 'skill',
      'source.skillSlug': '调用名：{slug}',
      'source.cardCount': '已生成 {count} 张卡',
      'source.hint': '导入后对我说「拆解《书名》」，我会读取文本并按提交时的选项生成。',
      'header.docHint': '素材文档：{file}',
      'filter.level': '全部层级',
      'level.scene': '场景桥段',
      'level.arc': '卷级阶段',
      'level.book': '全书大纲',
      'form.level': '层级',
      'source.copyPrompt': '复制拆解指令',
      'source.copied': '已复制拆解指令，粘贴到对话框发送即可。',
      'source.remove': '移除记录',
      'source.confirmRemove': '确认移除记录',
      'source.cancelRemove': '取消',
      'source.removeHint': '移除记录会删除内部阅读副本，但保留根目录原 TXT 和已生成的素材卡。',
      'filter.scope': '适用题材（全部）',
      'filter.useCount': '使用次数（全部）',
      'useFilter.unused': '未用过（0 次）',
      'useFilter.light': '用过 1–2 次',
      'useFilter.heavy': '用过 3 次及以上',
      'filter.rating': '评分（全部）',
      'filter.ratingUnrated': '只看未评分',
      'filter.ratingMin': '{n} 星及以上',
      'sort.updated': '最近更新',
      'sort.rating': '评分从高到低',
      'sort.useDesc': '使用次数从多到少',
      'sort.useAsc': '使用次数从少到多',
      'filter.sort': '排序',
      'form.scope': '适用题材',
      'form.scopePlaceholder': '如：玄幻 / 古言；留空表示通用',
      'form.scopeHint': '留空表示通用（任何题材都能用）；填具体题材后只在对应题材的书里优先推荐',
      'form.rating': '评分',
      'form.ratingNone': '未评分',
      'form.usageLog': '使用记录（每行一条，格式：第X章｜备注）',
      'form.usageLogHint': '行数即使用次数；修改这里会同步使用次数。例如：第12章｜当众翻盘',
      'card.useCount': '使用 {count} 次',
      'card.rateLabel': '评 {n} 星',
      'card.rateCancel': '取消评分',
      'card.rateHint': '点星打分，再点当前星级取消评分',
      'card.useOnce': '+1 使用',
      'card.undoUse': '-1',
      'card.markReady': '标为可用',
      'header.combo': '组合灵感',
      'header.manage': '管理',
      'manage.view': '视图',
      'manage.legacyTags': '有 {tags} 个旧标签（涉及 {cards} 张卡）不在受控词表内，待确认迁移方案后清理。',
      'empty.levelTitle': '这个层级还没有素材卡',
      'empty.levelBody': '换一个层级标签页，或新增一张这一层的素材卡。',
      'filter.statusAll': '全部',
      'filter.tagsLabel': '标签（同时包含）',
      'filter.more': '更多筛选',
      'filter.showAllTags': '更多标签',
      'filter.hideAllTags': '收起标签',
      'header.tagMerge': '标签整理',
      'header.backup': '导出备份',
      'header.restore': '导入备份',
      'header.coolAvoid': '避开最近',
      'header.coolChapters': '{n} 章内',
      'header.coolingHint': '避开最近使用过的素材卡',
      'inspiration.useForPlan': '复制用卡指令',
      'inspiration.copySingleMsg': '请结合我当前小说的世界观、角色和上下文，参考这张素材卡给我一个本章方案：标题《{title}》，id={id}，可借鉴技法={technique}',
      'inspiration.copiedPrompt': '已复制指令，粘贴到对话框发送即可让我按它出方案。',
      'draw.emptyPool': '当前筛选或「避开最近」条件下没有可抽的卡。',
      'combo.title': '组合灵感（按阶段）',
      'combo.slotArc': '阶段框架（卷级）',
      'combo.slot0': '冲突 / 桥段',
      'combo.slot1': '角色 / 情绪',
      'combo.slot2': '钩子 / 转折',
      'combo.stage': '当前阶段',
      'combo.hookPosition': '钩子位置',
      'combo.pos0': '章首',
      'combo.pos1': '章中',
      'combo.pos2': '章末',
      'combo.pos3': '跨章',
      'combo.bookConstraint': '全书约束',
      'combo.fromStage': '只从「{stage}」阶段、且层级匹配的素材中抽取',
      'combo.missingArc': '这个阶段还没有可用的卷级阶段卡。',
      'combo.missingSlot': '这个阶段还没有合适的「{slot}」场景素材。',
      'combo.needComplete': '阶段框架和三个场景槽都齐了才能复制。',
      'combo.swap': '换这张',
      'combo.againAll': '整组重抽',
      'combo.copyAll': '复制这套组合',
      'combo.close': '收起组合',
      'combo.prompt': '请结合我当前小说的世界观、角色、前文和章纲，按下面这个「使用阶段」把素材组合成这一章的具体方案（先给章纲，不要直接写正文）：\n\n当前阶段：{stage}\n钩子位置：{position}\n{bookLine}\n阶段框架（卷级）：《{arcTitle}》（id={arcId}）——阶段目标/技法：{arcTech}\n1.【冲突/桥段】《{t1}》（id={id1}）：{tech1}\n2.【角色/情绪】《{t2}》（id={id2}）：{tech2}\n3.【钩子/转折】《{t3}》（id={id3}）：{tech3}\n\n要求：先交代这一章在当前阶段里的位置和阶段目标，再分别说明冲突、角色情绪、钩子如何服务这个阶段；不要照搬原书角色、地名或情节。',
      'tagMerge.title': '标签合并 / 改名',
      'tagMerge.hint': '勾选要合并的标签（选 1 个即改名，选多个即合并），再填写受控词表里的目标标签名。',
      'tagMerge.selectedCount': '已选 {n} 个标签',
      'tagMerge.targetLabel': '合并为标签名（必须在受控词表内）',
      'tagMerge.targetPlaceholder': '如：打脸',
      'tagMerge.affected': '将影响 {n} 张卡',
      'tagMerge.submit': '执行合并',
      'tagMerge.empty': '还没有标签',
      'tagMerge.needSelection': '请至少勾选一个标签，并填写目标标签名。',
      'tagMerge.noop': '目标标签与原来的标签一样，不需要合并。',
      'tagMerge.done': '已处理标签，共更新 {count} 张卡。',
      'backup.exportDone': '已导出 {count} 张卡的备份文件（保存在下载目录）。',
      'backup.exportError': '导出备份失败：{message}',
      'backup.importDone': '合并导入完成：新增 {imported} 张，跳过重复或无效 {skipped} 张。',
      'backup.importError': '导入备份失败：{message}',
      'stats.scoreLine': '平均评分 {avg}（已评 {rated} 张）· 未用过 {unused} 张',
      'stats.levelLine': '全书大纲 {book} · 卷级套路 {arc} · 场景 {scene}',
      'sort.relevance': '相关度优先',
      'form.protectedHint': '评分与使用记录请在卡片上操作；保存内容不会重置评分、累计次数或历史时间。',
      'card.archive': '归档',
      'card.unarchive': '恢复到在库',
      'card.restoreTrash': '从回收站恢复',
      'card.trash': '移到回收站',
      'view.active': '在库',
      'view.archived': '归档',
      'view.trash': '回收站',
      'header.fullBackup': '完整备份',
      'header.restorePanel': '恢复备份',
      'backup.fullDone': '已创建完整备份：{id}（{files} 个文件）',
      'backup.fullError': '完整备份失败：{message}',
      'restore.title': '完整备份与恢复',
      'restore.choose': '选择备份',
      'restore.mode': '恢复模式',
      'restore.merge': '合并导入（保留现有数据，冲突不覆盖）',
      'restore.replace': '替换恢复（用备份替换素材库与冲突文件）',
      'restore.preview': '生成恢复预览',
      'restore.apply': '确认应用此恢复',
      'restore.close': '返回',
      'restore.empty': '还没有备份。先点「完整备份」。',
      'restore.hint': '恢复前会自动备份当前数据；先预览再应用。备份仅保存在本机。',
      'restore.summary': '文件：新建 {create} · 相同 {same} · 覆盖 {overwrite} · 冲突保留 {conflict}；卡片恢复 {cardsRestore}，保留现状 {cardsKeepCurrent}，来源恢复 {sourcesRestore}。',
      'restore.applied': '恢复完成，共 {cards} 张卡、{sources} 个来源。',
      'restore.planExpired': '预览已过期或数据已变化，请重新生成预览。',
      'task.progress': '进度 {percent}% · {phase}',
      'task.cancel': '取消拆解',
      'task.retry': '重置为待拆解',
      'task.coverage': '阅读范围：{summary}',
      'task.error': '失败原因：{message}',
      'source.rightsOk': '已记录使用权确认',
      'form.saveConflict': '保存冲突：这张卡已被其他窗口或 AI 修改，请刷新后重试。',
      'notice.searchRelevance': '正在按相关度检索…',
    }

    const EN = {
      'tab.title': 'Moxia',
      'studio.tabTitle': 'Writing studio',
      'nav.materials': 'Materials',
      'nav.studio': 'Writing studio',
      'nav.label': 'Moxia sections',
      'guide.description': 'Collect and deconstruct material cards; manage novels, outlines, drafts and long-term memory; run the writing, review and export workbench',
      'header.add': 'New card',
      'header.random': 'Random card',
      'header.refresh': 'Refresh',
      'header.count': '{count} cards',
      'header.workspace': 'Workspace: {title}',
      'header.fileHint': 'Saved in this workspace at {file}; the session AI can read it directly',
      'header.results': 'Showing {shown} of {total}',
      'search.placeholder': 'Search titles, excerpts, techniques, sources…',
      'filter.type': 'All types',
      'filter.tag': 'All tags',
      'filter.status': 'All statuses',
      'filter.clear': 'Clear filters',
      'filter.uncategorized': 'Uncategorized',
      'status.draft': 'Inbox',
      'status.ready': 'Ready',
      'status.used': 'Used',
      'stats.title': 'Type and tag stats',
      'stats.types': 'Types',
      'stats.tags': 'Tags',
      'stats.empty': 'None yet',
      'stats.statusLine': 'Inbox {draft} · Ready {ready} · Used {used}',
      'stats.hint': 'Click a type or tag to filter',
      'card.edit': 'Edit',
      'card.delete': 'Delete',
      'card.confirmDelete': 'Confirm delete',
      'card.cancel': 'Cancel',
      'card.expand': 'Show details',
      'card.collapse': 'Hide details',
      'card.updatedAt': 'Updated {date}',
      'card.source': 'Source',
      'card.breakdown': 'Scene breakdown',
      'card.variation': 'My variation',
      'card.excerpt': 'Excerpt',
      'card.tags': 'Tags',
      'card.sourceTitle': 'Work',
      'card.sourceAuthor': 'Author',
      'card.sourceLocation': 'Chapter / location',
      'card.sourceNote': 'Source note',
      'card.noDetails': 'No more details yet',
      'field.goal': 'Goal',
      'field.obstacle': 'Obstacle',
      'field.cost': 'Cost',
      'field.informationGap': 'Information gap',
      'field.emotionalBeat': 'Emotional beat',
      'field.technique': 'Technique to borrow',
      'inspiration.title': 'Inspiration card',
      'inspiration.again': 'Draw again',
      'inspiration.close': 'Close',
      'inspiration.fromFiltered': 'Drawn from the current filtered cards',
      'inspiration.fromAll': 'Drawn from all cards',
      'empty.title': 'Your library is empty',
      'empty.body': 'Record your first deconstruction card with its source, scene breakdown, and your own variation. Then filter by level, tags and story stage, or draw a random card for inspiration.',
      'empty.action': 'Add the first card',
      'empty.archivedTitle': 'No archived cards yet',
      'empty.trashTitle': 'Trash is empty',
      'empty.backActive': 'Back to library',
      'empty.levelArchivedTitle': 'No archived cards at this level yet',
      'empty.levelTrashTitle': 'No cards in trash at this level',
      'empty.levelBodyInactive': 'Try another level tab, or go back to the library.',
      'noResults.title': 'No cards match these filters',
      'noResults.body': 'Try another keyword or clear the filters.',
      'noResults.clear': 'Clear filters',
      'loading': 'Loading the material library…',
      'error.load': 'Could not load the library: {message}',
      'error.retry': 'Retry',
      'error.save': 'Could not save: {message}',
      'error.delete': 'Could not delete: {message}',
      'error.unknown': 'Unknown error',
      'form.createTitle': 'New material card',
      'form.editTitle': 'Edit material card',
      'form.back': 'Back to library',
      'form.cancel': 'Cancel',
      'form.save': 'Save',
      'form.saving': 'Saving…',
      'form.title': 'Title',
      'form.titlePlaceholder': 'Name this material card',
      'form.titleRequired': 'Enter a title',
      'form.type': 'Type',
      'form.typePlaceholder': 'e.g. Scene / Character / Mystery',
      'form.status': 'Status',
      'form.tags': 'Tags',
      'form.tagsHint': 'Pick from the controlled vocabulary below. People, places, organisations, titles and one-off events are not tags.',
      'form.stage': 'Applicable stage',
      'form.stageHint': 'Choose any number; empty or "通用" means usable at any stage.',
      'form.tagsLegacy': 'These legacy tags are not in the controlled vocabulary; remove them before saving:',
      'form.tagsBlocked': 'Remove legacy tags outside the controlled vocabulary first (person and place names are not tags).',
      'form.sourceSection': 'Source',
      'form.sourceTitle': 'Work',
      'form.sourceAuthor': 'Author',
      'form.sourceLocation': 'Chapter / page / location',
      'form.sourceNote': 'Source note',
      'form.breakdownSection': 'Scene breakdown',
      'form.breakdownHint': 'Optional; fill only the parts you noticed',
      'form.goal': 'Goal',
      'form.obstacle': 'Obstacle',
      'form.cost': 'Cost',
      'form.informationGap': 'Information gap',
      'form.emotionalBeat': 'Emotional beat',
      'form.technique': 'Technique to borrow',
      'form.variation': 'My variation',
      'form.variationPlaceholder': 'How would you adapt this for your own story?',
      'form.excerpt': 'Short excerpt (optional)',
      'form.excerptPlaceholder': 'A short quote from the source',
      'header.import': 'Import TXT',
      'import.title': 'Import TXT',
      'import.back': 'Back to library',
      'import.file': 'TXT file',
      'import.fileHint': 'UTF-8 / GBK / UTF-16 supported; the original file is kept in the workspace root.',
      'import.fileChoose': 'Choose a TXT file…',
      'import.fileNone': 'No file chosen',
      'import.bookTitle': 'Book title',
      'import.bookTitlePlaceholder': 'Defaults to the file name',
      'import.author': 'Author (optional)',
      'import.note': 'Source note (optional)',
      'import.notePlaceholder': 'e.g. public domain / author-authorized / free public text',
      'import.targets': 'Generate on import',
      'import.cards': 'Deconstruction cards (go to Inbox)',
      'import.skill': 'Writing skill (explicitly invoked)',
      'import.skillHint': 'The skill is named after the book. DSH requires a lowercase ASCII kebab-case id, so Chinese titles are transliterated to pinyin; the original title stays in the skill heading and description.',
      'import.confirm': 'I confirm I have the right to use this text (public domain, author-authorized, or openly licensed).',
      'import.submit': 'Import',
      'import.submitting': 'Importing…',
      'import.error': 'Import failed: {message}',
      'import.needFile': 'Choose a TXT file first.',
      'import.needTarget': 'Select at least cards or skill.',
      'import.needConfirm': 'Confirm you have the right to use this text first.',
      'import.needTitle': 'Enter a book title.',
      'import.tooLarge': 'The file exceeds the 30 MB limit.',
      'import.done': 'Imported {title}. Tell me “拆解《{title}》” to process it with the options you chose.',
      'source.title': 'Imported TXT',
      'source.pending': 'Pending',
      'source.processing': 'Processing',
      'source.done': 'Done',
      'source.failed': 'Failed',
      'source.cards': 'cards',
      'source.skill': 'skill',
      'source.skillSlug': 'Invocation name: {slug}',
      'source.cardCount': '{count} cards generated',
      'source.hint': 'After importing, tell me “拆解《title》” to generate the selected outputs.',
      'header.docHint': 'Material document: {file}',
      'filter.level': 'All levels',
      'level.scene': 'Scene beats',
      'level.arc': 'Arc stages',
      'level.book': 'Book outline',
      'form.level': 'Level',
      'source.copyPrompt': 'Copy deconstruct prompt',
      'source.copied': 'Prompt copied. Paste it into chat and send to start deconstruction.',
      'source.remove': 'Remove record',
      'source.confirmRemove': 'Confirm remove',
      'source.cancelRemove': 'Cancel',
      'source.removeHint': 'Removing a source deletes its internal reading copy but keeps the root TXT and generated cards.',
      'filter.scope': 'Genre / scope (all)',
      'filter.useCount': 'Usage count (all)',
      'useFilter.unused': 'Unused (0)',
      'useFilter.light': 'Used 1–2 times',
      'useFilter.heavy': 'Used 3+ times',
      'filter.rating': 'Rating (all)',
      'filter.ratingUnrated': 'Unrated only',
      'filter.ratingMin': '{n} stars and up',
      'sort.updated': 'Recently updated',
      'sort.rating': 'Rating: high to low',
      'sort.useDesc': 'Most used first',
      'sort.useAsc': 'Least used first',
      'filter.sort': 'Sort',
      'form.scope': 'Genre / scope',
      'form.scopePlaceholder': 'e.g. fantasy / comedy; blank = general',
      'form.scopeHint': 'Blank means general (any genre); a specific genre restricts where it is recommended first.',
      'form.rating': 'Rating',
      'form.ratingNone': 'Unrated',
      'form.usageLog': 'Usage records (one per line: label | note)',
      'form.usageLogHint': 'Line count sets useCount. Example: Ch.12 | Public reversal',
      'card.useCount': 'Used {count}x',
      'card.rateLabel': 'Rate {n} stars',
      'card.rateCancel': 'Clear rating',
      'card.rateHint': 'Click a star to rate; click the current star again to clear',
      'card.useOnce': '+1 use',
      'card.undoUse': '-1',
      'card.markReady': 'Mark ready',
      'header.combo': 'Stage combo',
      'header.manage': 'Manage',
      'manage.view': 'View',
      'manage.legacyTags': '{tags} legacy tags on {cards} cards are outside the controlled vocabulary; awaiting a confirmed cleanup plan.',
      'empty.levelTitle': 'No cards at this level yet',
      'empty.levelBody': 'Try another level tab or add a card at this level.',
      'filter.statusAll': 'All',
      'filter.tagsLabel': 'Tags (match all)',
      'filter.more': 'More filters',
      'filter.showAllTags': 'More tags',
      'filter.hideAllTags': 'Fewer tags',
      'header.tagMerge': 'Tags',
      'header.backup': 'Backup',
      'header.restore': 'Merge backup',
      'header.coolAvoid': 'Avoid recent',
      'header.coolChapters': 'last {n} ch.',
      'header.coolingHint': 'Avoid recently used material cards',
      'inspiration.useForPlan': 'Copy prompt',
      'inspiration.copySingleMsg': 'Using my novel\'s setting and characters, propose a chapter outline inspired by this card: 《{title}》, id={id}, technique={technique}',
      'inspiration.copiedPrompt': 'Prompt copied. Paste it into chat to get an outline proposal.',
      'draw.emptyPool': 'No cards available under the current filters or cooling rule.',
      'combo.title': 'Stage-aware combo',
      'combo.slotArc': 'Stage frame (arc)',
      'combo.slot0': 'Conflict / trope',
      'combo.slot1': 'Character / emotion',
      'combo.slot2': 'Hook / twist',
      'combo.stage': 'Current stage',
      'combo.hookPosition': 'Hook position',
      'combo.pos0': 'Opening',
      'combo.pos1': 'Middle',
      'combo.pos2': 'Chapter end',
      'combo.pos3': 'Across chapters',
      'combo.bookConstraint': 'Book constraint',
      'combo.fromStage': 'Drawn only from cards at the selected story stage and matching level',
      'combo.missingArc': 'No arc-stage card is available for this stage.',
      'combo.missingSlot': 'No suitable scene card for “{slot}” is available at this stage.',
      'combo.needComplete': 'Fill the stage frame and all three scene slots before copying.',
      'combo.swap': 'Swap',
      'combo.againAll': 'Draw again',
      'combo.copyAll': 'Copy combo',
      'combo.close': 'Close',
      'combo.prompt': 'Using my novel\'s setting, characters, previous chapters and outline, combine these materials for the selected story stage into a chapter outline (outline only, no prose yet):\n\nCurrent stage: {stage}\nHook position: {position}\n{bookLine}\nStage frame (arc): {arcTitle} (id={arcId}) — stage goal/technique: {arcTech}\n1. Conflict: {t1} (id={id1}): {tech1}\n2. Character: {t2} (id={id2}): {tech2}\n3. Hook: {t3} (id={id3}): {tech3}\n\nFirst state where this chapter sits in the current stage and what the stage goal is, then explain how the conflict, character beat and hook serve that stage. Do not copy the source book\'s people, places or plot.',
      'tagMerge.title': 'Merge / rename tags',
      'tagMerge.hint': 'Select tags to merge (1 tag = rename, multiple = merge), then enter a target tag from the controlled vocabulary.',
      'tagMerge.selectedCount': '{n} tags selected',
      'tagMerge.targetLabel': 'Target tag (controlled vocabulary only)',
      'tagMerge.targetPlaceholder': 'e.g. 打脸',
      'tagMerge.affected': 'Affects {n} cards',
      'tagMerge.submit': 'Merge tags',
      'tagMerge.empty': 'No tags yet',
      'tagMerge.needSelection': 'Select at least one tag and enter a target tag name.',
      'tagMerge.noop': 'Target tag is the same as the selected tag; nothing to do.',
      'tagMerge.done': 'Tags updated on {count} cards.',
      'backup.exportDone': 'Backup exported ({count} cards, saved to Downloads).',
      'backup.exportError': 'Backup export failed: {message}',
      'backup.importDone': 'Backup merged: {imported} added, {skipped} duplicates/invalid skipped.',
      'backup.importError': 'Backup import failed: {message}',
      'stats.scoreLine': 'Average rating {avg} ({rated} rated) · Unused {unused}',
      'stats.levelLine': 'Book outline {book} · Arc {arc} · Scene {scene}',
      'sort.relevance': 'Relevance first',
      'form.protectedHint': 'Ratings and usage are managed from the card; saving content never resets ratings, cumulative counts or historical timestamps.',
      'card.archive': 'Archive',
      'card.unarchive': 'Restore to library',
      'card.restoreTrash': 'Restore from trash',
      'card.trash': 'Move to trash',
      'view.active': 'Library',
      'view.archived': 'Archived',
      'view.trash': 'Trash',
      'header.fullBackup': 'Full backup',
      'header.restorePanel': 'Restore',
      'backup.fullDone': 'Full backup created: {id} ({files} files)',
      'backup.fullError': 'Full backup failed: {message}',
      'restore.title': 'Full backup & restore',
      'restore.choose': 'Choose a backup',
      'restore.mode': 'Restore mode',
      'restore.merge': 'Merge (keep current data; conflicts are not overwritten)',
      'restore.replace': 'Replace (restore canonical data and conflicting files)',
      'restore.preview': 'Preview restore',
      'restore.apply': 'Apply this restore',
      'restore.close': 'Back',
      'restore.empty': 'No backups yet. Create a full backup first.',
      'restore.hint': 'Current data is backed up automatically before restore. Preview first; backups stay local.',
      'restore.summary': 'Files: create {create} · same {same} · overwrite {overwrite} · conflict {conflict}; cards restored {cardsRestore}, kept {cardsKeepCurrent}, sources restored {sourcesRestore}.',
      'restore.applied': 'Restore completed: {cards} cards, {sources} sources.',
      'restore.planExpired': 'Preview expired or data changed; please preview again.',
      'task.progress': '{percent}% · {phase}',
      'task.cancel': 'Cancel analysis',
      'task.retry': 'Reset to pending',
      'task.coverage': 'Reading coverage: {summary}',
      'task.error': 'Error: {message}',
      'source.rightsOk': 'Usage confirmation recorded',
      'form.saveConflict': 'Save conflict: this card was changed in another window or by AI. Refresh and retry.',
      'notice.searchRelevance': 'Searching by relevance…',
    }

    const CSS = `
.nml-root{--nml-border:var(--dsw-alias-border-l1);--nml-border-strong:var(--dsw-alias-border-l2);--nml-text:var(--dsw-alias-label-primary);--nml-muted:var(--dsw-alias-label-secondary);--nml-accent:var(--dsw-alias-brand-primary);--nml-surface:var(--dsw-alias-bg-layer-1);--nml-surface-2:var(--dsw-alias-bg-layer-2);--nml-hover:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);--nml-accent-soft:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);display:flex;flex:1 1 auto;flex-direction:column;min-width:0;min-height:0;height:100%;overflow:hidden;box-sizing:border-box;color:var(--nml-text);background:var(--dsw-alias-bg-base);font-size:13px;line-height:1.5}
.nml-root *,.nml-root *::before,.nml-root *::after{box-sizing:border-box}
.nml-primary-nav{display:flex;flex:none;gap:4px;padding:8px 12px;border-bottom:1px solid var(--nml-border);background:var(--dsw-alias-bg-base)}
.nml-primary-tab{flex:1 1 0;min-height:30px;padding:5px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--nml-muted);font:inherit;font-size:12px;font-weight:600;line-height:1.3;white-space:nowrap;cursor:pointer;transition:background .12s ease,color .12s ease,border-color .12s ease}
.nml-primary-tab:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-primary-tab[aria-selected='true']{background:var(--nml-accent-soft);color:var(--nml-accent);border-color:color-mix(in srgb,var(--nml-accent) 35%,var(--nml-border))}
@media (hover:hover){.nml-primary-tab:hover:not([aria-selected='true']){background:var(--nml-hover);color:var(--nml-text)}}
.nml-primary-body{display:flex;flex:1 1 auto;flex-direction:column;min-width:0;min-height:0}
.nml-primary-body>.nml-root{flex:1 1 auto;height:auto;min-height:0}
.nml-header{display:flex;flex:none;flex-direction:column;gap:6px;padding:12px 12px 10px;border-bottom:1px solid var(--nml-border);background:var(--dsw-alias-bg-base)}
.nml-title-row{display:flex;align-items:center;gap:8px;min-width:0}
.nml-title{flex:1 1 auto;min-width:0;margin:0;font-size:15px;font-weight:600;line-height:1.3;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.nml-count{flex:none;padding:1px 8px;border-radius:999px;background:var(--nml-surface-2);color:var(--nml-muted);font-size:11px;line-height:1.6;font-variant-numeric:tabular-nums}
.nml-workspace{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:11px;color:var(--nml-muted)}
.nml-actions{display:flex;flex-wrap:wrap;gap:6px}
.nml-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:28px;padding:4px 10px;border:1px solid var(--nml-border);border-radius:8px;background:var(--nml-surface);color:var(--nml-text);font:inherit;font-size:12px;line-height:1.3;white-space:nowrap;cursor:pointer;transition:background .12s ease,border-color .12s ease}
.nml-btn:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-btn:disabled{opacity:.45;cursor:not-allowed}
.nml-btn-primary{background:var(--nml-accent);border-color:transparent;color:var(--dsw-alias-bg-base)}
.nml-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--nml-border))}
.nml-btn-ghost{min-height:24px;padding:2px 6px;background:transparent;border-color:transparent;color:var(--nml-muted)}
.nml-btn-small{min-height:24px;padding:2px 8px;font-size:11px}
.nml-icon-btn{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--nml-muted);font:inherit;font-size:11px;line-height:1;cursor:pointer}
.nml-icon-btn:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-icon-btn:disabled{opacity:.45;cursor:not-allowed}
@media (hover:hover){.nml-btn:hover:not(:disabled){background:var(--nml-hover);border-color:var(--nml-border-strong)}.nml-btn-primary:hover:not(:disabled){background:var(--nml-accent);border-color:transparent;filter:brightness(1.08)}.nml-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}.nml-icon-btn:hover:not(:disabled){background:var(--nml-hover);color:var(--nml-text)}}
.nml-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:10px 12px 24px}
.nml-input,.nml-select,.nml-textarea{width:100%;min-width:0;padding:6px 8px;border:1px solid var(--nml-border);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--nml-text);font:inherit;font-size:12px;line-height:1.45;outline:none}
.nml-input::placeholder,.nml-textarea::placeholder{color:var(--nml-muted);opacity:.85}
.nml-input:focus,.nml-select:focus,.nml-textarea:focus{border-color:var(--nml-accent);box-shadow:0 0 0 2px var(--nml-accent-soft)}
.nml-textarea{min-height:56px;resize:vertical}
.nml-select{padding-right:4px}
.nml-search{width:100%;padding:7px 10px}
.nml-toolbar{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
.nml-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.nml-filter-note{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--nml-muted)}
.nml-stats{margin-bottom:10px;overflow:hidden;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface)}
.nml-stats>summary{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;font-size:12px;font-weight:600;cursor:pointer;list-style:none;user-select:none}
.nml-stats>summary::-webkit-details-marker{display:none}
.nml-stats-arrow{display:inline-block;color:var(--nml-muted);font-size:10px;transition:transform .12s ease}
.nml-stats[open] .nml-stats-arrow{transform:rotate(180deg)}
.nml-stats-body{display:flex;flex-direction:column;gap:8px;padding:0 10px 10px}
.nml-stats-status{padding:6px 8px;border-radius:7px;background:var(--nml-surface-2);font-size:11px;color:var(--nml-muted)}
.nml-stats-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.nml-stats-col-title{margin:0 0 4px;font-size:11px;font-weight:600;color:var(--nml-muted)}
.nml-stat-list{display:flex;flex-direction:column;gap:1px;min-width:0}
.nml-stat-row{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;min-width:0;padding:3px 5px;border:0;border-radius:6px;background:transparent;color:var(--nml-text);font:inherit;font-size:12px;text-align:left;cursor:pointer}
.nml-stat-row:focus-visible{outline:2px solid var(--nml-accent);outline-offset:-1px}
.nml-stat-row[aria-pressed='true']{background:var(--nml-accent-soft);color:var(--nml-accent)}
.nml-stat-label{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.nml-stat-count{flex:none;color:var(--nml-muted);font-variant-numeric:tabular-nums}
.nml-stat-row[aria-pressed='true'] .nml-stat-count{color:inherit}
.nml-stats-hint{margin:0;font-size:11px;color:var(--nml-muted)}
@media (hover:hover){.nml-stat-row:hover{background:var(--nml-hover)}}
.nml-list{display:flex;flex-direction:column;gap:8px}
.nml-card{min-width:0;padding:10px;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface)}
.nml-card-head{display:flex;align-items:flex-start;gap:4px}
.nml-card-title{flex:1 1 auto;min-width:0;margin:0;font-size:13px;font-weight:600;line-height:1.45;overflow-wrap:anywhere}
.nml-badges{display:flex;flex-wrap:wrap;gap:4px;min-width:0;margin-top:6px}
.nml-badge{display:inline-flex;align-items:center;max-width:100%;padding:1px 7px;border:1px solid transparent;border-radius:999px;background:var(--nml-surface-2);color:var(--nml-muted);font:inherit;font-size:11px;line-height:1.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button.nml-badge{cursor:pointer}
button.nml-badge:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-badge[aria-pressed='true']{border-color:color-mix(in srgb,var(--nml-accent) 40%,var(--nml-border));background:var(--nml-accent-soft);color:var(--nml-accent)}
.nml-badge-type{background:var(--nml-accent-soft);color:var(--nml-accent)}
.nml-badge-draft{color:var(--dsw-alias-state-warn-primary)}
.nml-badge-ready{color:var(--dsw-alias-state-success-primary)}
.nml-badge-used{color:var(--dsw-alias-state-idle-primary)}
.nml-source-line{margin-top:6px;font-size:11px;color:var(--nml-muted);overflow-wrap:anywhere}
.nml-excerpt{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin:6px 0 0;padding:4px 8px;border-left:2px solid var(--nml-border-strong);color:var(--nml-muted);font-size:12px;font-style:italic;white-space:pre-wrap;overflow-wrap:anywhere}
.nml-card-footer{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:8px}
.nml-card-date{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:11px;color:var(--nml-muted)}
.nml-card-actions{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.nml-detail{display:flex;flex-direction:column;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid var(--nml-border)}
.nml-detail-section{display:flex;flex-direction:column;gap:4px}
.nml-detail-title{margin:0;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--nml-muted)}
.nml-kv{display:grid;grid-template-columns:64px minmax(0,1fr);gap:4px 8px;margin:0;font-size:12px}
.nml-kv dt{color:var(--nml-muted)}
.nml-kv dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.nml-detail-text{margin:0;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.nml-quote{margin:0;padding:6px 9px;border-left:2px solid var(--nml-border-strong);border-radius:0 6px 6px 0;background:var(--nml-surface-2);font-size:12px;font-style:italic;white-space:pre-wrap;overflow-wrap:anywhere}
.nml-inspiration{margin-bottom:10px;padding:10px;border:1px solid var(--nml-accent);border-radius:12px;background:var(--nml-accent-soft)}
.nml-inspiration-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 8px;margin-bottom:6px}
.nml-inspiration-title{display:inline-flex;align-items:center;gap:5px;margin:0;font-size:12px;font-weight:700;color:var(--nml-accent)}
.nml-inspiration-hint{font-size:11px;color:var(--nml-muted)}
.nml-inspiration-name{margin:0;font-size:14px;font-weight:600;line-height:1.45;overflow-wrap:anywhere}
.nml-inspiration-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.nml-editor{display:flex;flex:1 1 auto;flex-direction:column;min-height:0}
.nml-editor-head{display:flex;flex:none;align-items:center;gap:6px;padding:10px 12px;border-bottom:1px solid var(--nml-border)}
.nml-editor-title{margin:0;font-size:14px;font-weight:600}
.nml-editor-scroll{display:flex;flex:1 1 auto;flex-direction:column;gap:10px;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:12px}
.nml-editor-footer{display:flex;flex:none;justify-content:flex-end;gap:8px;padding:10px 12px;border-top:1px solid var(--nml-border);background:var(--dsw-alias-bg-base)}
.nml-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.nml-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.nml-label{font-size:11px;font-weight:600;letter-spacing:.01em;color:var(--nml-muted)}
.nml-required{margin-left:2px;color:var(--dsw-alias-state-error-primary)}
.nml-hint{margin:0;font-size:11px;line-height:1.45;color:var(--nml-muted)}
.nml-section-title{display:flex;align-items:center;gap:6px;margin:4px 0 0;padding-top:10px;border-top:1px solid var(--nml-border);font-size:13px;font-weight:700;line-height:1.4}
.nml-section-title::before{content:'';width:3px;height:12px;border-radius:2px;background:var(--nml-accent)}
.nml-error{padding:8px 10px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--nml-border));border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary);font-size:12px;overflow-wrap:anywhere}
.nml-state{display:flex;flex-direction:column;align-items:center;gap:10px;padding:28px 14px;text-align:center;color:var(--nml-muted)}
.nml-state-title{margin:0;font-size:14px;font-weight:600;color:var(--nml-text)}
.nml-state-body{margin:0;max-width:34em;font-size:12px;line-height:1.6}
.nml-empty-icon{color:var(--nml-accent);opacity:.85}
.nml-spinner{width:18px;height:18px;border:2px solid var(--nml-border-strong);border-top-color:var(--nml-accent);border-radius:50%;animation:nml-spin .8s linear infinite}
.nml-file-hint{margin:12px 0 0;font-size:11px;line-height:1.45;color:var(--nml-muted);overflow-wrap:anywhere}
.nml-import-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.nml-import-file{font-size:12px;color:var(--nml-muted);overflow-wrap:anywhere;min-width:0}
.nml-check{display:flex;align-items:flex-start;gap:6px;font-size:12px;line-height:1.45;cursor:pointer}
.nml-check input{flex:none;margin:3px 0 0}
.nml-notice{margin-bottom:10px;padding:8px 10px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,var(--nml-border));border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent);color:var(--dsw-alias-state-success-primary);font-size:12px;overflow-wrap:anywhere}
.nml-sources{margin-bottom:10px;overflow:hidden;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface)}
.nml-sources>summary{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;font-size:12px;font-weight:600;cursor:pointer;list-style:none;user-select:none}
.nml-sources>summary::-webkit-details-marker{display:none}
.nml-sources-body{display:flex;flex-direction:column;gap:6px;padding:0 10px 10px}
.nml-source-item{display:flex;flex-direction:column;gap:3px;padding:7px 8px;border-radius:8px;background:var(--nml-surface-2)}
.nml-source-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.nml-source-name{font-size:12px;font-weight:600;overflow-wrap:anywhere}
.nml-source-meta{font-size:11px;color:var(--nml-muted);overflow-wrap:anywhere}
.nml-stars{display:inline-flex;align-items:center;gap:0}
.nml-star{border:0;background:transparent;padding:1px 2px;font-size:13px;line-height:1.2;cursor:pointer;color:var(--nml-muted)}
.nml-star-on{color:var(--dsw-alias-state-warn-primary)}
.nml-card-meta-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--nml-muted)}
.nml-tools-row{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.nml-cool{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--nml-muted);margin-left:auto;flex:none}
.nml-cool-label{display:inline-flex;align-items:center;gap:4px;cursor:pointer}
.nml-cool .nml-select{width:auto;padding:2px 4px;font-size:11px}
.nml-combo{display:flex;flex-direction:column;gap:8px;margin-bottom:10px;padding:10px;border:1px solid var(--nml-accent);border-radius:12px;background:var(--nml-accent-soft)}
.nml-combo-slot{padding:8px;border:1px solid var(--nml-border);border-radius:9px;background:var(--nml-surface)}
.nml-combo-label{font-size:11px;font-weight:700;color:var(--nml-accent);margin-bottom:4px}
.nml-project-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.nml-project-bar .nml-select{flex:1 1 140px;width:auto;min-width:0}
.nml-studio-groups{display:flex;gap:2px;min-width:0}
.nml-studio-groups .nml-primary-tab{min-height:28px;padding:3px 6px}
.nml-primary-tab:disabled{opacity:.5;cursor:not-allowed}
.nml-subtabs{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.nml-subtab{min-height:26px;padding:3px 10px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--nml-muted);font:inherit;font-size:12px;font-weight:600;line-height:1.35;cursor:pointer}
.nml-subtab:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-subtab:disabled{opacity:.5;cursor:not-allowed}
.nml-subtab[aria-selected='true']{background:var(--nml-accent-soft);color:var(--nml-accent);border-color:color-mix(in srgb,var(--nml-accent) 30%,transparent)}
@media (hover:hover){.nml-subtab:hover:not(:disabled):not([aria-selected='true']){background:var(--nml-hover);color:var(--nml-text)}}
.nml-library{display:flex;flex-direction:column;gap:10px}
.nml-library-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:8px}
.nml-library-title{margin:0 0 3px;font-size:14px;font-weight:600}
.nml-continue{display:flex;align-items:center;gap:8px;width:100%;padding:9px 11px;border:1px solid color-mix(in srgb,var(--nml-accent) 35%,var(--nml-border));border-radius:12px;background:var(--nml-accent-soft);color:var(--nml-text);font:inherit;font-size:12px;text-align:left;cursor:pointer}
.nml-continue:focus-visible,.nml-project-card:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-continue:disabled{opacity:.5;cursor:not-allowed}
@media (hover:hover){.nml-continue:hover:not(:disabled){border-color:color-mix(in srgb,var(--nml-accent) 55%,var(--nml-border))}}
.nml-continue-label{flex:none;padding:1px 7px;border-radius:999px;background:var(--nml-accent);color:var(--dsw-alias-bg-base);font-size:10px;font-weight:700}
.nml-continue strong{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.nml-continue-meta{flex:none;color:var(--nml-accent);font-weight:600}
.nml-project-list{display:flex;flex-direction:column;gap:8px}
.nml-project-card{display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;padding:11px 12px;border:1px solid var(--nml-border);border-radius:12px;background:var(--nml-surface);color:var(--nml-text);font:inherit;text-align:left;cursor:pointer}
.nml-project-card:disabled{opacity:.55;cursor:not-allowed}
@media (hover:hover){.nml-project-card:hover:not(:disabled){border-color:var(--nml-border-strong);background:var(--nml-hover)}}
.nml-project-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.nml-project-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:600}
.nml-project-meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--nml-muted)}
.nml-project-stats{font-size:12px;color:var(--nml-text)}
.nml-project-card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:2px}
.nml-project-enter{flex:none;color:var(--nml-accent);font-size:12px;font-weight:600}
.nml-create-card{display:flex;flex-direction:column;gap:8px;padding:11px 12px;border:1px solid var(--nml-border);border-radius:12px;background:var(--nml-surface-2)}
.nml-create-card .nml-section-title{border-top:0;padding-top:0;margin-top:0}
.nml-next-step{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 11px;border:1px solid color-mix(in srgb,var(--nml-accent) 30%,var(--nml-border));border-radius:10px;background:var(--nml-accent-soft)}
.nml-next-copy{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:12px}
.nml-next-copy strong{font-size:11px;color:var(--nml-accent);letter-spacing:.04em}
.nml-next-copy span{line-height:1.45;overflow-wrap:anywhere}
.nml-page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin:0 0 12px}
.nml-page-head>.nml-btn{flex:none}
.nml-page-title{margin:0;font-size:16px;font-weight:700;line-height:1.35;color:var(--nml-text)}
.nml-page-desc{display:block;margin-top:2px;font-size:11px;line-height:1.45;color:var(--nml-muted)}
.nml-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:16px 0 8px;padding-top:12px;border-top:1px solid var(--nml-border)}
.nml-section-head>.nml-section-title{flex:1 1 auto;min-width:0;margin:0;padding:0;border-top:0}
.nml-section-head>.nml-btn,.nml-section-head>.nml-tools-row{flex:none}
.nml-item-title{margin:0;font-size:13px;font-weight:600;line-height:1.45;overflow-wrap:anywhere}
.nml-item-meta{margin:2px 0 0;font-size:11px;line-height:1.5;color:var(--nml-muted);overflow-wrap:anywhere}
.nml-level-tabs{display:flex;gap:4px;margin-top:2px;padding:3px;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface-2)}
.nml-view-tabs{display:flex;align-items:center;gap:4px}
.nml-view-tab{min-height:24px;padding:2px 9px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--nml-muted);font:inherit;font-size:12px;font-weight:600;line-height:1.35;cursor:pointer}
.nml-view-tab:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-view-tab:disabled{opacity:.45;cursor:not-allowed}
.nml-view-tab[aria-selected='true']{background:var(--nml-surface-2);border-color:var(--nml-border);color:var(--nml-text)}
.nml-header .nml-manage{margin-bottom:0}
.nml-level-tab{flex:1 1 0;min-height:28px;padding:4px 6px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--nml-muted);font:inherit;font-size:12px;font-weight:600;line-height:1.3;white-space:nowrap;cursor:pointer}
.nml-level-tab:focus-visible,.nml-chip:focus-visible,.nml-seg-btn:focus-visible{outline:2px solid var(--nml-accent);outline-offset:1px}
.nml-level-tab[aria-selected='true']{background:var(--nml-surface);border-color:var(--nml-border);color:var(--nml-text);box-shadow:0 1px 2px color-mix(in srgb,var(--nml-text) 8%,transparent)}
.nml-level-count{margin-left:4px;font-size:11px;font-weight:500;color:var(--nml-muted);font-variant-numeric:tabular-nums}
.nml-manage{display:flex;flex-direction:column;gap:8px;margin-bottom:10px;padding:10px;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface)}
.nml-manage-row{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.nml-manage-title{font-size:11px;font-weight:700;color:var(--nml-muted);letter-spacing:.02em}
.nml-chip-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.nml-chip{display:inline-flex;align-items:center;gap:3px;max-width:100%;padding:2px 8px;border:1px solid var(--nml-border);border-radius:999px;background:transparent;color:var(--nml-muted);font:inherit;font-size:11px;line-height:1.5;white-space:nowrap;cursor:pointer}
.nml-chip:disabled{opacity:.5;cursor:not-allowed}
.nml-chip[aria-pressed='true']{background:var(--nml-accent-soft);border-color:color-mix(in srgb,var(--nml-accent) 40%,var(--nml-border));color:var(--nml-accent)}
.nml-chip-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--nml-border));color:var(--dsw-alias-state-error-primary)}
.nml-chip-static{cursor:default;background:var(--nml-surface-2);color:var(--nml-muted)}
.nml-chip-group{display:flex;flex-direction:column;gap:4px}
.nml-chip-group-label{font-size:11px;font-weight:600;color:var(--nml-muted)}
.nml-filter-line{display:flex;flex-direction:column;gap:4px}
.nml-filter-line-head{display:flex;align-items:center;justify-content:space-between;gap:6px}
.nml-filter-label{font-size:11px;font-weight:600;color:var(--nml-muted)}
.nml-seg{display:inline-flex;flex-wrap:wrap;gap:3px}
.nml-status-line{display:flex;flex-wrap:wrap;align-items:center;gap:5px 8px}
.nml-status-line .nml-seg{flex:1 1 auto}
.nml-status-line .nml-cool{margin-left:auto}
.nml-seg-btn{min-height:24px;padding:2px 9px;border:1px solid var(--nml-border);border-radius:999px;background:transparent;color:var(--nml-muted);font:inherit;font-size:11px;font-weight:600;cursor:pointer}
.nml-seg-btn[aria-pressed='true']{background:var(--nml-accent-soft);border-color:color-mix(in srgb,var(--nml-accent) 40%,var(--nml-border));color:var(--nml-accent)}
.nml-more{border:1px solid var(--nml-border);border-radius:9px;background:var(--nml-surface);overflow:hidden}
.nml-more>summary{padding:6px 9px;font-size:11px;font-weight:600;color:var(--nml-muted);cursor:pointer;list-style:none;user-select:none}
.nml-more>summary::-webkit-details-marker{display:none}
.nml-more>summary::after{content:'▾';float:right;display:inline-block;font-size:10px;transition:transform .12s ease}
.nml-more[open]>summary::after{transform:rotate(180deg)}
.nml-more-body{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;padding:0 9px 9px}
.nml-collapse{border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface);margin-bottom:8px;overflow:hidden}
.nml-collapse>summary{display:flex;align-items:center;gap:6px;padding:10px 11px;cursor:pointer;list-style:none;user-select:none}
.nml-collapse>summary::-webkit-details-marker{display:none}
.nml-collapse-title{flex:1 1 auto;min-width:0;margin:0;font-size:13px;font-weight:700;line-height:1.4}
.nml-collapse-meta{flex:none;font-size:11px;font-weight:400;color:var(--nml-muted)}
.nml-collapse-arrow{display:inline-block;flex:none;font-size:10px;color:var(--nml-muted);transition:transform .12s ease}
.nml-root details[open]>summary .nml-collapse-arrow{transform:rotate(180deg)}
.nml-collapse-body{display:flex;flex-direction:column;gap:8px;padding:0 11px 11px}
.nml-outline-item{padding:9px 10px;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface)}
.nml-outline-item+.nml-outline-item{margin-top:6px}
.nml-outline-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.nml-outline-goal{margin-top:4px;font-size:12px;line-height:1.5;color:var(--nml-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nml-volume-group{border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface);overflow:hidden;margin-top:8px}
.nml-volume-group>summary{display:flex;align-items:center;gap:6px;padding:9px 10px;cursor:pointer;list-style:none;user-select:none}
.nml-volume-group>summary::-webkit-details-marker{display:none}
.nml-volume-group-body{display:flex;flex-direction:column;gap:6px;padding:0 10px 10px}
.nml-chapter-row{display:flex;flex-direction:column;gap:5px;padding:8px;border-radius:8px;background:var(--nml-surface-2)}
.nml-chapter-head{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.nml-character-list{display:flex;flex-direction:column;gap:8px;margin-top:10px}
.nml-character-card{padding:10px 11px;border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface)}
.nml-character-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.nml-character-info{display:flex;flex-direction:column;gap:2px;margin-top:4px}
.nml-character-line{font-size:11px;line-height:1.5;color:var(--nml-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nml-world-item{border:1px solid var(--nml-border);border-radius:10px;background:var(--nml-surface);margin-bottom:8px;overflow:hidden}
.nml-world-item>summary{display:flex;align-items:center;gap:6px;padding:9px 10px;cursor:pointer;list-style:none;user-select:none}
.nml-world-item>summary::-webkit-details-marker{display:none}
.nml-world-item>summary>.nml-item-title{flex:0 0 auto;max-width:62%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nml-world-preview{flex:1 1 0;min-width:0;font-size:11px;color:var(--nml-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nml-world-item-body{display:flex;flex-direction:column;gap:8px;padding:0 10px 10px}
.nml-root details:not([open]) > :not(summary){display:none}
.nml-root details>summary{list-style:none}
.nml-root details>summary::-webkit-details-marker{display:none}
.nml-root details:not(.nml-stats):not(.nml-sources):not(.nml-collapse):not(.nml-world-item):not(.nml-volume-group):not(.nml-more)>summary{cursor:pointer;user-select:none}
.nml-root details:not(.nml-stats):not(.nml-sources):not(.nml-collapse):not(.nml-world-item):not(.nml-volume-group):not(.nml-more)>summary::after{content:'▾';float:right;display:inline-block;margin-left:8px;font-size:10px;line-height:1.6;color:var(--nml-muted);transition:transform .12s ease}
.nml-root details:not(.nml-stats):not(.nml-sources):not(.nml-collapse):not(.nml-world-item):not(.nml-volume-group):not(.nml-more)[open]>summary::after{transform:rotate(180deg)}
.nml-outline-search{display:flex;flex-wrap:nowrap;align-items:center;gap:8px;margin-bottom:8px}
.nml-outline-search .nml-input{flex:1 1 auto;width:auto;min-width:0}
.nml-outline-search .nml-hint{flex:none;white-space:nowrap}
.nml-world-add{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}
.nml-world-add .nml-input{flex:1 1 140px;width:auto}
.nml-combo-controls{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}
.nml-combo-control{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--nml-muted)}
.nml-combo-control .nml-select{width:auto;padding:3px 6px;font-size:11px}
.nml-combo-book{padding:7px 9px;border:1px dashed var(--nml-border-strong);border-radius:9px;background:var(--nml-surface)}
.nml-badge-stage{background:transparent;border-color:var(--nml-border-strong);color:var(--nml-accent)}
.nml-character-name-line{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}
.nml-rank-badge{font-weight:600}
.nml-rank-badge[data-tier='0']{background:var(--nml-accent);border-color:transparent;color:var(--dsw-alias-bg-base)}
.nml-rank-badge[data-tier='1']{background:var(--nml-accent-soft);border-color:color-mix(in srgb,var(--nml-accent) 36%,var(--nml-border));color:var(--nml-accent)}
.nml-rank-badge[data-tier='2']{background:var(--nml-surface-2);color:var(--nml-text)}
.nml-rank-badge[data-tier='3']{background:transparent;color:var(--nml-muted);border-color:var(--nml-border)}
.nml-rank-badge[data-tier='unrated']{background:transparent;color:var(--nml-muted);border-style:dashed;border-color:var(--nml-border-strong)}
.nml-rank-row{display:flex;flex-wrap:wrap;align-items:center;gap:5px 6px;margin-top:6px}
.nml-rank-row .nml-input{flex:1 1 140px;width:auto;min-width:120px}
.nml-rank-actions{display:inline-flex;align-items:center;gap:2px;flex:none;margin-left:auto}
.nml-rank-actions .nml-icon-btn{width:22px;height:22px}
.nml-rank-actions .nml-btn-small{padding:2px 6px}
.nml-rank-order{flex:none;width:18px;font-size:11px;color:var(--nml-muted);text-align:right;font-variant-numeric:tabular-nums}
.nml-form-section-title{margin:10px 0 0;padding-top:10px;border-top:1px solid var(--nml-border);font-size:12px;font-weight:700;line-height:1.4;color:var(--nml-text)}
.nml-studio-root .nml-header{gap:10px}
.nml-studio-root .nml-project-bar{gap:8px}
.nml-studio-root .nml-studio-groups{gap:4px}
.nml-studio-root .nml-primary-tab{min-height:32px;padding:5px 8px}
.nml-studio-root .nml-studio-groups .nml-primary-tab{min-height:30px;padding:4px 8px}
.nml-studio-root .nml-subtabs{gap:6px}
.nml-studio-root .nml-subtab{min-height:30px;padding:5px 10px}
.nml-studio-root .nml-scroll{padding:12px 12px 28px}
.nml-studio-root .nml-page-head{margin-bottom:14px}
.nml-studio-root .nml-page-desc{margin-top:4px;line-height:1.5}
.nml-studio-root .nml-section-head{margin:20px 0 10px;padding-top:14px}
.nml-studio-root .nml-section-title{margin:10px 0 8px;padding-top:14px}
.nml-studio-root .nml-section-head>.nml-section-title{margin:0;padding:0}
.nml-studio-root .nml-create-card>.nml-section-title{margin-top:0;padding-top:0}
.nml-studio-root .nml-hint{line-height:1.55}
.nml-studio-root p.nml-hint{margin:6px 0 10px}
.nml-studio-root .nml-scroll>.nml-hint{margin:0 0 10px}
.nml-studio-root .nml-notice{margin-bottom:12px;padding:10px 11px;line-height:1.6}
.nml-studio-root .nml-error{margin-bottom:10px;line-height:1.55}
.nml-studio-root .nml-btn{min-height:30px;padding:5px 11px}
.nml-studio-root .nml-btn-small{min-height:28px;padding:3px 9px}
.nml-studio-root .nml-icon-btn{width:28px;height:28px}
.nml-studio-root .nml-card-actions{column-gap:6px;row-gap:8px;margin:10px 0}
.nml-studio-root .nml-tools-row{column-gap:6px;row-gap:8px;margin:10px 0}
.nml-studio-root .nml-page-head>.nml-card-actions,
.nml-studio-root .nml-page-head>.nml-tools-row,
.nml-studio-root .nml-section-head>.nml-card-actions,
.nml-studio-root .nml-section-head>.nml-tools-row,
.nml-studio-root .nml-form-grid>.nml-card-actions,
.nml-studio-root .nml-tools-row>.nml-card-actions,
.nml-studio-root .nml-card-actions>.nml-card-actions{margin:0}
.nml-studio-root .nml-form-grid>.nml-card-actions{align-self:end}
.nml-studio-root .nml-create-card>.nml-card-actions{margin:2px 0 0}
.nml-studio-root .nml-world-item-body>.nml-card-actions{margin:2px 0 0}
.nml-studio-root .nml-chapter-row>.nml-card-actions{margin:3px 0 0}
.nml-studio-root .nml-outline-item>.nml-card-actions:last-child,
.nml-studio-root .nml-source-item>.nml-card-actions:last-child,
.nml-studio-root .nml-notice>.nml-card-actions:last-child{margin-bottom:0}
.nml-studio-root .nml-form-grid{gap:12px 10px}
.nml-studio-root .nml-field{gap:6px}
.nml-studio-root .nml-character-list{gap:10px;margin-top:12px}
.nml-studio-root .nml-character-card{padding:11px 12px}
.nml-studio-root .nml-outline-item{padding:11px 12px}
.nml-studio-root .nml-chapter-row{gap:8px;padding:10px}
.nml-studio-root .nml-source-item{gap:4px;padding:8px 9px}
.nml-studio-root .nml-world-add{margin:12px 0 10px;row-gap:8px}
.nml-studio-root .nml-rank-row{gap:8px 6px;margin-top:8px}
.nml-studio-root .nml-rank-actions .nml-icon-btn{width:24px;height:24px}
.nml-studio-root .nml-rank-actions .nml-btn-small{min-height:26px;padding:2px 6px}
@keyframes nml-spin{to{transform:rotate(360deg)}}
@media (max-width:340px){.nml-stats-columns{grid-template-columns:1fr}.nml-form-grid{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.nml-spinner{animation:none}}
`

    function isRecord(value) {
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    }

    function stringValue(value) {
      return typeof value === 'string' ? value : ''
    }

    function errorText(error, fallback) {
      if (isRecord(error) && typeof error.message === 'string' && error.message !== '') return error.message
      return fallback
    }

    function formatElapsed(ms) {
      const value = Math.max(0, Number(ms) || 0)
      if (value < 1000) return `${value} 毫秒`
      const seconds = Math.round(value / 1000)
      if (seconds < 60) return `${seconds} 秒`
      const minutes = Math.floor(seconds / 60)
      const rest = seconds % 60
      return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`
    }

    function renderLineDiff(diff, maxLines = 160) {
      if (!isRecord(diff) || !Array.isArray(diff.changes)) return null
      const nodes = []
      for (const [index, item] of diff.changes.entries()) {
        if (item.type === 'same') continue
        nodes.push(h('div', {
          key: 'diff-line-' + index,
          style: {
            whiteSpace: 'pre-wrap',
            color: item.type === 'add' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)',
          },
        }, `${item.type === 'add' ? '+ ' : '- '}${item.text}`))
        if (nodes.length >= maxLines) { nodes.push(h('div', { key: 'diff-more', className: 'nml-hint' }, '差异较长，仅显示前 ' + maxLines + ' 行改动。')); break }
      }
      return h('div', {
        style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px', maxHeight: '260px', overflow: 'auto', border: '1px solid var(--nml-border)', borderRadius: '8px', padding: '8px' },
      }, nodes.length ? nodes : h('div', { className: 'nml-hint' }, '无逐行差异（可能为段内标点/措辞修改）。'))
    }

    function normalizeCard(raw) {
      const value = isRecord(raw) ? raw : {}
      const source = isRecord(value.source) ? value.source : {}
      const breakdown = isRecord(value.breakdown) ? value.breakdown : {}
      const usageLog = Array.isArray(value.usageLog)
        ? value.usageLog.map(entry => {
            if (typeof entry === 'string') return { label: entry, at: '', note: '' }
            const item = isRecord(entry) ? entry : {}
            return { label: stringValue(item.label), at: stringValue(item.at), note: stringValue(item.note) }
          }).filter(entry => entry.label !== '')
        : []
      const ratingNum = Number(value.rating)
      const useNum = Number(value.useCount)
      return {
        id: stringValue(value.id),
        title: stringValue(value.title),
        type: stringValue(value.type),
        level: LEVELS.includes(value.level) ? value.level : 'scene',
        tags: Array.isArray(value.tags) ? value.tags.filter(tag => typeof tag === 'string') : [],
        stage: (() => {
          const list = Array.isArray(value.stage) ? value.stage.filter(stage => STAGES.includes(stage)) : []
          if (list.includes('通用')) return ['通用']
          return Array.from(new Set(list))
        })(),
        status: STATUSES.includes(value.status) ? value.status : 'ready',
        rating: Number.isFinite(ratingNum) ? Math.max(0, Math.min(5, Math.round(ratingNum))) : 0,
        useCount: Number.isFinite(useNum) ? Math.max(0, Math.round(useNum)) : usageLog.length,
        usageLog,
        scope: stringValue(value.scope).trim(),
        source: {
          title: stringValue(source.title),
          author: stringValue(source.author),
          location: stringValue(source.location),
          note: stringValue(source.note),
        },
        breakdown: {
          goal: stringValue(breakdown.goal),
          obstacle: stringValue(breakdown.obstacle),
          cost: stringValue(breakdown.cost),
          informationGap: stringValue(breakdown.informationGap),
          emotionalBeat: stringValue(breakdown.emotionalBeat),
          technique: stringValue(breakdown.technique),
        },
        variation: stringValue(value.variation),
        excerpt: stringValue(value.excerpt),
        originKey: stringValue(value.originKey),
        revision: Number.isFinite(Number(value.revision)) ? Math.max(0, Math.round(Number(value.revision))) : 0,
        archivedAt: stringValue(value.archivedAt),
        deletedAt: stringValue(value.deletedAt),
        createdAt: stringValue(value.createdAt),
        updatedAt: stringValue(value.updatedAt),
      }
    }

    function cardSearchText(card, t) {
      return [
        card.title,
        card.type,
        card.scope,
        t('level.' + card.level),
        t('status.' + card.status),
        ...card.tags,
        ...(card.stage || []),
        card.source.title,
        card.source.author,
        card.source.location,
        card.source.note,
        card.breakdown.goal,
        card.breakdown.obstacle,
        card.breakdown.cost,
        card.breakdown.informationGap,
        card.breakdown.emotionalBeat,
        card.breakdown.technique,
        card.variation,
        card.excerpt,
      ].join('\n').toLowerCase()
    }

    const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

    function chineseNumberToInt(str) {
      let total = 0
      let section = 0
      let number = 0
      for (const ch of str) {
        if (Object.prototype.hasOwnProperty.call(CN_DIGITS, ch)) {
          number = CN_DIGITS[ch]
        } else if (ch === '十' || ch === '百' || ch === '千') {
          const unit = ch === '十' ? 10 : ch === '百' ? 100 : 1000
          section += (number === 0 ? 1 : number) * unit
          number = 0
        } else if (ch === '万') {
          total += (section + number || 1) * 10000
          section = 0
          number = 0
        } else {
          return 0
        }
      }
      return total + section + number
    }

    function chapterNumberFromLabel(label) {
      const str = String(label || '')
      const mCn = str.match(/第\s*([零〇一二三四五六七八九十百千万两]+)\s*[章节回]/)
      if (mCn) {
        const n = chineseNumberToInt(mCn[1])
        return n > 0 ? n : 0
      }
      const mAr = str.match(/第\s*(\d{1,5})\s*[章节回]/) || str.match(/(\d{1,5})/)
      if (mAr) {
        const n = Number(mAr[1])
        return n > 0 ? n : 0
      }
      return 0
    }

    function globalMaxUsedChapter(cards) {
      let max = 0
      for (const card of cards) {
        for (const entry of (Array.isArray(card.usageLog) ? card.usageLog : [])) {
          const n = chapterNumberFromLabel(entry.label)
          if (n > max) max = n
        }
      }
      return max
    }

    function isCardInCooling(card, globalMaxChapter, windowChapters) {
      if (!Array.isArray(card.usageLog) || card.usageLog.length === 0) {
        return false
      }
      let ownMax = 0
      for (const entry of card.usageLog) {
        const n = chapterNumberFromLabel(entry.label)
        if (n > ownMax) ownMax = n
      }
      if (globalMaxChapter > 0 && ownMax > 0) {
        return ownMax >= globalMaxChapter - windowChapters + 1
      }
      // Fallback for labels without chapter numbers (e.g. 手动记录): last 7 days.
      const lastAt = Date.parse(card.usageLog[card.usageLog.length - 1].at)
      return !Number.isNaN(lastAt) && (Date.now() - lastAt) < 7 * 24 * 3600 * 1000
    }

    function cardAppliesToStage(card, stage) {
      if (!stage) return true
      const list = Array.isArray(card.stage) ? card.stage : []
      return list.length === 0 || list.includes('通用') || list.includes(stage)
    }

    function cardIsCharacterLike(card) {
      const tags = Array.isArray(card.tags) ? card.tags : []
      if (tags.some(tag => CHARACTER_TAGS.includes(tag))) return true
      return String(card.breakdown?.emotionalBeat || '').trim() !== ''
    }

    function cardIsHookLike(card) {
      const tags = Array.isArray(card.tags) ? card.tags : []
      if (tags.some(tag => HOOK_TAGS.includes(tag))) return true
      const text = [card.title, card.breakdown?.technique, card.variation].join(' ')
      return /(钩子|悬念|伏笔|留白|结尾|章末|反转|转折)/.test(text)
    }

    // Combo slots: 0 = arc stage frame, 1 = conflict, 2 = character/emotion,
    // 3 = hook. Only scene-level cards (for the three ingredients) and
    // arc-level cards (for the frame) are eligible; nothing falls back to a
    // different level or an unrelated stage.
    function cardMatchesSlot(card, slotIndex) {
      if (slotIndex === 0) return card.level === 'arc'
      if (card.level !== 'scene') return false
      if (slotIndex === 1) return true
      if (slotIndex === 2) return cardIsCharacterLike(card)
      return cardIsHookLike(card)
    }

    function randomFrom(list) {
      if (list.length === 0) return null
      return list[Math.floor(Math.random() * list.length)]
    }

    function pickComboSlot(basePool, slotIndex, stage, excludeIds) {
      const notExcluded = basePool.filter(c => !excludeIds.includes(c.id) && cardAppliesToStage(c, stage))
      if (notExcluded.length === 0) return null
      const typed = notExcluded.filter(c => cardMatchesSlot(c, slotIndex))
      return randomFrom(typed)
    }

    function shuffled(list) {
      const out = list.slice()
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1))
        const temp = out[i]
        out[i] = out[j]
        out[j] = temp
      }
      return out
    }

    // Pick one distinct scene card for conflict / character / hook. Try the
    // most constrained slot first and backtrack, so a valid combination is
    // never missed just because a broad slot consumed a card another slot
    // needed. A missing slot is returned as null instead of being back-filled
    // with an unrelated card.
    function pickSceneCombo(scenePool, stage, excludeIds) {
      const candidates = {}
      for (const slot of [1, 2, 3]) {
        candidates[slot] = scenePool.filter(card => !excludeIds.includes(card.id) && cardAppliesToStage(card, stage) && cardMatchesSlot(card, slot))
      }
      const order = [1, 2, 3].sort((a, b) => candidates[a].length - candidates[b].length)
      const chosen = {}
      const used = new Set(excludeIds)
      const search = position => {
        if (position === order.length) return true
        const slot = order[position]
        for (const card of shuffled(candidates[slot])) {
          if (used.has(card.id)) continue
          used.add(card.id)
          chosen[slot] = card
          if (search(position + 1)) return true
          used.delete(card.id)
          delete chosen[slot]
        }
        return false
      }
      search(0)
      return [chosen[1] || null, chosen[2] || null, chosen[3] || null]
    }

    async function copyTextToClipboard(textValue) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(textValue)
          return true
        }
      } catch (_err) {
        // Fall through to textarea fallback.
      }
      try {
        const area = document.createElement('textarea')
        area.value = textValue
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(area)
        return ok
      } catch (_err2) {
        return false
      }
    }

    function Stars({ value, t, busy, onRate }) {
      const rating = typeof value === 'number' ? value : 0
      return h('span', { className: 'nml-stars', title: t('card.rateHint') },
        [1, 2, 3, 4, 5].map(n => h('button', {
          key: n,
          type: 'button',
          className: 'nml-star' + (n <= rating ? ' nml-star-on' : ''),
          'aria-label': n === rating ? t('card.rateCancel') : t('card.rateLabel', { n }),
          disabled: busy,
          onClick: () => onRate(n === rating ? 0 : n),
        }, n <= rating ? '★' : '☆'))
      )
    }

    function normalizeSourceRecord(raw) {
      const value = isRecord(raw) ? raw : {}
      return {
        id: stringValue(value.id),
        title: stringValue(value.title),
        author: stringValue(value.author),
        note: stringValue(value.note),
        fileName: stringValue(value.fileName),
        originalPath: stringValue(value.originalPath),
        textPath: stringValue(value.textPath),
        encoding: stringValue(value.encoding),
        bytes: typeof value.bytes === 'number' ? value.bytes : 0,
        charCount: typeof value.charCount === 'number' ? value.charCount : 0,
        importedAt: stringValue(value.importedAt),
        status: stringValue(value.status) || 'pending',
        generateCards: value.generateCards !== false,
        generateSkill: value.generateSkill !== false,
        skillTitle: stringValue(value.skillTitle),
        skillSlug: stringValue(value.skillSlug),
        skillPath: stringValue(value.skillPath),
        cardCount: typeof value.cardCount === 'number' ? value.cardCount : 0,
        fileHash: stringValue(value.fileHash),
        processedAt: stringValue(value.processedAt),
        error: stringValue(value.error),
        rights: isRecord(value.rights) ? {
          confirmed: value.rights.confirmed === true,
          confirmedAt: stringValue(value.rights.confirmedAt),
          basis: stringValue(value.rights.basis),
        } : null,
        task: isRecord(value.task) ? {
          phase: stringValue(value.task.phase) || 'queued',
          percent: Number.isFinite(Number(value.task.percent)) ? Math.max(0, Math.min(100, Number(value.task.percent))) : 0,
          attempts: Number.isFinite(Number(value.task.attempts)) ? Math.max(0, Number(value.task.attempts)) : 0,
          cancelRequested: value.task.cancelRequested === true,
          checkpoint: stringValue(value.task.checkpoint),
          error: stringValue(value.task.error),
          coverage: isRecord(value.task.coverage) ? value.task.coverage : null,
        } : null,
        readingCoverage: isRecord(value.readingCoverage) ? value.readingCoverage : null,
      }
    }

    function readFileAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(reader.error || new Error('read failed'))
        reader.readAsDataURL(file)
      })
    }

    function ImportForm({ t, busy, error, onCancel, onSubmit }) {
      const [fileName, setFileName] = useState('')
      const [contentBase64, setContentBase64] = useState('')
      const [fileBytes, setFileBytes] = useState(0)
      const [title, setTitle] = useState('')
      const [author, setAuthor] = useState('')
      const [note, setNote] = useState('')
      const [wantCards, setWantCards] = useState(true)
      const [wantSkill, setWantSkill] = useState(true)
      const [confirmed, setConfirmed] = useState(false)
      const [localError, setLocalError] = useState(null)
      const fileRef = useRef(null)

      const pickFile = async event => {
        const file = event.target.files && event.target.files[0]
        if (!file) return
        setLocalError(null)
        if (file.size > 30 * 1024 * 1024) {
          setLocalError(t('import.tooLarge'))
          return
        }
        try {
          const dataUrl = await readFileAsDataUrl(file)
          const comma = dataUrl.indexOf(',')
          if (comma < 0) throw new Error('invalid data url')
          setContentBase64(dataUrl.slice(comma + 1))
          setFileBytes(file.size)
          setFileName(file.name)
          setTitle(previous => previous.trim() !== '' ? previous : file.name.replace(/\.[^.]+$/, ''))
        } catch (err) {
          setLocalError(t('import.error', { message: errorText(err, t('error.unknown')) }))
        }
      }

      const submit = event => {
        event.preventDefault()
        if (busy) return
        if (contentBase64 === '') {
          setLocalError(t('import.needFile'))
          return
        }
        if (title.trim() === '') {
          setLocalError(t('import.needTitle'))
          return
        }
        if (!wantCards && !wantSkill) {
          setLocalError(t('import.needTarget'))
          return
        }
        if (!confirmed) {
          setLocalError(t('import.needConfirm'))
          return
        }
        setLocalError(null)
        onSubmit({
          fileName,
          title: title.trim(),
          author: author.trim(),
          note: note.trim(),
          contentBase64,
          options: { cards: wantCards, skill: wantSkill },
          rightsConfirmed: confirmed,
          rights: {
            confirmed,
            basis: '用户通过导入表单确认有权使用该文本',
            note,
          },
        })
      }

      return h('form', { className: 'nml-editor', onSubmit: submit, noValidate: true },
        h('div', { className: 'nml-editor-head' },
          h('button', { type: 'button', className: 'nml-icon-btn', disabled: busy, 'aria-label': t('import.back'), title: t('import.back'), onClick: onCancel }, '←'),
          h('h2', { className: 'nml-editor-title' }, t('import.title'))
        ),
        h('div', { className: 'nml-editor-scroll' },
          localError !== null ? h('div', { className: 'nml-error', role: 'alert' }, localError) : null,
          error !== null ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
          h('div', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('import.file')),
            h('div', { className: 'nml-import-row' },
              h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: () => { if (fileRef.current) fileRef.current.click() } }, t('import.fileChoose')),
              h('span', { className: 'nml-import-file' }, fileName === '' ? t('import.fileNone') : fileName + ' · ' + Math.max(1, Math.round(fileBytes / 1024)) + ' KB')
            ),
            h('input', { ref: fileRef, type: 'file', accept: '.txt,text/plain', style: { display: 'none' }, onChange: pickFile }),
            h('span', { className: 'nml-hint' }, t('import.fileHint'))
          ),
          h('label', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('import.bookTitle')),
            h('input', { className: 'nml-input', type: 'text', value: title, placeholder: t('import.bookTitlePlaceholder'), maxLength: 200, onChange: event => setTitle(event.target.value) })
          ),
          h('label', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('import.author')),
            h('input', { className: 'nml-input', type: 'text', value: author, maxLength: 120, onChange: event => setAuthor(event.target.value) })
          ),
          h('label', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('import.note')),
            h('textarea', { className: 'nml-textarea', rows: 2, value: note, placeholder: t('import.notePlaceholder'), maxLength: 2000, onChange: event => setNote(event.target.value) })
          ),
          h('h3', { className: 'nml-section-title' }, t('import.targets')),
          h('label', { className: 'nml-check' },
            h('input', { type: 'checkbox', checked: wantCards, onChange: event => setWantCards(event.target.checked) }),
            h('span', null, t('import.cards'))
          ),
          h('label', { className: 'nml-check' },
            h('input', { type: 'checkbox', checked: wantSkill, onChange: event => setWantSkill(event.target.checked) }),
            h('span', null, t('import.skill'))
          ),
          h('p', { className: 'nml-hint' }, t('import.skillHint')),
          h('label', { className: 'nml-check' },
            h('input', { type: 'checkbox', checked: confirmed, onChange: event => setConfirmed(event.target.checked) }),
            h('span', null, t('import.confirm'))
          )
        ),
        h('div', { className: 'nml-editor-footer' },
          h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: onCancel }, t('form.cancel')),
          h('button', { type: 'submit', className: 'nml-btn nml-btn-primary', disabled: busy }, busy ? t('import.submitting') : t('import.submit'))
        )
      )
    }

    function SourcesPanel({ t, sources, busy, confirmingId, copiedId, onCopy, onRequestRemove, onConfirmRemove, onCancelRemove, onTask }) {
      if (sources.length === 0) return null
      return h('details', { className: 'nml-sources' },
        h('summary', null,
          h('span', null, t('source.title') + ' (' + sources.length + ')'),
          h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
        ),
        h('div', { className: 'nml-sources-body' },
          sources.map(source => {
            const targets = [source.generateCards ? t('source.cards') : '', source.generateSkill ? t('source.skill') : ''].filter(Boolean).join(' + ')
            const task = source.task
            const coverage = source.readingCoverage && source.readingCoverage.summary ? source.readingCoverage : (task && task.coverage ? task.coverage : null)
            return h('div', { key: source.id, className: 'nml-source-item' },
              h('div', { className: 'nml-source-head' },
                h('span', { className: 'nml-source-name' }, source.title || source.fileName || t('source.title')),
                h('span', { className: 'nml-badge' }, t('source.' + (source.status || 'pending')))
              ),
              h('span', { className: 'nml-source-meta' }, targets + (source.cardCount > 0 ? ' · ' + t('source.cardCount', { count: source.cardCount }) : '')),
              task && source.status === 'processing'
                ? h('span', { className: 'nml-source-meta' }, t('task.progress', { percent: task.percent || 0, phase: task.phase }))
                : null,
              source.error ? h('span', { className: 'nml-hint' }, t('task.error', { message: source.error })) : null,
              coverage && coverage.summary ? h('span', { className: 'nml-source-meta' }, t('task.coverage', { summary: coverage.summary })) : null,
              source.rights && source.rights.confirmed ? h('span', { className: 'nml-source-meta' }, '✓ ' + t('source.rightsOk')) : null,
              source.generateSkill && source.skillSlug ? h('span', { className: 'nml-source-meta' }, t('source.skillSlug', { slug: source.skillSlug })) : null,
              h('span', { className: 'nml-source-meta' }, source.originalPath || ''),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onCopy(source) }, t('source.copyPrompt')),
                source.status === 'processing' && task && !task.cancelRequested
                  ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onTask(source.id, 'cancel') }, t('task.cancel'))
                  : null,
                task && (source.status === 'failed' || task.phase === 'cancelled' || task.cancelRequested)
                  ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onTask(source.id, 'reset') }, t('task.retry'))
                  : null,
                confirmingId === source.id
                  ? h(Fragment, null,
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => onConfirmRemove(source.id) }, t('source.confirmRemove')),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: onCancelRemove }, t('source.cancelRemove'))
                    )
                  : h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => onRequestRemove(source.id) }, t('source.remove'))
              ),
              confirmingId === source.id ? h('span', { className: 'nml-hint' }, t('source.removeHint')) : null
            )
          }),
          h('p', { className: 'nml-hint' }, t('source.hint'))
        )
      )
    }

    function parseTags(value) {
      const tags = []
      for (const part of String(value).split(/[,，、;；\n]/)) {
        const tag = part.trim().replace(/^#+/, '')
        if (tag !== '' && !tags.includes(tag)) tags.push(tag)
      }
      return tags
    }

    function emptyDraft() {
      return {
        title: '',
        type: '',
        level: 'scene',
        status: 'ready',
        scope: '',
        rating: '0',
        usageText: '',
        tags: '',
        stage: [],
        sourceTitle: '',
        sourceAuthor: '',
        sourceLocation: '',
        sourceNote: '',
        goal: '',
        obstacle: '',
        cost: '',
        informationGap: '',
        emotionalBeat: '',
        technique: '',
        variation: '',
        excerpt: '',
      }
    }

    function draftFromCard(card) {
      if (card === null || card === undefined) return emptyDraft()
      const source = isRecord(card.source) ? card.source : {}
      const breakdown = isRecord(card.breakdown) ? card.breakdown : {}
      return {
        title: card.title || '',
        type: card.type || '',
        level: LEVELS.includes(card.level) ? card.level : 'scene',
        status: STATUSES.includes(card.status) ? card.status : 'ready',
        scope: card.scope || '',
        rating: String(typeof card.rating === 'number' ? card.rating : 0),
        usageText: (Array.isArray(card.usageLog) ? card.usageLog : [])
          .map(entry => (entry.note ? entry.label + '｜' + entry.note : entry.label))
          .join('\n'),
        tags: Array.isArray(card.tags) ? card.tags.join(', ') : '',
        stage: Array.isArray(card.stage) ? card.stage.slice() : [],
        sourceTitle: source.title || '',
        sourceAuthor: source.author || '',
        sourceLocation: source.location || '',
        sourceNote: source.note || '',
        goal: breakdown.goal || '',
        obstacle: breakdown.obstacle || '',
        cost: breakdown.cost || '',
        informationGap: breakdown.informationGap || '',
        emotionalBeat: breakdown.emotionalBeat || '',
        technique: breakdown.technique || '',
        variation: card.variation || '',
        excerpt: card.excerpt || '',
      }
    }

    function buildDraft(form) {
      // Content-only payload: ratings, cumulative useCount and usage history
      // are protected fields managed by their dedicated operations. Saving a
      // content edit must never rewrite historical timestamps or counts.
      return {
        title: form.title.trim(),
        type: form.type.trim(),
        level: LEVELS.includes(form.level) ? form.level : 'scene',
        tags: parseTags(form.tags),
        stage: Array.isArray(form.stage)
          ? (form.stage.includes('通用') ? ['通用'] : Array.from(new Set(form.stage.filter(stage => STAGES.includes(stage)))))
          : [],
        status: STATUSES.includes(form.status) ? form.status : 'ready',
        scope: form.scope.trim(),
        source: {
          title: form.sourceTitle.trim(),
          author: form.sourceAuthor.trim(),
          location: form.sourceLocation.trim(),
          note: form.sourceNote.trim(),
        },
        breakdown: {
          goal: form.goal.trim(),
          obstacle: form.obstacle.trim(),
          cost: form.cost.trim(),
          informationGap: form.informationGap.trim(),
          emotionalBeat: form.emotionalBeat.trim(),
          technique: form.technique.trim(),
        },
        variation: form.variation.trim(),
        excerpt: form.excerpt.trim(),
      }
    }

    function formatDate(value) {
      const time = Date.parse(value)
      if (Number.isNaN(time)) return ''
      try {
        return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
      } catch (_error) {
        return new Date(time).toLocaleDateString()
      }
    }

    function NovelIcon({ size = 18 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      },
        h('path', { d: 'M18 11.1C15.6 9.5 12.7 8.8 9.2 9c-.9 0-1.7.8-1.7 1.7v13.6c0 1 .9 1.8 1.9 1.7 3-.1 5.8.6 8.6 2.1V11.1Z', fill: '#2E6F8E' }),
        h('path', { d: 'M18 11.1c2.4-1.6 5.3-2.3 8.8-2.1.9 0 1.7.8 1.7 1.7v13.6c0 1-.9 1.8-1.9 1.7-3-.1-5.8.6-8.6 2.1V11.1Z', fill: '#4F9BBB' }),
        h('path', { d: 'M18 11.1v16.5', stroke: '#1F546E', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('path', { d: 'M23.6 9.4h4.2v8.9l-2.1-1.7-2.1 1.7V9.4Z', fill: '#D99A3D' }),
        h('path', { d: 'M10.2 15.2c1.6.1 2.6.5 3.4 1.1M10.2 19.1c1.6.1 2.6.5 3.4 1.1', stroke: '#8FC4D9', strokeWidth: 1.2, strokeLinecap: 'round' }),
        h('path', { d: 'M30.2 5.2c.2 1.6.8 2.2 2.4 2.4-1.6.2-2.2.8-2.4 2.4-.2-1.6-.8-2.2-2.4-2.4 1.6-.2 2.2-.8 2.4-2.4Z', fill: '#E0A548' })
      )
    }

    function CardDetails({ card, t }) {
      const sourceRows = [
        [t('card.sourceTitle'), card.source.title],
        [t('card.sourceAuthor'), card.source.author],
        [t('card.sourceLocation'), card.source.location],
        [t('card.sourceNote'), card.source.note],
      ].filter(row => row[1] !== '')
      const breakdownRows = [
        [t('field.goal'), card.breakdown.goal],
        [t('field.obstacle'), card.breakdown.obstacle],
        [t('field.cost'), card.breakdown.cost],
        [t('field.informationGap'), card.breakdown.informationGap],
        [t('field.emotionalBeat'), card.breakdown.emotionalBeat],
        [t('field.technique'), card.breakdown.technique],
      ].filter(row => row[1] !== '')
      const hasAny = sourceRows.length > 0 || breakdownRows.length > 0 || card.variation !== '' || card.excerpt !== ''
      if (!hasAny) {
        return h('div', { className: 'nml-detail' }, h('p', { className: 'nml-hint' }, t('card.noDetails')))
      }
      const definitionList = rows => h('dl', { className: 'nml-kv' }, rows.flatMap(([label, value]) => [
        h('dt', { key: 'dt:' + label }, label),
        h('dd', { key: 'dd:' + label }, value),
      ]))
      return h('div', { className: 'nml-detail' },
        sourceRows.length > 0
          ? h('section', { className: 'nml-detail-section' },
              h('h4', { className: 'nml-detail-title' }, t('card.source')),
              definitionList(sourceRows))
          : null,
        breakdownRows.length > 0
          ? h('section', { className: 'nml-detail-section' },
              h('h4', { className: 'nml-detail-title' }, t('card.breakdown')),
              definitionList(breakdownRows))
          : null,
        card.variation !== ''
          ? h('section', { className: 'nml-detail-section' },
              h('h4', { className: 'nml-detail-title' }, t('card.variation')),
              h('p', { className: 'nml-detail-text' }, card.variation))
          : null,
        card.excerpt !== ''
          ? h('section', { className: 'nml-detail-section' },
              h('h4', { className: 'nml-detail-title' }, t('card.excerpt')),
              h('blockquote', { className: 'nml-quote' }, card.excerpt))
          : null
      )
    }

    function QuickRatingRow({ card, t, busy, onRate, onUseCount }) {
      const useCount = typeof card.useCount === 'number' ? card.useCount : 0
      return h('div', { className: 'nml-card-meta-row' },
        h(Stars, { value: card.rating, t, busy, onRate: rating => onRate(card.id, rating) }),
        h('span', { className: 'nml-card-date' }, t('card.useCount', { count: useCount })),
        h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-ghost', disabled: busy, title: t('card.useOnce'), onClick: () => onUseCount(card.id, 1) }, t('card.useOnce')),
        useCount > 0
          ? h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-ghost', disabled: busy, title: t('card.undoUse'), onClick: () => onUseCount(card.id, -1) }, t('card.undoUse'))
          : null
      )
    }

    function CardItem({ card, t, busy, confirming, activeTags, onEdit, onRequestDelete, onConfirmDelete, onCancelDelete, onTagClick, onScopeClick, onRate, onUseCount, onQuickStatus, onArchive, onRestoreTrash }) {
      const [open, setOpen] = useState(false)
      const status = STATUSES.includes(card.status) ? card.status : 'ready'
      const visibleTags = (card.tags || []).filter(tag => TAG_VOCABULARY.includes(tag))
      const stageList = Array.isArray(card.stage) ? card.stage : []
      const sourceLine = [card.source.title, card.source.author, card.source.location].filter(Boolean).join(' · ')
      const date = formatDate(card.updatedAt)
      return h('article', { className: 'nml-card', role: 'listitem' },
        h('div', { className: 'nml-card-head' },
          h('h3', { className: 'nml-card-title' }, card.title),
          h('button', {
            type: 'button',
            className: 'nml-icon-btn',
            'aria-expanded': open,
            'aria-label': open ? t('card.collapse') : t('card.expand'),
            title: open ? t('card.collapse') : t('card.expand'),
            onClick: () => setOpen(value => !value),
          }, open ? '▴' : '▾')
        ),
        h('div', { className: 'nml-badges' },
          h('span', { className: 'nml-badge nml-badge-' + status }, t('status.' + status)),
          stageList.map(stage => h('span', { key: 'stage:' + stage, className: 'nml-badge nml-badge-stage' }, stage)),
          card.scope !== ''
            ? h('button', { type: 'button', className: 'nml-badge', title: t('filter.scope'), onClick: () => onScopeClick(card.scope) }, card.scope)
            : null,
          visibleTags.map(tag => h('button', {
            key: tag,
            type: 'button',
            className: 'nml-badge',
            'aria-pressed': Array.isArray(activeTags) && activeTags.includes(tag),
            title: '#' + tag,
            onClick: () => onTagClick(tag),
          }, '#' + tag))
        ),
        sourceLine !== '' ? h('div', { className: 'nml-source-line' }, sourceLine) : null,
        h(QuickRatingRow, { card, t, busy, onRate, onUseCount }),
        !open && card.excerpt !== '' ? h('blockquote', { className: 'nml-excerpt' }, card.excerpt) : null,
        open ? h(CardDetails, { card, t }) : null,
        h('div', { className: 'nml-card-footer' },
          date !== '' ? h('span', { className: 'nml-card-date' }, t('card.updatedAt', { date })) : h('span', { className: 'nml-card-date' }),
          h('div', { className: 'nml-card-actions' },
            confirming
              ? h(Fragment, null,
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => onConfirmDelete(card.id) }, t('card.confirmDelete')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: onCancelDelete }, t('card.cancel')))
              : h(Fragment, null,
                  status !== 'ready'
                    ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onQuickStatus(card.id, 'ready') }, t('card.markReady'))
                    : null,
                  card.deletedAt
                    ? h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy, onClick: () => onRestoreTrash(card.id) }, t('card.restoreTrash'))
                    : h(Fragment, null,
                        h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onEdit(card) }, t('card.edit')),
                        h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onArchive(card.id, !card.archivedAt) }, card.archivedAt ? t('card.unarchive') : t('card.archive'))),
                  card.deletedAt
                    ? null
                    : h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => onRequestDelete(card.id) }, t('card.delete')))
          )
        )
      )
    }

    function InspirationCard({ card, t, fromFiltered, onAgain, onClose, againDisabled, busy, onRate, onUseCount, onCopyPlan, onQuickStatus }) {
      const status = STATUSES.includes(card.status) ? card.status : 'ready'
      const visibleTags = (card.tags || []).filter(tag => TAG_VOCABULARY.includes(tag))
      const stageList = Array.isArray(card.stage) ? card.stage : []
      return h('section', { className: 'nml-inspiration', 'aria-label': t('inspiration.title') },
        h('div', { className: 'nml-inspiration-head' },
          h('h3', { className: 'nml-inspiration-title' }, h('span', { 'aria-hidden': true }, '✦'), t('inspiration.title')),
          h('span', { className: 'nml-inspiration-hint' }, fromFiltered ? t('inspiration.fromFiltered') : t('inspiration.fromAll'))
        ),
        h('p', { className: 'nml-inspiration-name' }, card.title),
        h('div', { className: 'nml-badges' },
          h('span', { className: 'nml-badge nml-badge-' + status }, t('status.' + status)),
          stageList.map(stage => h('span', { key: 'stage:' + stage, className: 'nml-badge nml-badge-stage' }, stage)),
          card.scope !== '' ? h('span', { className: 'nml-badge' }, card.scope) : null,
          visibleTags.map(tag => h('span', { key: tag, className: 'nml-badge' }, '#' + tag))
        ),
        h(QuickRatingRow, { card, t, busy, onRate, onUseCount }),
        h(CardDetails, { card, t }),
        h('div', { className: 'nml-inspiration-actions' },
          h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: againDisabled, onClick: onAgain }, t('inspiration.again')),
          h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy, onClick: onCopyPlan }, t('inspiration.useForPlan')),
          status !== 'ready'
            ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => onQuickStatus(card.id, 'ready') }, t('card.markReady'))
            : null,
          h('button', { type: 'button', className: 'nml-btn nml-btn-small', onClick: onClose }, t('inspiration.close'))
        )
      )
    }

    function ComboPanel({ t, slots, bookCard, stage, hookPosition, busy, poolSize, hintText, onStageChange, onHookPositionChange, onSwap, onAgainAll, onCopyAll, onClose, onRate, onUseCount }) {
      const available = slots.filter(Boolean).length
      const complete = available === slots.length
      const slotLabels = [t('combo.slotArc'), t('combo.slot0'), t('combo.slot1'), t('combo.slot2')]
      return h('section', { className: 'nml-combo', 'aria-label': t('combo.title') },
        h('div', { className: 'nml-inspiration-head' },
          h('h3', { className: 'nml-inspiration-title' }, h('span', { 'aria-hidden': true }, '✦'), t('combo.title')),
          h('span', { className: 'nml-inspiration-hint' }, hintText || '')
        ),
        h('div', { className: 'nml-combo-controls' },
          h('label', { className: 'nml-combo-control' },
            h('span', null, t('combo.stage')),
            h('select', { className: 'nml-select', value: stage, disabled: busy, 'aria-label': t('combo.stage'), onChange: event => onStageChange(event.target.value) },
              STORY_STAGES.map(item => h('option', { key: item, value: item }, item)))
          ),
          h('label', { className: 'nml-combo-control' },
            h('span', null, t('combo.hookPosition')),
            h('select', { className: 'nml-select', value: hookPosition, disabled: busy, 'aria-label': t('combo.hookPosition'), onChange: event => onHookPositionChange(event.target.value) },
              HOOK_POSITIONS.map((item, index) => h('option', { key: item, value: item }, t('combo.pos' + index))))
          )
        ),
        bookCard !== null && bookCard !== undefined
          ? h('div', { className: 'nml-combo-book' },
              h('div', { className: 'nml-combo-label' }, t('combo.bookConstraint')),
              h('p', { className: 'nml-detail-text' }, h('strong', null, bookCard.title)),
              bookCard.breakdown.technique !== ''
                ? h('p', { className: 'nml-hint', style: { marginTop: '2px' } }, bookCard.breakdown.technique)
                : null
            )
          : null,
        slots.map((card, idx) => h('div', { key: 'combo-slot-' + idx, className: 'nml-combo-slot' },
          h('div', { className: 'nml-combo-label' }, slotLabels[idx]),
          card === null
            ? h('p', { className: 'nml-hint' }, idx === 0 ? t('combo.missingArc') : t('combo.missingSlot', { slot: slotLabels[idx] }))
            : h(Fragment, null,
                h('p', { className: 'nml-inspiration-name', style: { margin: '0 0 4px' } }, card.title),
                h('div', { className: 'nml-badges' },
                  (card.stage || []).map(item => h('span', { key: 'stage:' + item, className: 'nml-badge nml-badge-stage' }, item)),
                  card.scope !== '' ? h('span', { className: 'nml-badge' }, card.scope) : null,
                  (card.tags || []).filter(tag => TAG_VOCABULARY.includes(tag)).slice(0, 4).map(tag => h('span', { key: tag, className: 'nml-badge' }, '#' + tag))
                ),
                idx > 0 ? h(QuickRatingRow, { card, t, busy, onRate, onUseCount }) : null,
                card.breakdown.technique !== ''
                  ? h('p', { className: 'nml-detail-text', style: { marginTop: '4px' } },
                      h('strong', null, t('field.technique') + '：'), card.breakdown.technique)
                  : null,
                card.variation !== '' ? h('p', { className: 'nml-hint', style: { marginTop: '4px' } }, card.variation) : null,
                h('div', { style: { marginTop: '6px' } },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || poolSize < 2, onClick: () => onSwap(idx) }, t('combo.swap'))
                )
              )
        )),
        h('div', { className: 'nml-inspiration-actions' },
          h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || poolSize === 0, onClick: onAgainAll }, t('combo.againAll')),
          h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy || !complete, title: complete ? '' : t('combo.needComplete'), onClick: onCopyAll }, t('combo.copyAll')),
          h('button', { type: 'button', className: 'nml-btn nml-btn-small', onClick: onClose }, t('combo.close'))
        )
      )
    }

    function TagMergeForm({ t, cards, tagCounts, busy, error, onCancel, onSubmit }) {
      const [selected, setSelected] = useState([])
      const [target, setTarget] = useState('')
      const [localError, setLocalError] = useState(null)
      const toggle = tag => setSelected(prev => prev.includes(tag) ? prev.filter(x => x !== tag) : [...prev, tag])
      const affected = cards.filter(card => Array.isArray(card.tags) && card.tags.some(tag => selected.includes(tag))).length
      const submit = event => {
        event.preventDefault()
        if (busy) return
        if (selected.length === 0 || target.trim() === '') {
          setLocalError(t('tagMerge.needSelection'))
          return
        }
        if (selected.length === 1 && selected[0] === target.trim().replace(/^#+/, '')) {
          setLocalError(t('tagMerge.noop'))
          return
        }
        setLocalError(null)
        onSubmit(selected, target.trim().replace(/^#+/, ''))
      }
      return h('form', { className: 'nml-editor', onSubmit: submit, noValidate: true },
        h('div', { className: 'nml-editor-head' },
          h('button', { type: 'button', className: 'nml-icon-btn', disabled: busy, 'aria-label': t('form.back'), title: t('form.back'), onClick: onCancel }, '←'),
          h('h2', { className: 'nml-editor-title' }, t('tagMerge.title'))
        ),
        h('div', { className: 'nml-editor-scroll' },
          localError !== null ? h('div', { className: 'nml-error', role: 'alert' }, localError) : null,
          error !== null ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
          h('p', { className: 'nml-hint' }, t('tagMerge.hint')),
          tagCounts.length === 0
            ? h('p', { className: 'nml-hint' }, t('tagMerge.empty'))
            : h('div', { className: 'nml-stat-list' },
                tagCounts.map(([tag, count]) => h('label', { key: 'tm:' + tag, className: 'nml-check' },
                  h('input', { type: 'checkbox', checked: selected.includes(tag), onChange: () => toggle(tag) }),
                  h('span', null, '#' + tag + ' (' + count + ')')
                ))
              ),
          h('label', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('tagMerge.targetLabel')),
            h('input', { className: 'nml-input', type: 'text', value: target, placeholder: t('tagMerge.targetPlaceholder'), maxLength: 40, list: 'nml-tag-merge-targets', onChange: e => setTarget(e.target.value) }),
            h('datalist', { id: 'nml-tag-merge-targets' }, TAG_VOCABULARY.map(tag => h('option', { key: tag, value: tag })))
          ),
          h('p', { className: 'nml-hint' },
            t('tagMerge.selectedCount', { n: selected.length }) + ' · ' + t('tagMerge.affected', { n: affected })
          )
        ),
        h('div', { className: 'nml-editor-footer' },
          h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: onCancel }, t('form.cancel')),
          h('button', { type: 'submit', className: 'nml-btn nml-btn-primary', disabled: busy || selected.length === 0 || target.trim() === '' }, t('tagMerge.submit'))
        )
      )
    }

    function StatsPanel({ t, cards, typeCounts, tagCounts, statusCounts, typeFilter, tagFilter, onToggleType, onToggleTag }) {
      const ratedCards = cards.filter(card => card.rating > 0)
      const avgRating = ratedCards.length > 0
        ? (ratedCards.reduce((sum, card) => sum + card.rating, 0) / ratedCards.length).toFixed(1)
        : '0.0'
      const unusedCount = cards.filter(card => (card.useCount || 0) === 0).length
      const levelCounts = {
        book: cards.filter(card => card.level === 'book').length,
        arc: cards.filter(card => card.level === 'arc').length,
        scene: cards.filter(card => card.level === 'scene').length,
      }
      const typeList = typeCounts.length === 0
        ? h('p', { className: 'nml-hint' }, t('stats.empty'))
        : h('div', { className: 'nml-stat-list' }, typeCounts.map(([key, count]) => h('button', {
            key: 'stat-type:' + key,
            type: 'button',
            className: 'nml-stat-row',
            'aria-pressed': typeFilter === 't:' + key,
            onClick: () => onToggleType(key),
          }, h('span', { className: 'nml-stat-label' }, key || t('filter.uncategorized')), h('span', { className: 'nml-stat-count' }, String(count)))))
      const tagList = tagCounts.length === 0
        ? h('p', { className: 'nml-hint' }, t('stats.empty'))
        : h('div', { className: 'nml-stat-list' }, tagCounts.map(([tag, count]) => h('button', {
            key: 'stat-tag:' + tag,
            type: 'button',
            className: 'nml-stat-row',
            'aria-pressed': tagFilter === 'g:' + tag,
            onClick: () => onToggleTag(tag),
          }, h('span', { className: 'nml-stat-label' }, '#' + tag), h('span', { className: 'nml-stat-count' }, String(count)))))
      return h('details', { className: 'nml-stats' },
        h('summary', null,
          h('span', null, t('stats.title')),
          h('span', { className: 'nml-stats-arrow', 'aria-hidden': true }, '▾')
        ),
        h('div', { className: 'nml-stats-body' },
          h('div', { className: 'nml-stats-status' }, t('stats.statusLine', {
            draft: statusCounts.draft,
            ready: statusCounts.ready,
            used: statusCounts.used,
          })),
          h('div', { className: 'nml-stats-status' }, t('stats.scoreLine', { avg: avgRating, rated: ratedCards.length, unused: unusedCount })),
          h('div', { className: 'nml-stats-status' }, t('stats.levelLine', levelCounts)),
          h('div', { className: 'nml-stats-columns' },
            h('div', null, h('h3', { className: 'nml-stats-col-title' }, t('stats.types')), typeList),
            h('div', null, h('h3', { className: 'nml-stats-col-title' }, t('stats.tags')), tagList)
          ),
          h('p', { className: 'nml-stats-hint' }, t('stats.hint'))
        )
      )
    }

    function CardForm({ t, mode, initialCard, busy, error, scopeOptions, onCancel, onSubmit }) {
      const [form, setForm] = useState(() => draftFromCard(initialCard))
      const [localError, setLocalError] = useState(null)
      const selectedTags = parseTags(form.tags)
      const legacyTags = selectedTags.filter(tag => !TAG_VOCABULARY.includes(tag))
      const stageValue = Array.isArray(form.stage) ? form.stage : []
      const toggleFormTag = tag => setForm(previous => {
        const current = parseTags(previous.tags)
        const next = current.includes(tag) ? current.filter(item => item !== tag) : current.concat([tag])
        return { ...previous, tags: next.join(', ') }
      })
      const toggleFormStage = value => setForm(previous => {
        const current = Array.isArray(previous.stage) ? previous.stage : []
        if (value === '通用') return { ...previous, stage: current.includes('通用') ? [] : ['通用'] }
        const specific = current.filter(stage => stage !== '通用')
        const next = specific.includes(value) ? specific.filter(stage => stage !== value) : specific.concat([value])
        return { ...previous, stage: next }
      })
      const setField = name => event => {
        const value = event.target.value
        setForm(previous => ({ ...previous, [name]: value }))
        if (name === 'title' && localError !== null) setLocalError(null)
      }
      const submit = event => {
        event.preventDefault()
        if (busy) return
        if (form.title.trim() === '') {
          setLocalError(t('form.titleRequired'))
          return
        }
        if (legacyTags.length > 0) {
          setLocalError(t('form.tagsBlocked'))
          return
        }
        onSubmit(buildDraft(form))
      }
      const keyDown = event => {
        if (event.key === 'Escape' && !busy && !(event.nativeEvent && event.nativeEvent.isComposing)) {
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }
      }
      const field = (label, control, options = {}) => h('label', { className: 'nml-field' },
        h('span', { className: 'nml-label' },
          label,
          options.required ? h('span', { className: 'nml-required', 'aria-hidden': true }, '*') : null
        ),
        control,
        options.hint ? h('span', { className: 'nml-hint' }, options.hint) : null
      )
      const textInput = (name, placeholder, maxLength) => h('input', {
        className: 'nml-input',
        type: 'text',
        value: form[name],
        placeholder,
        maxLength,
        onChange: setField(name),
        autoFocus: name === 'title',
        required: name === 'title',
      })
      const textArea = (name, rows, maxLength, placeholder) => h('textarea', {
        className: 'nml-textarea',
        rows,
        value: form[name],
        placeholder,
        maxLength,
        onChange: setField(name),
      })
      return h('form', { className: 'nml-editor', onSubmit: submit, onKeyDown: keyDown, noValidate: true },
        h('div', { className: 'nml-editor-head' },
          h('button', { type: 'button', className: 'nml-icon-btn', disabled: busy, 'aria-label': t('form.back'), title: t('form.back'), onClick: onCancel }, '←'),
          h('h2', { className: 'nml-editor-title' }, mode === 'edit' ? t('form.editTitle') : t('form.createTitle'))
        ),
        h('div', { className: 'nml-editor-scroll' },
          localError !== null ? h('div', { className: 'nml-error', role: 'alert' }, localError) : null,
          error !== null ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
          field(t('form.title'), textInput('title', t('form.titlePlaceholder'), 200), { required: true }),
          h('div', { className: 'nml-form-grid' },
            field(t('form.level'), h('select', { className: 'nml-select', value: form.level, onChange: setField('level') },
              LEVELS.map(level => h('option', { key: level, value: level }, t('level.' + level))))),
            field(t('form.status'), h('select', { className: 'nml-select', value: form.status, onChange: setField('status') },
              STATUSES.map(status => h('option', { key: status, value: status }, t('status.' + status)))))
          ),
          h('div', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('form.tags')),
            selectedTags.length > 0
              ? h('div', { className: 'nml-chip-row' }, selectedTags.map(tag => h('button', {
                  key: 'selected-tag:' + tag,
                  type: 'button',
                  className: 'nml-chip' + (TAG_VOCABULARY.includes(tag) ? '' : ' nml-chip-warn'),
                  'aria-pressed': true,
                  title: TAG_VOCABULARY.includes(tag) ? '点击移除' : '旧标签不在受控词表内，点击移除',
                  onClick: () => toggleFormTag(tag),
                }, '#' + tag + ' ×')))
              : null,
            legacyTags.length > 0
              ? h('p', { className: 'nml-hint', style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('form.tagsLegacy'))
              : null,
            h('div', { className: 'nml-chip-group' }, TAG_GROUPS.map(group => h('div', { key: 'tag-group:' + group.label, className: 'nml-chip-group' },
              h('span', { className: 'nml-chip-group-label' }, group.label),
              h('div', { className: 'nml-chip-row' }, group.tags.map(tag => h('button', {
                key: 'tag-option:' + tag,
                type: 'button',
                className: 'nml-chip',
                'aria-pressed': selectedTags.includes(tag),
                onClick: () => toggleFormTag(tag),
              }, tag)))
            ))),
            h('span', { className: 'nml-hint' }, t('form.tagsHint'))
          ),
          h('div', { className: 'nml-field' },
            h('span', { className: 'nml-label' }, t('form.stage')),
            h('div', { className: 'nml-chip-row' },
              STORY_STAGES.map(stage => h('button', {
                key: 'stage-option:' + stage,
                type: 'button',
                className: 'nml-chip',
                'aria-pressed': stageValue.includes(stage),
                onClick: () => toggleFormStage(stage),
              }, stage)),
              h('button', {
                type: 'button',
                className: 'nml-chip',
                'aria-pressed': stageValue.length === 0 || stageValue.includes('通用'),
                onClick: () => toggleFormStage('通用'),
              }, '通用')
            ),
            h('span', { className: 'nml-hint' }, t('form.stageHint'))
          ),
          field(t('form.scope'), h('input', {
              className: 'nml-input',
              type: 'text',
              value: form.scope,
              placeholder: t('form.scopePlaceholder'),
              maxLength: 40,
              list: 'nml-scope-options',
              onChange: setField('scope'),
            }), { hint: t('form.scopeHint') }),
          scopeOptions && scopeOptions.length > 0
            ? h('datalist', { id: 'nml-scope-options' },
                scopeOptions.filter(s => s !== '').map(s => h('option', { key: 'scope-opt:' + s, value: s })))
            : null,
          h('p', { className: 'nml-hint' }, t('form.protectedHint')),
          h('h3', { className: 'nml-section-title' }, t('form.sourceSection')),
          field(t('form.sourceTitle'), textInput('sourceTitle', '', 200)),
          h('div', { className: 'nml-form-grid' },
            field(t('form.sourceAuthor'), textInput('sourceAuthor', '', 120)),
            field(t('form.sourceLocation'), textInput('sourceLocation', '', 160))
          ),
          field(t('form.sourceNote'), textArea('sourceNote', 2, 2000)),
          h('h3', { className: 'nml-section-title' }, t('form.breakdownSection')),
          h('p', { className: 'nml-hint' }, t('form.breakdownHint')),
          field(t('form.goal'), textArea('goal', 2, 6000)),
          field(t('form.obstacle'), textArea('obstacle', 2, 6000)),
          field(t('form.cost'), textArea('cost', 2, 6000)),
          field(t('form.informationGap'), textArea('informationGap', 2, 6000)),
          field(t('form.emotionalBeat'), textArea('emotionalBeat', 2, 6000)),
          field(t('form.technique'), textArea('technique', 3, 6000)),
          field(t('form.variation'), textArea('variation', 3, 12000, t('form.variationPlaceholder'))),
          field(t('form.excerpt'), textArea('excerpt', 2, 2000, t('form.excerptPlaceholder')))
        ),
        h('div', { className: 'nml-editor-footer' },
          h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: onCancel }, t('form.cancel')),
          h('button', { type: 'submit', className: 'nml-btn nml-btn-primary', disabled: busy }, busy ? t('form.saving') : t('form.save'))
        )
      )
    }

    function Title({ t }) {
      return h('span', {
        style: { display: 'inline-flex', alignItems: 'center', gap: '5px', minWidth: 0 },
      },
        h(NovelIcon, { size: 14 }),
        h('span', { style: { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, t('tab.title'))
      )
    }

    return {
      inject: ['slots', 'locale', 'connection', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        const KIND = PACKAGE + ':novel-materials'
        const ID = PACKAGE
        const t = ctx.locale.bind(NS)

        const call = async (endpoint, payload, signal) => {
          try {
            const result = await ctx.connection.rpc.call(CHANNEL, endpoint, payload, signal)
            if (isRecord(result) && (result.ok === true || result.ok === false)) return result
            return { ok: false, error: { code: 'novel-materials/transport', message: '' } }
          } catch (error) {
            if (isRecord(error) && error.name === 'AbortError') throw error
            return { ok: false, error: { code: 'novel-materials/transport', message: errorText(error, '') } }
          }
        }

        function Body({ sessionId, t }) {
          const [rawCards, setRawCards] = useState([])
          const [workspace, setWorkspace] = useState(null)
          const [file, setFile] = useState('')
          const [docFile, setDocFile] = useState('')
          const [sources, setSources] = useState([])
          const [importOpen, setImportOpen] = useState(false)
          const [importing, setImporting] = useState(false)
          const [importError, setImportError] = useState(null)
          const [notice, setNotice] = useState(null)
          const [loading, setLoading] = useState(true)
          const [loadError, setLoadError] = useState(null)
          const [reloadToken, setReloadToken] = useState(0)
          const [query, setQuery] = useState('')
          const [selectedTags, setSelectedTags] = useState([])
          const [statusFilter, setStatusFilter] = useState('')
          const [activeLevel, setActiveLevel] = useState('scene')
          const [manageOpen, setManageOpen] = useState(false)
          const [tagPanelOpen, setTagPanelOpen] = useState(false)
          const [scopeFilter, setScopeFilter] = useState('')
          const [useFilter, setUseFilter] = useState('')
          const [ratingFilter, setRatingFilter] = useState('')
          const [sortBy, setSortBy] = useState('updated')
          const [avoidRecent, setAvoidRecent] = useState(false)
          const [coolChapters, setCoolChapters] = useState(5)
          const [comboIds, setComboIds] = useState(null)
          const [comboStage, setComboStage] = useState('开局')
          const [comboHookPosition, setComboHookPosition] = useState('章末')
          const [tagMergeOpen, setTagMergeOpen] = useState(false)
          const [tagMergeError, setTagMergeError] = useState(null)
          const [editing, setEditing] = useState(null)
          const [inspirationId, setInspirationId] = useState(null)
          const [confirmingId, setConfirmingId] = useState(null)
          const [confirmingSourceId, setConfirmingSourceId] = useState(null)
          const [copiedSourceId, setCopiedSourceId] = useState(null)
          const [busy, setBusy] = useState(false)
          const [actionError, setActionError] = useState(null)
          const [viewMode, setViewMode] = useState('active')
          const [relevance, setRelevance] = useState(null)
          const [revision, setRevision] = useState(0)
          const [backupPanel, setBackupPanel] = useState(null)
          const [deepCases, setDeepCases] = useState({ open: false, list: [], selected: '', title: '', content: '', loading: false, error: null })
          const scrollRef = useRef(null)
          const backupInputRef = useRef(null)
          const quietGuardRef = useRef({})
          quietGuardRef.current = { editing, importOpen, busy: busy || importing, loading }
          const cards = useMemo(() => rawCards.filter(card => {
            if (viewMode === 'trash') return Boolean(card.deletedAt)
            if (viewMode === 'archived') return !card.deletedAt && Boolean(card.archivedAt)
            return !card.deletedAt && !card.archivedAt
          }), [rawCards, viewMode])

          useEffect(() => {
            setRawCards([])
            setWorkspace(null)
            setFile('')
            setDocFile('')
            setSources([])
            setImportOpen(false)
            setImporting(false)
            setImportError(null)
            setNotice(null)
            setLoadError(null)
            setQuery('')
            setSelectedTags([])
            setStatusFilter('')
            setActiveLevel('scene')
            setManageOpen(false)
            setTagPanelOpen(false)
            setScopeFilter('')
            setUseFilter('')
            setRatingFilter('')
            setSortBy('updated')
            setAvoidRecent(false)
            setCoolChapters(5)
            setComboIds(null)
            setComboStage('开局')
            setComboHookPosition('章末')
            setTagMergeOpen(false)
            setTagMergeError(null)
            setConfirmingSourceId(null)
            setCopiedSourceId(null)
            setEditing(null)
            setInspirationId(null)
            setConfirmingId(null)
            setBusy(false)
            setActionError(null)
            setViewMode('active')
            setRelevance(null)
            setRevision(0)
            setBackupPanel(null)
          }, [sessionId])

          // Relevance search is local-only on the Host (MiniSearch, no model
          // calls). Keep the old exact filtering as fallback while it loads.
          useEffect(() => {
            const q = query.trim()
            if (q === '' || typeof sessionId !== 'string' || sessionId === '') {
              setRelevance(null)
              return undefined
            }
            let alive = true
            const controller = new AbortController()
            const timer = setTimeout(() => {
              call('search', { sessionId, query: q }, controller.signal).then(result => {
                if (!alive || !result.ok) return
                const hits = isRecord(result.value) && Array.isArray(result.value.hits) ? result.value.hits : []
                setRelevance(hits.map(hit => ({ id: stringValue(hit.id), score: Number(hit.score) || 0 })))
              }).catch(() => undefined)
            }, 160)
            return () => {
              alive = false
              clearTimeout(timer)
              controller.abort()
            }
          }, [sessionId, query, revision, rawCards])

          useEffect(() => {
            let alive = true
            const controller = new AbortController()
            setLoading(true)
            setLoadError(null)
            if (typeof sessionId !== 'string' || sessionId === '') {
              setLoading(false)
              setLoadError(t('error.load', { message: t('error.unknown') }))
              return () => { alive = false; controller.abort() }
            }
            call('load', { sessionId }, controller.signal).then(result => {
              if (!alive) return
              if (result.ok) {
                const value = isRecord(result.value) ? result.value : {}
                setRawCards(Array.isArray(value.cards) ? value.cards.map(normalizeCard).filter(card => card.id !== '') : [])
                setWorkspace(isRecord(value.workspace) ? value.workspace : null)
                setFile(typeof value.file === 'string' ? value.file : '')
                setDocFile(typeof value.docFile === 'string' ? value.docFile : '')
                setSources(Array.isArray(value.sources) ? value.sources.map(normalizeSourceRecord) : [])
                if (typeof value.revision === 'number') setRevision(value.revision)
                setLoadError(null)
              } else {
                setLoadError(t('error.load', { message: errorText(result.error, t('error.unknown')) }))
              }
              setLoading(false)
            }).catch(error => {
              if (!alive) return
              if (isRecord(error) && error.name === 'AbortError') return
              setLoadError(t('error.load', { message: errorText(error, t('error.unknown')) }))
              setLoading(false)
            })
            return () => { alive = false; controller.abort() }
          }, [sessionId, reloadToken])

          // Quietly pick up cards written by the session AI (or another tab)
          // without disturbing an open form or the user's current filters.
          useEffect(() => {
            if (typeof sessionId !== 'string' || sessionId === '') return undefined
            const timer = setInterval(() => {
              const guard = quietGuardRef.current
              if (guard.editing !== null || guard.importOpen || guard.busy || guard.loading) return
              call('load', { sessionId }).then(result => {
                if (!result.ok) return
                const value = isRecord(result.value) ? result.value : {}
                setRawCards(Array.isArray(value.cards) ? value.cards.map(normalizeCard).filter(card => card.id !== '') : [])
                setSources(Array.isArray(value.sources) ? value.sources.map(normalizeSourceRecord) : [])
                if (typeof value.revision === 'number') setRevision(value.revision)
                if (typeof value.docFile === 'string') setDocFile(value.docFile)
              }).catch(() => undefined)
            }, 20000)
            return () => clearInterval(timer)
          }, [sessionId])

          const sortedCardsAll = useMemo(() => cards.slice().sort((left, right) => {
            const leftTime = Date.parse(left.updatedAt)
            const rightTime = Date.parse(right.updatedAt)
            return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime)
          }), [cards])
          const levelCards = useMemo(() => cards.filter(card => card.level === activeLevel), [cards, activeLevel])
          const levelCounts = useMemo(() => {
            const counts = { book: 0, arc: 0, scene: 0 }
            for (const card of cards) counts[card.level] = (counts[card.level] || 0) + 1
            return counts
          }, [cards])
          const legacyTagStats = useMemo(() => {
            const tags = new Set()
            let cardCount = 0
            for (const card of cards) {
              const bad = (card.tags || []).filter(tag => !TAG_VOCABULARY.includes(tag))
              if (bad.length > 0) {
                cardCount += 1
                for (const tag of bad) tags.add(tag)
              }
            }
            return { tags: tags.size, cards: cardCount }
          }, [cards])
          const tagCounts = useMemo(() => {
            const counts = new Map()
            for (const card of levelCards) {
              for (const tag of card.tags) {
                if (!TAG_VOCABULARY.includes(tag)) continue
                counts.set(tag, (counts.get(tag) || 0) + 1)
              }
            }
            return Array.from(counts.entries()).sort((left, right) => right[1] - left[1] || TAG_VOCABULARY.indexOf(left[0]) - TAG_VOCABULARY.indexOf(right[0]))
          }, [levelCards])
          const allTagCounts = useMemo(() => {
            const counts = new Map()
            for (const card of cards) {
              for (const tag of card.tags) {
                if (!TAG_VOCABULARY.includes(tag)) continue
                counts.set(tag, (counts.get(tag) || 0) + 1)
              }
            }
            return Array.from(counts.entries()).sort((left, right) => right[1] - left[1] || TAG_VOCABULARY.indexOf(left[0]) - TAG_VOCABULARY.indexOf(right[0]))
          }, [cards])
          const scopeOptions = useMemo(() => {
            const set = new Set()
            for (const card of cards) if (card.scope !== '') set.add(card.scope)
            return Array.from(set).sort((a, b) => a.localeCompare(b))
          }, [cards])

          const activeFilters = query.trim() !== '' || selectedTags.length > 0 || statusFilter !== ''
            || scopeFilter !== '' || useFilter !== '' || ratingFilter !== ''
          const searchRank = useMemo(() => {
            const map = new Map()
            if (Array.isArray(relevance)) relevance.forEach((hit, index) => map.set(hit.id, index))
            return map
          }, [relevance])

          const filteredAll = useMemo(() => {
            const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
            const list = sortedCardsAll.filter(card => {
              if (selectedTags.length > 0 && !selectedTags.every(tag => card.tags.includes(tag))) return false
              if (statusFilter !== '' && card.status !== statusFilter) return false
              if (scopeFilter !== '' && (card.scope || '通用') !== scopeFilter) return false
              if (useFilter === 'unused' && card.useCount !== 0) return false
              if (useFilter === 'light' && !(card.useCount >= 1 && card.useCount <= 2)) return false
              if (useFilter === 'heavy' && card.useCount < 3) return false
              if (ratingFilter === 'unrated' && card.rating !== 0) return false
              if (ratingFilter !== '' && ratingFilter !== 'unrated' && card.rating < Number(ratingFilter)) return false
              if (terms.length === 0) return true
              if (relevance !== null) return searchRank.has(card.id)
              const haystack = cardSearchText(card, t)
              return terms.every(term => haystack.includes(term))
            })
            if (sortBy === 'rating') {
              return list.slice().sort((a, b) => b.rating - a.rating || (b.useCount || 0) - (a.useCount || 0))
            }
            if (sortBy === 'useDesc') return list.slice().sort((a, b) => (b.useCount || 0) - (a.useCount || 0))
            if (sortBy === 'useAsc') return list.slice().sort((a, b) => (a.useCount || 0) - (b.useCount || 0))
            if (query.trim() !== '' && relevance !== null && (sortBy === 'relevance' || sortBy === 'updated')) {
              return list.slice().sort((a, b) => (searchRank.get(a.id) ?? 1e9) - (searchRank.get(b.id) ?? 1e9))
            }
            return list
          }, [sortedCardsAll, query, selectedTags, statusFilter, scopeFilter, useFilter, ratingFilter, sortBy, t, relevance, searchRank])

          const filteredSorted = useMemo(() => filteredAll.filter(card => card.level === activeLevel), [filteredAll, activeLevel])
          const sortedAll = useMemo(() => sortedCardsAll.filter(card => card.level === activeLevel), [sortedCardsAll, activeLevel])

          const inspiration = useMemo(() => {
            if (inspirationId === null) return null
            return cards.find(card => card.id === inspirationId) || null
          }, [cards, inspirationId])

          const comboCards = useMemo(() => {
            if (!Array.isArray(comboIds)) return null
            return comboIds.map(id => cards.find(card => card.id === id) || null)
          }, [cards, comboIds])
          const bookCard = useMemo(() => cards.find(card => card.level === 'book') || null, [cards])

          const pool = activeFilters ? filteredSorted : sortedAll
          const maxUsedChapter = useMemo(() => globalMaxUsedChapter(cards), [cards])
          const drawPool = useMemo(() => {
            if (!avoidRecent) return pool
            return pool.filter(card => !isCardInCooling(card, maxUsedChapter, coolChapters))
          }, [pool, avoidRecent, maxUsedChapter, coolChapters])
          const comboBasePool = activeFilters ? filteredAll : sortedCardsAll
          const comboDrawPool = useMemo(() => {
            if (!avoidRecent) return comboBasePool
            return comboBasePool.filter(card => !isCardInCooling(card, maxUsedChapter, coolChapters))
          }, [comboBasePool, avoidRecent, maxUsedChapter, coolChapters])
          const comboPoolSize = useMemo(() => comboDrawPool.filter(card => (card.level === 'scene' || card.level === 'arc') && cardAppliesToStage(card, comboStage)).length, [comboDrawPool, comboStage])
          const randomDisabled = pool.length === 0 || busy || viewMode !== 'active'
          const comboDisabled = busy || viewMode !== 'active' || !comboDrawPool.some(card => card.level === 'scene' || card.level === 'arc')
          const initialBlocked = cards.length === 0 && (loading || loadError !== null)

          const clearFilters = () => {
            setQuery('')
            setSelectedTags([])
            setStatusFilter('')
            setScopeFilter('')
            setUseFilter('')
            setRatingFilter('')
            setSortBy('updated')
          }
          const toggleTagFilter = tag => {
            if (!TAG_VOCABULARY.includes(tag)) return
            setSelectedTags(previous => previous.includes(tag) ? previous.filter(item => item !== tag) : previous.concat([tag]))
          }
          const toggleScopeFilter = scope => {
            setScopeFilter(previous => previous === scope ? '' : scope)
          }
          const scrollToTop = () => {
            if (scrollRef.current !== null && typeof scrollRef.current.scrollTo === 'function') {
              scrollRef.current.scrollTo({ top: 0, behavior: 'smooth' })
            }
          }
          const drawInspiration = () => {
            const currentPool = drawPool
            if (currentPool.length === 0) {
              setNotice(t('draw.emptyPool'))
              return
            }
            setNotice(null)
            setComboIds(null)
            let index = Math.floor(Math.random() * currentPool.length)
            if (currentPool.length > 1 && currentPool[index].id === inspirationId) index = (index + 1) % currentPool.length
            setInspirationId(currentPool[index].id)
            scrollToTop()
          }
          const drawCombo = () => {
            const currentPool = comboDrawPool
            if (!currentPool.some(card => card.level === 'scene' || card.level === 'arc')) {
              setNotice(t('draw.emptyPool'))
              return
            }
            setNotice(null)
            setInspirationId(null)
            const arc = pickComboSlot(currentPool, 0, comboStage, [])
            const scenePool = currentPool.filter(card => card.level === 'scene')
            const [conflict, character, hook] = pickSceneCombo(scenePool, comboStage, arc ? [arc.id] : [])
            setComboIds([arc, conflict, character, hook].map(c => c ? c.id : ''))
            scrollToTop()
          }
          const swapComboSlot = index => {
            if (!Array.isArray(comboIds) || comboDrawPool.length === 0) return
            const others = comboIds.filter((id, i) => i !== index && id !== '')
            const picked = pickComboSlot(comboDrawPool, index, comboStage, others)
            if (!picked) return
            const next = comboIds.slice()
            next[index] = picked.id
            setComboIds(next)
          }
          const changeComboStage = value => {
            setComboStage(STORY_STAGES.includes(value) ? value : '开局')
            setComboIds(null)
          }
          const startCreate = () => {
            setActionError(null)
            setConfirmingId(null)
            setEditing({ mode: 'create', card: null })
          }
          const startEdit = card => {
            setActionError(null)
            setConfirmingId(null)
            setEditing({ mode: 'edit', card })
          }
          const cancelEdit = () => {
            if (!busy) {
              setEditing(null)
              setActionError(null)
            }
          }
          const refresh = () => {
            if (!loading && !busy) setReloadToken(value => value + 1)
          }
          const saveCard = async draft => {
            if (busy) return
            const mode = editing !== null && editing.mode === 'edit' ? 'edit' : 'create'
            const editingId = mode === 'edit' && editing !== null && editing.card !== null ? editing.card.id : ''
            const baseRevision = mode === 'edit' && editing !== null && editing.card !== null ? editing.card.revision : undefined
            setBusy(true)
            setActionError(null)
            try {
              const result = mode === 'edit'
                ? await call('update', { sessionId, id: editingId, card: draft, baseRevision })
                : await call('create', { sessionId, card: draft })
              if (result.ok) {
                const saved = normalizeCard(isRecord(result.value) ? result.value.card : {})
                if (saved.id === '') {
                  setActionError(t('error.save', { message: t('error.unknown') }))
                  return
                }
                setRawCards(previous => {
                  const index = previous.findIndex(card => card.id === saved.id)
                  if (index === -1) return previous.concat([saved])
                  const next = previous.slice()
                  next[index] = saved
                  return next
                })
                setEditing(null)
                setConfirmingId(null)
                if (typeof result.value.revision === 'number') setRevision(result.value.revision)
              } else {
                if (result.error && String(result.error.code || '').includes('version-conflict')) {
                  const currentCard = result.error.details && result.error.details.currentCard
                  if (isRecord(currentCard)) replaceCardInState(currentCard)
                  setEditing(null)
                  setActionError(t('form.saveConflict') + ' ' + errorText(result.error, ''))
                  return
                }
                setActionError(t('error.save', { message: errorText(result.error, t('error.unknown')) }))
              }
            } catch (error) {
              setActionError(t('error.save', { message: errorText(error, t('error.unknown')) }))
            } finally {
              setBusy(false)
            }
          }
          const deleteCard = async id => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('delete', { sessionId, id })
              if (result.ok) {
                setRawCards(previous => previous.map(card => card.id === id ? { ...card, deletedAt: new Date().toISOString() } : card))
                setInspirationId(previous => previous === id ? null : previous)
                setConfirmingId(null)
              } else {
                setActionError(t('error.delete', { message: errorText(result.error, t('error.unknown')) }))
              }
            } catch (error) {
              setActionError(t('error.delete', { message: errorText(error, t('error.unknown')) }))
            } finally {
              setBusy(false)
            }
          }
          const handleArchive = async (id, archived) => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('archive', { sessionId, id, archived })
              if (result.ok && isRecord(result.value)) {
                replaceCardInState(result.value.card)
                if (typeof result.value.revision === 'number') setRevision(result.value.revision)
                setConfirmingId(null)
              } else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }
          const handleRestoreTrash = async id => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('restoreTrash', { sessionId, id })
              if (result.ok && isRecord(result.value)) {
                replaceCardInState(result.value.card)
                if (typeof result.value.revision === 'number') setRevision(result.value.revision)
                setConfirmingId(null)
              } else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }
          const handleTaskAction = async (id, action) => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('task', { sessionId, id, action })
              if (result.ok && isRecord(result.value) && isRecord(result.value.source)) {
                const updated = normalizeSourceRecord(result.value.source)
                setSources(previous => previous.map(source => source.id === id ? updated : source))
                if (typeof result.value.revision === 'number') setRevision(result.value.revision)
                setNotice(action === 'cancel' ? '已请求取消；AI 会在下一步停止，未完成的结果不会记为完成。' : '任务已重置为待拆解，可复制拆解指令从检查点继续。')
              } else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const startImport = () => {
            setActionError(null)
            setConfirmingId(null)
            setImportError(null)
            setImportOpen(true)
          }
          const cancelImport = () => {
            if (importing) return
            setImportOpen(false)
            setImportError(null)
          }
          const handleImport = async draft => {
            if (importing) return
            setImporting(true)
            setImportError(null)
            setNotice(null)
            try {
              const result = await call('import', { sessionId, ...draft })
              if (result.ok) {
                const value = isRecord(result.value) ? result.value : {}
                const source = normalizeSourceRecord(value.source)
                setSources(previous => [source, ...previous.filter(item => item.id !== source.id)])
                if (typeof value.docFile === 'string') setDocFile(value.docFile)
                setImportOpen(false)
                setNotice(t('import.done', { title: source.title }))
              } else {
                setImportError(t('import.error', { message: errorText(result.error, t('error.unknown')) }))
              }
            } catch (error) {
              setImportError(t('import.error', { message: errorText(error, t('error.unknown')) }))
            } finally {
              setImporting(false)
            }
          }

          const handleCopySource = async source => {
            const textToCopy = `请拆解《${source.title}》（来源 id：${source.id}），按我导入时勾选的选项生成。`
            let okCopy = false
            try {
              if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(textToCopy)
                okCopy = true
              }
            } catch (_err) {
              okCopy = false
            }
            if (!okCopy) {
              try {
                const area = document.createElement('textarea')
                area.value = textToCopy
                area.style.position = 'fixed'
                area.style.opacity = '0'
                document.body.appendChild(area)
                area.select()
                okCopy = document.execCommand('copy')
                document.body.removeChild(area)
              } catch (_err2) {
                okCopy = false
              }
            }
            if (okCopy) {
              setCopiedSourceId(source.id)
              setNotice(t('source.copied'))
              setTimeout(() => setCopiedSourceId(current => current === source.id ? null : current), 8000)
            } else {
              setNotice(textToCopy)
            }
          }

          const handleRemoveSource = async id => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('deleteSource', { sessionId, id })
              if (result.ok) {
                setSources(previous => previous.filter(item => item.id !== id))
                setConfirmingSourceId(null)
              } else {
                setActionError(errorText(result.error, t('error.unknown')))
              }
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const replaceCardInState = savedRaw => {
            const saved = normalizeCard(savedRaw)
            if (saved.id !== '') {
              setRawCards(previous => previous.map(card => card.id === saved.id ? saved : card))
            }
          }

          const handleRate = async (id, rating) => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('patchCard', { sessionId, id, patch: { rating } })
              if (result.ok && isRecord(result.value)) replaceCardInState(result.value.card)
              else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const handleQuickStatus = async (id, status) => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('patchCard', { sessionId, id, patch: { status } })
              if (result.ok && isRecord(result.value)) replaceCardInState(result.value.card)
              else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const handleUseCount = async (id, delta) => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('useCard', { sessionId, id, delta })
              if (result.ok && isRecord(result.value)) replaceCardInState(result.value.card)
              else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const handleMergeTags = async (from, to) => {
            if (busy) return
            setBusy(true)
            setTagMergeError(null)
            try {
              const result = await call('mergeTags', { sessionId, from, to })
              if (result.ok && isRecord(result.value)) {
                const value = result.value
                if (Array.isArray(value.cards)) setRawCards(value.cards.map(normalizeCard).filter(card => card.id !== ''))
                setTagMergeOpen(false)
                setNotice(t('tagMerge.done', { count: typeof value.changedCount === 'number' ? value.changedCount : 0 }))
              } else {
                setTagMergeError(errorText(result.error, t('error.unknown')))
              }
            } catch (error) {
              setTagMergeError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const handleCreateFullBackup = async () => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('createBackup', { sessionId })
              if (result.ok && isRecord(result.value) && isRecord(result.value.backup)) {
                const backup = result.value.backup
                setNotice(t('backup.fullDone', { id: backup.id, files: backup.fileCount || 0 }))
              } else setNotice(t('backup.fullError', { message: errorText(result.error, t('error.unknown')) }))
            } catch (error) {
              setNotice(t('backup.fullError', { message: errorText(error, t('error.unknown')) }))
            } finally {
              setBusy(false)
            }
          }
          const handleOpenRestore = async () => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('listBackups', { sessionId })
              if (result.ok && isRecord(result.value) && Array.isArray(result.value.backups)) {
                const backups = result.value.backups
                setBackupPanel({ backups, selectedId: backups.length > 0 ? backups[0].id : '', mode: 'merge', plan: null, error: null, applying: false })
              } else setActionError(errorText(result.error, t('error.unknown')))
            } catch (error) {
              setActionError(errorText(error, t('error.unknown')))
            } finally {
              setBusy(false)
            }
          }
          const handlePreviewRestore = async () => {
            if (busy || backupPanel === null || backupPanel.selectedId === '') return
            setBusy(true)
            setBackupPanel(previous => previous === null ? null : { ...previous, plan: null, error: null })
            try {
              const result = await call('previewRestore', { sessionId, backupId: backupPanel.selectedId, mode: backupPanel.mode })
              if (result.ok && isRecord(result.value)) {
                setBackupPanel(previous => previous === null ? null : { ...previous, plan: result.value.plan, error: null })
              } else {
                const message = errorText(result.error, t('error.unknown'))
                setBackupPanel(previous => previous === null ? null : { ...previous, plan: null, error: message })
              }
            } catch (error) {
              const message = errorText(error, t('error.unknown'))
              setBackupPanel(previous => previous === null ? null : { ...previous, plan: null, error: message })
            } finally {
              setBusy(false)
            }
          }
          const handleApplyRestore = async () => {
            if (busy || backupPanel === null || !isRecord(backupPanel.plan)) return
            setBusy(true)
            setBackupPanel(previous => previous === null ? null : { ...previous, applying: true, error: null })
            try {
              const result = await call('applyRestore', { sessionId, planId: backupPanel.plan.id })
              if (result.ok && isRecord(result.value)) {
                setBackupPanel(null)
                setEditing(null)
                setImportOpen(false)
                setTagMergeOpen(false)
                setInspirationId(null)
                setComboIds(null)
                setReloadToken(value => value + 1)
                const summary = isRecord(result.value.summary) ? result.value.summary : {}
                setNotice(t('restore.applied', { cards: summary.cards || 0, sources: summary.sources || 0 }))
              } else {
                const message = errorText(result.error, t('error.unknown'))
                setBackupPanel(previous => previous === null ? null : { ...previous, applying: false, error: message })
              }
            } catch (error) {
              const message = errorText(error, t('error.unknown'))
              setBackupPanel(previous => previous === null ? null : { ...previous, applying: false, error: message })
            } finally {
              setBusy(false)
            }
          }
          const handleExportBackup = async () => {
            if (busy) return
            setBusy(true)
            setActionError(null)
            try {
              const result = await call('exportBackup', { sessionId })
              if (!result.ok || !isRecord(result.value)) {
                setNotice(t('backup.exportError', { message: errorText(result.error, t('error.unknown')) }))
                return
              }
              const payload = result.value
              const count = Array.isArray(payload.cards) ? payload.cards.length : 0
              const json = JSON.stringify(payload, null, 2)
              const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
              const url = URL.createObjectURL(blob)
              const stamp = new Date().toISOString().slice(0, 10)
              const link = document.createElement('a')
              link.href = url
      link.download = `墨匣备份-${stamp}.json`
              document.body.appendChild(link)
              link.click()
              document.body.removeChild(link)
              setTimeout(() => URL.revokeObjectURL(url), 5000)
              setNotice(t('backup.exportDone', { count }))
            } catch (error) {
              setNotice(t('backup.exportError', { message: errorText(error, t('error.unknown')) }))
            } finally {
              setBusy(false)
            }
          }

          const handleRestoreFile = async event => {
            const input = event.target
            const file = input && input.files && input.files[0]
            if (!file || busy) return
            setBusy(true)
            setNotice(null)
            setActionError(null)
            try {
              const raw = (await file.text()).replace(/^\uFEFF/, '')
              const parsed = JSON.parse(raw)
              const backupCards = Array.isArray(parsed) ? parsed : (isRecord(parsed) && Array.isArray(parsed.cards) ? parsed.cards : null)
              if (!backupCards) throw new Error('备份文件中没有 cards 数组')
              const result = await call('importBackup', { sessionId, cards: backupCards })
              if (result.ok && isRecord(result.value)) {
                const value = result.value
                setReloadToken(v => v + 1)
                setNotice(t('backup.importDone', { imported: value.imported || 0, skipped: value.skipped || 0 }))
              } else {
                setNotice(t('backup.importError', { message: errorText(result.error, t('error.unknown')) }))
              }
            } catch (error) {
              setNotice(t('backup.importError', { message: errorText(error, t('error.unknown')) }))
            } finally {
              if (input) input.value = ''
              setBusy(false)
            }
          }

          const handleCopySinglePlan = async () => {
            if (!inspiration) return
            const promptText = t('inspiration.copySingleMsg', {
              title: inspiration.title,
              id: inspiration.id,
              technique: inspiration.breakdown.technique || inspiration.variation || inspiration.title,
            })
            const okCopy = await copyTextToClipboard(promptText)
            setNotice(okCopy ? t('inspiration.copiedPrompt') : promptText)
          }

          const handleCopyComboPlan = async () => {
            const list = Array.isArray(comboCards) ? comboCards : []
            const at = i => list[i] || null
            const arc = at(0)
            const conflict = at(1)
            const character = at(2)
            const hook = at(3)
            if (!arc || !conflict || !character || !hook) {
              setNotice(t('combo.needComplete'))
              return
            }
            const promptText = t('combo.prompt', {
              stage: comboStage,
              position: comboHookPosition,
              bookLine: bookCard ? `${t('combo.bookConstraint')}：《${bookCard.title}》——${bookCard.breakdown.technique || bookCard.variation || bookCard.title}` : '',
              arcTitle: arc.title,
              arcId: arc.id,
              arcTech: arc.breakdown.technique || arc.breakdown.goal || arc.variation || arc.title,
              t1: conflict.title,
              id1: conflict.id,
              tech1: conflict.breakdown.technique || conflict.variation || conflict.title,
              t2: character.title,
              id2: character.id,
              tech2: character.breakdown.technique || character.variation || character.title,
              t3: hook.title,
              id3: hook.id,
              tech3: hook.breakdown.technique || hook.variation || hook.title,
            })
            const okCopy = await copyTextToClipboard(promptText)
            setNotice(okCopy ? t('inspiration.copiedPrompt') : promptText)
          }

          const openDeepCases = async () => {
            setDeepCases({ open: true, list: [], selected: '', title: '', content: '', loading: true, error: null })
            try {
              const result = await call('deepCasesList', { sessionId })
              if (!result.ok) throw new Error(errorText(result.error, t('error.unknown')))
              const list = result.value.cases || []
              setDeepCases(previous => ({ ...previous, open: true, loading: false, list }))
              if (list.length > 0) await loadDeepCase(list[0].id)
            } catch (err) {
              setDeepCases(previous => ({ ...previous, open: true, loading: false, error: errorText(err, '') }))
            }
          }
          const loadDeepCase = async id => {
            setDeepCases(previous => ({ ...previous, selected: id, loading: true, error: null }))
            try {
              const result = await call('deepCaseGet', { sessionId, id })
              if (!result.ok) throw new Error(errorText(result.error, t('error.unknown')))
              setDeepCases(previous => ({ ...previous, title: result.value.title || '', content: result.value.content || '', loading: false, error: null }))
            } catch (err) {
              setDeepCases(previous => ({ ...previous, loading: false, error: errorText(err, '') }))
            }
          }

          if (deepCases.open) {
            return h('div', { className: 'nml-root' },
              h('style', null, CSS),
              h('div', { className: 'nml-editor' },
                h('div', { className: 'nml-editor-head' },
                  h('button', { type: 'button', className: 'nml-icon-btn', disabled: deepCases.loading, onClick: () => setDeepCases({ open: false, list: [], selected: '', title: '', content: '', loading: false, error: null }) }, '←'),
                  h('h2', { className: 'nml-editor-title' }, '素材库 · 深案例（原文细读 / 手法成立的语境 / 换场景仿写）')
                ),
                h('div', { className: 'nml-editor-scroll' },
                  deepCases.error ? h('div', { className: 'nml-error', role: 'alert' }, deepCases.error) : null,
                  h('p', { className: 'nml-hint' }, '深案例是素材库里的独立文档，不是可推荐卡片，只供你主动翻阅；推荐、冷却、组合保持不变。原文引文只用于细读，仿写为独立新场景。'),
                  deepCases.list.length === 0 && !deepCases.loading ? h('p', { className: 'nml-hint' }, '深案例目录里还没有文档。') : null,
                  deepCases.list.length > 0 ? h(Fragment, null,
                    h('div', { className: 'nml-view-tabs', role: 'tablist', 'aria-label': '深案例列表' },
                      deepCases.list.map(item => h('button', { key: 'deep-case-' + item.id, type: 'button', role: 'tab', className: 'nml-view-tab', 'aria-selected': deepCases.selected === item.id, disabled: deepCases.loading, onClick: () => loadDeepCase(item.id) }, item.title))
                    ),
                    deepCases.loading
                      ? h('p', { className: 'nml-hint' }, '正在读取深案例…')
                      : h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '13px', lineHeight: '1.75' } }, deepCases.content || '')
                  ) : (deepCases.loading ? h('p', { className: 'nml-hint' }, '正在读取深案例…') : null)
                ),
                h('div', { className: 'nml-editor-footer' },
                  h('button', { type: 'button', className: 'nml-btn', onClick: () => setDeepCases({ open: false, list: [], selected: '', title: '', content: '', loading: false, error: null }) }, '返回素材库')
                )
              )
            )
          }
          if (backupPanel !== null) {
            const plan = backupPanel.plan
            return h('div', { className: 'nml-root' },
              h('style', null, CSS),
              h('div', { className: 'nml-editor' },
                h('div', { className: 'nml-editor-head' },
                  h('button', { type: 'button', className: 'nml-icon-btn', disabled: busy, onClick: () => setBackupPanel(null) }, '←'),
                  h('h2', { className: 'nml-editor-title' }, t('restore.title'))
                ),
                h('div', { className: 'nml-editor-scroll' },
                  backupPanel.error !== null ? h('div', { className: 'nml-error', role: 'alert' }, backupPanel.error) : null,
                  h('p', { className: 'nml-hint' }, t('restore.hint')),
                  backupPanel.backups.length === 0
                    ? h('p', { className: 'nml-hint' }, t('restore.empty'))
                    : h(Fragment, null,
                        h('label', { className: 'nml-field' },
                          h('span', { className: 'nml-label' }, t('restore.choose')),
                          h('select', { className: 'nml-select', value: backupPanel.selectedId, disabled: busy, onChange: event => setBackupPanel(previous => ({ ...previous, selectedId: event.target.value, plan: null, error: null })) },
                            backupPanel.backups.map(backup => h('option', { key: backup.id, value: backup.id },
                              (backup.kind || 'manual') + ' · ' + (backup.createdAt || '') + ' · ' + backup.id))
                          )
                        ),
                        h('label', { className: 'nml-field' },
                          h('span', { className: 'nml-label' }, t('restore.mode')),
                          h('select', { className: 'nml-select', value: backupPanel.mode, disabled: busy, onChange: event => setBackupPanel(previous => ({ ...previous, mode: event.target.value, plan: null, error: null })) },
                            h('option', { value: 'merge' }, t('restore.merge')),
                            h('option', { value: 'replace' }, t('restore.replace'))
                          )
                        ),
                        h('div', { className: 'nml-card-actions' },
                          h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || backupPanel.selectedId === '', onClick: handlePreviewRestore }, t('restore.preview'))
                        ),
                        plan !== null && isRecord(plan)
                          ? h(Fragment, null,
                              h('div', { className: 'nml-notice' },
                                t('restore.summary', {
                                  create: (plan.summary.files && plan.summary.files.create) || 0,
                                  same: (plan.summary.files && plan.summary.files.same) || 0,
                                  overwrite: (plan.summary.files && plan.summary.files.overwrite) || 0,
                                  conflict: (plan.summary.files && plan.summary.files.conflict) || 0,
                                  cardsRestore: plan.summary.cardsRestore || 0,
                                  cardsKeepCurrent: plan.summary.cardsKeepCurrent || 0,
                                  sourcesRestore: plan.summary.sourcesRestore || 0,
                                })
                              ),
                              h('div', { className: 'nml-card-actions', style: { marginTop: '10px' } },
                                h('button', { type: 'button', className: 'nml-btn nml-btn-danger', disabled: busy || backupPanel.applying, onClick: handleApplyRestore }, backupPanel.applying ? t('loading') : t('restore.apply'))
                              ),
                              h('p', { className: 'nml-hint' }, '备份：' + plan.backupId + ' · 模式：' + plan.mode + ' · 过期时间：' + plan.expiresAt)
                            )
                          : null
                      )
                ),
                h('div', { className: 'nml-editor-footer' },
                  h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: () => setBackupPanel(null) }, t('restore.close'))
                )
              )
            )
          }
          if (tagMergeOpen) {
            return h('div', { className: 'nml-root' },
              h('style', null, CSS),
              h(TagMergeForm, {
                key: 'tag-merge',
                t,
                cards,
                tagCounts: allTagCounts,
                busy,
                error: tagMergeError,
                onCancel: () => { if (!busy) { setTagMergeOpen(false); setTagMergeError(null) } },
                onSubmit: handleMergeTags,
              })
            )
          }

          if (importOpen) {
            return h('div', { className: 'nml-root' },
              h('style', null, CSS),
              h(ImportForm, {
                key: 'import',
                t,
                busy: importing,
                error: importError,
                onCancel: cancelImport,
                onSubmit: handleImport,
              })
            )
          }

          if (editing !== null) {
            return h('div', { className: 'nml-root' },
              h('style', null, CSS),
              h(CardForm, {
                key: 'editor:' + editing.mode + ':' + (editing.card !== null ? editing.card.id : 'new'),
                t,
                mode: editing.mode,
                initialCard: editing.card,
                busy,
                error: actionError,
                scopeOptions,
                onCancel: cancelEdit,
                onSubmit: saveCard,
              })
            )
          }

          const switchView = mode => {
            const nextCards = rawCards.filter(card => {
              if (mode === 'trash') return Boolean(card.deletedAt)
              if (mode === 'archived') return !card.deletedAt && Boolean(card.archivedAt)
              return !card.deletedAt && !card.archivedAt
            })
            if (!nextCards.some(card => card.level === activeLevel)) {
              const nextLevel = LEVEL_TABS.find(level => nextCards.some(card => card.level === level))
              if (nextLevel) setActiveLevel(nextLevel)
            }
            setViewMode(mode)
            setConfirmingId(null)
            setInspirationId(null)
            setComboIds(null)
          }
          const managePanel = manageOpen
            ? h('section', { className: 'nml-manage', 'aria-label': t('header.manage') },
                h('div', { className: 'nml-manage-row' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || cards.length === 0, onClick: () => { setTagMergeError(null); setActionError(null); setTagMergeOpen(true) } }, t('header.tagMerge')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || cards.length === 0, onClick: handleExportBackup }, t('header.backup')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => { if (backupInputRef.current) backupInputRef.current.click() } }, t('header.restore')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || loading, onClick: handleCreateFullBackup }, t('header.fullBackup')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || loading, onClick: handleOpenRestore }, t('header.restorePanel')),
                  h('input', { ref: backupInputRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: handleRestoreFile })
                ),
                legacyTagStats.tags > 0
                  ? h('p', { className: 'nml-hint' }, t('manage.legacyTags', { tags: legacyTagStats.tags, cards: legacyTagStats.cards }))
                  : null
              )
            : null
          const header = h('header', { className: 'nml-header' },
            h('div', { className: 'nml-title-row' },
              h(NovelIcon, { size: 20 }),
              h('h2', { className: 'nml-title' }, t('tab.title')),
              h('span', { className: 'nml-count' }, t('header.count', { count: cards.length }))
            ),
            workspace !== null
              ? h('div', { className: 'nml-workspace', title: workspace.path || '' }, t('header.workspace', { title: workspace.title || workspace.path || '' }))
              : null,
            h('div', { className: 'nml-actions' },
              h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || initialBlocked, onClick: startCreate }, t('header.add')),
              h('button', { type: 'button', className: 'nml-btn', disabled: loading || busy || importing, onClick: startImport }, t('header.import')),
              h('button', { type: 'button', className: 'nml-btn', disabled: randomDisabled, title: activeFilters ? t('inspiration.fromFiltered') : t('inspiration.fromAll'), onClick: drawInspiration }, t('header.random')),
              h('button', { type: 'button', className: 'nml-btn', disabled: comboDisabled, title: t('combo.title'), onClick: drawCombo }, t('header.combo')),
              h('button', { type: 'button', className: 'nml-btn', 'aria-expanded': manageOpen, onClick: () => setManageOpen(value => !value) }, t('header.manage')),
              h('button', { type: 'button', className: 'nml-btn', disabled: loading || busy, onClick: refresh }, t('header.refresh')),
              h('button', { type: 'button', className: 'nml-btn', disabled: loading || busy, title: '深案例：原文细读、手法成立的语境、换场景仿写', onClick: openDeepCases }, '深案例')
            ),
            managePanel,
            h('div', { className: 'nml-view-tabs', role: 'tablist', 'aria-label': '素材状态' },
              ['active', 'archived', 'trash'].map(mode => h('button', {
                key: 'view-tab:' + mode,
                type: 'button',
                role: 'tab',
                className: 'nml-view-tab',
                'aria-selected': viewMode === mode,
                disabled: busy,
                onClick: () => switchView(mode),
              }, t('view.' + mode)))
            ),
            h('div', { className: 'nml-level-tabs', role: 'tablist', 'aria-label': '素材层级' },
              LEVEL_TABS.map(level => h('button', {
                key: 'level-tab:' + level,
                type: 'button',
                role: 'tab',
                'aria-selected': activeLevel === level,
                className: 'nml-level-tab',
                onClick: () => { setActiveLevel(level); setInspirationId(null); setComboIds(null); setConfirmingId(null) },
              }, t('level.' + level), h('span', { className: 'nml-level-count' }, String(levelCounts[level] || 0))))
            )
          )

          const chipTags = []
          for (const tag of selectedTags) {
            const found = tagCounts.find(([item]) => item === tag)
            chipTags.push([tag, found ? found[1] : 0])
          }
          for (const pair of (tagPanelOpen ? tagCounts : tagCounts.slice(0, 8))) {
            if (!chipTags.some(([tag]) => tag === pair[0])) chipTags.push(pair)
          }
          const toolbar = h('div', { className: 'nml-toolbar' },
            h('input', {
              type: 'search',
              className: 'nml-input nml-search',
              value: query,
              placeholder: t('search.placeholder'),
              'aria-label': t('search.placeholder'),
              onChange: event => setQuery(event.target.value),
            }),
            h('div', { className: 'nml-filter-line' },
              h('div', { className: 'nml-filter-line-head' },
                h('span', { className: 'nml-filter-label' }, t('filter.tagsLabel')),
                tagCounts.length > 8
                  ? h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-ghost', onClick: () => setTagPanelOpen(value => !value) }, t(tagPanelOpen ? 'filter.hideAllTags' : 'filter.showAllTags'))
                  : null
              ),
              chipTags.length > 0
                ? h('div', { className: 'nml-chip-row' }, chipTags.map(([tag, count]) => h('button', {
                    key: 'tag-chip:' + tag,
                    type: 'button',
                    className: 'nml-chip',
                    'aria-pressed': selectedTags.includes(tag),
                    onClick: () => toggleTagFilter(tag),
                  }, '#' + tag, h('span', { style: { opacity: .65 } }, ' ' + count))))
                : null
            ),
            h('div', { className: 'nml-filter-line' },
              h('div', { className: 'nml-status-line' },
                h('div', { className: 'nml-seg' },
                  [['', t('filter.statusAll')]].concat(STATUSES.map(status => [status, t('status.' + status)])).map(([value, label]) => h('button', {
                    key: 'status:' + value,
                    type: 'button',
                    className: 'nml-seg-btn',
                    'aria-pressed': statusFilter === value,
                    onClick: () => setStatusFilter(value),
                  }, label))
                ),
                h('div', { className: 'nml-cool', title: t('header.coolingHint') },
                  h('label', { className: 'nml-cool-label' },
                    h('input', { type: 'checkbox', checked: avoidRecent, onChange: event => setAvoidRecent(event.target.checked) }),
                    h('span', null, t('header.coolAvoid'))
                  ),
                  h('select', { className: 'nml-select', disabled: !avoidRecent, value: String(coolChapters), 'aria-label': t('header.coolAvoid'), onChange: event => setCoolChapters(Number(event.target.value) || 5) },
                    [3, 5, 10].map(n => h('option', { key: n, value: String(n) }, t('header.coolChapters', { n })))
                  )
                )
              )
            ),
            h('details', { className: 'nml-more' },
              h('summary', null, t('filter.more')),
              h('div', { className: 'nml-more-body' },
                h('select', { className: 'nml-select', value: scopeFilter, 'aria-label': t('filter.scope'), onChange: event => setScopeFilter(event.target.value) },
                  h('option', { value: '' }, t('filter.scope')),
                  scopeOptions.map(scope => h('option', { key: 'scope:' + scope, value: scope }, scope))
                ),
                h('select', { className: 'nml-select', value: useFilter, 'aria-label': t('filter.useCount'), onChange: event => setUseFilter(event.target.value) },
                  h('option', { value: '' }, t('filter.useCount')),
                  h('option', { value: 'unused' }, t('useFilter.unused')),
                  h('option', { value: 'light' }, t('useFilter.light')),
                  h('option', { value: 'heavy' }, t('useFilter.heavy'))
                ),
                h('select', { className: 'nml-select', value: ratingFilter, 'aria-label': t('filter.rating'), onChange: event => setRatingFilter(event.target.value) },
                  h('option', { value: '' }, t('filter.rating')),
                  h('option', { value: 'unrated' }, t('filter.ratingUnrated')),
                  [1, 2, 3, 4, 5].map(n => h('option', { key: n, value: String(n) }, t('filter.ratingMin', { n })))
                ),
                h('select', { className: 'nml-select', value: sortBy, onChange: event => setSortBy(event.target.value), 'aria-label': t('filter.sort') || '排序' },
                  h('option', { value: 'updated' }, t('sort.updated')),
                  h('option', { value: 'relevance' }, t('sort.relevance')),
                  h('option', { value: 'rating' }, t('sort.rating')),
                  h('option', { value: 'useDesc' }, t('sort.useDesc')),
                  h('option', { value: 'useAsc' }, t('sort.useAsc'))
                )
              )
            ),
            activeFilters
              ? h('div', { className: 'nml-filter-note' },
                  h('span', null, t('header.results', { shown: filteredSorted.length, total: levelCards.length })),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-ghost', onClick: clearFilters }, t('filter.clear'))
                )
              : null
          )

          let content
          if (loading && cards.length === 0) {
            content = h('div', { className: 'nml-state', role: 'status' },
              h('span', { className: 'nml-spinner', 'aria-hidden': true }),
              h('span', null, t('loading'))
            )
          } else if (loadError !== null && cards.length === 0) {
            content = h('div', { className: 'nml-state' },
              h('div', { className: 'nml-error', role: 'alert' }, loadError),
              h('button', { type: 'button', className: 'nml-btn', onClick: refresh }, t('error.retry'))
            )
          } else if (viewMode !== 'active' && cards.length === 0) {
            content = h('div', { className: 'nml-state' },
              h('h3', { className: 'nml-state-title' }, t(viewMode === 'archived' ? 'empty.archivedTitle' : 'empty.trashTitle')),
              h('button', { type: 'button', className: 'nml-btn', onClick: () => switchView('active') }, t('empty.backActive'))
            )
          } else if (cards.length === 0) {
            content = h('div', { className: 'nml-state' },
              h('div', { className: 'nml-empty-icon' }, h(NovelIcon, { size: 44 })),
              h('h3', { className: 'nml-state-title' }, t('empty.title')),
              h('p', { className: 'nml-state-body' }, t('empty.body')),
              h('button', { type: 'button', className: 'nml-btn nml-btn-primary', onClick: startCreate }, t('empty.action'))
            )
          } else if (levelCards.length === 0) {
            const levelTitle = viewMode === 'archived'
              ? t('empty.levelArchivedTitle')
              : viewMode === 'trash' ? t('empty.levelTrashTitle') : t('empty.levelTitle')
            const levelBody = viewMode === 'active' ? t('empty.levelBody') : t('empty.levelBodyInactive')
            content = h('div', { className: 'nml-state' },
              h('h3', { className: 'nml-state-title' }, levelTitle),
              h('p', { className: 'nml-state-body' }, levelBody),
              viewMode === 'active'
                ? h('button', { type: 'button', className: 'nml-btn', onClick: startCreate }, t('header.add'))
                : h('button', { type: 'button', className: 'nml-btn', onClick: () => switchView('active') }, t('empty.backActive'))
            )
          } else if (filteredSorted.length === 0) {
            content = h('div', { className: 'nml-state' },
              h('h3', { className: 'nml-state-title' }, t('noResults.title')),
              h('p', { className: 'nml-state-body' }, t('noResults.body')),
              h('button', { type: 'button', className: 'nml-btn', onClick: clearFilters }, t('noResults.clear'))
            )
          } else {
            content = h('div', { className: 'nml-list', role: 'list' },
              filteredSorted.map(card => h(CardItem, {
                key: card.id,
                card,
                t,
                busy,
                confirming: confirmingId === card.id,
                activeTags: selectedTags,
                onEdit: startEdit,
                onRequestDelete: id => setConfirmingId(id),
                onConfirmDelete: deleteCard,
                onCancelDelete: () => setConfirmingId(null),
                onTagClick: toggleTagFilter,
                onScopeClick: toggleScopeFilter,
                onRate: handleRate,
                onUseCount: handleUseCount,
                onQuickStatus: handleQuickStatus,
                onArchive: handleArchive,
                onRestoreTrash: handleRestoreTrash,
              }))
            )
          }

          return h('div', { className: 'nml-root' },
            h('style', null, CSS),
            header,
            h('div', { className: 'nml-scroll', ref: scrollRef },
              loadError !== null && cards.length > 0 ? h('div', { className: 'nml-error', role: 'alert' }, loadError) : null,
              actionError !== null ? h('div', { className: 'nml-error', role: 'alert' }, actionError) : null,
              notice !== null ? h('div', { className: 'nml-notice', role: 'status' }, notice) : null,
              inspiration !== null
                ? h(InspirationCard, {
                    card: inspiration,
                    t,
                    fromFiltered: activeFilters,
                    againDisabled: randomDisabled,
                    onAgain: drawInspiration,
                    onClose: () => setInspirationId(null),
                    busy,
                    onRate: handleRate,
                    onUseCount: handleUseCount,
                    onCopyPlan: handleCopySinglePlan,
                    onQuickStatus: handleQuickStatus,
                  })
                : null,
              comboCards !== null
                ? h(ComboPanel, {
                    t,
                    slots: comboCards,
                    bookCard,
                    stage: comboStage,
                    hookPosition: comboHookPosition,
                    busy,
                    poolSize: comboPoolSize,
                    hintText: t('combo.fromStage', { stage: comboStage }) + (avoidRecent ? ' · ' + t('header.coolAvoid') + ' ' + t('header.coolChapters', { n: coolChapters }) : ''),
                    onStageChange: changeComboStage,
                    onHookPositionChange: setComboHookPosition,
                    onSwap: swapComboSlot,
                    onAgainAll: drawCombo,
                    onCopyAll: handleCopyComboPlan,
                    onClose: () => setComboIds(null),
                    onRate: handleRate,
                    onUseCount: handleUseCount,
                  })
                : null,
              toolbar,
              content,
              h(SourcesPanel, {
                t,
                sources,
                busy,
                confirmingId: confirmingSourceId,
                copiedId: copiedSourceId,
                onCopy: handleCopySource,
                onRequestRemove: id => { setActionError(null); setConfirmingSourceId(id) },
                onConfirmRemove: handleRemoveSource,
                onCancelRemove: () => setConfirmingSourceId(null),
                onTask: handleTaskAction,
              }),
              file !== '' ? h('p', { className: 'nml-file-hint' }, t('header.fileHint', { file })) : null,
              docFile !== '' ? h('p', { className: 'nml-file-hint' }, t('header.docHint', { file: docFile })) : null
            )
          )
        }

        const DEFAULT_CHARACTER_RANKS = ['男主', '女主', '男二', '女二', '男三', '女三', '配角', '龙套']
        const STUDIO_CHAR_GROUPS = [
          { label: '基本信息', fields: [
            ['gender', '性别'], ['aliases', '别名'], ['identity', '身份'], ['age', '年龄'], ['appearance', '外貌'], ['personality', '性格'],
          ] },
          { label: '更多信息（按需填写，日常文可留空）', collapsible: true, fields: [
            ['species', '种族/物种'], ['faction', '阵营/所属'], ['pronoun', '代词/称呼'],
          ] },
          { label: '背景与动机', fields: [
            ['background', '背景经历'], ['motivation', '行为动机'], ['coreDesire', '核心欲望'], ['weaknesses', '缺点与弱点'],
          ] },
          { label: '语言与表达', fields: [
            ['speechHabits', '语言习惯'], ['speechVocabulary', '常用词汇与句式倾向'], ['speechLength', '说话长短、语气与称呼'],
            ['speechUnderPressure', '激动/紧张/愤怒时的变化'], ['speechByRelationship', '面对不同角色的表达差异'],
            ['speechFormality', '正式与私下场合的差异'], ['speechForbidden', '不符合角色性格的表达'],
            ['subtext', '潜台词与言行不一致'], ['neverDoes', '绝不会做的事'],
          ] },
          { label: '关系与状态', fields: [
            ['relationships', '角色关系'], ['arc', '成长弧线'], ['currentState', '当前状态'],
            ['knownInfo', '已知信息'], ['unknownInfo', '未知信息'],
            ['firstAppearance', '首次登场章节'], ['lastAppearance', '最近出现章节'],
          ] },
        ]
        const CHAR_FIELD_SUGGESTIONS = {
          gender: ['男', '女', '其他', '无', '未定'],
          species: ['人类', '动物', '妖', '神', '鬼', '机械', 'AI', '器灵'],
          pronoun: ['他', '她', '它', 'TA', '牠', '祂'],
        }
        const STUDIO_CHAPTER_FIELDS = [
          ['goal', '章节目标'], ['pov', '主视角角色'], ['conflict', '核心冲突'], ['plot', '情节推进'], ['relationshipChange', '角色关系变化'],
          ['emotionalBeat', '情绪节拍'], ['informationReveal', '信息揭露'], ['foreshadowing', '伏笔安排'], ['hook', '章末钩子'], ['relatedCards', '关联素材'],
        ]
        const StyleCenter = ({ projectId, chapters, callChecked, setError, setNotice }) => {
          const [center, setCenter] = useState({ profile: null, voices: [], rules: [], editCandidates: [], drift: null, detectorSettings: {} })
          const [loading, setLoading] = useState(true)
          const [busyKey, setBusyKey] = useState('')
          const [editing, setEditing] = useState(null)
          const [subjective, setSubjective] = useState({ likes: '', dislikes: '', perspective: '', notes: '' })
          const [sample, setSample] = useState({ title: '', origin: 'author', rightsConfirmed: false, text: '' })
          const [editRunId, setEditRunId] = useState('')
          const [driftChapter, setDriftChapter] = useState('')
          const [detectorText, setDetectorText] = useState('{}')
          const [whitelistDraft, setWhitelistDraft] = useState({ text: '', ruleId: '', reason: '' })
          const [lastLearning, setLastLearning] = useState(null)
          const [lifecycle, setLifecycle] = useState(null)
          const field = (label, control, hint) => h('label', { className: 'nml-field' }, h('span', { className: 'nml-label' }, label), control, hint ? h('span', { className: 'nml-hint' }, hint) : null)
          const textInput = (value, onChange, placeholder = '', maxLength = 2000) => h('input', { className: 'nml-input', type: 'text', value: value || '', placeholder, maxLength, onChange: event => onChange(event.target.value) })
          const textArea = (value, onChange, rows = 4, maxLength = 200000) => h('textarea', { className: 'nml-textarea', rows, value: value || '', maxLength, onChange: event => onChange(event.target.value) })
          const select = (value, onChange, options) => h('select', { className: 'nml-select', value: value || '', onChange: event => onChange(event.target.value) }, options.map(option => h('option', { key: option[0], value: option[0] }, option[1])))

          const hydrate = value => {
            const next = {
              profile: value.profile || null,
              voices: Array.isArray(value.voices) ? value.voices : [],
              rules: Array.isArray(value.rules) ? value.rules : [],
              editCandidates: Array.isArray(value.editCandidates) ? value.editCandidates : [],
              drift: value.drift || null,
              detectorSettings: isRecord(value.detectorSettings) ? value.detectorSettings : {},
            }
            setCenter(next)
            const sub = next.profile && isRecord(next.profile.subjective) ? next.profile.subjective : {}
            const toLines = input => Array.isArray(input) ? input.join('\n') : (typeof input === 'string' ? input : '')
            setSubjective({ likes: toLines(sub.likes), dislikes: toLines(sub.dislikes), perspective: sub.perspective || '', notes: sub.notes || '' })
            setDetectorText(JSON.stringify(next.detectorSettings || {}, null, 2))
            setEditRunId(previous => previous || next.editCandidates[0]?.runId || '')
            setDriftChapter(previous => previous || (chapters || []).slice(-1)[0]?.id || '')
          }
          const loadCenter = async () => {
            const value = await callChecked('styleCenterGet', { projectId })
            hydrate(value)
          }
          useEffect(() => {
            let alive = true
            setLoading(true)
            callChecked('styleCenterGet', { projectId }).then(value => { if (alive) hydrate(value) }).catch(err => { if (alive) setError(errorText(err, '')) }).finally(() => { if (alive) setLoading(false) })
            return () => { alive = false }
          }, [projectId])
          const runStyle = async (key, fn, message) => {
            if (busyKey) return
            setBusyKey(key); setError(''); setNotice('')
            try {
              const result = await fn()
              await loadCenter()
              if (message) setNotice(typeof message === 'function' ? message(result) : message)
            } catch (err) { setError(errorText(err, '')) } finally { setBusyKey('') }
          }
          const generateProfile = async () => {
            if (sample.text.trim() && sample.origin === 'reference' && sample.rightsConfirmed !== true) {
              setError('参考材料必须确认有权使用后才能提炼文风档案。'); return
            }
            await runStyle('profile', async () => {
              const samples = sample.text.trim() ? [{ title: sample.title.trim() || '作者提供的样本', origin: sample.origin, rightsConfirmed: sample.origin === 'author' ? true : sample.rightsConfirmed === true, text: sample.text }] : []
              return callChecked('styleProfileGenerate', { projectId, samples, force: true })
            }, result => `文风档案已保存：${result?.reused ? '沿用现有档案' : '已根据最新样本生成'}。`)
          }
          const saveSubjective = async () => {
            await runStyle('subjective', () => callChecked('styleSubjectiveSave', {
              projectId,
              likes: subjective.likes.split(/\n+/).map(item => item.trim()).filter(Boolean),
              dislikes: subjective.dislikes.split(/\n+/).map(item => item.trim()).filter(Boolean),
              perspective: subjective.perspective,
              notes: subjective.notes,
            }), '作者认可的写法与不喜欢写法已保存到主观偏好；统计指标未被改写。')
          }
          const ruleAction = async (rule, action, extra = {}) => {
            if (action === 'confirm' && !window.confirm('确认把这条候选规则写入正式文风档案，并用于后续创作上下文吗？')) return
            if (action === 'revoke' && !window.confirm('确认撤销这条文风偏好？撤销后不会再进入写作上下文，仍可查看历史。')) return
            await runStyle(`rule:${action}:${rule.id}`, () => callChecked('styleRuleAction', { projectId, id: rule.id, scope: rule.scope || 'project', action, ...extra }), action === 'confirm' ? '偏好已确认并写入正式文风档案。' : action === 'revoke' ? '偏好已撤销。' : action === 'disable' ? '偏好已停用。' : action === 'enable' ? '偏好已恢复启用。' : action === 'undo' ? '已撤销上一次修改。' : action === 'forget' ? '偏好已遗忘：不再进入写作上下文，历史记录与原因仍保留，可供审计。' : action === 'replace' ? '旧结论已标记失效，新结论已启用；两者不会同时生效。' : '偏好已更新。')
          }
          const refreshLifecycle = async () => {
            const plan = await callChecked('stylePreferenceLifecyclePlan', { projectId })
            setLifecycle(plan)
            return plan
          }
          const findRuleById = id => rules.find(rule => rule.id === id)
          const lifecycleRuleAction = async (item, action, extra, confirmMessage, doneMessage) => {
            const rule = findRuleById(item.id)
            if (!rule) { setError('该偏好已不在当前列表中，请重新检查生命周期建议。'); return }
            if (!window.confirm(confirmMessage)) return
            await runStyle(`lifecycle:${action}:${item.id}`, async () => {
              await callChecked('styleRuleAction', { projectId, id: rule.id, scope: rule.scope || 'project', action, ...extra })
              await refreshLifecycle()
            }, doneMessage)
          }
          const confirmArchiveCompression = async () => {
            const archiveIds = lifecycle?.compression?.archiveCandidateIds || []
            if (!archiveIds.length) return
            if (!window.confirm(`确认把 ${archiveIds.length} 条较旧偏好停用归档吗？归档后退出写作上下文、保留历史且可随时重新启用；分组摘要仅供作者参考，不会自动改写规则原文。`)) return
            await runStyle('lifecycle:compress', async () => {
              const failed = []
              let okCount = 0
              for (const id of archiveIds) {
                const rule = findRuleById(id)
                if (!rule) { failed.push(`${id}（未找到）`); continue }
                try {
                  await callChecked('styleRuleAction', { projectId, id: rule.id, scope: rule.scope || 'project', action: 'disable' })
                  okCount += 1
                } catch (err) { failed.push(`${id}（${errorText(err, '')}）`) }
              }
              await refreshLifecycle()
              if (failed.length) setError(`部分旧偏好未能停用：${failed.join('；')}`)
              return { okCount, total: archiveIds.length, failedCount: failed.length }
            }, result => `旧偏好停用归档完成：成功 ${result.okCount}/${result.total} 条${result.failedCount ? `，失败 ${result.failedCount} 条` : ''}；均保留历史可随时恢复，分组摘要未自动改写原文。`)
          }
          const learnAuthorEdits = async () => {
            if (!editRunId) { setError('请选择一次作者验收且有人工修改的运行。'); return }
            await runStyle('learn', async () => {
              const result = await callChecked('styleEditLearn', { projectId, runId: editRunId })
              setLastLearning(result)
              return result
            }, result => `修改学习完成：新增 ${result?.added?.length ?? 0} 条候选偏好；只有作者确认后才生效。`)
          }
          const checkDrift = async () => {
            if (!driftChapter) { setError('请选择要检查的章节。'); return }
            setBusyKey('drift'); setError(''); setNotice('')
            try {
              const value = await callChecked('styleDriftCheck', { projectId, chapter: driftChapter })
              setCenter(previous => ({ ...previous, drift: value }))
              setNotice(value.available ? `文风漂移检查完成：${value.findings?.length || 0} 条线索。漂移仅作审稿证据，不自动否定正文。` : '当前还没有已保存的文风档案，请先生成档案。')
            } catch (err) { setError(errorText(err, '')) } finally { setBusyKey('') }
          }
          const saveDetector = async () => {
            let settings
            try { settings = JSON.parse(detectorText || '{}') } catch { setError('检测设置为 JSON 格式，无法解析。'); return }
            await runStyle('detector', () => callChecked('styleDetectorSave', { projectId, settings }), '本地检测设置已保存；仅影响本地确定性提示。')
          }

          if (loading) return h('p', { className: 'nml-hint' }, '正在读取文风档案与偏好…')
          const profile = center.profile
          const objective = profile && isRecord(profile.objective) ? profile.objective : {}
          const rules = center.rules || []
          const statusLabel = { pending: '待确认候选', active: '已启用', disabled: '已停用', revoked: '已撤销', forgotten: '已遗忘', superseded: '已被替换' }
          const invalidatedStatus = status => status === 'forgotten' || status === 'superseded'
          const drift = center.drift
          return h(Fragment, null,
            h('p', { className: 'nml-hint' }, '本地统计；不调用模型，不把统计当硬模板。'),
            h('p', { className: 'nml-hint' }, '档案只从作者验收稿件与有权使用的参考材料提炼抽象技法，不保存参考全文，不复制独特表达、剧情或角色。作者修改学习只认工作台验收时相对 AI 稿的真实人工差异；AI 自动修改不会当作作者偏好。'),
            h('h3', { className: 'nml-section-title' }, '一、文风档案（客观统计与主观偏好分开）'),
            h('div', { className: 'nml-card-actions' },
              h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: !!busyKey, onClick: generateProfile }, busyKey === 'profile' ? '正在本地统计…' : '从已验收稿件生成 / 刷新文风档案'),
              h('button', { type: 'button', className: 'nml-btn', disabled: !!busyKey, title: '只从作者已验收章节计算量化风格层（至少 6000 字、单一题材），不改动客观与主观层', onClick: () => runStyle('quantitative', () => callChecked('styleQuantitativeGenerate', { projectId }), result => `量化风格层已手动重算并保存（档案修订 ${result?.profile?.revision ?? '—'}）；原有客观与主观层未改动。`) }, busyKey === 'quantitative' ? '正在重算量化层…' : '手动重算量化风格')
            ),
            h('details', null,
              h('summary', null, '添加一篇参考材料或作者样稿（可选；参考必须确认使用权）'),
              field('标题', textInput(sample.title, value => setSample(previous => ({ ...previous, title: value })), '例如：参考随笔 / 作者旧稿')),
              field('来源', select(sample.origin, value => setSample(previous => ({ ...previous, origin: value })), [['author', '作者本人稿件'], ['reference', '有权使用的参考材料']])),
              sample.origin === 'reference' ? h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: sample.rightsConfirmed === true, onChange: event => setSample(previous => ({ ...previous, rightsConfirmed: event.target.checked })) }), h('span', null, '我确认有权使用此参考材料进行文风统计')) : null,
              field('样本文本（只保存统计与抽象线索，不写入小说项目正文）', textArea(sample.text, value => setSample(previous => ({ ...previous, text: value })), 4)),
              h('p', { className: 'nml-hint' }, '未填写样本文本时，只汇总当前作品作者已验收的定稿章节。')
            ),
            profile ? h('div', { className: 'nml-notice' },
              h('div', null, `档案修订 ${profile.revision ?? '—'} · 保存于 ${profile.updatedAt || '—'} · 样本 ${objective.sampleCount ?? objective.samples ?? '—'} 篇`),
              h('div', null, `句长中位 ${objective.sentenceLength?.median ?? '—'} · 段长中位 ${objective.paragraphLength?.median ?? '—'} · 对白占比 ${objective.dialogue?.ratio !== undefined ? Math.round(Number(objective.dialogue.ratio) * 100) + '%' : (objective.dialogueRatio !== undefined ? Math.round(Number(objective.dialogueRatio) * 100) + '%' : '—')}`),
              h('div', null, `叙述人称观测：${JSON.stringify(objective.narrativePerson || {})}`),
              h('p', { className: 'nml-hint' }, profile.disclaimer || '统计只作观察基线；战斗、对白、高潮等场景允许合理差异。'),
              h('details', null, h('summary', null, '查看完整客观统计（不含全文）'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', maxHeight: '260px', overflow: 'auto' } }, JSON.stringify(objective, null, 2))),
              profile.quantitative ? h('details', null, h('summary', null, '查看量化风格层（分场景/句段节奏等）'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', maxHeight: '260px', overflow: 'auto' } }, JSON.stringify(profile.quantitative, null, 2))) : null
            ) : h('p', { className: 'nml-hint' }, '还没有文风档案。点击上方按钮从作者已验收稿件生成本地档案。'),
            h('div', { className: 'nml-form-grid' },
              field('作者认可的写法（一行一条）', textArea(subjective.likes, value => setSubjective(previous => ({ ...previous, likes: value })), 3, 4000)),
              field('作者不喜欢的写法（一行一条）', textArea(subjective.dislikes, value => setSubjective(previous => ({ ...previous, dislikes: value })), 3, 4000)),
              field('作者确认的叙述人称/视角偏好', textInput(subjective.perspective, value => setSubjective(previous => ({ ...previous, perspective: value })), '例如：第三人称限知，主要贴男主')),
              field('其他审美说明', textInput(subjective.notes, value => setSubjective(previous => ({ ...previous, notes: value })), '例如：少用解释性旁白，幽默靠错位'))
            ),
            h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn', disabled: !!busyKey, onClick: saveSubjective }, busyKey === 'subjective' ? '保存中…' : '保存主观偏好')),

            h('h3', { className: 'nml-section-title' }, '二、角色声线档案（保存在 02_characters/ 角色卡）'),
            (center.voices || []).length > 0 ? center.voices.map(voice => {
              const fields = isRecord(voice.fields) ? Object.entries(voice.fields).filter(([, value]) => String(value || '').trim()) : []
              const missing = Array.isArray(voice.completeness?.missing) ? voice.completeness.missing : []
              return h('div', { key: 'voice-' + voice.id, className: 'nml-source-item' },
                h('strong', null, voice.name || voice.id),
                h('span', { className: 'nml-source-meta' }, missing.length ? `声线资料待补：${missing.join('、')}` : '声线资料完整'),
                fields.length ? fields.map(([key, value]) => h('div', { key, className: 'nml-hint' }, `${key}：${String(value).slice(0, 400)}`)) : h('div', { className: 'nml-hint' }, '尚未填写语言习惯或声线细分字段；可到「角色」页补充。已有声线资料时不会另启独立声线采集角色。')
              )
            }) : h('p', { className: 'nml-hint' }, '还没有角色卡。'),

            h('h3', { className: 'nml-section-title' }, '三、作者修改学习与候选偏好（未确认不生效）'),
            (center.editCandidates || []).length > 0 ? h('div', { className: 'nml-form-grid' },
              field('验收时发生人工修改的运行', select(editRunId, setEditRunId, center.editCandidates.map(item => [item.runId, `${item.chapterId} ${item.chapterTitle || ''} · ${item.acceptedVersion} · ${item.baselineKind || 'AI稿'} → 作者验收稿`]))),
              h('div', { className: 'nml-card-actions', style: { alignItems: 'flex-end' } }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: !!busyKey || !editRunId, onClick: learnAuthorEdits }, busyKey === 'learn' ? '对比中…' : '提取候选偏好'))
            ) : h('p', { className: 'nml-hint' }, '暂无可学习的“AI 底稿 → 作者人工修改”记录。作者在工作台验收时若修改了校对稿或初稿，会在这里出现可对比的运行；纯 AI 自动修改不算作者偏好。'),
            lastLearning ? h('p', { className: 'nml-hint' }, `上次提取：${lastLearning.reason || ''} · 新增候选 ${lastLearning.added?.length || 0} 条 · 已有候选 ${lastLearning.existing?.length || lastLearning.candidates?.length || 0} 条`) : null,
            (rules || []).length > 0 ? rules.map(rule => {
              const isEditing = editing && editing.id === rule.id
              return h('div', { key: 'rule-' + rule.scope + '-' + rule.id, className: 'nml-source-item' },
                h('div', { className: 'nml-source-head' }, h('strong', null, `${rule.category || '其他'} · ${rule.scope === 'global' ? '全局作者偏好' : '当前作品偏好'}`), h('span', { className: 'nml-badge' }, statusLabel[rule.status] || rule.status)),
                isEditing ? h(Fragment, null,
                  field('规则分类', textInput(editing.category || '', value => setEditing(previous => ({ ...previous, category: value })), '句式/对白/节奏/心理/审美等')),
                  field('规则内容', textArea(editing.text || '', value => setEditing(previous => ({ ...previous, text: value })), 3, 2000)),
                  h('div', { className: 'nml-card-actions' },
                    h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: !!busyKey || !String(editing.text || '').trim(), onClick: async () => { await ruleAction(rule, 'edit', { text: editing.text, category: editing.category }); setEditing(null) } }, '保存修改（不自动确认）'),
                    h('button', { type: 'button', className: 'nml-btn', disabled: !!busyKey, onClick: () => setEditing(null) }, '取消')
                  )
                ) : h(Fragment, null,
                  h('div', null, rule.text),
                  h('div', { className: 'nml-hint' }, `来源：${rule.source || 'author'} · 修订 ${rule.revision ?? 1} · 置信度 ${rule.confidence || 'low'} · 使用 ${rule.useCount || 0} 次 / 未用周期 ${rule.unusedCycles || 0}${rule.evidence?.length ? ' · 附修改证据' : ''}${rule.invalidatedReason ? ` · 失效原因：${rule.invalidatedReason}` : ''}${rule.supersededBy ? ` · 被 ${rule.supersededBy} 替换` : ''}${rule.replaces ? ` · 替换了 ${rule.replaces}` : ''}`),
                  h('div', { className: 'nml-card-actions' },
                    rule.status === 'pending' ? h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: !!busyKey, onClick: () => ruleAction(rule, 'confirm') }, '确认并写入档案') : null,
                    !['revoked', 'forgotten', 'superseded'].includes(rule.status) ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => setEditing({ id: rule.id, text: rule.text, category: rule.category || '' }) }, '编辑') : null,
                    rule.status === 'active' ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => ruleAction(rule, 'disable') }, '停用') : null,
                    rule.status === 'disabled' ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => ruleAction(rule, 'enable') }, '重新启用') : null,
                    !invalidatedStatus(rule.status) ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => {
                      const nextText = window.prompt(`用新结论替换这条偏好（旧结论会标记失效并保留审计，不再生效）：\n\n${rule.text}\n\n请输入新结论：`, rule.text)
                      if (nextText === null) return
                      if (!nextText.trim() || nextText.trim() === rule.text) { setError('新结论不能为空，也不能与旧结论相同。'); return }
                      const reason = window.prompt('请填写替换原因（必填，写入审计记录）：', '')
                      if (reason === null) return
                      if (!reason.trim()) { setError('替换偏好必须填写原因。'); return }
                      if (!window.confirm(`确认用新结论替换并让旧结论失效吗？\n\n旧：${rule.text}\n新：${nextText.trim()}\n原因：${reason.trim()}`)) return
                      ruleAction(rule, 'replace', { text: nextText.trim(), reason: reason.trim() })
                    } }, '用新结论替换') : null,
                    !['revoked', 'forgotten', 'superseded'].includes(rule.status) ? h('button', { type: 'button', className: 'nml-btn nml-btn-danger nml-btn-small', disabled: !!busyKey, onClick: () => {
                      const reason = window.prompt('遗忘后这条偏好将不再进入写作上下文，但历史记录与原因仍保留、可审计。\n\n请填写遗忘原因（必填）：', '')
                      if (reason === null) return
                      if (!reason.trim()) { setError('遗忘偏好必须填写原因。'); return }
                      if (!window.confirm(`确认遗忘这条偏好吗？\n\n${rule.text}\n原因：${reason.trim()}`)) return
                      ruleAction(rule, 'forget', { reason: reason.trim() })
                    } }, '遗忘') : null,
                    !['revoked', 'forgotten', 'superseded'].includes(rule.status) ? h('button', { type: 'button', className: 'nml-btn nml-btn-danger nml-btn-small', disabled: !!busyKey, onClick: () => ruleAction(rule, 'revoke') }, '撤销') : null,
                    !['pending', 'forgotten', 'superseded'].includes(rule.status) ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => ruleAction(rule, 'undo') }, '撤销上次修改') : null
                  )
                )
              )
            }) : h('p', { className: 'nml-hint' }, '暂无作者确认或候选文风偏好。'),

            h('div', { className: 'nml-source-item', style: { marginTop: '10px' } },
              h('div', { className: 'nml-source-head' }, h('strong', null, '偏好生命周期管理（晋升 / 降级 / 压缩）'), h('span', { className: 'nml-badge' }, '仅作者确认后执行')),
              h('p', { className: 'nml-hint' }, '先运行只读预演查看建议；晋升/降低置信度会保留历史版本，降级或压缩归档采用“停用”退出写作上下文，绝不硬删除。'),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: !!busyKey, onClick: () => runStyle('lifecycle-plan', refreshLifecycle, '已生成本地只读生命周期建议，未修改任何偏好。') }, busyKey === 'lifecycle-plan' ? '正在分析…' : '检查晋升/降级/压缩建议')
              ),
              lifecycle ? h('div', { style: { marginTop: '6px' } },
                h('p', { className: 'nml-hint' }, `预演结果（dry-run）：建议晋升 ${lifecycle.promotions?.length || 0} 条 · 待确认降级 ${lifecycle.demotionsNeedingConfirmation?.length || 0} 条 · ${lifecycle.compression?.needed ? `建议压缩归档 ${lifecycle.compression.archiveCandidateIds?.length || 0} 条` : `无需压缩（当前 ${lifecycle.compression?.totalActiveOrPending ?? 0} 条）`}`),
                (lifecycle.promotions || []).map(item => h('div', { key: 'promote-' + item.id, className: 'nml-source-item' },
                  h('div', null, `【晋升候选】${item.text}`),
                  h('div', { className: 'nml-hint' }, `使用 ${item.useCount} 次 · ${item.suggestion || ''}`),
                  h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey || findRuleById(item.id)?.confidence === 'high', onClick: () => lifecycleRuleAction(item, 'edit', { confidence: 'high' }, `确认将这条偏好置信度晋升为 high（高置信度长期保留）？\n\n${item.text}`, '该偏好已确认为高置信度（high）。') }, findRuleById(item.id)?.confidence === 'high' ? '已是高置信度' : '确认晋升为高置信度'))
                )),
                (lifecycle.demotionsNeedingConfirmation || []).map(item => {
                  const currentConfidence = findRuleById(item.id)?.confidence || 'low'
                  const nextConfidence = currentConfidence === 'high' ? 'medium' : 'low'
                  return h('div', { key: 'demote-' + item.id, className: 'nml-source-item' },
                    h('div', null, `【降级候选】${item.text}`),
                    h('div', { className: 'nml-hint' }, `连续未用 ${item.unusedCycles} 个周期 · 当前置信度 ${currentConfidence}`),
                    h('div', { className: 'nml-card-actions' },
                      currentConfidence !== 'low' ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => lifecycleRuleAction(item, 'edit', { confidence: nextConfidence }, `确认把这条偏好的置信度从 ${currentConfidence} 降为 ${nextConfidence} 吗？（不删除、不停用）\n\n${item.text}`, `置信度已降为 ${nextConfidence}。`) }, `确认降级为 ${nextConfidence}`) : null,
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => lifecycleRuleAction(item, 'disable', {}, `确认停用这条长期未使用的偏好？停用后不再进入写作上下文，历史保留可随时重新启用。\n\n${item.text}`, '该偏好已停用归档。') }, '停用降级（移出上下文）')
                    )
                  )
                }),
                lifecycle.compression?.needed ? h('div', { className: 'nml-source-item' },
                  h('strong', null, `压缩建议：当前有效/候选 ${lifecycle.compression.totalActiveOrPending} 条，拟保留最近 ${lifecycle.compression.keepRecentCount} 条，归档旧偏好 ${lifecycle.compression.archiveCandidateIds?.length || 0} 条`),
                  (lifecycle.compression.summaryGroups || []).map(group => h('details', { key: 'compress-' + group.category },
                    h('summary', null, `分组摘要预览：${group.category}（${group.count} 条）`),
                    h('p', { className: 'nml-hint' }, group.summaryText)
                  )),
                  h('details', null, h('summary', null, `查看待归档偏好 ID（${(lifecycle.compression.archiveCandidateIds || []).length} 条）`), h('p', { className: 'nml-hint' }, (lifecycle.compression.archiveCandidateIds || []).join('、'))),
                  h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey || !(lifecycle.compression.archiveCandidateIds || []).length, onClick: confirmArchiveCompression }, `确认停用归档 ${(lifecycle.compression.archiveCandidateIds || []).length} 条旧偏好`))
                ) : null
              ) : null
            ),

            h('h3', { className: 'nml-section-title' }, '四、文风漂移检查（仅审稿证据，不自动否定正文）'),
            h('div', { className: 'nml-form-grid' },
              field('检查章节', select(driftChapter, setDriftChapter, [['', '（选择章节）'], ...(chapters || []).map(ch => [ch.id, `${ch.id} ${ch.title} · ${ch.status}`])])),
              h('div', { className: 'nml-card-actions', style: { alignItems: 'flex-end' } }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: !!busyKey || !driftChapter, onClick: checkDrift }, busyKey === 'drift' ? '检查中…' : '运行文风漂移检查'))
            ),
            drift && drift.available ? h('div', { className: 'nml-notice' },
              h('div', null, `基线 ${drift.baselineRevision ?? '—'} · 检查 ${drift.chapter || ''} ${drift.version || ''} · 发现 ${drift.findings?.length || 0} 条线索`),
              h('div', { className: 'nml-hint' }, drift.disclaimer || '统计波动本身不能证明正文变差；请结合作者审美与场景类型判断。'),
              (drift.findings || []).map((item, index) => h('div', { key: 'drift-' + index, className: 'nml-source-item' }, h('strong', null, `[${item.severity || 'info'}] ${item.type}`), h('div', null, item.message), h('div', { className: 'nml-hint' }, `基线：${JSON.stringify(item.baselineValue)}；当前：${JSON.stringify(item.currentValue)}；${item.disclaimer || ''}`))),
              drift.renweiFingerprint ? h('details', null, h('summary', null, 'Renwei 文风指纹补充（固定版本直接适配；只作人工对照，不阻断）'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', maxHeight: '220px', overflow: 'auto' } }, JSON.stringify({ current: drift.renweiFingerprint.metrics, baseline: drift.renweiFingerprint.baselineMetrics, notes: drift.renweiFingerprint.notes, usage: drift.renweiFingerprint.usage }, null, 2))) : null
            ) : drift && !drift.available ? h('p', { className: 'nml-hint' }, drift.reason || '尚无基线。') : null,

            h('h3', { className: 'nml-section-title' }, '五、本地检测设置（高级；本书字面白名单/禁用规则/例外/自定义规则）'),
            h('div', { className: 'nml-source-item' },
              h('div', { className: 'nml-source-head' }, h('strong', null, '本书字面白名单（仅本作生效）'), h('span', { className: 'nml-badge' }, '仅过滤风格提示')),
                h('p', { className: 'nml-hint' }, '把认可的用词、半句或整句加入后，命中的本地风格提示会在进入审稿证据前被过滤；元说明、截断、占位符、乱码等硬错误不受影响，也不会影响其他作品。清空后提示恢复。'),
              ((center.detectorSettings && center.detectorSettings.whitelist) || []).length ? ((center.detectorSettings && center.detectorSettings.whitelist) || []).map(item => {
                const key = item.id || `${item.ruleId || ''}:${item.text}`
                return h('div', { key: 'wl-' + key, className: 'nml-source-item' },
                  h('div', null, `“${item.text}”${item.ruleId ? ` · 仅规则 ${item.ruleId}` : ' · 全部风格规则'}${item.reason ? ` · ${item.reason}` : ''}`),
                  h('div', { className: 'nml-hint' }, `加入于 ${item.createdAt || '—'} · 作者确认`),
                  h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey, onClick: () => {
                    const next = ((center.detectorSettings && center.detectorSettings.whitelist) || []).filter(entry => (entry.id || `${entry.ruleId || ''}:${entry.text}`) !== key)
                    runStyle('whitelist-remove', () => callChecked('styleDetectorSave', { projectId, settings: { whitelist: next } }), '已从本书白名单移除该片段；相关风格提示会重新出现。')
                  } }, '移出白名单'))
                )
              }) : h('p', { className: 'nml-hint' }, '还没有本书字面白名单。'),
              h('div', { className: 'nml-form-grid' },
                field('字面片段（词/半句/整句，不支持正则）', textInput(whitelistDraft.text, value => setWhitelistDraft(previous => ({ ...previous, text: value })), '例如：嘴角勾起一抹', 300)),
                field('仅绑定规则 ID（可选；留空=全部风格规则）', textInput(whitelistDraft.ruleId, value => setWhitelistDraft(previous => ({ ...previous, ruleId: value })), '例如：cliche-lexicon', 80)),
                field('保留原因（可选，记入变更记录）', textInput(whitelistDraft.reason, value => setWhitelistDraft(previous => ({ ...previous, reason: value })), '例如：这是角色固定口癖', 200))
              ),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: !!busyKey || !whitelistDraft.text.trim(), onClick: async () => {
                  const text = whitelistDraft.text.trim()
                  if (!text) { setError('请填写要保留的字面片段。'); return }
                  const entry = { text, ...(whitelistDraft.ruleId.trim() ? { ruleId: whitelistDraft.ruleId.trim() } : {}), ...(whitelistDraft.reason.trim() ? { reason: whitelistDraft.reason.trim() } : {}) }
                  await runStyle('whitelist-add', () => callChecked('styleDetectorSave', { projectId, settings: { whitelist: [...((center.detectorSettings && center.detectorSettings.whitelist) || []), entry] } }), '已加入本书字面白名单；后续本地风格提示会忽略该片段。')
                  setWhitelistDraft({ text: '', ruleId: '', reason: '' })
                } }, '加入本书白名单'),
                h('button', { type: 'button', className: 'nml-btn nml-btn-danger nml-btn-small', disabled: !!busyKey || !((center.detectorSettings && center.detectorSettings.whitelist) || []).length, onClick: () => {
                  if (!window.confirm('确认清空本书字面白名单吗？清空后相关风格提示会恢复；变更记录仍保留。')) return
                  runStyle('whitelist-clear', () => callChecked('styleDetectorSave', { projectId, settings: { whitelist: [] } }), '本书白名单已清空；相关风格提示恢复。')
                } }, '清空白名单')
              ),
              ((center.detectorSettings && center.detectorSettings.whitelistHistory) || []).length ? h('details', null,
                h('summary', null, `白名单变更记录（${(center.detectorSettings.whitelistHistory || []).length} 条）`),
                (center.detectorSettings.whitelistHistory || []).slice(-20).reverse().map((entry, index) => h('div', { key: 'wlh-' + index, className: 'nml-hint' }, `${entry.at || '—'} · ${({ add: '加入', remove: '移除', clear: '清空', update: '更新' })[entry.action] || entry.action}${entry.text ? ` · “${entry.text}”` : ''}${entry.ruleId ? ` · 规则 ${entry.ruleId}` : ''}${entry.reason ? ` · ${entry.reason}` : ''}`))
              ) : null
            ),
            h('details', null,
              h('summary', null, '展开 JSON 设置（题材、阈值、禁用规则、例外、自定义规则）'),
              h('p', { className: 'nml-hint' }, '规则 ID、thresholds、disabledRules、exceptions、customRules、whitelist 均保存在当前作品的 .novel/style/detector-settings.json；单次命中不会判为 AI 味，风格信号不会自动阻断验收。'),
              textArea(detectorText, setDetectorText, 8, 30000),
              h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn', disabled: !!busyKey, onClick: saveDetector }, busyKey === 'detector' ? '保存中…' : '保存检测设置'))
            )
          )
        }

        const OUTLINE_BATCH_STATUS_LABELS = { pending: '待审阅', applied: '已应用', rejected: '已拒绝', conflict: '有冲突/部分完成' }
        const OUTLINE_ITEM_STATUS_LABELS = { pending: '待决定', accepted: '已采纳', rejected: '已拒绝', applied: '已应用', conflict: '已冲突' }
        const OUTLINE_ACTION_LABELS = { apply: '可应用', conflict: '冲突（不可覆盖）', pending_review: '待作者审阅', done: '已结束' }
        const OUTLINE_REASON_LABELS = {
          already_applied: '已应用过', rejected: '已拒绝', not_accepted: '尚未采纳',
          chapter_exists: '章节已存在（追加冲突）', chapter_not_pending: '章节已有草稿或已非待写作状态',
          field_modified_concurrently: '原章纲在提议后被修改（before 哈希不一致）', proposal_closed: '提议已关闭',
        }

        const OutlineBatchPanel = ({ projectId, callChecked, setError, setNotice, onApplied }) => {
          const [batches, setBatches] = useState([])
          const [selectedId, setSelectedId] = useState('')
          const [preview, setPreview] = useState(null)
          const [loading, setLoading] = useState(true)
          const [busyKey, setBusyKey] = useState('')
          const reasonText = code => OUTLINE_REASON_LABELS[code] || code

          const loadList = async () => {
            const value = await callChecked('outlineBatchesList', { projectId })
            const list = Array.isArray(value.batches) ? value.batches : []
            setBatches(list)
            return list
          }
          const openBatch = async id => {
            if (!id) { setSelectedId(''); setPreview(null); return }
            const value = await callChecked('outlineBatchPreview', { projectId, proposalId: id })
            setSelectedId(id)
            setPreview(value)
          }
          useEffect(() => {
            let alive = true
            setLoading(true)
            callChecked('outlineBatchesList', { projectId }).then(value => { if (alive) setBatches(Array.isArray(value.batches) ? value.batches : []) })
              .catch(err => { if (alive) setError(errorText(err, '')) }).finally(() => { if (alive) setLoading(false) })
            return () => { alive = false }
          }, [projectId])

          const runBatch = async (key, fn, message, reloadOutline = false) => {
            if (busyKey) return
            setBusyKey(key); setError(''); setNotice('')
            try {
              const result = await fn()
              await loadList()
              if (selectedId) await openBatch(selectedId)
              if (reloadOutline && onApplied) await onApplied()
              if (message) setNotice(typeof message === 'function' ? message(result) : message)
            } catch (err) {
              setError(errorText(err, ''))
              try { if (selectedId) await openBatch(selectedId) } catch {}
            } finally { setBusyKey('') }
          }
          const decideItem = (item, decision) => runBatch(`decide:${item.id}:${decision}`,
            () => callChecked('outlineBatchDecide', { projectId, proposalId: preview.id, itemId: item.id, decision }),
            decision === 'accept' ? `${item.chapter} 已标记为采纳（尚未写入章纲）。` : `${item.chapter} 已拒绝。`)
          const applyItem = item => {
            if (!window.confirm(`确认把 ${item.chapter} 的建议写入正式章纲（03_outline/${item.chapter}.md）吗？\n\n应用前会再次校验原章纲快照哈希，若期间被修改会拒绝覆盖并标记冲突。`)) return
            runBatch(`apply:${item.id}`, () => callChecked('outlineBatchApplyItem', { projectId, proposalId: preview.id, itemId: item.id, confirmed: true }),
              res => res.applied ? `${item.chapter} 已写入正式章纲。` : `未应用：${(res.reasons || []).map(reasonText).join('；') || '当前不满足应用条件'}`, Boolean(item))
          }
          const applyAllAccepted = () => {
            const count = preview?.counts?.accepted || 0
            if (!count) { setNotice('当前还没有标记为「已采纳」的条目。'); return }
            if (!window.confirm(`确认批量应用已采纳的 ${count} 条章纲提议吗？\n\n系统会逐条复核 before 快照；存在并发修改或其他冲突的条目会被跳过并单独标记，不会被强行覆盖。`)) return
            runBatch('apply-all', () => callChecked('outlineBatchApply', { projectId, proposalId: preview.id, confirmed: true }),
              res => {
                const failed = (res.results || []).filter(item => !item.applied)
                return `批量应用完成：成功写入 ${res.appliedCount ?? 0} 条${failed.length ? `；跳过/冲突 ${failed.length} 条（${failed.map(item => `${item.chapter}: ${(item.reasons || []).map(reasonText).join('、')}`).join('；')}）` : ''}。`
              }, true)
          }
          const rangeText = b => `${b.range?.startChapter ?? '?'}–${b.range?.endChapter ?? '?'} 章`
          return h('details', { className: 'nml-collapse' },
            h('summary', { className: 'nml-collapse-summary' },
              h('span', { className: 'nml-collapse-title' }, `批量提议确认（${batches.length} 份）`),
              h('span', { className: 'nml-collapse-meta' }, batches.filter(item => item.status === 'pending').length ? `${batches.filter(item => item.status === 'pending').length} 份待处理` : '无待处理提议'),
              h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
            ),
            h('div', { className: 'nml-collapse-body' },
              h('p', { className: 'nml-hint' }, '由 project-tool propose-outline 或会话提议产生的批量章纲在这里逐条对照证据。只有点击“应用”且 confirmed=true 后才写入 03_outline/。'),
              h('div', { className: 'nml-card-actions' },
                h('select', { className: 'nml-select', style: { flex: '1 1 200px' }, value: selectedId, onChange: event => { openBatch(event.target.value).catch(err => setError(errorText(err, ''))) } },
                  [['', '选择要审阅的批量提议…'], ...batches.map(b => [b.id, `${b.id} · ${rangeText(b)} · ${OUTLINE_BATCH_STATUS_LABELS[b.status] || b.status} · 采纳 ${b.counts?.accepted || 0}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1]))
                ),
                h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey || loading, onClick: async () => { setBusyKey('refresh'); setError(''); try { await loadList(); if (selectedId) await openBatch(selectedId) } catch (err) { setError(errorText(err, '')) } finally { setBusyKey('') } } }, '刷新列表')
              ),
              loading ? h('p', { className: 'nml-hint' }, '正在读取批量提议…') : null,
              !loading && batches.length === 0 ? h('p', { className: 'nml-hint' }, '暂无批量章纲提议文件（.novel/proposals/outline-batch-*.json）。') : null,
              preview ? h(Fragment, null,
                h('div', { className: 'nml-notice' },
                  h('div', null, `${preview.id} · ${preview.mode === 'append' ? '追加新章' : '替换待写章节'} · 范围 ${rangeText(preview)} · 状态 ${OUTLINE_BATCH_STATUS_LABELS[preview.status] || preview.status}`),
                  h('div', { className: 'nml-hint' }, `待决定 ${preview.counts?.pending || 0} · 已采纳 ${preview.counts?.accepted || 0} · 已拒绝 ${preview.counts?.rejected || 0} · 已应用 ${preview.counts?.applied || 0} · 冲突 ${preview.counts?.conflict || 0}${preview.droppedCount ? ` · 创建时已丢弃不合规 ${preview.droppedCount} 条` : ''}${preview.correctionRound ? ` · 冲突修正第 ${preview.correctionRound} 轮` : ''}`),
                  preview.synopsis ? h('div', { className: 'nml-hint' }, `批次概要：${preview.synopsis}`) : null
                ),
                (preview.items || []).some(item => item.action === 'conflict' || item.status === 'conflict')
                  ? h('div', { className: 'nml-error', role: 'alert' }, '提示：存在冲突条目。请展开对应条目查看原因；系统不会覆盖已被并发修改或已有草稿的章节。') : null,
                (preview.items || []).map(item => {
                  const closed = preview.status !== 'pending' || item.status === 'applied' || item.status === 'conflict'
                  return h('div', { key: item.id, className: 'nml-source-item', style: item.action === 'conflict' || item.status === 'conflict' ? { borderColor: 'var(--nml-danger, #c44)' } : undefined },
                    h('div', { className: 'nml-source-head' },
                      h('strong', null, `${item.chapter} · ${item.id} · ${OUTLINE_ITEM_STATUS_LABELS[item.status] || item.status}`),
                      h('span', { className: 'nml-badge' }, OUTLINE_ACTION_LABELS[item.action] || item.action || item.status)
                    ),
                    h('div', { className: 'nml-hint' }, `依据来源：${item.source?.path || '—'}${item.source?.chapter ? `（${item.source.chapter}）` : ''} · 源修订 ${item.source?.revision || '—'} · 原快照 ${item.before?.exists === false ? '不存在（新增）' : `hash ${String(item.before?.hash || '').slice(0, 12)}…`}`),
                    h('div', { className: 'nml-source-item', style: { margin: '4px 0', background: 'var(--nml-accent-soft, transparent)' } }, h('strong', null, '引用证据：'), item.evidence),
                    (item.reasons || []).length ? h('div', { className: 'nml-hint' }, `当前判定原因：${item.reasons.map(reasonText).join('；')}`) : null,
                    h('details', null,
                      h('summary', null, `证据与修改前后对照（${item.chapter}）`),
                      h('p', { className: 'nml-hint' }, '修改前（提议创建时快照）：'),
                      h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', maxHeight: '180px', overflow: 'auto' } }, item.before?.exists ? (item.before.text || '（空）') : '（原章节文件不存在）'),
                      h('p', { className: 'nml-hint' }, '修改后（提议内容）：'),
                      h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', maxHeight: '240px', overflow: 'auto' } }, item.after?.text || '')
                    ),
                    h('div', { className: 'nml-card-actions' },
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small' + (item.status !== 'accepted' ? ' nml-btn-primary' : ''), disabled: !!busyKey || closed, onClick: () => decideItem(item, 'accept') }, item.status === 'accepted' ? '已采纳' : '采纳'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: !!busyKey || closed, onClick: () => decideItem(item, 'reject') }, item.status === 'rejected' ? '已拒绝' : '拒绝'),
                      item.status === 'accepted' || item.action === 'apply'
                        ? h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: !!busyKey || item.action !== 'apply', onClick: () => applyItem(item) }, '确认应用此条')
                        : null
                    )
                  )
                }),
                preview.dropped?.length ? h('details', null, h('summary', null, `创建时被丢弃的条目（${preview.dropped.length}）`), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '11px' } }, JSON.stringify(preview.dropped, null, 2))) : null,
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: !!busyKey || !preview.counts?.accepted, onClick: applyAllAccepted }, busyKey === 'apply-all' ? '正在逐条复核应用…' : `批量应用已采纳条目（${preview.counts?.accepted || 0}）`)
                )
              ) : null
            )
          )
        }

        const ForecastPanel = ({ projectId, chapters, defaultChapter, callChecked, setError, setNotice, externalBusy }) => {
          const [forecasts, setForecasts] = useState([])
          const [selected, setSelected] = useState(null)
          const [params, setParams] = useState({ chapter: defaultChapter || '', count: '3', horizon: '5', intent: '' })
          const [note, setNote] = useState('')
          const [planInfo, setPlanInfo] = useState(null)
          const [busy, setBusy] = useState(false)
          const [listBusy, setListBusy] = useState(false)
          const field = (label, control, hint) => h('label', { className: 'nml-field' }, h('span', { className: 'nml-label' }, label), control, hint ? h('span', { className: 'nml-hint' }, hint) : null)

          const loadList = async () => {
            setListBusy(true)
            try {
              const value = await callChecked('forecastsList', { projectId })
              const list = Array.isArray(value.forecasts) ? value.forecasts : []
              setForecasts(list)
              return list
            } finally { setListBusy(false) }
          }
          useEffect(() => {
            let alive = true
            setSelected(null); setPlanInfo(null); setNote('')
            callChecked('forecastsList', { projectId }).then(value => { if (alive) setForecasts(Array.isArray(value.forecasts) ? value.forecasts : []) })
              .catch(err => { if (alive) setError(errorText(err, '')) })
            return () => { alive = false }
          }, [projectId])
          useEffect(() => { if (defaultChapter) setParams(previous => ({ ...previous, chapter: defaultChapter })) }, [defaultChapter])

          const openForecast = async id => {
            if (!id) { setSelected(null); setPlanInfo(null); return }
            try {
              const value = await callChecked('forecastGet', { projectId, id })
              setSelected(value); setPlanInfo(null); setError('')
            } catch (err) { setError(errorText(err, '')) }
          }
          const generate = async () => {
            if (busy || externalBusy) return
            setBusy(true); setError(''); setNotice('')
            try {
              const value = await callChecked('forecastGenerate', {
                projectId, chapter: params.chapter.trim(), count: Number(params.count || 3), horizon: Number(params.horizon || 5), intent: params.intent || '',
              })
              await loadList()
              const detail = await callChecked('forecastGet', { projectId, id: value.id })
              setSelected(detail); setPlanInfo(null)
              setNotice(`已生成 ${detail.branches?.length || 0} 条隔离剧情分支（${detail.id}）。本步未改动任何正典；选择分支也只生成候选计划。`)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const selectBranch = branch => {
            if (!selected || busy) return
            const staleWarning = selected.stale ? '\n\n⚠ 警告：该推演已过期（生成后正典已变化），采用后请自行核对偏差并建议尽快重排。' : ''
            if (!window.confirm(`确认选择「${branch.branchId} · ${branch.title}」作为候选分支吗？\n\n此操作只写入 selected-branch-plan.md 候选文件，不会修改 03_outline/ 或任何正典；应用到章纲仍需作者在「大纲」页另行确认。${staleWarning}`)) return
            setBusy(true); setError(''); setNotice('')
            callChecked('forecastSelect', { projectId, id: selected.id, branchId: branch.branchId, note })
              .then(result => {
                setPlanInfo(result)
                setNotice(`已生成候选分支计划：${result.planPath}。正典章纲未改动，需应用到章纲时请到大纲页审阅确认${result.stale ? '（注意：该推演为 stale 过期状态）' : ''}。`)
              })
              .catch(err => setError(errorText(err, '')))
              .finally(() => setBusy(false))
          }
          const renderBranch = branch => {
            const changes = branch.projectedChanges || {}
            return h('div', { key: branch.branchId, className: 'nml-outline-item' },
              h('div', { className: 'nml-source-head' },
                h('strong', null, `${branch.branchId} · ${branch.title}`),
                h('span', { className: 'nml-badge' }, `意图匹配 ${branch.intentFit ?? '—'}/100`)
              ),
              h('p', null, h('strong', null, '前提：'), branch.premise),
              h('p', { className: 'nml-hint' }, `意图依据：${branch.intentRationale || '—'}`),
              h('div', null, h('strong', null, '关键节拍（beats）：'),
                (branch.beats || []).map((beat, index) => h('div', { key: index, className: 'nml-hint' }, `第 ${beat.chapter} 章：${beat.summary}`))),
              h('details', null,
                h('summary', null, `风险（${branch.risks?.length || 0}）· 人物决策 · 预期变化 · 不确定性`),
                h('p', { className: 'nml-hint' }, h('strong', null, '风险：')),
                (branch.risks || []).length ? branch.risks.map((risk, index) => h('div', { key: 'risk-' + index, className: 'nml-hint' }, `· [${risk.kind}] ${risk.description}`)) : h('div', { className: 'nml-hint' }, '· （无）'),
                (branch.characterDecisions || []).length ? h('div', null, h('p', { className: 'nml-hint' }, h('strong', null, '人物决策：')), branch.characterDecisions.map((item, index) => h('div', { key: 'dec-' + index, className: 'nml-hint' }, `· ${item.character}：${item.decision}`))) : null,
                h('p', { className: 'nml-hint' }, `人物变化：${(changes.characters || []).join('；') || '无'}；关系变化：${(changes.relationships || []).join('；') || '无'}`),
                h('p', { className: 'nml-hint' }, `世界变化：${(changes.world || []).join('；') || '无'}；伏笔/钩子：${(changes.hooks || []).join('；') || '无'}`),
                (branch.uncertainties || []).length ? h('p', { className: 'nml-hint' }, `不确定性：${branch.uncertainties.join('；')}`) : null
              ),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy || externalBusy, onClick: () => selectBranch(branch) }, `选这条分支（生成候选计划）`)
              )
            )
          }
          return h('details', { className: 'nml-collapse' },
            h('summary', { className: 'nml-collapse-summary' },
              h('span', { className: 'nml-collapse-title' }, '写前分支推演（2–5 条隔离剧情分支）'),
              h('span', { className: 'nml-collapse-meta' }, `${forecasts.length} 份历史${selected?.stale ? ' · 当前推演已过期' : ''}`),
              h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
            ),
            h('div', { className: 'nml-collapse-body' },
              h('p', { className: 'nml-hint' }, '推演只写入 .novel/forecasts/，不触碰正典；正典文件变化后旧推演会自动标记 stale。选定分支只生成候选计划文件，应用到章纲仍需作者确认。'),
              h('div', { className: 'nml-form-grid' },
                field('基准章节（ch_NNN，可填尚未建章纲的下一章）', h('input', { className: 'nml-input', type: 'text', value: params.chapter, placeholder: '留空则取最大章纲章号+1', onChange: event => setParams(previous => ({ ...previous, chapter: event.target.value })) })),
                field('分支数量（2–5）', h('select', { className: 'nml-select', value: params.count, onChange: event => setParams(previous => ({ ...previous, count: event.target.value })) }, ['2', '3', '4', '5'].map(value => h('option', { key: value, value }, value)))),
                field('推演跨度（章，1–20）', h('input', { className: 'nml-input', type: 'number', min: 1, max: 20, value: params.horizon, onChange: event => setParams(previous => ({ ...previous, horizon: event.target.value })) }))
              ),
              field('作者意图/推演方向（可选）', h('textarea', { className: 'nml-textarea', rows: 2, maxLength: 4000, value: params.intent, placeholder: '例如：让女主主动破局但付出误会代价，不要提前揭底身份', onChange: event => setParams(previous => ({ ...previous, intent: event.target.value })) })),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || externalBusy, onClick: generate }, busy ? '分支推演中（模型调用）…' : '生成分支推演（调用模型）'),
                h('button', { type: 'button', className: 'nml-btn', disabled: busy || listBusy || externalBusy, onClick: () => loadList().catch(err => setError(errorText(err, ''))) }, '刷新历史列表')
              ),
              forecasts.length > 0 ? field('查看历史推演（列表已实时重算 stale 标记）', h('select', { className: 'nml-select', value: selected?.id || '', onChange: event => openForecast(event.target.value) },
                [['', '选择历史推演查看对比…'], ...forecasts.map(item => [item.id, `${item.chapterId} · ${item.branches?.length || 0} 分支 · ${item.stale ? '【已过期 stale】' : '【有效】'} · ${item.createdAt}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1]))
              )) : null,
              selected ? h('div', { style: { marginTop: '8px' } },
                selected.stale
                  ? h('div', { className: 'nml-error', role: 'alert' }, `⚠ stale 过期提醒：本推演生成后正典文件已发生变化（原指纹 ${String(selected.contextFingerprint || '').slice(0, 12)}…）。建议重新推演；仍要选分支请在弹窗中确认。`)
                  : h('div', { className: 'nml-notice' }, '本推演与当前正典指纹一致（未过期）。'),
                h('p', { className: 'nml-hint' }, `${selected.id} · 基准 ${selected.chapterId} · 跨度 ${selected.horizon} 章 · 作者意图：${selected.divergence || '（未指定）'}`),
                h('p', { className: 'nml-hint' }, '分支速览对比：' + (selected.branches || []).map(branch => `${branch.branchId}「${branch.title}」节拍${branch.beats?.length || 0}/风险${branch.risks?.length || 0}/匹配${branch.intentFit}`).join(' ｜ ')),
                (selected.branches || []).map(renderBranch),
                field('选分支备注（可选，写入候选计划）', h('input', { className: 'nml-input', type: 'text', maxLength: 2000, value: note, onChange: event => setNote(event.target.value) }, '例如：采用第二条的误会走向，但把钩子提前')),
                planInfo ? h('div', { className: 'nml-notice' }, `已选候选分支：${planInfo.branchId} · 候选计划文件 ${planInfo.planPath} · 状态 ${planInfo.stale ? 'stale（正典已变）' : '与当前正典一致'} · 应用到章纲仍需作者在大纲页确认。`) : null
              ) : null
            )
          )
        }

        // P4-3: import own TXT book as a brand-new project (rights + preview + confirm).
        const ImportProjectPanel = ({ callChecked, setError, setNotice, onCreated }) => {
          const [mode, setMode] = useState('source')
          const [sources, setSources] = useState([])
          const [sourceId, setSourceId] = useState('')
          const [filePath, setFilePath] = useState('')
          const [text, setText] = useState('')
          const [title, setTitle] = useState('')
          const [directory, setDirectory] = useState('')
          const [genre, setGenre] = useState('')
          const [rightsConfirmed, setRightsConfirmed] = useState(false)
          const [rightsBasis, setRightsBasis] = useState('')
          const [preview, setPreview] = useState(null)
          const [busy, setBusy] = useState(false)
          const field = (label, control, hint) => h('label', { className: 'nml-field' }, h('span', { className: 'nml-label' }, label), control, hint ? h('span', { className: 'nml-hint' }, hint) : null)
          const edit = setter => value => { setter(value); setPreview(null) }
          const payload = () => ({
            sourceId: mode === 'source' ? sourceId : '',
            filePath: mode === 'source' ? '' : filePath.trim(),
            text: mode === 'source' ? undefined : (text.trim() ? text : undefined),
            title: title.trim(), directory: directory.trim(), genre: genre.trim(),
            rightsConfirmed: mode === 'source' ? false : rightsConfirmed,
            rightsBasis: rightsBasis.trim(),
          })
          useEffect(() => {
            let alive = true
            callChecked('load', {}).then(value => {
              if (!alive) return
              const list = (Array.isArray(value?.sources) ? value.sources : []).filter(item => item?.rights?.confirmed === true)
              setSources(list)
            }).catch(() => {})
            return () => { alive = false }
          }, [])
          const runPreview = async () => {
            setBusy(true); setError(''); setNotice('')
            try {
              const value = await callChecked('importProjectPreview', payload())
              setPreview(value)
              if (!title.trim() && value.title) { setTitle(value.title); setPreview(value) }
              setNotice(`预览完成：识别 ${value.chapterCount} 章、共 ${value.totalChars} 字；目标目录 ${value.targetAvailable ? '可用' : '已存在（不可覆盖）'}。尚未写入任何文件。`)
            } catch (err) { setPreview(null); setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const applyImport = async () => {
            if (!preview || busy) return
            if (!preview.targetAvailable) { setError('目标目录已存在，请换一个项目目录名后重新预览。'); return }
            if (mode === 'direct' && !rightsConfirmed) { setError('请勾选确认拥有使用权。'); return }
            if (!window.confirm(`确认把《${preview.title}》导入为全新项目（目录 ${preview.directory}）吗？\n\n共 ${preview.chapterCount} 章将保存为各章草稿 v1（状态“草稿”，未定稿、未验收）；不会覆盖任何已有作品，也不会写入素材库 sources.json。`)) return
            setBusy(true); setError(''); setNotice('')
            try {
              const result = await callChecked('importProjectApply', payload())
              setPreview(null)
              if (onCreated) await onCreated(result.project?.id, result.note || `已导入为全新作品：${result.project?.title || preview.title}`)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          return h('details', { className: 'nml-collapse' },
            h('summary', { className: 'nml-collapse-summary' },
              h('span', { className: 'nml-collapse-title' }, '导入自己的 TXT 书为项目'),
              h('span', { className: 'nml-collapse-meta' }, '预览后确认 · 只建全新项目'),
              h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
            ),
            h('div', { className: 'nml-collapse-body' },
              h('p', { className: 'nml-hint' }, '把已写好的 TXT 整本导入为独立作品用于续写：正文只生成各章草稿 v1，不自动定稿、不改动已有作品。'),
              field('来源方式', h('select', { className: 'nml-select', value: mode, onChange: event => edit(setMode)(event.target.value) }, [['source', '素材库中已确认使用权的 TXT 来源'], ['direct', '指定 TXT 文件路径 / 粘贴正文']].map(option => h('option', { key: option[0], value: option[0] }, option[1])))),
              mode === 'source'
                ? field('选择已确认使用权的来源', h('select', { className: 'nml-select', value: sourceId, onChange: event => edit(setSourceId)(event.target.value) }, [['', sources.length ? '（请选择来源）' : '（暂无已确认使用权的来源，可改用右侧路径方式）'], ...sources.map(item => [item.id, `${item.title || item.id} · ${item.id}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1]))))
                : h(Fragment, null,
                    field('TXT 文件路径（工作区相对路径或绝对 .txt 路径）', h('input', { className: 'nml-input', type: 'text', value: filePath, placeholder: '例如：我的旧书.txt 或 D:/稿件/旧书.txt', onChange: event => edit(setFilePath)(event.target.value) })),
                    h('details', null, h('summary', null, '或直接粘贴 TXT 正文（文件路径优先）'), h('textarea', { className: 'nml-textarea', rows: 5, value: text, onChange: event => edit(setText)(event.target.value) })),
                    h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: rightsConfirmed, onChange: event => edit(setRightsConfirmed)(event.target.checked) }), h('span', null, '我确认拥有该文本的使用权（本人作品或已获授权）')),
                    field('使用权依据说明（可选）', h('input', { className: 'nml-input', type: 'text', value: rightsBasis, placeholder: '例如：本人原创旧稿', onChange: event => edit(setRightsBasis)(event.target.value) }))
                  ),
              h('div', { className: 'nml-form-grid' },
                field('新作品书名（可选，默认取来源/文件名）', h('input', { className: 'nml-input', type: 'text', value: title, onChange: event => edit(setTitle)(event.target.value) })),
                field('新项目目录名（可选，不能与现有目录重名）', h('input', { className: 'nml-input', type: 'text', value: directory, onChange: event => edit(setDirectory)(event.target.value) })),
                field('题材（可选）', h('input', { className: 'nml-input', type: 'text', value: genre, onChange: event => edit(setGenre)(event.target.value) }))
              ),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn', disabled: busy || (mode === 'source' ? !sourceId : (!filePath.trim() && !text.trim())), onClick: runPreview }, busy ? '处理中…' : '① 预览切章与目标目录'),
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !preview || !preview.targetAvailable || (mode === 'direct' && !rightsConfirmed), onClick: applyImport }, '② 确认导入为新项目')
              ),
              preview ? h('div', { className: 'nml-notice' },
                h('div', null, `${preview.title} → 目录 ${preview.directory} · ${preview.chapterCount} 章 / ${preview.totalChars} 字`),
                h('div', { className: 'nml-hint' }, `切分方式：${preview.segmentation || '—'} · 置信度 ${preview.confidence ?? '—'}${preview.warnings?.length ? ` · 提示：${preview.warnings.join('；')}` : ''}`),
                h('div', { className: 'nml-hint' }, '章节预览：' + (preview.chapters || []).slice(0, 15).map(ch => `${ch.id} ${ch.title}（${ch.charCount}字）`).join('、') + ((preview.chapters?.length || 0) > 15 ? ' …' : ''))
              ) : null
            )
          )
        }

        // P4-4: restore a verified backup into a brand-new project (never overwrite).
        const RestoreProjectPanel = ({ callChecked, setError, setNotice, onCreated }) => {
          const [backups, setBackups] = useState([])
          const [formState, setFormState] = useState({ backupId: '', sourceProject: '', title: '', directory: '' })
          const [plan, setPlan] = useState(null)
          const [busy, setBusy] = useState(false)
          const field = (label, control, hint) => h('label', { className: 'nml-field' }, h('span', { className: 'nml-label' }, label), control, hint ? h('span', { className: 'nml-hint' }, hint) : null)
          const edit = key => value => { setFormState(previous => ({ ...previous, [key]: value })); setPlan(null) }
          const loadBackups = async () => {
            const value = await callChecked('listBackups', {})
            const list = Array.isArray(value.backups) ? value.backups : []
            setBackups(list)
            return list
          }
          useEffect(() => { loadBackups().catch(() => {}) }, [])
          const runPreview = async () => {
            setBusy(true); setError(''); setNotice('')
            try {
              const value = await callChecked('restoreProjectPreview', { backupId: formState.backupId, sourceProject: formState.sourceProject.trim(), newName: formState.directory.trim(), title: formState.title.trim(), directory: formState.directory.trim() })
              setPlan(value.plan)
              setNotice(`备份校验与预览通过：将恢复 ${value.plan.fileCount} 个文件到新目录 ${value.plan.targetDir}。尚未写入目标目录。`)
            } catch (err) { setPlan(null); setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const applyPlan = async () => {
            if (!plan || busy) return
            if (!window.confirm(`确认从备份把《${plan.sourceTitle || plan.title}》恢复为全新项目吗？\n\n目标书名：${plan.title}\n目标目录：${plan.targetDir}（已校验不存在同名目录，绝不覆盖现有作品）\n预览计划有效期至 ${plan.expiresAt}。`)) return
            setBusy(true); setError(''); setNotice('')
            try {
              const result = await callChecked('restoreProjectApply', { planId: plan.id })
              setPlan(null)
              if (onCreated) await onCreated(result.projectId, `已从备份恢复为新项目《${result.title}》（目录 ${result.directory}，原项目未改动）。`)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          return h('details', { className: 'nml-collapse' },
            h('summary', { className: 'nml-collapse-summary' },
              h('span', { className: 'nml-collapse-title' }, '从完整备份恢复为新项目'),
              h('span', { className: 'nml-collapse-meta' }, `${backups.length} 份本地备份`),
              h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
            ),
            h('div', { className: 'nml-collapse-body' },
              h('p', { className: 'nml-hint' }, '与“替换恢复”不同：此操作把备份里的某部作品另存为一个全新作品，新分配项目 ID，绝不覆盖任何已有作品。'),
              field('选择本地完整备份', h('select', { className: 'nml-select', value: formState.backupId, onChange: event => edit('backupId')(event.target.value) }, [['', backups.length ? '（请选择备份）' : '（未找到本地备份）'], ...backups.map(item => [item.id, `${formatStudioDate(item.createdAt)} ${String(item.createdAt || '').slice(11, 16)} · ${item.kind || ''} · ${item.id}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1])))),
              h('div', { className: 'nml-form-grid' },
                field('备份内项目目录（单项目备份可留空自动选）', h('input', { className: 'nml-input', type: 'text', value: formState.sourceProject, placeholder: '可选，例如：我的书' , onChange: event => edit('sourceProject')(event.target.value) })),
                field('新项目书名（可选）', h('input', { className: 'nml-input', type: 'text', value: formState.title, onChange: event => edit('title')(event.target.value) })),
                field('新项目目录名（必填建议；不得重名）', h('input', { className: 'nml-input', type: 'text', value: formState.directory, placeholder: '留空则按新书名/原标题' , onChange: event => edit('directory')(event.target.value) }))
              ),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn', disabled: busy || !formState.backupId, onClick: runPreview }, busy ? '校验中…' : '① 校验备份并预览恢复'),
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !plan, onClick: applyPlan }, '② 确认恢复为新项目')
              ),
              plan ? h('div', { className: 'nml-notice' }, `来源：${plan.sourceTitle}（备份 ${plan.backupId}）\n目标：${plan.title} · 目录 ${plan.targetDir}\n文件数：${plan.fileCount} · 总字节：${plan.totalBytes}`) : null
            )
          )
        }

        // P4-1: four-layer volume plan candidates + downstream impact confirmation.
        const VolumePlanPanel = ({ projectId, volumes, chapters, callChecked, setError, setNotice, onApplied }) => {
          const [candidates, setCandidates] = useState([])
          const [selectedId, setSelectedId] = useState('')
          const [detail, setDetail] = useState(null)
          const [draftJson, setDraftJson] = useState('')
          const [templateVolumeId, setTemplateVolumeId] = useState(volumes[0]?.id || '')
          const [confirmImpact, setConfirmImpact] = useState(false)
          const [allowExisting, setAllowExisting] = useState(false)
          const [busy, setBusy] = useState(false)

          const loadList = async () => {
            const value = await callChecked('volumePlansList', { projectId })
            const list = Array.isArray(value.candidates) ? value.candidates : []
            setCandidates(list)
            return list
          }
          const openCandidate = async id => {
            if (!id) { setSelectedId(''); setDetail(null); setConfirmImpact(false); return }
            const value = await callChecked('volumePlanGet', { projectId, id })
            setSelectedId(id); setDetail(value); setConfirmImpact(false)
          }
          useEffect(() => {
            let alive = true
            callChecked('volumePlansList', { projectId }).then(value => { if (alive) setCandidates(Array.isArray(value.candidates) ? value.candidates : []) }).catch(err => { if (alive) setError(errorText(err, '')) })
            return () => { alive = false }
          }, [projectId])

          const fillTemplate = () => {
            const vol = volumes.find(item => item.id === templateVolumeId) || volumes[0]
            let pkg
            if (vol) {
              const volChapters = chapters.filter(ch => ch.volume === vol.id || (ch.plan?.volume === vol.id))
              const numOf = id => Number(String(id).match(/\d+/)?.[0] || 0)
              const nums = volChapters.map(ch => numOf(ch.id)).filter(n => n > 0)
              const start = vol.start_chapter || Math.min(...nums, 1)
              const end = vol.end_chapter || Math.max(...nums, start)
              pkg = {
                volume: {
                  id: vol.id, title: vol.title || vol.id, start_chapter: start, end_chapter: end,
                  goal: vol.goal || '', conflictEscalation: vol.conflictEscalation || '', turningPoints: vol.turningPoints || '',
                  newForeshadowing: vol.newForeshadowing || '', emotionalCurve: vol.emotionalCurve || '', volumeEnd: vol.volumeEnd || '',
                },
                chapters: volChapters.length ? volChapters.map(ch => ({ id: ch.id, title: ch.title, planned_words: ch.planned_words || ch.plan?.planned_words || 2500, ...(ch.plan || {}) })) : [{ id: `ch_${String(start).padStart(3, '0')}`, title: '起始章', goal: '' }],
              }
              if (!pkg.chapters[0] || pkg.chapters.some(ch => ch.id.startsWith('ch_') === false)) pkg.chapters = [{ id: `ch_${String(start).padStart(3, '0')}`, title: '起始章', goal: '' }]
            } else {
              pkg = { volume: { id: 'vol_01', title: '第一卷', start_chapter: 1, end_chapter: 2, goal: '' }, chapters: [{ id: 'ch_001', title: '第一章', goal: '' }, { id: 'ch_002', title: '第二章', goal: '' }] }
            }
            setDraftJson(JSON.stringify(pkg, null, 2))
            setNotice('已按现有卷填入四层规划候选 JSON 模板；可在下方补充 arcs（弧）与 scenes（场景）后保存候选。')
          }
          const createCandidate = async () => {
            let parsed
            try { parsed = JSON.parse(draftJson || '{}') } catch { setError('四层规划 JSON 无法解析，请检查格式。'); return }
            setBusy(true); setError(''); setNotice('')
            try {
              const result = await callChecked('volumePlanCreate', { projectId, plan: parsed })
              await loadList()
              await openCandidate(result.candidate.id)
              setNotice(`已保存四层规划候选 ${result.candidate.id}（仅写入 .novel/volume-plans/，未改动正式大纲与状态账本）。`)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }

          const applyConfirmedPackage = async () => {
            if (!detail || !confirmImpact || busy) return
            const plan = detail.plan
            const isWritten = ch => {
              const row = chapters.find(item => item.id === ch.id)
              if (!row) return false
              return Boolean(row.current_version) || Number(row.actual_words || 0) > 0 || (row.status !== '' && row.status !== '待规划' && row.status !== '待写作')
            }
            const existingIds = new Set(chapters.map(ch => ch.id))
            const writtenPlanned = plan.chapters.filter(isWritten)
            const existingUnwritten = plan.chapters.filter(ch => !isWritten(ch) && existingIds.has(ch.id))
            const toWrite = plan.chapters.filter(ch => !isWritten(ch) && (!existingIds.has(ch.id) || allowExisting))
            if (!window.confirm(`确认卷启动包《${plan.volume.title}》（${plan.volume.id}）并写入正式大纲吗？\n\n将写入/更新卷纲，并处理 ${toWrite.length} 个章纲。\n保护规则：\n· ${writtenPlanned.length} 个已有正文/草稿章节（${writtenPlanned.map(ch => ch.id).join('、') || '无'}）一律跳过，绝不覆盖。\n· ${allowExisting ? existingUnwritten.length + ' 个已有未写正文的章纲将按你勾选覆盖更新' : '已有未写正文的章纲默认跳过（未勾选覆盖）'}。\n· 新写入章节的场景将新增到 scenes.csv；04_state 的角色状态/伏笔账本不会自动改写。`)) return
            setBusy(true); setError(''); setNotice('')
            let savedChapters = 0
            let savedScenes = 0
            const newlyCreated = new Set()
            try {
              await callChecked('volumeSave', { projectId, volume: { id: plan.volume.id, title: plan.volume.title, start_chapter: plan.volume.start_chapter, end_chapter: plan.volume.end_chapter, goal: plan.volume.goal, conflictEscalation: plan.volume.conflictEscalation, turningPoints: plan.volume.turningPoints, newForeshadowing: plan.volume.newForeshadowing, emotionalCurve: plan.volume.emotionalCurve, volumeEnd: plan.volume.volumeEnd, notes: plan.volume.notes } })
              for (const ch of toWrite) {
                await callChecked('chapterPlanSave', { projectId, chapter: { id: ch.id, title: ch.title, volume: plan.volume.id, planned_words: ch.planned_words, goal: ch.goal, pov: ch.pov, conflict: ch.conflict, plot: ch.plot, relationshipChange: ch.relationshipChange, emotionalBeat: ch.emotionalBeat, informationReveal: ch.informationReveal, foreshadowing: ch.foreshadowing, hook: ch.hook, relatedCards: ch.relatedCards } })
                savedChapters += 1
                if (!existingIds.has(ch.id)) newlyCreated.add(ch.id)
              }
              for (const scene of (plan.scenes || []).filter(item => newlyCreated.has(item.chapter))) {
                // Omit candidate-local scene id so backend allocates a fresh global scene id (never overwrite an existing scene row).
                await callChecked('sceneSave', { projectId, scene: { chapter: scene.chapter, order: scene.order, title: scene.title, location: scene.location, characters: scene.characters, goal: scene.goal, conflict: scene.conflict, turn: scene.turn, notes: scene.notes } })
                savedScenes += 1
              }
              if (onApplied) await onApplied()
              await loadList()
              await openCandidate(detail.id)
              setNotice(`卷启动包确认完成：卷纲已保存，写入 ${savedChapters} 个章纲、新增 ${savedScenes} 个场景；跳过 ${writtenPlanned.length} 个已有正文/草稿章节${existingUnwritten.length && !allowExisting ? ` 和 ${existingUnwritten.length} 个已有章纲` : ''}。受影响角色状态/伏笔请到「记忆与伏笔」人工核对（候选相对初始快照变为 stale 是因大纲已更新）。`)
            } catch (err) {
              if (onApplied) await onApplied()
              setError(`卷启动包部分写入中断：已单独写入 ${savedChapters} 个章纲、${savedScenes} 个场景。错误：${errorText(err, '')}`)
            } finally { setBusy(false) }
          }

          const imp = detail ? (detail.currentImpact || detail.impact || {}) : {}
          const counts = imp.counts || {}
          return h('details', { className: 'nml-collapse' },
            h('summary', { className: 'nml-collapse-summary' },
              h('span', { className: 'nml-collapse-title' }, `四层卷规划与影响确认（${candidates.length} 个候选）`),
              h('span', { className: 'nml-collapse-meta' }, candidates.some(item => item.stale) ? '含 stale 候选' : '卷→弧→场景→章纲'),
              h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
            ),
            h('div', { className: 'nml-collapse-body' },
              h('p', { className: 'nml-hint' }, '四层候选只存 .novel/volume-plans/；作者核对影响统计并勾选确认后，才通过正式大纲保存接口写入卷纲/章纲。已有草稿的章节永远跳过。'),
              h('details', null,
                h('summary', null, '新建四层规划候选（JSON 可编辑）'),
                h('div', { className: 'nml-card-actions' },
                  h('select', { className: 'nml-select', style: { flex: '1 1 160px' }, value: templateVolumeId, onChange: event => setTemplateVolumeId(event.target.value) },
                    [['', '（无卷模板）'], ...volumes.map(vol => [vol.id, `${vol.id} ${vol.title}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1]))),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', onClick: fillTemplate }, '按所选卷填入 JSON 模板')
                ),
                h('textarea', { className: 'nml-textarea', rows: 8, value: draftJson, placeholder: '点击上方“按所选卷填入 JSON 模板”，或粘贴含 volume / chapters / arcs / scenes 的 JSON', onChange: event => setDraftJson(event.target.value) }),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy || !draftJson.trim(), onClick: createCandidate }, '保存四层规划候选（不改大纲）'))
              ),
              h('div', { className: 'nml-card-actions', style: { marginTop: '6px' } },
                h('select', { className: 'nml-select', style: { flex: '1 1 200px' }, value: selectedId, onChange: event => { openCandidate(event.target.value).catch(err => setError(errorText(err, ''))) } },
                  [['', '选择要审阅的四层规划候选…'], ...candidates.map(item => [item.id, `${item.id} · ${item.volume?.title || ''} · ${item.counts?.chapters || 0}章${item.stale ? ' · 【stale】' : ''}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1]))),
                h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: async () => { try { await loadList(); if (selectedId) await openCandidate(selectedId) } catch (err) { setError(errorText(err, '')) } } }, '刷新')
              ),
              detail ? h(Fragment, null,
                detail.stale ? h('div', { className: 'nml-notice', style: { borderColor: 'var(--nml-warning, #c90)' } }, `注意：该候选自创建后正典已变化（stale）。下方显示的是刚刚实时重算的 currentImpact 影响统计，请以此为准核对。`) : null,
                h('div', { className: 'nml-notice' },
                  h('div', null, `${detail.plan?.volume?.id} 《${detail.plan?.volume?.title}》 · 第 ${detail.plan?.volume?.start_chapter}–${detail.plan?.volume?.end_chapter} 章`),
                  h('div', { className: 'nml-hint' }, `四层规模：弧 ${counts.arcs || 0} · 场景 ${counts.scenes || 0} · 章 ${counts.chapters || 0}；影响角色状态 ${counts.characterStates || 0} 条、伏笔 ${counts.foreshadowing || 0} 条`),
                  h('div', { className: 'nml-hint' }, `章纲影响：新增 ${imp.chapters?.newCount || 0} · 已存在 ${imp.chapters?.existingCount || 0} · 其中已有正文/草稿 ${imp.chapters?.writtenCount || 0} 章（这些章节永不被本确认覆盖）`),
                  (imp.affectedCharacters || []).length ? h('div', { className: 'nml-hint' }, `涉及人物：${imp.affectedCharacters.join('、')}`) : null
                ),
                h('details', null,
                  h('summary', null, `查看四层树与受影响伏笔明细（${detail.plan?.arcs?.length || 0} 弧）`),
                  (detail.tree?.arcs || detail.plan?.arcs || []).map(arc => h('div', { key: arc.id, className: 'nml-source-item' },
                    h('strong', null, `弧 ${arc.id} ${arc.title || ''}`),
                    arc.goal ? h('div', { className: 'nml-hint' }, `目标：${arc.goal}`) : null,
                    (arc.chapters || detail.plan.chapters.filter(ch => ch.arcId === arc.id)).map(ch => h('div', { key: ch.id, className: 'nml-hint' }, `· ${ch.id} ${ch.title}：${ch.goal || ch.plot || ''}`))
                  )),
                  (imp.details?.foreshadowing || []).length ? h('p', { className: 'nml-hint' }, `涉及伏笔：${imp.details.foreshadowing.map(row => `${row.id} ${row.title}（计划回收 ${row.plannedChapter || '未定'}）`).join('；')}`) : null
                ),
                h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: confirmImpact, onChange: event => setConfirmImpact(event.target.checked) }), h('span', null, '我已核对四层结构与下游影响统计（角色状态/伏笔账本不自动改写）')),
                h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: allowExisting, onChange: event => setAllowExisting(event.target.checked) }), h('span', null, '允许覆盖已存在但尚无正文/草稿的章纲（默认不覆盖）')),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !confirmImpact, onClick: applyConfirmedPackage }, busy ? '正在写入大纲…' : '确认卷启动包并写入大纲')
                )
              ) : null
            )
          )
        }

        // Pure deterministic force-directed layout (no external graph library dependency).
        function computeForceLayout(nodes, edges, width = 560, height = 400) {
          const list = Array.isArray(nodes) ? nodes : []
          const indexOf = new Map(list.map((node, index) => [node.id, index]))
          const cx = width / 2
          const cy = height / 2
          const pos = new Map(list.map((node, index) => {
            const angle = index * 2.399963 + 0.5
            const radius = Math.min(width, height) * 0.32 * Math.sqrt((index + 0.5) / Math.max(1, list.length))
            return [node.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius }]
          }))
          const links = (Array.isArray(edges) ? edges : []).filter(edge => indexOf.has(edge.source) && indexOf.has(edge.target)).map(edge => ({ a: indexOf.get(edge.source), b: indexOf.get(edge.target) }))
          for (let tick = 0; tick < 160; tick++) {
            const alpha = (1 - tick / 160) * 0.85 + 0.05
            const disp = list.map(() => ({ x: 0, y: 0 }))
            for (let i = 0; i < list.length; i++) {
              for (let j = i + 1; j < list.length; j++) {
                const a = pos.get(list[i].id)
                const b = pos.get(list[j].id)
                const dx = a.x - b.x || 0.1
                const dy = a.y - b.y || 0.1
                const dist2 = Math.max(64, dx * dx + dy * dy)
                const dist = Math.sqrt(dist2)
                const force = 1800 / dist2
                const fx = (dx / dist) * force
                const fy = (dy / dist) * force
                disp[i].x += fx; disp[i].y += fy
                disp[j].x -= fx; disp[j].y -= fy
              }
            }
            for (const link of links) {
              const pa = pos.get(list[link.a].id)
              const pb = pos.get(list[link.b].id)
              const dx = pb.x - pa.x
              const dy = pb.y - pa.y
              const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy))
              const pull = (dist - 105) * 0.9
              const fx = (dx / dist) * pull
              const fy = (dy / dist) * pull
              disp[link.a].x += fx; disp[link.a].y += fy
              disp[link.b].x -= fx; disp[link.b].y -= fy
            }
            for (let i = 0; i < list.length; i++) {
              const node = list[i]
              const p = pos.get(node.id)
              const d = disp[i]
              p.x += (d.x + (cx - p.x) * 0.8) * alpha
              p.y += (d.y + (cy - p.y) * 0.8) * alpha
              p.x = Math.max(42, Math.min(width - 42, p.x))
              p.y = Math.max(32, Math.min(height - 36, p.y))
            }
          }
          return Object.fromEntries([...pos.entries()].map(([id, p]) => [id, { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }]))
        }

        const RelationshipGraphPanel = ({ projectId, callChecked, setError, setNotice }) => {
          const [graphState, setGraphState] = useState(null)
          const [snapshots, setSnapshots] = useState([])
          const [baseId, setBaseId] = useState('')
          const [selectedNodeId, setSelectedNodeId] = useState('')
          const [busy, setBusy] = useState(false)

          const loadGraph = async extra => {
            const value = await callChecked('relationshipGraphGet', { projectId, ...extra })
            setGraphState(value)
            return value
          }
          const loadSnapshots = async () => {
            const value = await callChecked('relationshipGraphSnapshots', { projectId })
            setSnapshots(Array.isArray(value.snapshots) ? value.snapshots : [])
          }
          useEffect(() => {
            let alive = true
            callChecked('relationshipGraphGet', { projectId }).then(value => { if (alive) setGraphState(value) }).catch(err => { if (alive) setError(errorText(err, '')) })
            callChecked('relationshipGraphSnapshots', { projectId }).then(value => { if (alive) setSnapshots(Array.isArray(value.snapshots) ? value.snapshots : []) }).catch(() => {})
            return () => { alive = false }
          }, [projectId])

          const run = async (fn, message) => {
            if (busy) return
            setBusy(true); setError(''); setNotice('')
            try { await fn(); if (message) setNotice(message) } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const graph = graphState?.graph || { nodes: [], edges: [] }
          const nodes = Array.isArray(graph.nodes) ? graph.nodes : []
          const edges = Array.isArray(graph.edges) ? graph.edges : []
          const layout = useMemo(() => computeForceLayout(nodes, edges, 560, 400), [graphState?.snapshotHash, nodes.length, edges.length])
          const nodeById = Object.fromEntries(nodes.map(node => [node.id, node]))
          const diff = graphState?.diff || null
          const addedNodeIds = new Set((diff?.addedNodes || []).map(node => node.id))
          const changedNodeIds = new Set((diff?.changedNodes || []).map(item => item.id))
          const addedEdgeIds = new Set((diff?.addedEdges || []).map(edge => edge.id))
          const changedEdgeIds = new Set((diff?.changedEdges || []).map(item => item.id))
          const selectedNode = selectedNodeId ? nodeById[selectedNodeId] : null
          const selectedEdges = selectedNode ? edges.filter(edge => edge.source === selectedNode.id || edge.target === selectedNode.id) : []

          return h('details', { className: 'nml-collapse' },
            h('summary', { className: 'nml-collapse-summary' },
              h('span', { className: 'nml-collapse-title' }, '角色关系力导向图谱'),
              h('span', { className: 'nml-collapse-meta' }, `${nodes.length} 节点 · ${edges.length} 关系`),
              h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
            ),
            h('div', { className: 'nml-collapse-body' },
              h('p', { className: 'nml-hint' }, '从角色卡「角色关系」字段投影（自写确定性力布局 + SVG，零新增依赖）；点击节点查看相连关系。快照只存 .novel/graph-snapshots/，不改角色卡。'),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy, onClick: () => run(() => loadGraph({})) }, '刷新当前关系投影'),
                h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => run(async () => { const value = await loadGraph({ save: true }); await loadSnapshots(); if (value.diff) setBaseId(''); setSelectedNodeId('') }, '已保存当前关系快照，并已自动与上一份快照对比（如有）。') }, '保存快照并对比上一版')
              ),
              h('div', { className: 'nml-card-actions' },
                h('select', { className: 'nml-select', style: { flex: '1 1 200px' }, value: baseId, onChange: event => setBaseId(event.target.value) },
                  [['', '选择对比基准快照…'], ...snapshots.map(item => [item.id, `${item.createdAt.slice(0, 16).replace('T', ' ')} · ${item.nodes}点/${item.edges}边 · ${item.id}`])].map(option => h('option', { key: option[0], value: option[0] }, option[1]))),
                h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || !baseId, onClick: () => run(() => loadGraph({ baseSnapshotId: baseId }), '已计算与所选基准快照的拓扑与关系标签差异。') }, '与基准快照对比')
              ),
              nodes.length === 0 ? h('p', { className: 'nml-hint' }, '暂无角色节点。请先在「角色」页建立角色卡并填写「角色关系」。') : h('svg', {
                viewBox: '0 0 560 400', role: 'img', 'aria-label': `角色关系图谱，${nodes.length} 个节点，${edges.length} 条边`,
                style: { width: '100%', height: 'auto', border: '1px solid var(--nml-border)', borderRadius: '8px', marginTop: '6px', background: 'var(--nml-bg, transparent)' },
              },
                h('defs', null, h('marker', { id: 'nml-graph-arrow', viewBox: '0 0 10 10', refX: 10, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' }, h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#9aa0a6' }))),
                edges.map(edge => {
                  const s = layout[edge.source]
                  const t = layout[edge.target]
                  if (!s || !t) return null
                  const dx = t.x - s.x
                  const dy = t.y - s.y
                  const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy))
                  const ux = dx / dist
                  const uy = dy / dist
                  const highlighted = edge.source === selectedNodeId || edge.target === selectedNodeId
                  const stroke = addedEdgeIds.has(edge.id) ? '#1e9e5a' : changedEdgeIds.has(edge.id) ? '#d97706' : highlighted ? 'var(--nml-accent, #4f6bed)' : '#9aa0a6'
                  return h('line', {
                    key: edge.id, x1: s.x + ux * 17, y1: s.y + uy * 17, x2: t.x - ux * 22, y2: t.y - uy * 22,
                    stroke, 'stroke-width': highlighted || addedEdgeIds.has(edge.id) ? 2.4 : 1.3, 'stroke-dasharray': edge.directed ? undefined : '4 3',
                    'marker-end': edge.directed ? 'url(#nml-graph-arrow)' : undefined,
                  }, h('title', null, `${nodeById[edge.source]?.name || edge.source} ${edge.directed ? '→' : '↔'} ${nodeById[edge.target]?.name || edge.target}：${(edge.labels || []).join('、') || '关联'}`))
                }),
                nodes.map(node => {
                  const p = layout[node.id]
                  if (!p) return null
                  const fill = addedNodeIds.has(node.id) ? '#1e9e5a' : changedNodeIds.has(node.id) ? '#d97706' : 'var(--nml-accent, #4f6bed)'
                  return h('g', { key: node.id, onClick: () => setSelectedNodeId(previous => previous === node.id ? '' : node.id), style: { cursor: 'pointer' } },
                    h('circle', { cx: p.x, cy: p.y, r: selectedNodeId === node.id ? 18 : 14, fill, opacity: selectedNodeId && selectedNodeId !== node.id ? 0.65 : 1, stroke: selectedNodeId === node.id ? '#222' : '#fff', 'stroke-width': selectedNodeId === node.id ? 3 : 1.5 }),
                    h('text', { x: p.x, y: p.y + 27, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--nml-text, currentColor)' }, node.name.length > 7 ? node.name.slice(0, 6) + '…' : node.name),
                    h('title', null, `${node.name}${node.identity ? ` · ${node.identity}` : ''}${node.faction ? ` · ${node.faction}` : ''}`)
                  )
                })
              ),
              h('p', { className: 'nml-hint' }, '图例：蓝=已有节点 · 绿=相对基准新增节点/关系 · 橙=标签或属性变化 · 虚线=无向关系，实线+箭头=有向关系。'),
              selectedNode ? h('div', { className: 'nml-notice' },
                h('strong', null, `${selectedNode.name}（${selectedNode.roleRank || '未定级'}）`),
                h('div', { className: 'nml-hint' }, `${selectedNode.identity || '身份未填'}${selectedNode.faction ? ' · ' + selectedNode.faction : ''}`),
                selectedEdges.length ? selectedEdges.map(edge => h('div', { key: 'se-' + edge.id, className: 'nml-hint' }, `· ${nodeById[edge.source]?.name || edge.source} ${edge.directed ? '→' : '↔'} ${nodeById[edge.target]?.name || edge.target}：${(edge.labels || []).join('、') || '关联'}`)) : h('div', { className: 'nml-hint' }, '· 暂无解析出的关系边（请在角色卡填写其他角色姓名）')
              ) : null,
              diff ? h('div', { className: 'nml-notice' },
                h('strong', null, `对比基准 ${graphState.baseSnapshotId || ''}：拓扑${diff.topologyChanged ? '已变化' : '未变'}（标签差异另计）`),
                h('div', { className: 'nml-hint' }, `节点 +${diff.addedNodes.length} / -${diff.removedNodes.length} / 改 ${diff.changedNodes.length} · 关系 +${diff.addedEdges.length} / -${diff.removedEdges.length} / 改标签 ${diff.changedEdges.length}`),
                diff.removedNodes.length ? h('div', { className: 'nml-hint' }, `已移除节点：${diff.removedNodes.map(node => node.name).join('、')}`) : null,
                diff.addedEdges.length ? h('div', { className: 'nml-hint' }, `新增关系：${diff.addedEdges.map(edge => `${nodeById[edge.source]?.name || edge.source}→${nodeById[edge.target]?.name || edge.target}`).join('、')}`) : null
              ) : null,
              edges.length > 0 ? h('details', null, h('summary', null, `查看全部关系边文本列表（${edges.length}）`), edges.map(edge => h('div', { key: 'edge-text-' + edge.id, className: 'nml-hint' }, `${nodeById[edge.source]?.name || edge.source} ${edge.directed ? '→' : '↔'} ${nodeById[edge.target]?.name || edge.target}：${(edge.labels || []).join('、') || '关联'}`))) : null
            )
          )
        }

        const STUDIO_GROUPS = [
          { key: 'writing', label: '创作', tabs: [['workbench', '创作工作台'], ['drafts', '正文版本'], ['memory', '记忆与伏笔']] },
          { key: 'story', label: '故事', tabs: [['outline', '大纲'], ['characters', '角色'], ['world', '世界观'], ['premise', '故事内核']] },
          { key: 'data', label: '资料', tabs: [['recommend', '智能素材'], ['skills', 'Skill 绑定'], ['analysis', '分析与导出'], ['overview', '作品概览']] },
        ]
        // Secondary drawer: dashboards, graph, timeline, AI-tone/style, scores,
        // audit and backup stay reachable without occupying primary tabs.
        const STUDIO_TOOL_ITEMS = [
          { key: 'dashboard', label: '看板' },
          { key: 'graph', label: '关系图', tab: 'characters' },
          { key: 'timeline', label: '时间线', tab: 'dashboard' },
          { key: 'ai-tone', label: 'AI 味与文风', tab: 'style' },
          { key: 'score', label: '评分与审稿', tab: 'review' },
          { key: 'audit', label: '审计', tab: 'review' },
          { key: 'backup', label: '备份与恢复', backup: true },
        ]
        const STUDIO_TOOL_TABS = ['dashboard', 'review', 'style']
        const STUDIO_TAB_KEYS = [...new Set([...STUDIO_GROUPS.flatMap(group => group.tabs.map(([key]) => key)), ...STUDIO_TOOL_TABS])]
        const STUDIO_TAB_LABELS = {
          ...Object.fromEntries(STUDIO_GROUPS.flatMap(group => group.tabs)),
          dashboard: '看板', review: '审稿与审计', style: '文风与 AI 味',
        }
        const STUDIO_PREFS_KEY = 'dsh-plugin-moxia:studio-prefs'

        function readStudioPrefs() {
          const empty = { recent: {}, lastProjectId: '', tabs: {} }
          try {
            if (typeof window === 'undefined' || !window.localStorage) return empty
            const raw = window.localStorage.getItem(STUDIO_PREFS_KEY)
            if (!raw) return empty
            const value = JSON.parse(raw)
            return {
              recent: isRecord(value?.recent) ? value.recent : {},
              lastProjectId: typeof value?.lastProjectId === 'string' ? value.lastProjectId : '',
              tabs: isRecord(value?.tabs) ? value.tabs : {},
            }
          } catch { return empty }
        }

        function writeStudioPrefs(value) {
          try {
            if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(STUDIO_PREFS_KEY, JSON.stringify(value))
          } catch {}
        }

        function sortStudioProjects(list, recent) {
          const openedAt = item => Number(recent && recent[item.id]) || 0
          const timeOf = item => {
            const parsed = Date.parse(item?.updatedAt || item?.createdAt || '')
            return Number.isFinite(parsed) ? parsed : 0
          }
          return [...(list || [])].sort((a, b) => {
            const byOpened = openedAt(b) - openedAt(a)
            if (byOpened !== 0) return byOpened
            const byTime = timeOf(b) - timeOf(a)
            if (byTime !== 0) return byTime
            return String(a.title || a.id).localeCompare(String(b.title || b.id), 'zh-CN')
          })
        }

        function formatStudioDate(value) {
          const date = new Date(value || '')
          if (!value || Number.isNaN(date.getTime())) return ''
          const pad = number => String(number).padStart(2, '0')
          return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
        }

        // Top-right settings drawer: local full backup / previewed restore.
        // Material-card backup stays in 素材库 → 管理.
        const SettingsDrawer = ({ sessionId, onClose, onGoMaterials }) => {
          const [backups, setBackups] = useState([])
          const [selectedId, setSelectedId] = useState('')
          const [mode, setMode] = useState('merge')
          const [plan, setPlan] = useState(null)
          const [busy, setBusy] = useState(false)
          const [error, setError] = useState('')
          const [notice, setNotice] = useState('')
          const rpc = async (endpoint, payload) => {
            const result = await call(endpoint, { sessionId, ...payload })
            if (!result.ok) throw new Error(errorText(result.error, '操作失败'))
            return result.value
          }
          const loadBackups = async () => {
            try {
              const value = await rpc('listBackups', {})
              setBackups(value.backups || [])
            } catch (err) { setError(errorText(err, '')) }
          }
          useEffect(() => { loadBackups() }, [sessionId])
          const createBackup = async () => {
            if (busy) return
            setBusy(true); setError(''); setNotice('')
            try {
              const value = await rpc('createBackup', { kind: 'manual', label: '设置面板手动备份' })
              setNotice(`已创建完整备份：${value.backup.id}（${value.backup.fileCount} 个文件）`)
              await loadBackups()
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const previewRestore = async backupId => {
            const targetId = backupId || selectedId
            if (busy || !targetId) return
            setBusy(true); setError(''); setNotice(''); setPlan(null)
            try {
              const value = await rpc('previewRestore', { backupId: targetId, mode })
              setPlan(value.plan || null)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const applyRestore = async () => {
            if (busy || !plan || !plan.id) return
            if (!window.confirm(`确认按预览应用恢复吗？\n\n模式：${plan.mode || mode} · 文件 ${plan.fileCount ?? '—'} 个 · 计划在 ${plan.expiresAt || '—'} 前有效。\n应用前系统会先自动备份当前数据。`)) return
            setBusy(true); setError(''); setNotice('')
            try {
              await rpc('applyRestore', { planId: plan.id })
              setPlan(null); setNotice('恢复已应用；当前数据已先自动备份。')
              await loadBackups()
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          const panelStyle = { width: '100%', maxWidth: '560px', maxHeight: '86vh', overflow: 'auto', padding: '14px', borderRadius: '12px', border: '1px solid var(--nml-border)', background: 'var(--nml-surface)', color: 'var(--nml-text)', boxShadow: '0 12px 40px rgba(0,0,0,0.25)' }
          const overlayStyle = { position: 'fixed', inset: 0, zIndex: 1300, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', background: 'rgba(0,0,0,0.42)', padding: '24px 16px', overflow: 'auto' }
          const planSummary = plan ? (plan.summary || {}) : null
          return h('div', { style: overlayStyle },
            h('div', { style: panelStyle, role: 'dialog', 'aria-modal': 'true', 'aria-label': '设置：数据与备份' },
              h('div', { className: 'nml-source-head' },
                h('strong', null, '设置 · 数据与备份'),
                h('button', { type: 'button', className: 'nml-icon-btn', onClick: onClose, 'aria-label': '关闭设置' }, '×')
              ),
              h('p', { className: 'nml-hint' }, '备份只保存在本机；恢复前会先自动备份当前数据，先预览再应用。作品书名/题材/创作偏好等设置见「作品创作 → 资料 → 作品概览」。'),
              error ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
              notice ? h('div', { className: 'nml-notice', role: 'status' }, notice) : null,
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: createBackup }, busy ? '处理中…' : '创建完整备份'),
                onGoMaterials ? h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: () => { onClose && onClose(); onGoMaterials() } }, '素材库单卡备份 / 管理') : null
              ),
              h('h4', { style: { margin: '12px 0 6px' } }, '从完整备份恢复'),
              backups.length === 0
                ? h('p', { className: 'nml-hint' }, '还没有完整备份。先点「创建完整备份」。')
                : h(Fragment, null,
                    h('label', { className: 'nml-field' },
                      h('span', { className: 'nml-label' }, '选择本地备份'),
                      h('select', { className: 'nml-select', value: selectedId || backups[0].id, disabled: busy, onChange: event => { setSelectedId(event.target.value); setPlan(null) } },
                        backups.map(backup => h('option', { key: backup.id, value: backup.id }, `${backup.kind || 'manual'} · ${backup.createdAt || ''} · ${backup.id}`))
                      )
                    ),
                    h('label', { className: 'nml-field' },
                      h('span', { className: 'nml-label' }, '恢复模式'),
                      h('select', { className: 'nml-select', value: mode, disabled: busy, onChange: event => { setMode(event.target.value); setPlan(null) } },
                        h('option', { value: 'merge' }, '合并恢复（只恢复备份中的条目，保留其后新增）'),
                        h('option', { value: 'replace' }, '替换恢复（用备份替换素材库与冲突文件）')
                      )
                    ),
                    h('div', { className: 'nml-card-actions' },
                      h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !(selectedId || backups[0].id), onClick: () => { const targetId = selectedId || backups[0].id; if (selectedId !== targetId) setSelectedId(targetId); previewRestore(targetId) } }, '① 预览恢复')
                    ),
                    plan ? h('div', { className: 'nml-notice' },
                      h('div', null, `备份 ${plan.backupId || ''} · 模式 ${plan.mode || mode} · 过期 ${plan.expiresAt || '—'}`),
                      planSummary ? h('div', null, `文件：新建 ${(planSummary.files && planSummary.files.create) || 0} · 相同 ${(planSummary.files && planSummary.files.same) || 0} · 覆盖 ${(planSummary.files && planSummary.files.overwrite) || 0} · 冲突 ${(planSummary.files && planSummary.files.conflict) || 0}；卡片恢复 ${planSummary.cardsRestore || 0} / 保留当前 ${planSummary.cardsKeepCurrent || 0}；来源 ${planSummary.sourcesRestore || 0}`) : null,
                      h('div', { className: 'nml-card-actions' },
                        h('button', { type: 'button', className: 'nml-btn nml-btn-danger', disabled: busy, onClick: applyRestore }, '② 确认应用恢复')
                      )
                    ) : null
                  )
            )
          )
        }

        const StudioBody = ({ sessionId, t: tt }) => {
          const [projects, setProjects] = useState([])
          const [projectId, setProjectId] = useState('')
          const [view, setView] = useState('library')
          const [prefs, setPrefs] = useState(readStudioPrefs)
          const [showCreate, setShowCreate] = useState(false)
          const [data, setData] = useState({ project: null, outline: null, memory: null, characters: [], world: null, skills: null })
          const [tab, setTab] = useState('workbench')
          const [busy, setBusy] = useState(false)
          const [error, setError] = useState('')
          const [notice, setNotice] = useState('')
          const [form, setForm] = useState({})
          const [editor, setEditor] = useState({})
          const [search, setSearch] = useState({ query: '', emotion: '', result: null, context: null })
          const [skillNames, setSkillNames] = useState([])
          const [skillConflicts, setSkillConflicts] = useState([])
          const [workbench, setWorkbench] = useState(null)
          const [wbFinalText, setWbFinalText] = useState('')
          const [wbPlan, setWbPlan] = useState(null)
          const [wbWaiting, setWbWaiting] = useState('')
          const [wbPrevDraftDialog, setWbPrevDraftDialog] = useState(null)
          const [reviewCenter, setReviewCenter] = useState({ result: null, reports: [], auditStatus: null, auditResult: null, reconcile: null, ending: null })
          const [dashboard, setDashboard] = useState(null)
          const [analysis, setAnalysis] = useState({ result: null })
          const [exportState, setExportState] = useState({ format: 'markdown', volume: '', chapter: '', includeUnfinalized: false, author: '', result: null })
          const [outlineQuery, setOutlineQuery] = useState('')
          const loadedRef = useRef('')
          const wbDraftKeyRef = useRef('')
          const [toolsOpen, setToolsOpen] = useState(false)
          const [toolsBackupOpen, setToolsBackupOpen] = useState(false)
          const autoEnteredRef = useRef(false)
          const orderedProjects = useMemo(() => sortStudioProjects(projects, prefs.recent), [projects, prefs.recent])
          const projectReady = Boolean(data.project && data.outline)
          const activeGroup = STUDIO_GROUPS.find(group => group.tabs.some(([key]) => key === tab)) || STUDIO_GROUPS[0]
          const updatePrefs = updater => setPrefs(previous => {
            const next = updater(previous)
            if (next !== previous) writeStudioPrefs(next)
            return next
          })

          const callChecked = async (endpoint, payload) => {
            const result = await call(endpoint, { sessionId, ...payload })
            if (!result.ok) {
              const err = new Error(errorText(result.error, tt('error.unknown')))
              err.code = result.error && result.error.code
              throw err
            }
            return result.value
          }
          const setField = (key, value) => setForm(previous => ({ ...previous, [key]: value }))

          const loadAll = async pid => {
            if (!pid) {
              setData({ project: null, outline: null, memory: null, characters: [], world: null, skills: null })
              return
            }
            setBusy(true)
            setError('')
            try {
              const p = await callChecked('projectGet', { projectId: pid })
              const [o, m, c, w, sk, cf] = await Promise.all([
                callChecked('outlineGet', { projectId: pid }),
                callChecked('memoryGet', { projectId: pid }),
                callChecked('charactersList', { projectId: pid }),
                callChecked('worldGet', { projectId: pid }),
                callChecked('skillsList', {}),
                callChecked('skillsCheck', { names: p.skills || [] }),
              ])
              setData(previous => ({ ...previous, project: p, outline: o, memory: m, characters: c.characters || [], world: w, skills: sk }))
              setSkillNames(Array.isArray(p.skills) ? p.skills : [])
              setSkillConflicts(cf.conflicts || [])
              if (loadedRef.current !== pid) {
                loadedRef.current = pid
                setEditor({})
                setOutlineQuery('')
                setSearch({ query: '', emotion: '', result: null, context: null })
                setWorkbench(null)
                setWbFinalText('')
                setWbPlan(null)
                setWbWaiting('')
                setReviewCenter({ result: null, reports: [], auditStatus: null, auditResult: null, reconcile: null, ending: null })
                setDashboard(null)
                setAnalysis({ result: null })
                setExportState({ format: 'markdown', volume: '', chapter: '', includeUnfinalized: false, author: '', result: null })
                const next = {
                  premise: p.documents.premise || '',
                  newDir: '', newTitle: '', newGenre: '', newAdopt: false,
                  stateCharacter: (c.characters || [])[0]?.id || '',
                  stateChapter: (o.chapters || []).slice(-1)[0]?.id || '',
                  summaryScope: 'book', summaryVolume: (o.volumes || [])[0]?.id || '', summaryChapter: (o.chapters || []).slice(-1)[0]?.id || '',
                  summaryText: m.bookSummary || '', summaryEvents: '', summaryConflicts: '', summaryCharacters: '',
                  wbChapter: (o.chapters || []).slice(-1)[0]?.id || '', wbGoals: '', wbConstraints: '', wbMode: 'fast', wbMaxChars: '36000',
                  wbPlanType: 'chapter', wbPlanInstructions: '',
                  auditChapter: (o.chapters || []).filter(ch => ch.status === '已定稿').slice(-1)[0]?.id || '',
                  auditUpTo: '', reconcileVolume: (o.volumes || [])[0]?.id || '', endingWithAi: false,
                  analysisChapter: (o.chapters || []).slice(-1)[0]?.id || '', analysisVersion: '',
                }
                for (const section of (o.book.sections || [])) next['book:' + section.title] = section.content || ''
                for (const section of (w.sections || [])) { next['world:' + section.title] = section.content || ''; next['worldLock:' + section.title] = section.locked === true }
                setForm(next)
              }
            } catch (err) {
              setError(errorText(err, tt('error.unknown')))
            } finally {
              setBusy(false)
            }
          }

          const loadProjectsList = async () => {
            setBusy(true)
            setError('')
            try {
              const value = await callChecked('projectsList', {})
              const list = value.projects || []
              setProjects(list)
              return list
            } catch (err) {
              setError(errorText(err, tt('error.unknown')))
              return null
            } finally {
              setBusy(false)
            }
          }

          const enterProject = async (id, preferredTab) => {
            if (!id) return
            const savedTab = prefs.tabs[id] && prefs.tabs[id].tab
            const nextTab = STUDIO_TAB_KEYS.includes(preferredTab) ? preferredTab : (STUDIO_TAB_KEYS.includes(savedTab) ? savedTab : 'workbench')
            const group = STUDIO_GROUPS.find(item => item.tabs.some(([key]) => key === nextTab))
            setView('project')
            setProjectId(id)
            setTab(nextTab)
            setEditor({})
            setError('')
            setData(previous => ({ ...previous, project: null, outline: null, memory: null, characters: [], world: null }))
            updatePrefs(previous => {
              const tabState = previous.tabs[id] || {}
              return {
                ...previous,
                lastProjectId: id,
                recent: { ...previous.recent, [id]: Date.now() },
                tabs: { ...previous.tabs, [id]: { ...tabState, tab: nextTab, byGroup: { ...(tabState.byGroup || {}), ...(group ? { [group.key]: nextTab } : {}) } } },
              }
            })
            await loadAll(id)
          }

          const openLibrary = async () => {
            setView('library')
            setProjectId('')
            loadedRef.current = ''
            setData(previous => ({ ...previous, project: null, outline: null, memory: null, characters: [], world: null }))
            setEditor({})
            setError('')
            setNotice('')
            setForm(previous => ({ ...previous, newDir: '', newTitle: '', newGenre: '', newAdopt: false }))
            await loadProjectsList()
          }

          const refreshProjects = async () => {
            if (view === 'project' && projectId) {
              await loadProjectsList()
              await loadAll(projectId)
            } else {
              await loadProjectsList()
            }
          }

          const goGroup = groupKey => {
            const group = STUDIO_GROUPS.find(item => item.key === groupKey)
            if (!group) return
            const saved = prefs.tabs[projectId]?.byGroup?.[group.key]
            const groupTabs = group.tabs.map(([key]) => key)
            const nextTab = groupTabs.includes(saved) ? saved : group.tabs[0][0]
            setTab(nextTab)
            closeEditor()
            setError('')
          }

          useEffect(() => { loadProjectsList() }, [sessionId])
          // 作品创作 opens straight on the last project's workbench; the
          // library remains reachable through "全部作品".
          useEffect(() => {
            if (autoEnteredRef.current || view !== 'library') return
            if (!prefs.lastProjectId || !projects.some(item => item.id === prefs.lastProjectId)) return
            autoEnteredRef.current = true
            enterProject(prefs.lastProjectId, 'workbench')
          }, [projects, view, prefs.lastProjectId])
          useEffect(() => {
            if (view !== 'project' || !projectId || !STUDIO_TAB_KEYS.includes(tab)) return
            const group = STUDIO_GROUPS.find(item => item.tabs.some(([key]) => key === tab))
            updatePrefs(previous => {
              const current = previous.tabs[projectId] || {}
              if (current.tab === tab && (!group || current.byGroup?.[group.key] === tab)) return previous
              return {
                ...previous,
                tabs: { ...previous.tabs, [projectId]: { ...current, tab, ...(group ? { byGroup: { ...(current.byGroup || {}), [group.key]: tab } } : {}) } },
              }
            })
          }, [tab, view, projectId])

          const loadWbFor = async (chapterId, runId) => {
            if (!chapterId) return
            setError('')
            try {
              const value = await callChecked('workbenchGet', { projectId, chapterId, runId: runId || '' })
              setWorkbench(value)
              setWbFinalText(value.proofread || value.draft || value.finalText || '')
              wbDraftKeyRef.current = `${value.run?.id || ''}:${value.run?.currentDraftFile || ''}:${value.run?.proofreadFile || ''}`
            } catch (err) { setError(errorText(err, '')) }
          }
          const refreshWbSilently = async (chapterId, runId) => {
            if (!chapterId) return null
            try {
              const value = await callChecked('workbenchGet', { projectId, chapterId, runId: runId || '' })
              setWorkbench(value)
              const nextKey = `${value.run?.id || ''}:${value.run?.currentDraftFile || ''}:${value.run?.proofreadFile || ''}`
              if (nextKey !== wbDraftKeyRef.current) {
                wbDraftKeyRef.current = nextKey
                if (value.proofread || value.draft) setWbFinalText(value.proofread || value.draft || value.finalText || '')
              }
              return value
            } catch { return null }
          }
          const refreshMemorySilently = async () => {
            try {
              const value = await callChecked('memoryGet', { projectId })
              setData(previous => ({ ...previous, memory: value }))
            } catch {}
          }
          const refreshReviewCenter = async () => {
            try {
              const [reports, status] = await Promise.all([
                callChecked('reviewReports', { projectId }),
                callChecked('auditStatus', { projectId }),
              ])
              setReviewCenter(previous => ({ ...previous, reports: reports.reports || [], auditStatus: status }))
            } catch (err) { setError(errorText(err, '')) }
          }
          const loadDashboard = async () => {
            setBusy(true)
            setError('')
            try {
              const value = await callChecked('dashboardGet', { projectId })
              setDashboard(value)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }
          useEffect(() => {
            if (view !== 'project' || !projectId || !projectReady) return
            if (tab === 'workbench' && data.outline) {
              const cid = form.wbChapter || (data.outline.chapters || []).slice(-1)[0]?.id || ''
              if (cid) loadWbFor(cid)
            }
            if (tab === 'review') refreshReviewCenter()
            if (tab === 'dashboard') loadDashboard()
          }, [tab, projectId, projectReady])
          // Poll only while a real model call or async memory job is active.
          // Polling reads run.json via workbenchGet without touching the
          // author's acceptance textarea or flipping the global busy flag.
          useEffect(() => {
            const run = workbench?.run
            if (!projectId || !run) return undefined
            const memoryStatus = run.memoryGeneration?.status || ''
            const memoryActive = memoryStatus === 'queued' || memoryStatus === 'running'
            const active = Boolean(wbWaiting || run.activeCall || memoryActive)
            if (!active) return undefined
            let alive = true
            let timer = null
            const poll = async () => {
              if (!alive) return
              const value = await refreshWbSilently(run.chapterId, run.id)
              if (!alive) return
              const nextStatus = value?.run?.memoryGeneration?.status || ''
              if (memoryActive && ['generated', 'failed', 'superseded'].includes(nextStatus)) {
                await refreshMemorySilently()
                if (nextStatus === 'generated' && alive) setNotice('后台候选记忆已生成，正式账本尚未改变；请到「记忆与伏笔」审阅并确认应用。')
              }
              if (alive) timer = setTimeout(poll, 1400)
            }
            timer = setTimeout(poll, 700)
            return () => { alive = false; if (timer) clearTimeout(timer) }
          }, [projectId, wbWaiting, workbench?.run?.id, workbench?.run?.activeCall?.callId, workbench?.run?.memoryGeneration?.status])

          const mutate = async (endpoint, payload, message) => {
            if (busy) return undefined
            setBusy(true)
            setError('')
            setNotice('')
            try {
              const value = await callChecked(endpoint, { projectId, ...payload })
              if (message) setNotice(message)
              await loadAll(projectId)
              return value
            } catch (err) {
              setError(errorText(err, tt('error.unknown')))
              return undefined
            } finally {
              setBusy(false)
            }
          }

          const loadDraft = async (chapterId, version) => {
            if (!chapterId) return
            setBusy(true)
            setError('')
            try {
              const value = await callChecked('draftGet', { projectId, chapter: chapterId, version: version || '' })
              setEditor({ kind: 'draft', chapter: chapterId, version: value.version, loadedVersion: value.version, content: value.content, versions: value.versions || [], words: value.words || 0, diff: null, compare: '' })
            } catch (err) {
              setEditor({ kind: 'draft', chapter: chapterId, version: '', loadedVersion: '', content: '', versions: [], words: 0, diff: null, compare: '' })
              if (!/还没有草稿|draft-not-found/.test(String(err.message))) setError(errorText(err, ''))
            } finally {
              setBusy(false)
            }
          }

          const createNewProject = async () => {
            if (busy) return
            if (!String(form.newDir || '').trim() || !String(form.newTitle || '').trim()) { setError('请填写作品目录名和书名。'); return }
            setBusy(true); setError(''); setNotice('')
            try {
              const created = await callChecked('projectCreate', { name: form.newDir.trim(), title: form.newTitle.trim(), genre: form.newGenre || '', adopt: form.newAdopt === true })
              const value = await callChecked('projectsList', {})
              setProjects(value.projects || [])
              setShowCreate(false)
              setView('project')
              setProjectId(created.id)
              setTab('workbench')
              setEditor({})
              updatePrefs(previous => ({
                ...previous,
                lastProjectId: created.id,
                recent: { ...previous.recent, [created.id]: Date.now() },
                tabs: { ...previous.tabs, [created.id]: { tab: 'workbench', byGroup: { writing: 'workbench' } } },
              }))
              setNotice('已创建/初始化作品：' + created.title)
              await loadAll(created.id)
            } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
          }

          const closeEditor = () => setEditor({})
          const field = (label, control, hint) => h('label', { className: 'nml-field' }, h('span', { className: 'nml-label' }, label), control, hint ? h('span', { className: 'nml-hint' }, hint) : null)
          const textInput = (value, onChange, placeholder, maxLength = 4000) => h('input', { className: 'nml-input', type: 'text', value: value || '', placeholder, maxLength, onChange: event => onChange(event.target.value) })
          const textArea = (value, onChange, rows = 5, maxLength = 50000) => h('textarea', { className: 'nml-textarea', rows, value: value || '', maxLength, onChange: event => onChange(event.target.value) })
          const select = (value, onChange, options) => h('select', { className: 'nml-select', value: value || '', onChange: event => onChange(event.target.value) }, options.map(option => h('option', { key: option[0], value: option[0] }, option[1])))

          const renderLibrary = () => {
            const last = orderedProjects.find(item => item.id === prefs.lastProjectId) || null
            const statusLabels = { planning: '规划中', writing: '写作中', paused: '暂停', completed: '已完成' }
            const createForm = (showCreate || (orderedProjects.length === 0 && !busy)) ? h('div', { className: 'nml-create-card' },
              h('h3', { className: 'nml-section-title' }, '新建作品'),
              h('p', { className: 'nml-hint' }, '会初始化 00_premise.md、01_world.md、02_characters/、03_outline/、04_state/、05_drafts/ 等文件；已有兼容目录可勾选“接管”。'),
              field('作品目录名（工作区内的文件夹）', textInput(form.newDir, value => setField('newDir', value), '例如：小说1 / 我的新书')),
              field('书名', textInput(form.newTitle, value => setField('newTitle', value), '作品书名')),
              field('题材（可选）', textInput(form.newGenre, value => setField('newGenre', value), '例如：古言 / 现言 / 玄幻')),
              h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: form.newAdopt === true, onChange: event => setField('newAdopt', event.target.checked) }), h('span', null, '接管/初始化已有兼容目录（不覆盖已有文件）')),
              h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: createNewProject }, busy ? tt('loading') : '创建并进入作品'))
            ) : null
            return h('div', { className: 'nml-library' },
              h('div', { className: 'nml-library-head' },
                h('div', null,
                  h('h3', { className: 'nml-library-title' }, '我的作品'),
                  h('p', { className: 'nml-hint' }, '先选作品，再进入它的大纲、角色、正文与记忆。')
                ),
                orderedProjects.length > 0 ? h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: () => setShowCreate(previous => !previous) }, showCreate ? '收起新建' : '新建作品') : null
              ),
              last ? h('button', { type: 'button', className: 'nml-continue', disabled: busy, onClick: () => enterProject(last.id) },
                h('span', { className: 'nml-continue-label' }, '继续上次'),
                h('strong', null, last.title),
                h('span', { className: 'nml-continue-meta' }, '进入 →')
              ) : null,
              createForm,
              h(ImportProjectPanel, {
                callChecked, setError, setNotice,
                onCreated: async (id, message) => {
                  if (!id) return
                  setShowCreate(false)
                  await loadProjectsList()
                  await enterProject(id, 'workbench')
                  if (message) setNotice(message)
                },
              }),
              h(RestoreProjectPanel, {
                callChecked, setError, setNotice,
                onCreated: async (id, message) => {
                  if (!id) return
                  setShowCreate(false)
                  await loadProjectsList()
                  await enterProject(id, 'workbench')
                  if (message) setNotice(message)
                },
              }),
              orderedProjects.length > 0 ? h('div', { className: 'nml-project-list' }, orderedProjects.map(item => {
                const progress = item.progress || {}
                return h('button', { key: 'project-' + item.id, type: 'button', className: 'nml-project-card', disabled: busy, onClick: () => enterProject(item.id) },
                  h('span', { className: 'nml-project-card-top' },
                    h('strong', { className: 'nml-project-name' }, item.title),
                    h('span', { className: 'nml-badge' }, statusLabels[item.status] || item.status || '规划中')
                  ),
                  h('span', { className: 'nml-project-meta' }, [item.genre, item.directory].filter(Boolean).join(' · ')),
                  h('span', { className: 'nml-project-stats' }, `${progress.chapters || 0} 章 · ${progress.totalWords || 0} 字 · ${progress.draftVersions || 0} 个版本`),
                  h('span', { className: 'nml-project-card-foot' },
                    h('span', { className: 'nml-hint' }, item.id === prefs.lastProjectId ? '上次打开' : (formatStudioDate(item.updatedAt || item.createdAt) ? '更新于 ' + formatStudioDate(item.updatedAt || item.createdAt) : '')),
                    h('span', { className: 'nml-project-enter' }, '进入 →')
                  )
                )
              })) : null
            )
          }

          let body
          if (view === 'project' && data.project) {
            const project = data.project
            const outline = data.outline || { book: { sections: [] }, volumes: [], chapters: [], scenes: [] }
            const memory = data.memory || { foreshadowing: [], timeline: [], pendingProposals: [], foreshadowingWarnings: [], characterStates: [] }
            const chapterOptions = [['', '（不指定章节）'], ...(outline.chapters || []).map(ch => [ch.id, `${ch.id} ${ch.title} · ${ch.status}`])]
            const volumeOptions = [['', '（不指定卷）'], ...(outline.volumes || []).map(v => [v.id, `${v.id} ${v.title}`])]
            const renderOverview = () => {
              const chapters = outline.chapters || []
              const pending = chapters.find(chapter => chapter.status !== '已定稿') || null
              const nextStep = !chapters.length
                ? { text: '还没有章纲，先到大纲写下第一章的章纲。', label: '去写大纲', tab: 'outline' }
                : pending
                  ? { text: `下一章：${pending.id} ${pending.title || ''}（${pending.status || '待写作'}）`, label: '去创作工作台', tab: 'workbench' }
                  : { text: '已有章纲都已定稿，可以复盘或导出。', label: '分析与导出', tab: 'analysis' }
              return h(Fragment, null,
                h('div', { className: 'nml-next-step' },
                  h('div', { className: 'nml-next-copy' }, h('strong', null, '下一步'), h('span', null, nextStep.text)),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: busy, onClick: () => { setTab(nextStep.tab); closeEditor(); setError('') } }, nextStep.label)
                ),
                h('div', { className: 'nml-notice' }, `进度：${project.progress.chapters} 章 · ${project.progress.totalWords} 字 · ${project.progress.draftVersions} 个草稿版本`),
              h('h3', { className: 'nml-section-title' }, '作品信息'),
              field('书名', textInput(form.title !== undefined ? form.title : project.title, value => setField('title', value))),
              h('div', { className: 'nml-form-grid' },
                field('题材', textInput(form.genre !== undefined ? form.genre : project.genre, value => setField('genre', value))),
                field('状态', select(form.status !== undefined ? form.status : project.status, value => setField('status', value), [['planning', '规划中'], ['writing', '写作中'], ['paused', '暂停'], ['completed', '已完成']]))
              ),
              field('简介（写入 00_premise.md 一句话核心）', textArea(form.intro !== undefined ? form.intro : project.intro, value => setField('intro', value), 3)),
              field('作品创作偏好（不覆盖默认 Skill）', textArea(form.preferences !== undefined ? form.preferences : project.preferences, value => setField('preferences', value), 3)),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: () => mutate('projectUpdate', { patch: { title: form.title !== undefined ? form.title : project.title, genre: form.genre !== undefined ? form.genre : project.genre, status: form.status !== undefined ? form.status : project.status, preferences: form.preferences !== undefined ? form.preferences : project.preferences, intro: form.intro !== undefined ? form.intro : project.intro } }, '作品信息已保存（含 00_premise.md 的一句话核心）') }, '保存作品信息')
              ),
            )
            }
            const renderPremise = () => h(Fragment, null,
              h('p', { className: 'nml-hint' }, '00_premise.md · 由作者确认。故事内核是整本书的锚点；这里由你确认和保存，AI 只能提议。'),
              textArea(form.premise || '', value => setField('premise', value), 16, 50000),
              h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: () => mutate('projectDocumentSave', { key: 'premise', content: form.premise || '' }, '故事内核已保存') }, '保存故事内核'))
            )
            const renderCharacters = () => {
              const characters = data.characters || []
              const projectRanks = Array.isArray(data.project?.characterRanks) && data.project.characterRanks.length > 0
                ? data.project.characterRanks.filter((rank, index, list) => typeof rank === 'string' && rank.trim() !== '' && list.indexOf(rank) === index)
                : DEFAULT_CHARACTER_RANKS.slice()
              const usedRanks = {}
              for (const character of characters) {
                const rank = String(character.fields?.roleRank || '').trim()
                if (rank !== '') usedRanks[rank] = (usedRanks[rank] || 0) + 1
              }
              const rankOrder = rank => rank === '' ? 2000 : (projectRanks.includes(rank) ? projectRanks.indexOf(rank) : 1000)
              const sortedCharacters = characters.slice().sort((left, right) => {
                const a = String(left.fields?.roleRank || '').trim()
                const b = String(right.fields?.roleRank || '').trim()
                return rankOrder(a) - rankOrder(b) || String(left.name || '').localeCompare(String(right.name || ''), 'zh-CN')
              })
              const rankTier = rank => {
                if (rank === '') return 'unrated'
                const index = projectRanks.indexOf(rank)
                if (index < 0) return '2'
                if (index < 2) return '0'
                if (index < 4) return '1'
                if (index === projectRanks.length - 1) return '3'
                return '2'
              }
              const renderRankEditor = () => {
                const ranks = Array.isArray(editor.ranks) ? editor.ranks : projectRanks.slice()
                const moveRank = (index, delta) => setEditor(previous => {
                  const current = Array.isArray(previous.ranks) ? previous.ranks.slice() : ranks.slice()
                  const target = index + delta
                  if (target < 0 || target >= current.length) return previous
                  const [item] = current.splice(index, 1)
                  current.splice(target, 0, item)
                  return { ...previous, ranks: current }
                })
                const addRank = () => {
                  const rank = String(form.newRank || '').trim()
                  if (rank === '') return
                  if (ranks.includes(rank)) { setError('这个角色地位已经存在。'); return }
                  setError('')
                  setEditor(previous => ({ ...previous, ranks: ranks.concat([rank]) }))
                  setField('newRank', '')
                }
                return h('div', { className: 'nml-outline-item', style: { marginTop: '8px' } },
                  h('h4', { className: 'nml-item-title', style: { marginBottom: '4px' } }, '调整角色地位顺序'),
                  h('p', { className: 'nml-hint' }, '这里的顺序就是角色列表的排序。正在被角色使用的地位不能改名或删除，请先把这些角色改到其他地位。'),
                  ranks.map((rank, index) => {
                    const count = usedRanks[rank] || 0
                    return h('div', { key: 'rank-row:' + index, className: 'nml-rank-row' },
                      h('span', { className: 'nml-rank-order' }, String(index + 1)),
                      h('input', {
                        className: 'nml-input',
                        type: 'text',
                        value: rank,
                        maxLength: 20,
                        disabled: busy || count > 0,
                        'aria-label': `第 ${index + 1} 个角色地位`,
                        onChange: event => setEditor(previous => ({ ...previous, ranks: ranks.map((item, i) => i === index ? event.target.value : item) })),
                      }),
                      count > 0 ? h('span', { className: 'nml-badge' }, `使用中 ×${count}`) : null,
                      h('div', { className: 'nml-rank-actions' },
                        h('button', { type: 'button', className: 'nml-icon-btn', disabled: busy || index === 0, title: '上移', 'aria-label': '上移', onClick: () => moveRank(index, -1) }, '↑'),
                        h('button', { type: 'button', className: 'nml-icon-btn', disabled: busy || index === ranks.length - 1, title: '下移', 'aria-label': '下移', onClick: () => moveRank(index, 1) }, '↓'),
                        h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || count > 0, title: count > 0 ? '仍有角色使用，不能删除' : '删除', onClick: () => setEditor(previous => ({ ...previous, ranks: ranks.filter((item, i) => i !== index) })) }, '删除')
                      )
                    )
                  }),
                  h('div', { className: 'nml-world-add' },
                    h('input', { className: 'nml-input', type: 'text', value: form.newRank || '', maxLength: 20, placeholder: '新增角色地位，如 男配 / 特别出演', onChange: event => setField('newRank', event.target.value) }),
                    h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || !String(form.newRank || '').trim(), onClick: addRank }, '添加地位')
                  ),
                  h('div', { className: 'nml-card-actions' },
                    h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => {
                      const cleaned = ranks.map(rank => String(rank || '').trim()).filter(Boolean)
                      if (cleaned.length === 0) { setError('至少保留一个角色地位。'); return }
                      const result = await mutate('projectUpdate', { patch: { characterRanks: cleaned } }, '角色地位顺序已保存')
                      if (result) setEditor({})
                    } }, '保存地位顺序'),
                    h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭')
                  )
                )
              }
              const renderCharacterEditor = () => {
                const fields = editor.fields || {}
                const setCharField = (key, value) => setEditor(previous => ({ ...previous, fields: { ...(previous.fields || {}), [key]: value } }))
                const rankOptions = [['', '未定级'], ...projectRanks.map(rank => [rank, rank])]
                const currentRank = String(fields.roleRank || '').trim()
                if (currentRank !== '' && !projectRanks.includes(currentRank)) rankOptions.push([currentRank, currentRank + '（不在当前地位表）'])
                const renderField = (key, label) => {
                  const value = fields[key] || ''
                  if (key === 'gender' || key === 'species' || key === 'pronoun') {
                    return h(Fragment, { key }, field(label, h('input', {
                      className: 'nml-input',
                      type: 'text',
                      value,
                      maxLength: 80,
                      list: 'nml-char-' + key + '-options',
                      placeholder: key === 'gender' ? '可留空，如：男 / 女 / 无' : (key === 'species' ? '可留空，如：人类 / 妖 / AI' : '可留空，如：她 / 他 / TA'),
                      onChange: event => setCharField(key, event.target.value),
                    })))
                  }
                  if (key === 'faction' || key === 'aliases' || key === 'age') {
                    return h(Fragment, { key }, field(label, h('input', { className: 'nml-input', type: 'text', value, maxLength: 200, onChange: event => setCharField(key, event.target.value) })))
                  }
                  return h(Fragment, { key }, field(label, textArea(value, next => setCharField(key, next), key === 'appearance' || key === 'speechHabits' || key === 'neverDoes' || key === 'identity' ? 2 : 3)))
                }
                return h('div', { className: 'nml-outline-item', style: { marginTop: '8px' } },
                  h('h4', { className: 'nml-item-title', style: { marginBottom: '8px' } }, editor.id ? `编辑角色：${editor.name || ''}` : '新建角色'),
                  h('div', { className: 'nml-form-grid' },
                    field('姓名', textInput(editor.name, value => setEditor(previous => ({ ...previous, name: value })))),
                    field('角色地位', select(fields.roleRank || '', value => setCharField('roleRank', value), rankOptions))
                  ),
                  h('p', { className: 'nml-hint' }, '只把生物或智慧体建为角色卡；普通物品、道具、地点、组织不建角色卡，请记到世界观的条目或记忆的物品台账里。'),
                  STUDIO_CHAR_GROUPS.map(group => group.collapsible
                    ? h('details', { key: group.label, className: 'nml-more', style: { marginTop: '8px' } },
                        h('summary', null, group.label),
                        h('div', { className: 'nml-more-body', style: { gridTemplateColumns: '1fr' } },
                          group.fields.map(([key, label]) => renderField(key, label))
                        )
                      )
                    : h(Fragment, { key: group.label },
                        h('h5', { className: 'nml-form-section-title' }, group.label),
                        group.fields.map(([key, label]) => renderField(key, label))
                      )),
                  ['gender', 'species', 'pronoun'].map(key => h('datalist', { id: 'nml-char-' + key + '-options', key }, (CHAR_FIELD_SUGGESTIONS[key] || []).map(value => h('option', { key: value, value })))),
                  h('p', { className: 'nml-hint' }, '强制保留：语言习惯、绝不会做的事。当前状态与详细状态账本以 04_state/characters_state.md 为权威，可在「记忆与伏笔」更新。'),
                  h('div', { className: 'nml-card-actions' },
                    h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !editor.name || !String(editor.name).trim(), onClick: async () => { const res = await mutate('characterSave', { character: { id: editor.id || undefined, name: editor.name, fields: editor.fields || {} } }, '角色档案已保存'); if (res && res.character) setEditor(previous => ({ ...previous, id: res.character.id, name: res.character.name, fields: res.character.fields || {} })) } }, '保存角色档案'),
                    h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭编辑')
                  )
                )
              }
              return h(Fragment, null,
                h('div', { className: 'nml-page-head' },
                  h('div', null,
                    h('h3', { className: 'nml-page-title' }, '角色'),
                    h('span', { className: 'nml-page-desc' }, characters.length > 0 ? `共 ${characters.length} 个角色` : '还没有角色卡')
                  ),
                  h('div', { className: 'nml-tools-row' },
                    h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'ranks', ranks: projectRanks.slice() }) }, '调整地位顺序'),
                    h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: () => setEditor({ kind: 'character', id: '', name: '', fields: {} }) }, '新建角色')
                  )
                ),
                h('p', { className: 'nml-hint' }, '角色只包括生物或智慧体；普通物品、道具、地点、组织不建角色卡。性别、年龄、身份常驻显示；种族/物种、阵营/所属、代词/称呼填了才显示，日常文可以完全不填。'),
                h(RelationshipGraphPanel, { projectId, callChecked, setError, setNotice }),
                editor.kind === 'ranks' ? renderRankEditor() : null,
                editor.kind === 'character' && !editor.id ? renderCharacterEditor() : null,
                characters.length === 0
                  ? h('p', { className: 'nml-hint' }, '还没有角色卡。点击“新建角色”开始；大模型只能提议，正式档案由你保存。')
                  : h('div', { className: 'nml-character-list' }, sortedCharacters.map(character => {
                      const fields = character.fields || {}
                      const rank = String(fields.roleRank || '').trim()
                      const metaLine = [['性别', fields.gender], ['种族', fields.species], ['年龄', fields.age]]
                        .filter(([, value]) => value !== undefined && String(value).trim() !== '')
                        .map(([label, value]) => `${label}：${String(value).trim()}`).join(' · ')
                      const identityLine = String(fields.identity || '').trim() !== '' ? `身份：${String(fields.identity).trim()}` : ''
                      const extraLine = [['阵营', fields.faction], ['别名', fields.aliases], ['首次登场', fields.firstAppearance]]
                        .filter(([, value]) => value !== undefined && String(value).trim() !== '')
                        .map(([label, value]) => `${label}：${String(value).trim()}`).join(' · ')
                      const info = [metaLine, identityLine, extraLine].filter(line => line !== '')
                      const editingThis = editor.kind === 'character' && editor.id === character.id
                      return h('article', { key: character.id, className: 'nml-character-card' },
                        h('div', { className: 'nml-character-head' },
                          h('div', { className: 'nml-character-name-line' },
                            h('strong', { className: 'nml-item-title' }, character.name),
                            h('span', { className: 'nml-badge nml-rank-badge', 'data-tier': rankTier(rank) }, rank || '未定级')
                          ),
                          h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor(editingThis ? {} : { kind: 'character', id: character.id, name: character.name, fields: { ...fields } }) }, editingThis ? '收起编辑' : '编辑')
                        ),
                        editingThis
                          ? renderCharacterEditor()
                          : info.length > 0
                            ? h('div', { className: 'nml-character-info' }, info.map(line => h('div', { key: line, className: 'nml-character-line', title: line }, line)))
                            : h('p', { className: 'nml-hint', style: { marginTop: '4px' } }, '基本信息未填写')
                      )
                    }))
              )
            }
            const renderWorld = () => {
              const sections = (data.world && data.world.sections) || []
              const suggestions = ['地理与地点', '历史背景', '社会制度', '势力与组织', '力量体系', '经济体系', '特殊能力', '重要物品', '术语表']
              const isCore = section => section.title === '硬性规则' || section.locked === true
              const coreSections = sections.filter(isCore)
              const optionalFilled = sections.filter(section => !isCore(section) && String(form['world:' + section.title] !== undefined ? form['world:' + section.title] : (section.content || '')).trim() !== '')
              const valueOf = section => form['world:' + section.title] !== undefined ? form['world:' + section.title] : (section.content || '')
              const saveSection = async (title, content, locked, savedContent) => {
                if (locked && content !== (savedContent || '') && !window.confirm(`“${title}”是核心设定，确认要修改吗？`)) return false
                const result = await mutate('worldSectionSave', { section: { title, content, locked: locked === true, confirmLocked: true } }, `已保存：${title}`)
                return Boolean(result)
              }
              const toggleLock = (title, content, locked) => {
                if (locked && !window.confirm(`确认解除“${title}”的核心设定锁定吗？`)) return
                mutate('worldSectionSave', { section: { title, content, locked: !locked, confirmLocked: true } }, locked ? '已解除锁定' : '已标记为核心设定（受保护）')
              }
              const renderWorldSectionBody = section => {
                const current = valueOf(section)
                const locked = section.locked === true
                return h('div', { className: 'nml-world-item-body' },
                  textArea(current, value => setField('world:' + section.title, value), section.title === '硬性规则' ? 4 : 2, 50000),
                  h('div', { className: 'nml-card-actions' },
                    h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => saveSection(section.title, current, locked, section.content) }, '保存条目'),
                    h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => toggleLock(section.title, current, locked) }, locked ? '解除锁定' : '标记为核心设定')
                  )
                )
              }
              const openWorldEditor = title => {
                const value = String(title || '').trim()
                if (value === '') return
                const existing = sections.find(section => section.title === value)
                setEditor({ kind: 'world', title: value, content: existing ? (existing.content || '') : '', locked: existing ? existing.locked === true : false })
                setField('newWorldTitle', '')
              }
              const renderOptional = section => {
                const current = valueOf(section)
                const preview = String(current || '').replace(/\s+/g, ' ').trim()
                return h('details', { key: 'world-opt:' + section.title, className: 'nml-world-item' },
                  h('summary', null,
                    h('strong', { className: 'nml-item-title' }, section.title),
                    section.locked === true ? h('span', { className: 'nml-badge' }, '🔒 核心设定（受保护）') : null,
                    h('span', { className: 'nml-world-preview' }, preview),
                    h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
                  ),
                  renderWorldSectionBody(section)
                )
              }
              return h(Fragment, null,
                h('div', { className: 'nml-page-head' },
                  h('div', null,
                    h('h3', { className: 'nml-page-title' }, '世界观'),
                    h('span', { className: 'nml-page-desc' }, `已启用 ${coreSections.length + optionalFilled.length} 项设定`)
                  )
                ),
                h('p', { className: 'nml-hint' }, '世界观以 01_world.md 存储。硬性规则始终显示并受保护；空的可选设定不占页面，需要时在下方添加。所有变更都有事务日志和备份。'),
                coreSections.map(section => h('details', { key: 'world-core:' + section.title, className: 'nml-world-item', open: true },
                  h('summary', null,
                    h('strong', { className: 'nml-item-title' }, section.title),
                    h('span', { className: 'nml-badge' }, '🔒 核心设定（受保护）'),
                    h('span', { className: 'nml-collapse-meta' }, '始终启用'),
                    h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
                  ),
                  renderWorldSectionBody(section)
                )),
                optionalFilled.length > 0
                  ? h('div', { className: 'nml-section-head' }, h('h3', { className: 'nml-section-title' }, '扩展设定'))
                  : null,
                optionalFilled.map(renderOptional),
                editor.kind === 'world'
                  ? h('div', { className: 'nml-outline-item', style: { marginTop: '8px' } },
                      h('h4', { className: 'nml-item-title', style: { marginBottom: '8px' } }, `添加设定：${editor.title}`),
                      textArea(editor.content || '', value => setEditor(previous => ({ ...previous, content: value })), 3, 50000),
                      h('div', { className: 'nml-card-actions' },
                        h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => {
                          const title = String(editor.title || '').trim()
                          if (title === '') return
                          const target = sections.find(section => section.title === title)
                          if (await saveSection(title, editor.content || '', target ? target.locked === true : false, target ? target.content : '')) setEditor({})
                        } }, '保存条目'),
                        h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭')
                      )
                    )
                  : null,
                h('div', { className: 'nml-world-add' },
                  h('input', {
                    className: 'nml-input',
                    type: 'text',
                    value: form.newWorldTitle || '',
                    placeholder: '添加设定：如 社会制度、力量体系、势力与组织',
                    maxLength: 120,
                    list: 'nml-world-suggestions',
                    onChange: event => setField('newWorldTitle', event.target.value),
                  }),
                  h('datalist', { id: 'nml-world-suggestions' }, suggestions.map(title => h('option', { key: title, value: title }))),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !String(form.newWorldTitle || '').trim(), onClick: () => openWorldEditor(form.newWorldTitle) }, '添加设定')
                )
              )
            }
            const renderOutline = () => {
              const volumes = outline.volumes || []
              const chapters = outline.chapters || []
              const bookSections = (outline.book && outline.book.sections) || []
              const queryText = outlineQuery.trim().toLowerCase()
              const matchesQuery = chapter => queryText === '' || [chapter.id, chapter.title, chapter.volume].join(' ').toLowerCase().includes(queryText)
              const shownChapters = chapters.filter(matchesQuery)
              const lastChapter = chapters[chapters.length - 1]
              const openVolumeId = lastChapter && lastChapter.volume ? lastChapter.volume : (volumes[0]?.id || '')
              const volumeGroups = volumes.map(volume => ({ volume, chapters: shownChapters.filter(chapter => chapter.volume === volume.id) }))
              const unassigned = shownChapters.filter(chapter => !chapter.volume || !volumes.some(volume => volume.id === chapter.volume))
              if (unassigned.length > 0) volumeGroups.push({ volume: null, chapters: unassigned })
              const hasBookDirty = bookSections.some(section => {
                const saved = section.content || ''
                const current = form['book:' + section.title] !== undefined ? form['book:' + section.title] : saved
                return current !== saved
              })
              const saveBook = () => {
                const sections = {}
                for (const section of bookSections) sections[section.title] = form['book:' + section.title] !== undefined ? form['book:' + section.title] : section.content
                mutate('outlineBookSave', { sections }, '全书大纲已保存')
              }
              const renderVolumeEditor = () => editor.kind === 'volume' ? h('div', { className: 'nml-outline-item', style: { marginTop: '8px' } },
                h('h4', { className: 'nml-item-title', style: { marginBottom: '8px' } }, editor.id ? `编辑卷纲：${editor.id}` : '新建卷'),
                field('卷标题', textInput(editor.title, value => setEditor(previous => ({ ...previous, title: value })))),
                h('div', { className: 'nml-form-grid' },
                  field('起始章（数字）', textInput(String(editor.start_chapter || ''), value => setEditor(previous => ({ ...previous, start_chapter: Number(value) || 0 })))),
                  field('结束章（数字）', textInput(String(editor.end_chapter || ''), value => setEditor(previous => ({ ...previous, end_chapter: Number(value) || 0 }))))
                ),
                [['goal', '本卷目标'], ['conflictEscalation', '阻力升级'], ['turningPoints', '关键转折'], ['volumeEnd', '卷末钩子']].map(([key, label]) => h(Fragment, { key }, field(label, textArea(editor[key] || '', value => setEditor(previous => ({ ...previous, [key]: value })), 2)))),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !editor.title, onClick: async () => { const res = await mutate('volumeSave', { volume: { id: editor.id || undefined, title: editor.title, start_chapter: editor.start_chapter, end_chapter: editor.end_chapter, goal: editor.goal, conflictEscalation: editor.conflictEscalation, turningPoints: editor.turningPoints, volumeEnd: editor.volumeEnd } }, '卷纲已保存'); if (res && res.volume) setEditor({ kind: 'volume', ...res.volume }) } }, '保存卷纲'),
                  h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭')
                )
              ) : null
              const renderChapterEditor = () => editor.kind === 'chapter' ? h('div', { className: 'nml-outline-item', style: { marginTop: '8px' } },
                h('h4', { className: 'nml-item-title', style: { marginBottom: '8px' } }, editor.id ? `编辑章纲：${editor.id}` : '新建章节'),
                field('章节标题（不含“第N章”）', textInput(editor.title, value => setEditor(previous => ({ ...previous, title: value })))),
                h('div', { className: 'nml-form-grid' },
                  field('所属卷', select(editor.volume || '', value => setEditor(previous => ({ ...previous, volume: value })), volumeOptions)),
                  field('计划字数', textInput(String(editor.planned_words ?? ''), value => setEditor(previous => ({ ...previous, planned_words: Number(value) || 0 }))))
                ),
                STUDIO_CHAPTER_FIELDS.map(([key, label]) => h(Fragment, { key }, field(label, textArea(editor[key] || '', value => setEditor(previous => ({ ...previous, [key]: value })), key === 'goal' || key === 'pov' ? 2 : 3)))),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !String(editor.title || '').trim(), onClick: async () => { const payload = { chapter: { id: editor.id || undefined, title: editor.title, volume: editor.volume, planned_words: editor.planned_words } }; for (const [key] of STUDIO_CHAPTER_FIELDS) payload.chapter[key] = editor[key] || ''; const res = await mutate('chapterPlanSave', payload, '章纲已保存'); if (res && res.chapter) setEditor(previous => ({ ...previous, ...res.chapter, kind: 'chapter' })) } }, '保存章纲'),
                  h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭')
                )
              ) : null
              const renderChapterRow = chapter => {
                const index = chapters.findIndex(item => item.id === chapter.id)
                return h(Fragment, { key: chapter.id },
                  h('div', { className: 'nml-chapter-row' },
                    h('div', { className: 'nml-chapter-head' },
                      h('strong', { className: 'nml-item-title', style: { flex: '1 1 100%' } }, `${chapter.id} ${chapter.title}`),
                      h('span', { className: 'nml-badge' }, chapter.status),
                      chapter.current_version ? h('span', { className: 'nml-badge' }, chapter.current_version) : null,
                      chapter.acceptance_mode === 'author-override' ? h('span', { className: 'nml-badge', title: `特批原因：${chapter.acceptance_reason || ''}` }, `特批验收（${chapter.acceptance_reason || '已记录原因'}）`) : null
                    ),
                    h('span', { className: 'nml-item-meta' }, `计划 ${chapter.planned_words || 0} 字 · 实际 ${chapter.actual_words || 0} 字`),
                    h('div', { className: 'nml-card-actions' },
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'chapter', ...(chapter.plan || {}), id: chapter.id, volume: chapter.plan?.volume || chapter.volume || '', planned_words: chapter.plan?.planned_words || 0 }) }, '编辑章纲'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => { setTab('drafts'); loadDraft(chapter.id) } }, '正文/版本'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || index <= 0, onClick: () => { const ids = chapters.map(item => item.id); const next = ids.slice(); next[index - 1] = ids[index]; next[index] = ids[index - 1]; mutate('chaptersReorder', { ids: next }, '章节顺序已调整') } }, '上移'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || index === chapters.length - 1, onClick: () => { const ids = chapters.map(item => item.id); const next = ids.slice(); next[index + 1] = ids[index]; next[index] = ids[index + 1]; mutate('chaptersReorder', { ids: next }, '章节顺序已调整') } }, '下移')
                    )
                  ),
                  editor.kind === 'chapter' && editor.id === chapter.id ? renderChapterEditor() : null
                )
              }
              return h(Fragment, null,
                h('div', { className: 'nml-page-head' },
                  h('div', null,
                    h('h3', { className: 'nml-page-title' }, '大纲'),
                    h('span', { className: 'nml-page-desc' }, `${volumes.length} 卷 · ${chapters.length} 章`)
                  )
                ),
                h('details', { className: 'nml-collapse' },
                  h('summary', { className: 'nml-collapse-summary' },
                    h('span', { className: 'nml-collapse-title' }, '全书大纲'),
                    h('span', { className: 'nml-collapse-meta' }, `${bookSections.length} 节 · ${hasBookDirty ? '有未保存修改' : '已保存'}`),
                    h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
                  ),
                  h('div', { className: 'nml-collapse-body' },
                    bookSections.map(section => h('div', { key: 'book:' + section.title },
                      field(section.title, textArea(form['book:' + section.title] !== undefined ? form['book:' + section.title] : section.content, value => setField('book:' + section.title, value), 3, 50000))
                    )),
                    h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: saveBook }, '保存全书大纲'))
                  )
                ),
                h('div', { className: 'nml-section-head' },
                  h('h3', { className: 'nml-section-title' }, '分卷大纲'),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'volume', id: '', title: '', start_chapter: 0, end_chapter: 0, goal: '', conflictEscalation: '', turningPoints: '', volumeEnd: '' }) }, '新建卷')
                ),
                volumes.length === 0 && editor.kind !== 'volume' ? h('p', { className: 'nml-hint' }, '还没有卷纲。点击“新建卷”开始。') : null,
                volumes.map(volume => h('div', { key: volume.id, className: 'nml-outline-item' },
                  h('div', { className: 'nml-outline-row' },
                    h('div', { style: { minWidth: 0 } },
                      h('h4', { className: 'nml-item-title' }, `${volume.id} ${volume.title}`),
                      h('p', { className: 'nml-item-meta' }, `${volume.start_chapter ? '第 ' + volume.start_chapter + ' 章' : '起始章未填'} – ${volume.end_chapter ? '第 ' + volume.end_chapter + ' 章' : '结束章未填'} · 本卷 ${chapters.filter(chapter => chapter.volume === volume.id).length} 章`)
                    ),
                    h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'volume', ...volume }) }, '编辑卷纲')
                  ),
                  volume.goal ? h('p', { className: 'nml-outline-goal', title: volume.goal }, volume.goal) : null
                )),
                renderVolumeEditor(),
                h('div', { className: 'nml-section-head' },
                  h('h3', { className: 'nml-section-title' }, `章纲与章节（${chapters.length} 章）`),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'chapter', id: '', title: '', volume: openVolumeId || (volumes[0]?.id || ''), planned_words: 2500, goal: '', pov: '', conflict: '', plot: '', emotionalBeat: '', hook: '', foreshadowing: '', informationReveal: '', relationshipChange: '', relatedCards: '' }) }, '新建章节')
                ),
                h(OutlineBatchPanel, { projectId, callChecked, setError, setNotice, onApplied: () => loadAll(projectId) }),
                h(VolumePlanPanel, { projectId, volumes, chapters, callChecked, setError, setNotice, onApplied: () => loadAll(projectId) }),
                h('div', { className: 'nml-outline-search' },
                  h('input', { className: 'nml-input', type: 'search', value: outlineQuery, placeholder: '查找章节（章号或标题）', 'aria-label': '查找章节', onChange: event => setOutlineQuery(event.target.value) }),
                  queryText !== '' ? h('span', { className: 'nml-hint' }, `找到 ${shownChapters.length} 章`) : null
                ),
                editor.kind === 'chapter' && !editor.id ? renderChapterEditor() : null,
                volumeGroups.length === 0 ? h('p', { className: 'nml-hint' }, queryText !== '' ? '没有匹配的章节。' : '还没有章纲。点击“新建章节”开始。') : null,
                volumeGroups.map(group => {
                  const volume = group.volume
                  if (queryText !== '' && group.chapters.length === 0) return null
                  const groupOpen = queryText !== '' ? group.chapters.length > 0 : Boolean(volume && volume.id === openVolumeId)
                  const title = volume ? `${volume.id} ${volume.title}` : '未分卷'
                  const range = volume ? `${volume.start_chapter || '—'}–${volume.end_chapter || '—'} 章` : ''
                  return h('details', { key: 'volume-group:' + (volume ? volume.id : '__unassigned'), className: 'nml-volume-group', open: groupOpen ? true : undefined },
                    h('summary', null,
                      h('span', { className: 'nml-item-title', style: { flex: '1 1 auto', minWidth: 0 } }, title),
                      h('span', { className: 'nml-collapse-meta' }, `${group.chapters.length} 章${range ? ' · ' + range : ''}`),
                      h('span', { className: 'nml-collapse-arrow', 'aria-hidden': true }, '▾')
                    ),
                    h('div', { className: 'nml-volume-group-body' },
                      group.chapters.length === 0
                        ? h('p', { className: 'nml-hint' }, '本卷还没有章纲。')
                        : group.chapters.map(renderChapterRow)
                    )
                  )
                })
              )
            }
            const renderDrafts = () => h(Fragment, null,
              h('div', { className: 'nml-tools-row' }, (outline.chapters || []).map(chapter => h('button', { key: 'draft-' + chapter.id, type: 'button', className: 'nml-btn nml-btn-small' + (editor.chapter === chapter.id ? ' nml-btn-primary' : ''), disabled: busy, onClick: () => loadDraft(chapter.id) }, `${chapter.id} ${chapter.title}`))),
              editor.kind === 'draft' ? h('div', null,
                h('div', { className: 'nml-tools-row' },
                  h('span', { className: 'nml-hint' }, editor.loadedVersion ? `正在查看 ${editor.loadedVersion} · ${editor.words} 字` : '还没有草稿，第一次保存会创建 v1'),
                  (editor.versions || []).length > 0 ? select(editor.loadedVersion || '', value => loadDraft(editor.chapter, value), editor.versions.map(version => [version, version])) : null,
                  (editor.versions || []).length > 0 ? select(editor.compare || '', value => setEditor(previous => ({ ...previous, compare: value })), [['', '选择对比版本…'], ...editor.versions.filter(version => version !== editor.loadedVersion).map(version => [version, version])]) : null,
                  editor.compare ? h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: async () => { try { const result = await callChecked('draftDiff', { projectId, chapter: editor.chapter, a: editor.compare, b: editor.loadedVersion }); setEditor(previous => ({ ...previous, diff: result })) } catch (err) { setError(errorText(err, '')) } } }, '比较') : null
                ),
                textArea(editor.content || '', value => setEditor(previous => ({ ...previous, content: value })), 16, 4000000),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !String(editor.content || '').trim(), onClick: async () => { const res = await mutate('draftSave', { chapter: editor.chapter, content: editor.content }, '已保存为新版本（旧版本保持不变）'); if (res) { try { const value = await callChecked('draftGet', { projectId, chapter: editor.chapter, version: res.version }); setEditor(previous => ({ ...previous, loadedVersion: value.version, version: value.version, versions: value.versions || [], words: value.words || 0, content: value.content, diff: null })) } catch {} } } }, '保存为新版本'),
                  h('button', { type: 'button', className: 'nml-btn', disabled: busy || !editor.loadedVersion || editor.loadedVersion === (editor.versions || []).slice(-1)[0], onClick: () => { if (!window.confirm(`把 ${editor.loadedVersion} 的内容恢复为一个新版本吗？不会删除任何已有版本。`)) return; mutate('draftRollback', { chapter: editor.chapter, version: editor.loadedVersion }, '已恢复为新版本，状态设为修改中').then(res => { if (res) loadDraft(editor.chapter) }) } }, '回滚为新版本'),
                  h('button', { type: 'button', className: 'nml-btn', disabled: busy || !editor.loadedVersion, onClick: async () => { const next = window.prompt('要设置的章节状态：待规划 / 待写作 / 草稿 / 待审稿 / 修改中（定稿请用右侧按钮）', '待审稿'); if (!next) return; mutate('chapterStatus', { id: editor.chapter, status: next }, `章节状态已设为：${next}`) } }, '设置状态'),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-danger', disabled: busy || !editor.loadedVersion, title: '手动定稿不经过工作台的本地确定性硬检，属于作者特批跳过；必须填写特批原因', onClick: async () => { const reason = window.prompt('警告：手动定稿不经过创作工作台的本地确定性硬检，属于作者主动特批跳过。正常流程请到「作品创作 → 创作工作台」读稿后由作者验收。\n\n如仍要特批定稿，请填写特批原因（至少 2 个字符，将记录到运行/章节验收台账）：', ''); if (reason === null) return; if (reason.trim().length < 2) { setError('作者特批跳过本地硬检必须填写特批原因（至少 2 个字符），未提交定稿。'); return } if (!window.confirm(`确认特批定稿 ${editor.chapter} ${editor.loadedVersion}？将跳过工作台的本地确定性硬检，并把原因“${reason.trim()}”记入章节验收台账。`)) return; const res = await mutate('chapterFinalize', { chapter: editor.chapter, version: editor.loadedVersion, confirmed: true, skipGate: true, skipReason: reason.trim() }, '正文已由作者特批定稿（已记录特批原因；尚未经过工作台本地硬检）'); if (res) setNotice('已特批定稿并记录特批原因。可在「记忆与伏笔」查看候选或填写正式摘要。') } }, '特批定稿（需填原因）')
                ),
                editor.diff ? h('div', { className: 'nml-notice' },
                  h('strong', null, `差异：${editor.diff.a} → ${editor.diff.b}（+${editor.diff.added} 行 / -${editor.diff.removed} 行）`),
                  h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px' } }, editor.diff.changes.map((item, index) => h('div', { key: 'diff-' + index, style: { color: item.type === 'add' ? 'var(--dsw-alias-state-success-primary)' : (item.type === 'remove' ? 'var(--dsw-alias-state-error-primary)' : 'inherit') } }, (item.type === 'add' ? '+ ' : item.type === 'remove' ? '- ' : '  ') + item.text)))
                ) : null
              ) : h('p', { className: 'nml-hint' }, '选择上方章节查看/写正文。每次保存都生成新的不可变版本 vN.md；回滚也只是追加新版本。定稿需要你明确确认。')
            )
            const renderMemory = () => h(Fragment, null,
              (memory.foreshadowingWarnings || []).length > 0 ? h('div', { className: 'nml-notice', role: 'alert' }, h('strong', null, '伏笔提醒：'), memory.foreshadowingWarnings.map(warning => h('div', { key: warning.code + warning.id + warning.message }, '• ' + warning.message))) : null,
              (memory.pendingProposals || []).length > 0 ? h('div', null,
                h('h3', { className: 'nml-section-title' }, `候选记忆（${memory.pendingProposals.length} 份，未写入正式数据）`),
                h('p', { className: 'nml-hint' }, '章节验收后，工作台已用当前会话模型基于最终正文自动生成候选。候选只是建议：请先展开审阅，只有点击“确认应用到正式记忆”并确认后，才会一次性更新正式摘要、角色状态与历史、时间线、伏笔和物品台账。'),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary nml-btn-small', disabled: busy, onClick: async () => {
                    const pending = memory.pendingProposals || []
                    if (pending.length === 0) return
                    if (!window.confirm(`确认一次采用全部 ${pending.length} 份候选记忆吗？\n\n将依次更新正式摘要、角色状态与历史、时间线、伏笔和物品；每份仍会校验候选依据与本章当前验收版本一致。故事内核、世界观硬性规则、角色卡与章纲不会被改动。`)) return
                    setBusy(true); setError(''); setNotice('')
                    try {
                      let applied = 0
                      const failed = []
                      for (const proposal of pending) {
                        try {
                          const result = await callChecked('memoryProposalApply', { proposalId: proposal.id, confirmed: true })
                          if (result) applied += 1
                        } catch (err) { failed.push(`${proposal.chapter}: ${errorText(err, '')}`) }
                      }
                      const value = await callChecked('memoryGet', { projectId })
                      setData(previous => ({ ...previous, memory: value }))
                      setNotice(`已采用 ${applied} 份候选记忆${failed.length ? `；${failed.length} 份未采用：${failed.join('；')}` : ''}。故事内核、世界观、角色卡与章纲未变。`)
                    } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
                  } }, `批量采用全部候选（${(memory.pendingProposals || []).length} 份）`)
                ),
                memory.pendingProposals.map(proposal => {
                  const p = proposal.payload || {}
                  const counts = [`事件 ${(p.events || []).length}`, `角色状态 ${(p.characterStates || []).length}`, `时间线 ${(p.timeline || []).length}`, `伏笔 ${(p.foreshadowing || []).length}`, `物品 ${(p.items || []).length}`].join(' · ')
                  return h('div', { key: proposal.id, className: 'nml-source-item' },
                    h('strong', null, `${proposal.chapter} · 候选 ${proposal.id}`),
                    h('span', { className: 'nml-source-meta' }, `来源：${proposal.createdBy === 'workbench' ? '验收后自动生成' : (proposal.createdBy || 'AI 候选')} · 依据版本：${proposal.sourceVersion || '未记录（旧候选）'}${proposal.model?.model ? ' · 模型：' + proposal.model.model : ''}`),
                    h('span', { className: 'nml-source-meta' }, `摘要：${p.summary || '（无）'}`),
                    h('span', { className: 'nml-source-meta' }, `增量：${counts} · 正式账本尚未改变`),
                    (proposal.warnings || []).length > 0 ? h('div', { className: 'nml-notice', role: 'alert' }, h('strong', null, '整理提醒：'), (proposal.warnings || []).map((warning, index) => h('div', { key: 'mem-warn-' + index }, '• ' + warning))) : null,
                    h('details', null,
                      h('summary', null, '查看完整候选内容（应用前请审阅）'),
                      h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px', maxHeight: '320px', overflow: 'auto', border: '1px solid var(--nml-border)', borderRadius: '8px', padding: '8px' } }, JSON.stringify(p, null, 2))
                    ),
                    h('div', { className: 'nml-card-actions' },
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: busy, onClick: async () => { if (!window.confirm(`确认将这份候选记忆（依据 ${proposal.sourceVersion || '当前定稿'}）应用到正式账本吗？将更新章节摘要、角色状态与历史、时间线、伏笔和物品，且仅当本章当前验收版本与候选依据一致。`)) return; const result = await mutate('memoryProposalApply', { proposalId: proposal.id, confirmed: true }, ''); if (result) { const c = result.counts || {}; setNotice(`候选记忆已应用：摘要 ${c.summary || 0}、角色状态 ${c.characterStates || 0}、时间线 ${c.timeline || 0}、伏笔 ${c.foreshadowing || 0}、物品 ${c.items || 0}。正式状态账本已更新。`) } } }, '确认应用到正式记忆'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => mutate('memoryProposalReject', { proposalId: proposal.id }, '已驳回候选记忆；正式账本未改变') }, '驳回（不写入）')
                    )
                  )
                })
              ) : null,
              h('h3', { className: 'nml-section-title' }, '长期摘要（06 之后的正式记忆以 MD/CSV 保存）'),
              h('div', { className: 'nml-form-grid' },
                field('摘要范围', select(form.summaryScope || 'book', value => { setField('summaryScope', value); if (value === 'volume') setField('summaryText', (memory.volumeSummaries || []).find(row => row.volume === (form.summaryVolume || ''))?.summary || ''); if (value === 'chapter') setField('summaryText', (memory.chapterSummaries || []).find(row => row.chapter === (form.summaryChapter || ''))?.summary || '') }, [['book', '全书摘要（book_summary.md）'], ['volume', '分卷摘要（volume_summaries.csv）'], ['chapter', '单章摘要（仅已定稿）']])),
                (form.summaryScope || 'book') === 'volume' ? field('卷', select(form.summaryVolume || '', value => setField('summaryVolume', value), volumeOptions.filter(option => option[0] !== ''))) : null,
                (form.summaryScope || 'book') === 'chapter' ? field('章节', select(form.summaryChapter || '', value => setField('summaryChapter', value), chapterOptions.filter(option => option[0] !== ''))) : null
              ),
              field('摘要', textArea(form.summaryText || '', value => setField('summaryText', value), 4)),
              (form.summaryScope || 'book') === 'chapter' ? h(Fragment, null,
                field('本章角色', textArea(form.summaryCharacters || '', value => setField('summaryCharacters', value), 2)),
                field('主要事件（分号或换行）', textArea(form.summaryEvents || '', value => setField('summaryEvents', value), 2)),
                field('未解决冲突（分号或换行）', textArea(form.summaryConflicts || '', value => setField('summaryConflicts', value), 2))
              ) : null,
              h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: () => { const scope = form.summaryScope || 'book'; const payload = { scope, summary: form.summaryText || '' }; if (scope === 'volume') payload.volume = form.summaryVolume || ''; if (scope === 'chapter') { payload.chapter = form.summaryChapter || ''; payload.characters = form.summaryCharacters || ''; payload.events = (form.summaryEvents || '').split(/[；;\n]+/).filter(Boolean); payload.openConflicts = (form.summaryConflicts || '').split(/[；;\n]+/).filter(Boolean) } mutate('memorySummarySave', payload, '摘要已写入正式记忆') } }, '保存正式摘要')),
              h('h3', { className: 'nml-section-title' }, '角色状态账本（04_state/characters_state.md + 历史 CSV）'),
              h('div', { className: 'nml-form-grid' },
                field('角色', select(form.stateCharacter || '', value => setField('stateCharacter', value), (data.characters || []).map(character => [character.id, character.name]))),
                field('章节', select(form.stateChapter || '', value => setField('stateChapter', value), chapterOptions))
              ),
              field('位置', textInput(form.stateLocation || '', value => setField('stateLocation', value))),
              h('div', { className: 'nml-form-grid' },
                field('状态 / 伤势', textInput(form.stateCondition || '', value => setField('stateCondition', value))),
                field('持有物', textInput(form.statePossessions || '', value => setField('statePossessions', value)))
              ),
              field('已知信息', textArea(form.stateKnown || '', value => setField('stateKnown', value), 2)),
              field('未知信息', textArea(form.stateUnknown || '', value => setField('stateUnknown', value), 2)),
              field('角色关系', textArea(form.stateRelationships || '', value => setField('stateRelationships', value), 2)),
              field('更新原因', textInput(form.stateReason || '', value => setField('stateReason', value))),
              h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !form.stateCharacter, onClick: () => mutate('characterStateSave', { state: { character: form.stateCharacter, chapter: form.stateChapter || '', location: form.stateLocation || '', condition: form.stateCondition || '', known: form.stateKnown || '', unknown: form.stateUnknown || '', relationships: form.stateRelationships || '', possessions: form.statePossessions || '', reason: form.stateReason || '' } }, '角色状态与历史已写入状态账本') }, '更新角色状态')),
              (memory.characterStates || []).length > 0 ? h('div', { className: 'nml-notice' }, memory.characterStates.map(row => h('div', { key: row.character }, `${row['姓名']}：${row['位置'] || '位置未记'} · ${row['状态'] || '状态未记'} · 更新：${row['更新章节'] || '—'} ${row['更新原因'] ? '(' + row['更新原因'] + ')' : ''}`))) : null,
              h('h3', { className: 'nml-section-title' }, '伏笔台账（04_state/foreshadowing.csv）'),
              h('div', { className: 'nml-tools-row' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'foreshadow', id: '', 标题: '', 内容: '', 埋设章: '', 计划回收章: '', 实际回收章: '', 状态: '待埋设', 重要程度: '中' }) }, '新增伏笔')),
              (memory.foreshadowing || []).map(row => h('div', { key: 'fs-' + row.id, className: 'nml-source-item' },
                h('strong', null, `${row.id} ${row['标题'] || row['内容']?.slice(0, 20)}`), h('span', { className: 'nml-badge' }, row['状态']),
                h('span', { className: 'nml-source-meta' }, `埋设 ${row['埋设章'] || '—'} → 计划 ${row['计划回收章'] || '—'} → 实际 ${row['实际回收章'] || '—'} · ${row['重要程度'] || '中'}`),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'foreshadow', ...row }) }, '编辑'),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => { if (window.confirm(`删除伏笔 ${row.id}？`)) mutate('foreshadowingDelete', { id: row.id }, '已删除伏笔') } }, '删除')
                )
              )),
              editor.kind === 'foreshadow' ? h('div', { style: { border: '1px solid var(--nml-border)', borderRadius: '8px', padding: '8px', marginTop: '8px' } },
                h('div', { className: 'nml-form-grid' },
                  field('伏笔 ID（可选；章纲可引用，创建后不可改）', h('input', { className: 'nml-input', type: 'text', value: editor.id || '', disabled: Boolean(editor.id), placeholder: '例如 fs_letter', maxLength: 60, onChange: event => setEditor(previous => ({ ...previous, id: event.target.value.trim() })) })),
                  field('标题', textInput(editor['标题'] || '', value => setEditor(previous => ({ ...previous, '标题': value })))),
                  field('状态', select(editor['状态'] || '待埋设', value => setEditor(previous => ({ ...previous, '状态': value })), ['待埋设', '已埋设', '推进中', '待回收', '已回收', '已废弃'].map(value => [value, value])))
                ),
                h('div', { className: 'nml-form-grid' },
                  field('埋设章', textInput(editor['埋设章'] || '', value => setEditor(previous => ({ ...previous, '埋设章': value })), 'ch_001')),
                  field('计划回收章', textInput(editor['计划回收章'] || '', value => setEditor(previous => ({ ...previous, '计划回收章': value })), 'ch_010')),
                  field('实际回收章', textInput(editor['实际回收章'] || '', value => setEditor(previous => ({ ...previous, '实际回收章': value })), 'ch_012')),
                  field('重要程度', textInput(editor['重要程度'] || '', value => setEditor(previous => ({ ...previous, '重要程度': value })), '高/中/低'))
                ),
                field('内容', textArea(editor['内容'] || '', value => setEditor(previous => ({ ...previous, '内容': value })), 2)),
                field('推进记录', textArea(editor['推进记录'] || '', value => setEditor(previous => ({ ...previous, '推进记录': value })), 2)),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => { const res = await mutate('foreshadowingSave', { item: { id: editor.id || undefined, 标题: editor['标题'], 内容: editor['内容'], 埋设章: editor['埋设章'], 计划回收章: editor['计划回收章'], 实际回收章: editor['实际回收章'], 重要程度: editor['重要程度'], 状态: editor['状态'], 推进记录: editor['推进记录'] } }, '伏笔已保存'); if (res) closeEditor() } }, '保存伏笔'), h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭'))
              ) : null,
              h('h3', { className: 'nml-section-title' }, '时间线（04_state/timeline.md）'),
              (memory.timeline || []).map(row => h('div', { key: 'tl-' + row.id, className: 'nml-source-item' },
                h('strong', null, `${row['章节'] || '—'} · ${row['标题'] || ''}`), h('span', { className: 'nml-badge' }, row['故事线'] || '主线'),
                h('span', { className: 'nml-source-meta' }, `故事时间：${row['故事时间'] || '—'} · 叙述顺序：${row['叙述顺序'] || '—'} · ${row['描述'] || ''}`),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => { if (window.confirm('删除这条时间线事件？')) mutate('timelineDelete', { id: row.id }, '已删除时间线事件') } }, '删除'))
              )),
              h('div', { className: 'nml-form-grid' },
                field('时间线标题', textInput(form.timelineTitle || '', value => setField('timelineTitle', value))),
                field('章节', select(form.timelineChapter || '', value => setField('timelineChapter', value), chapterOptions)),
                field('故事时间', textInput(form.timelineStoryTime || '', value => setField('timelineStoryTime', value), '可倒叙：如 三年前')),
                field('叙述顺序', textInput(form.timelineOrder || '', value => setField('timelineOrder', value), '正文出现次序的数字')),
              field('故事线', select(form.timelineLine || '主线', value => setField('timelineLine', value), ['主线', '支线', '人物线', '情感线', '悬念线', '伏笔线'].map(value => [value, value === '人物线' ? '角色线' : value]))),
                field('角色', textInput(form.timelineCharacters || '', value => setField('timelineCharacters', value)))
              ),
              field('描述', textArea(form.timelineDescription || '', value => setField('timelineDescription', value), 2)),
              h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn', disabled: busy || !String(form.timelineTitle || '').trim(), onClick: () => mutate('timelineSave', { event: { title: form.timelineTitle || '', chapter: form.timelineChapter || '', storyTime: form.timelineStoryTime || '', narrativeOrder: form.timelineOrder || '', line: form.timelineLine || '主线', characters: form.timelineCharacters || '', description: form.timelineDescription || '' } }, '时间线事件已保存') }, '添加时间线事件')),
              h('h3', { className: 'nml-section-title' }, '角色状态历史（04_state/character_state_history.csv）'),
              (memory.stateHistory || []).length > 0 ? h('div', { className: 'nml-notice' }, (memory.stateHistory || []).slice(-20).reverse().map((row, index) => h('div', { key: 'state-h-' + index }, `${row.recorded_at || ''} · ${row['更新章节'] || '—'} · ${row['姓名'] || row.character}：${row['位置'] || '—'} / ${row['状态'] || '—'}${row['更新原因'] ? '（' + row['更新原因'] + '）' : ''}`))) : h('p', { className: 'nml-hint' }, '尚无角色状态变化历史。每次更新角色状态都会追加一节到历史 CSV。'),
              h('h3', { className: 'nml-section-title' }, '重要物品与归属（04_state/memory/items.csv）'),
              h('div', { className: 'nml-tools-row' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'item', id: '', item: '', owner: '', location: '', status: '', chapter: '', notes: '' }) }, '新增重要物品')),
              (memory.items || []).map(row => h('div', { key: 'item-' + row.id, className: 'nml-source-item' },
                h('div', { className: 'nml-source-head' }, h('strong', null, row.item || row.id), h('span', { className: 'nml-badge' }, row.status || '状态未填')),
                h('span', { className: 'nml-source-meta' }, `持有：${row.owner || '未知'} · 位置：${row.location || '未知'} · 更新章节：${row.chapter || '—'}${row.notes ? ' · ' + row.notes : ''}`),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => setEditor({ kind: 'item', ...row }) }, '编辑'),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-danger', disabled: busy, onClick: () => { if (window.confirm(`删除重要物品“${row.item}”？`)) mutate('itemDelete', { id: row.id }, '重要物品已删除') } }, '删除')
                )
              )),
              editor.kind === 'item' ? h('div', { style: { border: '1px solid var(--nml-border)', borderRadius: '8px', padding: '8px', marginTop: '8px' } },
                h('div', { className: 'nml-form-grid' },
                  field('物品名', textInput(editor.item || '', value => setEditor(previous => ({ ...previous, item: value })))),
                  field('持有者', textInput(editor.owner || '', value => setEditor(previous => ({ ...previous, owner: value })))),
                  field('位置', textInput(editor.location || '', value => setEditor(previous => ({ ...previous, location: value })))),
                  field('状态', textInput(editor.status || '', value => setEditor(previous => ({ ...previous, status: value }))))),
                h('div', { className: 'nml-form-grid' },
                  field('更新章节', textInput(editor.chapter || '', value => setEditor(previous => ({ ...previous, chapter: value })))),
                  field('备注', textInput(editor.notes || '', value => setEditor(previous => ({ ...previous, notes: value }))))),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !String(editor.item || '').trim(), onClick: async () => { const res = await mutate('itemSave', { item: { id: editor.id || undefined, item: editor.item, owner: editor.owner, location: editor.location, status: editor.status, chapter: editor.chapter, notes: editor.notes } }, '重要物品已保存'); if (res) closeEditor() } }, '保存物品'), h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: closeEditor }, '关闭'))
              ) : null
            )
            const renderRecommend = () => h(Fragment, null,
              h('div', { className: 'nml-form-grid' },
                field('章节', select(search.chapter || '', value => setSearch(previous => ({ ...previous, chapter: value })), chapterOptions)),
                field('额外需求关键词（可选）', textInput(search.query || '', value => setSearch(previous => ({ ...previous, query: value })))),
                field('情绪目标（可选）', textInput(search.emotion || '', value => setSearch(previous => ({ ...previous, emotion: value }))))
              ),
              h('div', { className: 'nml-card-actions' },
                h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => { setBusy(true); setError(''); try { const value = await callChecked('recommendCards', { projectId, chapter: search.chapter || (outline.chapters || []).slice(-1)[0]?.id || '', query: search.query || '', emotion: search.emotion || '', limit: 2 }); setSearch(previous => ({ ...previous, result: value })) } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '检索当前作品素材'),
                h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: async () => { setBusy(true); setError(''); try { const value = await callChecked('writingContext', { projectId, chapter: search.chapter || (outline.chapters || []).slice(-1)[0]?.id || '', query: search.query || '', emotion: search.emotion || '', maxChars: Number(form.wbMaxChars) || 36000, materialLimit: 2 }); setSearch(previous => ({ ...previous, context: value })) } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '组装写作上下文')
              ),
              search.result ? h('div', null,
                h('p', { className: 'nml-hint' }, `本地规则评分（不调用模型）：共 ${search.result.counts.activeCards} 张活跃卡，默认按 Chuangzuo.md 推荐 1–2 张，按当前作品题材/章纲/关键词/评分/使用冷却排序；只借鉴方法，不机械照搬。正式使用记录仅在章节验收后写入。`),
                (search.result.recommendations || []).map((item, index) => h('div', { key: item.cardId, className: 'nml-source-item' },
                  h('div', { className: 'nml-source-head' }, h('strong', null, `${index + 1}. ${item.title}`), h('span', { className: 'nml-badge' }, `匹配 ${item.score}`)),
                  h('span', { className: 'nml-source-meta' }, `题材：${item.scope} · 类型：${item.type || '—'} · 评分：${item.rating || '未评分'} · 累计使用：${item.useCount}`),
                  h('span', { className: 'nml-source-meta' }, '理由：' + item.reasons.join('；')),
                  h('span', { className: 'nml-source-meta' }, '适用位置：' + item.position),
                  h('span', { className: 'nml-source-meta' }, '可迁移方法：' + item.method),
                  h('span', { className: 'nml-source-meta' }, '风险：' + (item.risks.join('；') || '无特别风险，仍需原创化')),
                  h('span', { className: 'nml-source-meta' }, '原创化建议：' + item.variationSuggestion),
                  h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy || !((outline.chapters || []).find(ch => ch.id === (search.chapter || (outline.chapters || []).slice(-1)[0]?.id))?.status === '已定稿'), title: '正式使用记录只能在作者验收/定稿后写入；验收前请先在工作台采用，或等待验收后再记录。', onClick: async () => { if (!window.confirm('确认已在创作中采用这张卡的叙事方法，并记录一次当前作品/章节的使用吗？')) return; const chapter = (outline.chapters || []).find(ch => ch.id === (search.chapter || (outline.chapters || []).slice(-1)[0]?.id)); const n = chapter ? (String(chapter.id).match(/\d+/) || ['0'])[0] : '?'; const res = await mutate('useCard', { id: item.cardId, label: `第${Number(n)}章`, note: `作品《${project.title}》验收后确认采用；${item.method}`.slice(0, 280), projectId, chapterId: chapter?.id || '', volumeId: chapter?.volume || '', markUsed: true }, '已记录一次使用（关联当前作品/章节，仅验收后允许）'); if (res) setSearch(previous => ({ ...previous, result: null })) } }, (outline.chapters || []).find(ch => ch.id === (search.chapter || (outline.chapters || []).slice(-1)[0]?.id))?.status === '已定稿' ? '采用并记录使用（已验收）' : '验收后才能记录使用'))
                ))
              ) : null,
              search.context ? h('div', null,
                h('div', { className: 'nml-tools-row' }, h('strong', null, `写作上下文（${search.context.chars} 字，预算 ${search.context.budget}）`), h('button', { type: 'button', className: 'nml-btn nml-btn-small', onClick: async () => { const ok = await copyTextToClipboard(search.context.text); setNotice(ok ? '已复制上下文到剪贴板' : '复制失败') } }, '复制上下文')),
                (search.context.skillConflicts || []).length > 0 ? h('div', { className: 'nml-notice', role: 'alert' }, 'Skill 冲突提醒：' + search.context.skillConflicts.map(item => item.message).join('；')) : null,
                h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px' } }, search.context.text),
                h('p', { className: 'nml-hint' }, '上下文来源记录：' + (search.context.provenancePath || '未写入日志（仅本次返回）'))
              ) : null
            )
            const renderSkills = () => {
              const catalog = (data.skills && data.skills.skills) || []
              return h(Fragment, null,
                h('p', { className: 'nml-hint' }, '默认创作偏好 novel-creation-preferences 永远生效、不可停用或替换；下面勾选的专项 Skill 只绑定到当前作品，写入上下文时默认偏好 + 已绑定专项同时生效。冲突只提示，不自动裁决；请按工作区规则由作者决定。'),
                catalog.map(skill => h('div', { key: skill.name, className: 'nml-source-item' },
                  h('div', { className: 'nml-source-head' },
                    h('strong', null, `${skill.name} · ${skill.title}`),
                    skill.lockedDefault ? h('span', { className: 'nml-badge' }, '固定默认偏好') : null,
                    !skill.lockedDefault ? h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: skillNames.includes(skill.name), onChange: async event => { const next = event.target.checked ? [...skillNames, skill.name] : skillNames.filter(name => name !== skill.name); setSkillNames(next); try { const res = await callChecked('skillsCheck', { names: next }); setSkillConflicts(res.conflicts || []) } catch {} } }), h('span', null, '绑定到当前作品')) : null
                  ),
                  h('span', { className: 'nml-source-meta' }, `用途：${skill.description || skill.whenToUse || '未填写描述'}`),
                  h('span', { className: 'nml-source-meta' }, `适用题材：${skill.applicableGenres} · 版本 ${skill.version} · 仅点名/绑定启用`),
                  h('span', { className: 'nml-source-meta' }, skill.generatedFrom ? `生成来源：《${skill.generatedFrom.title}》${skill.generatedFrom.processedAt ? ' · ' + skill.generatedFrom.processedAt : ''}` : `来源：工作区 Skill（${skill.path}）`),
                  (skillConflicts || []).filter(conflict => conflict.skill === skill.name).map(conflict => h('span', { key: conflict.code + conflict.message, className: 'nml-hint' }, `⚠ ${conflict.message}`))
                )),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => { const res = await mutate('projectSkillsSet', { skills: skillNames }, '当前作品的专项 Skill 绑定已保存'); if (res) { setSkillNames(res.skills || []); setSkillConflicts(res.conflicts || []) } } }, '保存当前作品 Skill 绑定')),
                (data.skills && data.skills.conflicts || []).filter(conflict => conflict.code === 'default-preference-missing' || conflict.code === 'duplicate-skill-name').map(conflict => h('p', { key: conflict.code + conflict.message, className: 'nml-hint' }, '⚠ ' + conflict.message))
              )
            }
            const renderWorkbench = () => {
              const wb = workbench
              const run = wb && wb.run
              const readiness = run ? (run.acceptanceReadiness || { ready: false, hardCheckPassed: false, proofreadCompleted: false, blockers: [] }) : null
              const readinessText = readiness ? (readiness.blockers || []).map(item => item.message).join('；') : ''
              const memoryGeneration = run && run.memoryGeneration ? run.memoryGeneration : null
              const memoryActive = Boolean(memoryGeneration && (memoryGeneration.status === 'queued' || memoryGeneration.status === 'running'))
              const memoryNeedsRetry = Boolean(run && run.stage === 'accepted' && !memoryActive && (!memoryGeneration || memoryGeneration.status === 'failed' || (memoryGeneration.status === 'generated' && memoryGeneration.proposalStatus === 'rejected')))
              const wbBusy = busy || Boolean(wbWaiting) || Boolean(run?.activeCall) || memoryActive
              const chapterChoices = (outline.chapters || []).map(ch => [ch.id, `${ch.id} ${ch.title} · ${ch.status}`])
              const statusLabels = { context_ready: '上下文已准备，等待继续写', draft_ready: '有候选稿，等你读稿', reviewed: '已审稿（证据仅供参考）', review_invalid: '审稿输出无效（不影响硬检）', revised: '已按意见修改，等你读稿', proofread_ready: '已校对，等你读稿', accepted: '作者已验收' }
              const modeLabels = { fast: '快速模式', standard: '标准模式', refined: '精细模式' }
              const maxRounds = run?.maxRevisionRounds || (run?.mode === 'fast' ? 1 : 2)
              const isAgentSource = run?.draftSource === 'agent'
              const stageLabel = isAgentSource && run?.stage === 'context_ready' ? '等待 AI 供稿' : (statusLabels[run?.stage] || run?.stage || '')
              const draftSourceLabel = isAgentSource ? 'AI 供稿' : '工作台写手'
              const hardCheck = run?.hardCheck || null
              const effectiveTextFile = run?.proofreadFile && run.proofreadDraftFile === run.currentDraftFile ? run.proofreadFile : run?.currentDraftFile
              const checkCurrent = Boolean(hardCheck && run?.currentDraftFile && hardCheck.draftFile === run.currentDraftFile && (hardCheck.textFile || hardCheck.draftFile) === effectiveTextFile)
              const reviewEvidence = wb?.review?.gate || run?.gate || null
              const reviewIssues = (wb?.review?.review?.issues || [])
              const rubricEntries = wb && wb.review && wb.review.review && wb.review.review.rubric ? Object.entries(wb.review.review.rubric) : []
              const wbRevisions = Array.isArray(run?.revisions) ? run.revisions : []
              const maxUndoRound = wbRevisions.reduce((max, item) => Math.max(max, Number(item.round) || 0), 0)
              const undoRoundValue = wbRevisions.some(item => Number(item.round) === Number(form.wbUndoRound)) ? Number(form.wbUndoRound) : maxUndoRound
              const undoRevisionRecord = wbRevisions.find(item => Number(item.round) === undoRoundValue) || wbRevisions[wbRevisions.length - 1]
              const candidateDraftFiles = [...new Set([
                ...(run?.artifacts || []).filter(item => item?.type === 'draft').map(item => item.file),
                ...wbRevisions.flatMap(item => [item.fromDraftFile, item.toDraftFile]),
                run?.currentDraftFile,
              ].filter(file => /^draft-v\d+\.md$/.test(file || '')))].sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0))
              const prevDraftFile = [...wbRevisions].reverse().find(item => item.toDraftFile === run?.currentDraftFile)?.fromDraftFile || candidateDraftFiles.filter(file => file !== run?.currentDraftFile).slice(-1)[0] || ''
              const rollbackChoices = candidateDraftFiles.filter(file => file !== run?.currentDraftFile)
              const rollbackTarget = rollbackChoices.includes(form.wbRollbackTarget) ? form.wbRollbackTarget : prevDraftFile
              const runSafetyAction = async (fn, message) => {
                if (wbBusy) return
                setBusy(true); setError(''); setNotice('')
                try {
                  const value = await fn()
                  await loadWbFor(run.chapterId, run.id)
                  setNotice(typeof message === 'function' ? message(value) : message)
                } catch (err) {
                  setError(errorText(err, ''))
                  await refreshWbSilently(run.chapterId, run.id)
                } finally { setBusy(false) }
              }
              const runAction = async (action, extra = {}) => {
                if (busy || !run) return
                setError(''); setNotice(''); setWbWaiting(action)
                try {
                  const value = await callChecked('workbenchRole', { projectId, runId: run.id, action, ...extra })
                  await loadWbFor(run.chapterId, run.id)
                  const specialistCount = Array.isArray(value.specialists) ? value.specialists.filter(item => item.valid !== false).length : 0
                  const paused = value.paused === true || !!value.run?.paused
                  if (paused) {
                    const pause = value.pause || value.run?.paused || {}
                    setNotice(`模型调用已暂停（${pause.reason || '等待作者处理'}）：${pause.message || '未获得可确认的模型回执，系统未自动重试。'}`)
                  } else if (action === 'write') {
                    setNotice('候选初稿已生成；本地确定性硬检结果在稿下。读完请接受，或直接告诉我哪里要改。')
                  } else if (action === 'review') {
                    setNotice(value.gate && value.gate.valid === false
                      ? '审稿输出无效，未形成可用审稿证据；不影响本地硬检与作者验收。'
                      : `审稿完成，意见已收进稿下证据清单（仅供参考，不拦截验收）。${specialistCount ? `本次按需追加 ${specialistCount} 项专项复核。` : ''}`)
                  } else if (action === 'revise') {
                    setField('wbReviseNote', '')
                    setNotice('局部修改稿已生成：只改有依据的片段，其余保留。读完请接受，或继续告诉我要改哪里。')
                  } else {
                    setNotice('校对完成：校对稿已作为验收默认文本，请读稿后接受。')
                  }
                } catch (err) { setError(errorText(err, '')); await refreshWbSilently(run.chapterId, run.id) } finally { setWbWaiting('') }
              }
              const parseWbMaxTokens = () => {
                const n = Number(form.wbMaxTokens)
                return Number.isFinite(n) && n > 0 ? Math.max(2000, Math.min(60000, Math.round(n))) : 36000
              }
              const startWbRun = async (includePreviousDraft, autoWrite = false) => {
                if (!form.wbChapter || wbBusy) return
                setBusy(true); setError(''); setNotice('')
                try {
                  const value = await callChecked('workbenchStart', { projectId, chapter: form.wbChapter, mode: form.wbMode || 'fast', goals: form.wbGoals || '', constraints: form.wbConstraints || '', maxTokens: parseWbMaxTokens(), includePreviousDraft: includePreviousDraft === true })
                  const createdRun = value.run
                  await loadWbFor(form.wbChapter, createdRun.id)
                  if (autoWrite && createdRun.draftSource !== 'agent') {
                    setWbWaiting('write')
                    try {
                      const written = await callChecked('workbenchRole', { projectId, runId: createdRun.id, action: 'write' })
                      await loadWbFor(form.wbChapter, createdRun.id)
                      setNotice(written?.paused || written?.run?.paused ? '模型调用已暂停，请在“运行状态、用量与诊断”查看原因与恢复方式。' : '候选初稿已生成；本地确定性硬检结果在稿下。读完请接受，或直接告诉我哪里要改。')
                    } finally { setWbWaiting('') }
                  } else {
                    setNotice(`已组装本章上下文与推荐 1–2 张素材（${createdRun.modeLabel || modeLabels[createdRun.mode] || createdRun.mode}，上下文 ${createdRun.contextChars} 字符 / ${createdRun.contextTokens ?? '—'} tokens），${createdRun.draftSource === 'agent' ? '等待 AI 供稿' : '点“继续写”生成候选正文'}。`)
                  }
                } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
              }
              const requestStartWbRun = (autoWrite = true) => {
                if (!form.wbChapter) return
                const chapters = outline.chapters || []
                const index = chapters.findIndex(ch => ch.id === form.wbChapter)
                const prev = index > 0 ? chapters[index - 1] : null
                const prevAccepted = prev ? (prev.finalized_version || prev.accepted_version || (prev.status === '已定稿' ? prev.current_version : '') || '') : ''
                if (prev && !prevAccepted) setWbPrevDraftDialog({ prev, includeDraft: false, autoWrite: autoWrite === true })
                else startWbRun(false, autoWrite === true)
              }
              const continueWrite = () => {
                if (wbBusy || !form.wbChapter) return
                if (!run || run.stage === 'accepted' || run.chapterId !== form.wbChapter) { requestStartWbRun(true); return }
                if (!run.currentDraftFile) { runAction('write'); return }
              }
              const acceptText = async ({ skipGate = false, skipReason = '' } = {}) => {
                if (busy || !run) return
                if (!skipGate && !readiness?.ready) { setError('还不能接受：' + readinessText + '。可先修改正文，或使用“特批跳过硬检验收（需填原因）”。'); return }
                const warning = skipGate
                  ? `当前稿的本地确定性硬检未通过（${readinessText}）。确认以作者特批跳过并验收吗？特批原因会记入运行记录与章节验收台账：${skipReason}`
                  : `确认接受 ${run.chapterId} 的当前正文吗？本次已通过本地确定性硬检，将保存为正式定稿版本；验收完成后会在后台生成候选记忆（仅候选，需你另行确认才写入正式账本）。`
                if (!window.confirm(warning)) return
                setBusy(true); setError(''); setNotice('')
                try {
                  const value = await callChecked('workbenchAccept', { projectId, runId: run.id, finalText: wbFinalText, confirmed: true, skipGate, skipReason })
                  const usage = value.usage || {}
                  const memory = value.memory || {}
                  const memoryText = memory.status === 'generated'
                    ? `候选记忆已自动生成（${memory.proposalId}，仅候选，正式账本尚未改变）；请到「记忆与伏笔」审阅并确认应用。`
                    : memory.status === 'applied'
                      ? `本次运行的候选记忆已由作者应用（${memory.proposalId}）。`
                      : memory.status === 'queued' || memory.status === 'running'
                        ? `候选记忆正在后台生成（任务 ${memory.jobId || memoryGeneration?.jobId || ''}），不阻塞本次验收；完成后仍需作者到「记忆与伏笔」审阅确认。`
                      : memory.status === 'failed'
                        ? `候选记忆自动生成失败：${memory.error}。章节验收结果已保留，可稍后在下方重试生成。`
                        : '本次未自动生成候选记忆。'
                  const modeText = value.accepted?.acceptance?.mode === 'author-override'
                    ? `作者特批验收（跳过：${(value.accepted.acceptance.skippedGates || []).join('、') || '未通过项'}）；特批原因已记录。`
                    : '作者已验收：本地确定性硬检通过。'
                  setNotice(`${modeText}版本 ${value.accepted.version}；素材正式使用记录 ${usage.recorded?.length || 0} 次，重复跳过 ${usage.duplicates?.length || 0} 次${(usage.failed || []).length ? '；失败：' + usage.failed.map(item => item.reason).join('；') : ''}。${memoryText}`)
                  await loadAll(projectId)
                  await loadWbFor(run.chapterId, run.id)
                } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) }
              }
              const overrideAccept = async () => {
                if (busy || !run) return
                const blockers = readinessText || '当前稿未通过本地确定性硬检'
                const reason = window.prompt(`当前稿未通过本地确定性硬检：${blockers}。\n\n特批验收会跳过硬检并把特批原因永久记入运行记录与章节验收台账。\n\n请填写特批原因（至少 2 个字符，必填）：`, '')
                if (reason === null) return
                if (reason.trim().length < 2) { setError('特批跳过硬检必须填写特批原因（至少 2 个字符），未提交验收。'); return }
                await acceptText({ skipGate: true, skipReason: reason.trim() })
              }
              const renderSetup = withRun => h('details', { style: { marginTop: '8px' } },
                h('summary', null, '写作设置（模式、目标、上下文预算、限制）与策划'),
                field('创作模式（默认快速；不会因计划字数多自动升级）', select(form.wbMode || 'fast', value => setField('wbMode', value), [['fast', '快速模式（默认：写手生成 → 本地硬检 → 你读稿；审稿/校对按需）'], ['standard', '标准模式（重要章节：可按需审稿与专项复核，仍不阻断验收）'], ['refined', '精细模式（关键剧情/高潮/结局/作者明确要求精修时用）']]), '三种模式都只做确定性硬检拦截；审稿、局部修改、校对由你点击才调用。'),
                field('本章写作目标补充（可选；默认使用章纲目标）', textArea(form.wbGoals || '', value => setField('wbGoals', value), 2)),
                field('上下文预算（token，默认 36000，可调范围 2000–60000；必选内容或稳定前缀超出预算会报错而不是截断）', h('input', { className: 'nml-input', type: 'number', min: 2000, max: 60000, step: 1000, value: form.wbMaxTokens ?? '36000', onChange: event => setField('wbMaxTokens', event.target.value) })),
                field('本章限制（可选）', textArea(form.wbConstraints || '', value => setField('wbConstraints', value), 2)),
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn', disabled: wbBusy || !form.wbChapter, onClick: () => requestStartWbRun(false) }, withRun ? '另开一次运行（只组装上下文）' : '只组装上下文，先不写'),
                  withRun ? h('button', { type: 'button', className: 'nml-btn', disabled: busy || !form.wbChapter, onClick: () => loadWbFor(form.wbChapter) }, '加载本章最近运行') : null
                ),
                h('details', null,
                  h('summary', null, '策划角色（只生成策划提案，不改正式大纲）'),
                  h('div', { className: 'nml-form-grid' },
                    field('策划任务', select(form.wbPlanType || 'chapter', value => setField('wbPlanType', value), [['premise', '故事内核'], ['book', '全书大纲'], ['volume', '分卷大纲'], ['chapter', '章节规划'], ['batch', '连续章节一次策划（多章共用）']])),
                    field('作者给策划的要求', textInput(form.wbPlanInstructions || '', value => setField('wbPlanInstructions', value), '例如：设计第二卷的冲突升级与三处转折'))
                  ),
                  h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const value = await callChecked('workbenchPlanner', { projectId, type: form.wbPlanType || 'chapter', instructions: form.wbPlanInstructions || '' }); setWbPlan(value); await loadAll(projectId); setNotice('策划建议已保存为未确认提案：' + value.path) } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '生成策划建议（需已配置模型）')),
                  wbPlan ? h('div', null, h('p', { className: 'nml-hint' }, `未确认提案：${wbPlan.path}`), h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px' } }, wbPlan.text)) : null
                ),
                h(ForecastPanel, { projectId, chapters: outline.chapters || [], defaultChapter: form.wbChapter || '', callChecked, setError, setNotice, externalBusy: wbBusy })
              )
              const renderEvidence = () => h('details', { style: { marginTop: '8px' } },
                h('summary', null, `证据清单（硬检 ${hardCheck ? (hardCheck.passed ? '通过' : '未通过 ' + ((hardCheck.findings || []).length || 1) + ' 项') : '未完成'}${reviewEvidence ? ' · 审稿证据已生成' : ' · 尚未审稿'}）—— 仅供参考，不拦截验收`),
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                  h('div', { className: hardCheck && !hardCheck.passed ? 'nml-error' : 'nml-hint', role: hardCheck && !hardCheck.passed ? 'alert' : undefined },
                    !hardCheck ? '本地确定性硬检尚未完成。' : `${hardCheck.summary || (hardCheck.passed ? '本地确定性硬检通过。' : '本地确定性硬检未通过。')}${!checkCurrent ? '（该记录与当前验收文本不一致，请重新生成/校对或新建运行）' : ''}`
                  ),
                  (hardCheck?.findings || []).length > 0 ? h('div', null,
                    (hardCheck.findings || []).map((finding, index) => h('div', { key: 'hard-' + index, className: 'nml-source-item' },
                      h('strong', null, `${finding.title}（${finding.count || 1} 处）`),
                      h('div', { className: 'nml-hint' }, finding.message || ''),
                      (finding.locations || []).slice(0, 3).map((loc, i) => h('div', { key: 'hard-loc-' + i, className: 'nml-hint' }, `第${loc.paragraph || '?'}段：“${loc.quote || ''}”`))
                    ))
                  ) : null,
                  rubricEntries.length > 0 ? h('details', null,
                    h('summary', null, `审稿 Rubric 各项（${rubricEntries.length} 项，仅作参考，不计总分）`),
                    rubricEntries.map(([key, item]) => h('div', { key: 'rubric-' + key, className: 'nml-hint' }, `${key}：${item?.score ?? '—'}/5 — ${item?.comment || ''}${item?.evidence ? `（证据：${item.evidence}）` : ''}`))
                  ) : null,
                  reviewIssues.length > 0 ? h('details', null,
                    h('summary', null, `审稿意见建议（${reviewIssues.length} 条，均附原文引用）`),
                    reviewIssues.map((issue, index) => h('div', { key: 'issue-' + index, className: 'nml-source-item' }, h('strong', null, `[${issue.severity}] ${issue.dimension}`), h('div', null, issue.problem), h('div', { className: 'nml-hint' }, `引用：“${issue.quote}”`), h('div', null, `建议：${issue.suggestion}`)))
                  ) : null,
                  wb.review && wb.review.review && wb.review.review.verifiedIssues?.length ? h('details', null, h('summary', null, `定向复核结果（${wb.review.review.verifiedIssues.length} 条）`), wb.review.review.verifiedIssues.map((item, index) => h('div', { key: 'verify-' + index, className: 'nml-hint' }, `${item.resolved ? '已解决' : '仍未解决'}：“${item.quote}”${item.evidence ? ' — ' + item.evidence : ''}`))) : null,
                  (reviewEvidence?.mustFix || []).length ? h('details', null,
                    h('summary', null, `审稿建议优先处理（${reviewEvidence.mustFix.length} 条，是否修改由你决定）`),
                    (reviewEvidence.mustFix || []).map((issue, index) => h('div', { key: 'mustfix-' + index, className: 'nml-hint' }, `${index + 1}. ${issue.problem}${issue.quote ? `（引用：“${issue.quote}”）` : ''} → ${issue.suggestion}`))
                  ) : null,
                  reviewEvidence?.localDetection?.findings?.length ? h('details', null, h('summary', null, `本地风格线索（${reviewEvidence.localDetection.findings.length} 条；风格信号不自动否定正文）`), reviewEvidence.localDetection.findings.slice(0, 20).map((finding, index) => h('div', { key: 'local-' + index, className: 'nml-hint' }, `[${finding.kind}/${finding.severity}] ${finding.title} · ${finding.count} 次 · ${finding.message}${finding.locations?.[0] ? `（第${finding.locations[0].paragraph}段：“${finding.locations[0].quote}”）` : ''}`))) : null,
                  reviewEvidence?.localDetection?.renwei?.findings?.length ? h('details', null, h('summary', null, `Renwei 规则补充线索（${reviewEvidence.localDetection.renwei.findings.length} 条；仅作局部证据，不展示 AI 指数/等级）`), reviewEvidence.localDetection.renwei.findings.slice(0, 20).map((finding, index) => h('div', { key: 'renwei-' + index, className: 'nml-hint' }, `${finding.title} · ${finding.count} 次 · ${finding.suggestion}${finding.locations?.[0] ? `（第${finding.locations[0].paragraph}段：“${finding.locations[0].quote}”）` : ''}`)), h('div', { className: 'nml-hint' }, (reviewEvidence.localDetection.renwei.notes || []).join('；'))) : null
                )
              )
              const renderSafety = () => h('details', { style: { marginTop: '8px' } },
                h('summary', null, '更多操作：修订历史、撤销与回滚、预算恢复'),
                h('div', { className: 'nml-source-item' },
                  h('div', { className: 'nml-source-head' }, h('strong', null, '修订安全与预算恢复（作者确认）'), h('span', { className: 'nml-badge' }, '不改正式草稿与正典')),
                  h('p', { className: 'nml-hint' }, '以下操作只作用于工作台未验收候选稿：每次都会生成新的候选文件、保留历史版本，并把运行退回“待你读稿/按需审稿”状态。'),
                  h('div', { className: 'nml-source-item' },
                    h('strong', null, '撤销本轮修订（哈希校验）'),
                    h('p', { className: 'nml-hint' }, wbRevisions.length ? `共 ${wbRevisions.length} 轮修订记录${run.revisionUndo?.length ? ` · 已撤销 ${run.revisionUndo.length} 次` : ''}；按快照块锚点与哈希恢复，若正文被外部改动无法安全对齐会拒绝撤销。` : '还没有已执行的局部修订轮次。'),
                    wbRevisions.length ? h('div', { className: 'nml-card-actions' },
                      select(String(undoRoundValue), value => setField('wbUndoRound', value), wbRevisions.map(item => [String(item.round), `第 ${item.round} 轮（${item.toDraftFile || ''} · 快照 ${item.snapshotFile || ''}）`])),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: wbBusy || !undoRevisionRecord, onClick: () => {
                        const rev = undoRevisionRecord
                        if (!window.confirm(`确认撤销第 ${rev.round} 轮修订吗？\n\n系统会用 ${rev.snapshotFile || `snapshot-before-v${rev.round}.json`} 做锚点与哈希校验，安全恢复为新的候选稿文件（不覆盖原文件）；当前审稿与校对结果将作废，需按需重新审稿。`)) return
                        runSafetyAction(() => callChecked('workbenchUndoRevision', { projectId, runId: run.id, round: Number(rev.round), snapshotFile: rev.snapshotFile, confirmed: true }), res => `已安全恢复第 ${res.undo?.round ?? rev.round} 轮前的锚点内容，生成新候选稿 ${res.file}。请读稿后接受，或按需重审。`)
                      } }, '撤销本轮修订（哈希校验）')
                    ) : null
                  ),
                  h('div', { className: 'nml-source-item' },
                    h('strong', null, '追加预算继续'),
                    run.paused ? h('div', { className: 'nml-notice', role: 'status' }, `运行已暂停：原因 ${run.paused.reason || '—'} · ${run.paused.message || ''}${run.paused.stopped ? ' · 已标记停止（恢复前请确认）' : ''}`) : h('p', { className: 'nml-hint' }, '当前运行没有暂停记录；只有出现预算/额度暂停时才能追加预算恢复。'),
                    h('div', { className: 'nml-form-grid' },
                      field('追加 Token 额度', h('input', { className: 'nml-input', type: 'number', min: 1000, step: 10000, value: form.wbAddTokens ?? '50000', onChange: event => setField('wbAddTokens', event.target.value) }))
                    ),
                    h('div', { className: 'nml-card-actions' },
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: wbBusy || !run.paused, onClick: () => {
                        const addTokens = Number(form.wbAddTokens || 50000)
                        if (!Number.isFinite(addTokens) || addTokens <= 0) { setError('请填写大于 0 的追加 Token 额度。'); return }
                        if (!window.confirm(`确认为本章节追加 ${addTokens} Token 预算并解除运行暂停吗？\n\n恢复只清除暂停状态并返回断点，不会自动发起模型调用。`)) return
                        runSafetyAction(() => callChecked('workbenchResumeBudget', { projectId, runId: run.id, addTokens, resume: true, confirmed: true }), res => `已追加预算并解除暂停（断点 ${res.checkpoint?.action || '原步骤'}）。系统未自动调用模型，请按需点击继续。`)
                      } }, '追加预算继续'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: wbBusy || !run.paused, onClick: () => {
                        if (!window.confirm('确认不追加额度、直接解除当前暂停状态吗？（若非额度不足暂停，或额度已在外部调整，可尝试直接恢复）')) return
                        runSafetyAction(() => callChecked('workbenchResumeBudget', { projectId, runId: run.id, resume: true, confirmed: true }), '已直接解除暂停状态，未修改额度；未自动发起模型调用。')
                      } }, '仅解除暂停'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-danger nml-btn-small', disabled: wbBusy || !run.paused, onClick: () => {
                        if (!window.confirm('确认标记停止这次暂停的运行吗？之后不再从本次暂停断点恢复。')) return
                        runSafetyAction(() => callChecked('workbenchResumeBudget', { projectId, runId: run.id, stop: true, confirmed: true }), '该暂停运行已标记停止；候选稿与断点记录仍保留。')
                      } }, '停止本次暂停')
                    )
                  ),
                  h('div', { className: 'nml-source-item' },
                    h('strong', null, '不如刚才·回滚'),
                    h('p', { className: 'nml-hint' }, rollbackChoices.length ? `当前候选稿 ${run.currentDraftFile}；回滚会把所选历史候选稿的内容另存为新版本，绝不覆盖旧文件。` : '只有一个候选稿文件，暂无可回滚的更早版本。'),
                    rollbackChoices.length ? h(Fragment, null,
                      h('div', { className: 'nml-form-grid' },
                        field('回滚目标候选稿', select(rollbackTarget, value => setField('wbRollbackTarget', value), rollbackChoices.map(file => [file, `${file}${file === prevDraftFile ? '（上一轮修改前）' : ''}`]))),
                        field('回滚原因（可选，记入运行记录）', h('input', { className: 'nml-input', type: 'text', maxLength: 300, value: form.wbRollbackReason || '', placeholder: '例如：本轮改弱了主角主动性', onChange: event => setField('wbRollbackReason', event.target.value) }))
                      ),
                      h('div', { className: 'nml-card-actions' },
                        h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: wbBusy || !rollbackTarget, onClick: () => {
                          if (!window.confirm(`确认觉得当前稿不如刚才、回滚到 ${rollbackTarget} 的内容吗？\n\n会把目标稿内容保存为新的候选文件并设为当前稿，清空审稿与校对状态；历史候选稿与正式章纲/正文均不受影响。`)) return
                          runSafetyAction(() => callChecked('workbenchDraftRollback', { projectId, runId: run.id, targetFile: rollbackTarget, reason: form.wbRollbackReason || '作者选择“不如刚才”回滚', confirmed: true }), res => `已回滚到 ${res.rolledBackTo} 的内容并另存为新候选稿 ${res.file}；请读稿后接受，或按需重审。`)
                        } }, '不如刚才·回滚到此版本')
                      )
                    ) : null
                  )
                )
              )
              return h(Fragment, null,
                h('h3', { className: 'nml-section-title' }, '创作工作台'),
                h('p', { className: 'nml-hint' }, '流程：继续写 → 写手生成候选 → 本地确定性硬检 → 你读稿后接受，或告诉我哪里要改。审稿、局部修改、校对只在你点击时调用、不自动排队；评分与风格线索只作参考，不拦截验收。'),
                field('章节（章纲已有章节目标才能进入写作）', select(form.wbChapter || '', value => { setField('wbChapter', value); setWbPlan(null) }, chapterChoices.length ? chapterChoices : [['', '（尚无章节）']])),
                run ? h('div', { style: { marginTop: '10px' } },
                  h('div', { className: 'nml-notice' }, `模式：${run.modeLabel || modeLabels[run.mode] || '快速模式'} · 草稿来源：${draftSourceLabel} · 阶段：${run.activeCall ? (run.activeCall.label || run.activeCall.action) : stageLabel}${run.acceptedVersion ? ` · 验收版本 ${run.acceptedVersion}` : ''}${hardCheck ? ` · 本地硬检 ${hardCheck.passed ? '通过' : '未通过'}` : ''}`),
                  (run.activeCall || wbWaiting) ? h('div', { className: 'nml-notice', role: 'status', style: { borderColor: 'var(--nml-accent)', background: 'var(--nml-accent-soft)' } },
                    h('strong', null, `正在生成：${run.activeCall?.label || (wbWaiting === 'write' ? '写手初稿' : wbWaiting === 'review' ? '综合审稿' : wbWaiting === 'revise' ? '局部修改稿' : wbWaiting === 'proofread' ? '校对稿' : '模型调用')}（已用时 ${formatElapsed(run.activeCall?.startedAt ? Date.now() - Date.parse(run.activeCall.startedAt) : 0)}）`),
                    h('div', { className: 'nml-hint' }, '模型在后台运行期间可以自由切换会话、作品或右侧页签；每 1.4 秒自动刷新进度，写完后新稿会自动出现在下方。')
                  ) : null,
                  run.lastError ? h('div', { className: 'nml-error', role: 'alert' }, `上次调用失败：${run.lastError.role || run.lastError.action || ''} · ${run.lastError.message || '未知错误'}`) : null,
                  run.currentDraftFile ? h('div', null,
                    h('h3', { className: 'nml-section-title' }, `候选正文（${run.currentDraftFile}${run.proofreadFile ? ` · 校对稿 ${run.proofreadFile}` : ''}，尚未写入正式草稿版本）`),
                    run.stage === 'accepted' ? h(Fragment, null,
                      h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '13px', maxHeight: '360px', overflow: 'auto', border: '1px solid var(--nml-border)', borderRadius: '8px', padding: '8px' } }, wb.finalText || wbFinalText || wb.draft || ''),
                      h('p', { className: 'nml-hint' }, `已验收为正式版本 ${run.acceptedVersion}；素材使用记录已写入。`),
                      run.acceptance ? h('div', { className: 'nml-notice' },
                        h('div', null, run.acceptance.mode === 'author-override'
                          ? `验收方式：作者特批跳过本地硬检（跳过：${(run.acceptance.skippedGates || []).join('、') || '见原因'}；硬检 ${run.acceptance.gates?.hardCheckPassed ? '通过' : '未通过'}）`
                          : run.acceptance.mode === 'normal'
                            ? `验收方式：正常验收（本地确定性硬检通过${run.acceptance.gates?.proofreadCompleted ? '；已按需校对' : ''}）`
                            : '验收方式：历史验收（当时未记录本机硬检信息）'),
                        run.acceptance.mode === 'author-override' ? h('div', null, `特批原因（已记入运行与章节验收台账）：${run.acceptance.skipReason || '（无）'}`) : null,
                        memoryGeneration ? h('div', null, memoryGeneration.status === 'failed'
                          ? `候选记忆自动生成失败：${memoryGeneration.error || '未知错误'}。章节验收结果仍然有效。`
                          : memoryGeneration.status === 'queued' || memoryGeneration.status === 'running'
                            ? `候选记忆正在后台生成（${memoryGeneration.status === 'queued' ? '已入队' : '运行中'}，任务 ${memoryGeneration.jobId || '—'}，尝试 ${memoryGeneration.attempt || 0} 次）。本次验收已完成，不等待记忆模型；完成后仍需作者在「记忆与伏笔」确认应用。`
                            : memoryGeneration.status === 'superseded'
                              ? `候选记忆任务已过期：${memoryGeneration.error || '章节已出现更新的验收版本'}。不会用旧正文候选覆盖最新账本。`
                              : memoryGeneration.status === 'generated'
                                ? `候选记忆：${memoryGeneration.proposalId} · ${memoryGeneration.proposalStatus === 'applied' ? '作者已确认应用，正式账本已更新。' : memoryGeneration.proposalStatus === 'rejected' ? '作者已驳回，本候选不会写入正式账本。' : '等待作者在「记忆与伏笔」审阅并确认应用（未确认前正式账本不变）。'}`
                                : `候选记忆状态：${memoryGeneration.status || '未生成'}`) : h('div', null, '候选记忆：本次未记录自动生成结果。'),
                        memoryNeedsRetry ? h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: wbBusy, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const res = await callChecked('workbenchGenerateMemory', { projectId, runId: run.id }); if (res?.status === 'failed') throw new Error(res.error || '候选记忆生成失败'); setNotice(`候选记忆已重新生成（${res?.proposal?.id || res?.proposalId || ''}），等待作者到「记忆与伏笔」审阅并确认；正式账本尚未改变。`); await loadWbFor(run.chapterId, run.id); await refreshMemorySilently() } catch (err) { setError(errorText(err, '')); await refreshWbSilently(run.chapterId, run.id) } finally { setBusy(false) } } }, '生成 / 重新生成候选记忆')) : null
                      ) : null
                    ) : h(Fragment, null,
                      h('div', { className: hardCheck && hardCheck.passed && checkCurrent ? 'nml-notice' : 'nml-error', role: hardCheck && hardCheck.passed && checkCurrent ? 'status' : 'alert' },
                        `本地确定性硬检：${!hardCheck ? '尚未完成' : checkCurrent ? (hardCheck.passed ? '通过' : '未通过') : '记录与当前验收文本不一致'}${hardCheck?.summary && checkCurrent ? ' · ' + hardCheck.summary : ''}`
                      ),
                      h('p', { className: 'nml-hint' }, '可直接在下方修改正文再点“接受本章”；想交给写手改，就展开“说哪里改”。'),
                      textArea(wbFinalText, value => setWbFinalText(value), 18, 4000000),
                      h('div', { className: 'nml-card-actions' },
                        h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !readiness?.ready || !String(wbFinalText || '').trim(), title: readiness?.ready ? '本地确定性硬检通过，可接受' : '需先通过本地确定性硬检，或特批并填写原因', onClick: () => acceptText() }, '接受本章 / 定稿'),
                        readiness && !readiness.ready ? h('button', { type: 'button', className: 'nml-btn', disabled: busy || !String(wbFinalText || '').trim(), onClick: overrideAccept }, '特批跳过硬检验收（需填原因）') : null,
                        h('button', { type: 'button', className: 'nml-btn', disabled: wbBusy, onClick: () => runAction('review') }, wbWaiting === 'review' ? '审稿中…' : '审稿（按需）'),
                        h('button', { type: 'button', className: 'nml-btn', disabled: wbBusy, onClick: () => runAction('proofread') }, wbWaiting === 'proofread' ? '校对中…' : '校对（按需）')
                      ),
                      readiness && !readiness.ready ? h('p', { className: 'nml-error' }, `验收前还差：${readinessText}`) : h('p', { className: 'nml-hint' }, '通过本地硬检即可验收：只拦元文本、截断、占位符与格式损坏；校对不是前置条件。'),
                      h('details', { style: { marginTop: '8px' } },
                        h('summary', null, '说哪里改（可选；不先审稿也能直接按你的意见让写手局部修改）'),
                        textArea(form.wbReviseNote || '', value => setField('wbReviseNote', value), 3),
                        h('div', { className: 'nml-card-actions' },
                          h('button', { type: 'button', className: 'nml-btn', disabled: wbBusy || !String(form.wbReviseNote || '').trim() || (run.revisionRound || 0) >= maxRounds, onClick: () => runAction('revise', { instruction: form.wbReviseNote || '' }) }, wbWaiting === 'revise' ? '局部修改中…' : `按我的意见修改（已改 ${run.revisionRound || 0}/${maxRounds} 轮）`)
                        ),
                        h('p', { className: 'nml-hint' }, (run.revisionRound || 0) >= maxRounds ? '本模式修改轮次已达上限；如仍需大改，可在“写作设置”里另开一次运行。' : '写手只做最小局部修改，未涉及的正文逐字保留；不会自动增删情节。')
                      ),
                      run.revisionDiff ? h('details', { style: { marginTop: '8px' } },
                        h('summary', null, `本轮修改差异（${run.revisionDiff.baseFile || '上一稿'} → ${run.revisionDiff.targetFile || '当前稿'}；补丁 ${run.revisionDiff.stats?.patchCount ?? run.revisionDiff.patches?.length ?? 0} 条；保留 ${Math.round(Number(run.revisionDiff.stats?.preservedRatio ?? 1) * 100)}% 原文）`),
                        renderLineDiff(run.revisionDiff)
                      ) : null,
                      renderEvidence(),
                      renderSafety()
                    )
                  ) : h('div', null,
                    h('div', { className: 'nml-card-actions', style: { marginTop: '8px' } },
                      h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: wbBusy || isAgentSource || !form.wbChapter, onClick: () => runAction('write') }, wbWaiting === 'write' ? '写手中…' : isAgentSource ? '等待 AI 供稿' : '继续写（生成候选正文）')
                    ),
                    isAgentSource ? h('p', { className: 'nml-hint' }, '本次运行使用 AI 供稿模式，由当前 AI 通过 moxia_workbench_submit_draft 提交候选正文；提交后同样先做本地硬检。') : null
                  ),
                  renderSetup(true),
                  h('details', { style: { marginTop: '8px' } },
                    h('summary', null, '运行状态、用量与诊断'),
                    h('p', { className: 'nml-hint' }, `模型调用 ${run.runtime?.callCount ?? run.modelCalls?.length ?? 0} 次 · 累计耗时 ${formatElapsed(run.runtime?.elapsedMs ?? 0)} · 模型用时 ${formatElapsed(run.runtime?.modelDurationMs ?? 0)}${run.activeCall ? ` · 当前调用已用 ${formatElapsed(Date.now() - Date.parse(run.activeCall.startedAt || Date.now()))}` : ''} · 修改轮次 ${run.revisionRound || 0}/${maxRounds} · 上下文 ${run.contextChars} 字符 / ${run.contextTokens ?? '—'} tokens · 预算 ${run.contextBudget ?? '—'} ${run.contextBudgetUnit === 'tokens' ? 'tokens' : '字符'}`),
                    (wb.usage?.unresolvedRequests || []).length ? h('div', { className: 'nml-error', role: 'alert', style: { marginTop: '8px' } },
                      h('strong', null, `待核对的模型请求（${wb.usage.unresolvedRequests.length} 条）：已派发、结果未知`),
                      h('p', { className: 'nml-hint' }, '这些请求可能已经到达服务商，只是没有收到回执（例如进程崩溃、超时或网络中断）。系统不会自动重试，也不会重复记费或释放预占；请先核对服务商后台账单，再逐条手动确认结果。确认后如运行处于暂停，请在“仅解除暂停”后重试。'),
                      wb.usage.unresolvedRequests.map(item => h('div', { key: 'usage-unknown-' + item.requestKey, className: 'nml-source-item' },
                        h('strong', null, `${item.action || item.role || '模型调用'} · ${item.requestKey}`),
                        h('div', { className: 'nml-hint' }, `状态：已派发、结果未知（dispatched_unknown） · 预占 ${item.reservedTokens ?? item.estimateTokens ?? 0} tokens · 派发时间 ${item.dispatchedAt || item.createdAt || '—'}${item.unknownReason ? ` · ${item.unknownReason}` : ''}`),
                        h('div', { className: 'nml-card-actions' },
                          h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: wbBusy, onClick: () => {
                            const note = window.prompt('确认服务商后台没有为这次请求计费（或调用已明确失败）？\n\n请填写核对依据（可选）：', '')
                            if (note === null) return
                            if (!window.confirm(`确认 ${item.requestKey} 未计费/失败，释放预占 ${item.reservedTokens ?? 0} tokens 吗？该请求不会再自动重发。`)) return
                            runSafetyAction(() => callChecked('usageResolve', { projectId, runId: run.id, requestKey: item.requestKey, chapterId: run.chapterId, outcome: 'failed', note, confirmed: true }), '已确认该请求未计费/失败，预占额度已释放；请按需解除暂停后重试。')
                          } }, '核对为未计费/失败'),
                          h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: wbBusy, onClick: () => {
                            const raw = window.prompt('确认服务商后台已为这次请求计费？\n\n请输入账单上的总 token 数（prompt + completion）：', '')
                            if (raw === null) return
                            const billed = Number(raw)
                            if (!Number.isFinite(billed) || billed < 0) { setError('请输入大于等于 0 的有效 token 数。'); return }
                            const note = window.prompt('请填写核对依据（可选，例如账单截图时间/备注）：', '')
                            if (note === null) return
                            if (!window.confirm(`确认 ${item.requestKey} 已计费 ${Math.floor(billed)} tokens，并按该数量记入本章用量吗？`)) return
                            runSafetyAction(() => callChecked('usageResolve', { projectId, runId: run.id, requestKey: item.requestKey, chapterId: run.chapterId, outcome: 'billed', billedTokens: Math.floor(billed), note, confirmed: true }), `已按 ${Math.floor(billed)} tokens 记入用量并释放预占；请按需解除暂停后重试。`)
                          } }, '核对为已计费')
                        )
                      ))
                    ) : null,
                    (!run.currentDraftFile && run.paused) ? h('div', { className: 'nml-notice', role: 'status' },
                      h('strong', null, '运行已暂停'),
                      h('div', null, `原因 ${run.paused.reason || '—'} · ${run.paused.message || ''}${run.paused.stopped ? ' · 已标记停止' : ''}`),
                      h('div', { className: 'nml-card-actions' },
                        h('button', { type: 'button', className: 'nml-btn nml-btn-small nml-btn-primary', disabled: wbBusy, onClick: () => {
                          if (!window.confirm('确认解除当前暂停状态吗？未自动发起模型调用；未核对的“已派发、结果未知”请求仍会被拦截。')) return
                          runSafetyAction(() => callChecked('workbenchResumeBudget', { projectId, runId: run.id, resume: true, confirmed: true }), '已解除暂停状态，未自动发起模型调用；请按需重试。')
                        } }, '仅解除暂停'),
                        h('button', { type: 'button', className: 'nml-btn nml-btn-danger nml-btn-small', disabled: wbBusy, onClick: () => {
                          if (!window.confirm('确认标记停止这次暂停的运行吗？之后不再从本次暂停断点恢复。')) return
                          runSafetyAction(() => callChecked('workbenchResumeBudget', { projectId, runId: run.id, stop: true, confirmed: true }), '该暂停运行已标记停止；候选稿与断点记录仍保留。')
                        } }, '停止本次暂停')
                      )
                    ) : null,
                    h('p', { className: 'nml-hint' }, `推荐素材 ${run.recommendedCardIds?.length || 0} 张${run.recommendedCards?.length ? '：' + run.recommendedCards.map(card => card.title).join('、') : ''}。正式使用记录只在作者验收后写入。`),
                    h('details', null, h('summary', null, '查看本次写作上下文与来源'), h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px', maxHeight: '320px', overflow: 'auto' } }, wb.contextText || ''))
                  )
                ) : h('div', { style: { marginTop: '10px' } },
                  h('p', { className: 'nml-hint' }, '还没有本次运行。点“继续写”会组装本章上下文（含章纲、已验收前情与推荐素材）并让写手生成候选正文；也可以先在下方“写作设置”里调整模式、目标或限制。'),
                  h('div', { className: 'nml-card-actions' },
                    h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: wbBusy || !form.wbChapter, onClick: () => continueWrite() }, wbWaiting === 'write' ? '写手中…' : '继续写'),
                    h('button', { type: 'button', className: 'nml-btn', disabled: busy || !form.wbChapter, onClick: () => loadWbFor(form.wbChapter) }, '加载本章最近运行')
                  ),
                  renderSetup(false)
                ),
                (wb && wb.runs && wb.runs.length > 0) ? h('details', null, h('summary', null, `本章历史运行（${wb.runs.length}）`), wb.runs.slice(0, 8).map(item => h('div', { key: item.id, className: 'nml-source-item' }, h('span', null, `${item.id} · ${item.stage} · ${item.updatedAt}`), h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: () => loadWbFor(item.chapterId, item.id) }, '查看'))) ) : null,
                wbPrevDraftDialog ? h('div', {
                  role: 'dialog', 'aria-modal': 'true',
                  style: { position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)', padding: '16px' },
                },
                  h('div', { style: { maxWidth: '420px', width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid var(--nml-border)', background: 'var(--nml-surface)', color: 'var(--nml-text)' } },
                    h('h4', { style: { margin: '0 0 8px' } }, `上一章 ${wbPrevDraftDialog.prev.id} ${wbPrevDraftDialog.prev.title} 尚未定稿`),
                    h('p', { style: { margin: '0 0 10px' } }, '正典保护规则默认不会把未验收草稿放进写作上下文。如果连写衔接确有需要，可由作者明确选择本次临时载入。'),
                    h('label', { className: 'nml-check', style: { display: 'flex', alignItems: 'flex-start', gap: '6px', marginBottom: '12px', cursor: 'pointer' } },
                      h('input', { type: 'checkbox', checked: wbPrevDraftDialog.includeDraft, onChange: event => setWbPrevDraftDialog(previous => previous ? { ...previous, includeDraft: event.target.checked } : previous) }),
                      h('span', null, '本次连写载入上一章草稿全文（仅供参考，不当正典）')
                    ),
                    h('div', { className: 'nml-card-actions' },
                      h('button', { type: 'button', className: 'nml-btn', onClick: () => setWbPrevDraftDialog(null) }, '取消'),
                      h('button', { type: 'button', className: 'nml-btn nml-btn-primary', onClick: () => { const includeDraft = wbPrevDraftDialog.includeDraft === true; const autoWrite = wbPrevDraftDialog.autoWrite === true; setWbPrevDraftDialog(null); startWbRun(includeDraft, autoWrite) } }, '确认并组装上下文')
                    )
                  )
                ) : null
              )
            }

            const renderReviewAudit = () => {
              const rc = reviewCenter
              const chapters = outline.chapters || []
              const selectedCh = chapters.find(ch => ch.id === form.auditChapter)
              const versions = (selectedCh && selectedCh.versions) || []
              return h(Fragment, null,
                h('h3', { className: 'nml-section-title' }, '智能审稿中心（按需审稿证据；只报告，不改正文，不拦截验收）'),
                h('div', { className: 'nml-form-grid' },
                  field('章节', select(form.auditChapter || '', value => { setField('auditChapter', value); setField('rcVersion', '') }, chapters.map(ch => [ch.id, `${ch.id} ${ch.title} · ${ch.status}`]))),
                  field('已保存版本（默认最新）', select(form.rcVersion || '', value => setField('rcVersion', value), [['', '最新版本'], ...versions.map(v => [v, v])]))
                ),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !form.auditChapter, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const value = await callChecked('reviewRun', { projectId, chapter: form.auditChapter, version: form.rcVersion || '' }); setReviewCenter(previous => ({ ...previous, result: value })); setNotice(`审稿完成（仅供参考、不拦截验收）；报告已保存 ${value.reportPath}`); await refreshReviewCenter() } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '运行智能审稿（按需）')),
                rc.result ? h('div', { className: 'nml-notice' },
                  h('div', null, `《${rc.result.chapterId}》${rc.result.version} · 审稿证据（仅供参考，不拦截验收，不计总分）`),
                  h('details', null,
                    h('summary', null, '展开审稿证据清单（各项独立，不计总分）'),
                    rc.result.review && rc.result.review.valid ? Object.entries(rc.result.review.rubric).map(([key, item]) => h('div', { key: 'rc-rubric-' + key, className: 'nml-hint' }, `${key}：${item.score}/5 — ${item.comment || ''}${item.evidence ? `（证据：${item.evidence}）` : ''}`)) : h('div', null, '审稿格式无效：' + (rc.result.review?.errors || []).join('；')),
                    (rc.result.review?.issues || []).slice(0, 12).map((issue, index) => h('div', { key: 'rc-issue-' + index }, `[${issue.severity}] ${issue.dimension}：${issue.problem}（原文：“${issue.quote}”）→ ${issue.suggestion}`)),
                    (rc.result.review?.preferenceIssues || []).map((issue, index) => h('div', { key: 'rc-pref-' + index }, `偏好问题：${issue.problem}（原文：“${issue.quote}”；依据：${issue.preference}）`))
                  ),
                  h('p', { className: 'nml-hint' }, '报告：' + rc.result.reportPath)
                ) : null,
                h('h3', { className: 'nml-section-title' }, '每十章连续性审计'),
                rc.auditStatus ? h('p', { className: 'nml-hint' }, `最近验收章：${rc.auditStatus.latestAccepted || '—'} · 已审计到：${rc.auditStatus.lastAuditedTo || '—'} · 下次到期：第 ${rc.auditStatus.nextDueAt || '—'} 章${rc.auditStatus.due ? ' · ⚠ 现在应进行连续性审计' : ''}。${rc.auditStatus.note || ''}`) : null,
                h('div', { className: 'nml-card-actions' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const value = await callChecked('continuityAudit', { projectId, upToChapter: form.auditUpTo || '' }); setReviewCenter(previous => ({ ...previous, auditResult: value })); setNotice(value.valid ? `连续性审计完成：${value.issues.length} 个问题；报告 ${value.reportPath}` : `审计模型输出无效，已保留原文 ${value.reportPath} 供人工检查`); await refreshReviewCenter() } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '对最近至多10个已验收章节运行连续性审计'),
                  h('span', { className: 'nml-hint' }, '只读取已验收版本、状态账本、时间线与伏笔；不读未验收草稿。')
                ),
                rc.auditResult ? h('div', { className: 'nml-notice' },
                  h('div', null, `${rc.auditResult.range.from}–${rc.auditResult.range.to}（${rc.auditResult.valid ? '有效报告' : '格式无效'}）`),
                  rc.auditResult.summary ? h('div', null, rc.auditResult.summary) : null,
                  (rc.auditResult.issues || []).map((issue, index) => h('div', { key: 'audit-issue-' + index }, `[${issue.severity}] ${issue.chapter || ''} ${issue.type || issue.dimension || ''}：${issue.why}（原文：“${issue.quote}”；冲突：${issue.conflictWith || '—'}）`)),
                  (rc.auditResult.deterministic?.foreshadowingWarnings || []).map((warning, index) => h('div', { key: 'audit-warn-' + index }, '脚本提醒：' + warning.message)),
                  h('p', { className: 'nml-hint' }, '报告：' + rc.auditResult.markdownPath)
                ) : null,
                h('h3', { className: 'nml-section-title' }, '卷末对账'),
                h('div', { className: 'nml-tools-row' },
                  select(form.reconcileVolume || '', value => setField('reconcileVolume', value), (outline.volumes || []).map(v => [v.id, `${v.id} ${v.title}`])),
                  h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const value = await callChecked('volumeReconcile', { projectId, volumeId: form.reconcileVolume || '' }); setReviewCenter(previous => ({ ...previous, reconcile: value })); setNotice('卷末对账报告已保存：' + value.markdownPath); await refreshReviewCenter() } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '生成卷末对账表')
                ),
                rc.reconcile ? h('details', { open: true }, h('summary', null, `卷末对账：${rc.reconcile.volumeTitle}（${rc.reconcile.markdownPath}）`), h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px' } }, rc.reconcile.markdown)) : null,
                h('h3', { className: 'nml-section-title' }, '结局前伏笔检查'),
                h('div', { className: 'nml-tools-row' },
                  h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: form.endingWithAi === true, onChange: event => setField('endingWithAi', event.target.checked) }), h('span', null, '同时让策划生成回收建议（提案，不改伏笔台账）')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const value = await callChecked('endingForeshadowCheck', { projectId, withAi: form.endingWithAi === true }); setReviewCenter(previous => ({ ...previous, ending: value })); setNotice('结局前伏笔检查报告已保存：' + value.markdownPath); await refreshReviewCenter() } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '运行结局前伏笔检查')
                ),
                rc.ending ? h('div', { className: 'nml-notice' },
                  h('div', null, `总数 ${rc.ending.counts.total} · 未收 ${rc.ending.counts.active} · 过期 ${rc.ending.counts.overdue} · 已回收 ${rc.ending.counts.recovered} · 已废弃 ${rc.ending.counts.abandoned}`),
                  (rc.ending.active || []).map(row => h('div', { key: 'end-' + row.id }, `${row.overdue ? '⚠ ' : ''}${row.id} ${row['标题'] || ''}｜${row['状态']}｜计划回收 ${row['计划回收章'] || '未定'}｜${row['内容']}`, (row.warnings || []).length ? h('span', { className: 'nml-hint' }, ' — ' + row.warnings.map(w => w.message).join('；')) : null)),
                  rc.ending.aiPlan ? h('div', null, h('strong', null, 'AI 回收建议（提案，不是正典）：'), h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '12px' } }, rc.ending.aiPlan)) : null,
                  h('p', { className: 'nml-hint' }, '报告：' + rc.ending.markdownPath)
                ) : null,
                h('details', null, h('summary', null, `历史审稿/审计报告（${rc.reports.length}）`), rc.reports.slice(0, 30).map(report => h('div', { key: report.path, className: 'nml-source-meta' }, `${report.createdAt || ''} · ${report.type} · ${report.chapterId || report.volumeId || (report.range ? report.range.from + '–' + report.range.to : '')} · ${report.verdict || (report.valid ? 'valid' : 'invalid')} · ${report.path}`)))
              )
            }
            const renderDashboard = () => {
              if (!dashboard) return h('div', { className: 'nml-state' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: loadDashboard }, '加载可视化看板'))
              const p = dashboard.progress || {}
              const rel = dashboard.relationships || { nodes: [], edges: [] }
              const nodes = rel.nodes || []
              const edges = rel.edges || []
              const positions = {}
              nodes.forEach((node, index) => { const angle = (Math.PI * 2 * index) / Math.max(1, nodes.length) - Math.PI / 2; positions[node.id] = { x: 300 + 160 * Math.cos(angle), y: 170 + 115 * Math.sin(angle) } })
              const timelineEvents = (dashboard.timeline && dashboard.timeline.events) || []
              const storyOrdered = timelineEvents.slice().sort((a, b) => String(a.storyTime || a['故事时间'] || '').localeCompare(String(b.storyTime || b['故事时间'] || '')))
              const fgItems = (dashboard.foreshadowing && dashboard.foreshadowing.items) || []
              return h(Fragment, null,
                h('div', { className: 'nml-notice' }, `写作进度：${p.chapterCount || 0} 章 · 计划 ${p.plannedTotal || 0} 字 · 实际 ${p.actualTotal || 0} 字 · 完成度 ${p.percent || 0}% · 已定稿 ${(p.memory && p.memory.finalizedChapters) || 0} 章 · 正式摘要覆盖 ${Math.round(((p.memory && p.memory.summaryCoverage) || 0) * 100)}% · 伏笔未收 ${(dashboard.foreshadowing && dashboard.foreshadowing.active) || 0}（过期 ${(dashboard.foreshadowing && dashboard.foreshadowing.overdue) || 0}）`),
                h('div', { style: { height: '10px', background: 'var(--nml-border)', borderRadius: '5px', overflow: 'hidden' } }, h('div', { style: { width: Math.min(100, p.percent || 0) + '%', height: '100%', background: 'var(--nml-accent)' } })),
                h('p', { className: 'nml-hint' }, '以下均为脚本读取 MD/CSV 后的客观统计，不是模型主观评分。'),
                h('h3', { className: 'nml-section-title' }, `角色关系图（${nodes.length} 人 · ${edges.length} 条关系）`),
                h('svg', { viewBox: '0 0 600 340', style: { width: '100%', height: 'auto', display: 'block', background: 'var(--nml-surface)', borderRadius: '8px' } },
                  edges.map((edge, index) => { const a = positions[edge.source]; const b = positions[edge.target]; return a && b ? h('line', { key: 'edge-' + index, x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: 'var(--dsw-alias-border-l2)', strokeWidth: 1.3 }) : null }),
                  nodes.map(node => { const pos = positions[node.id]; return h('g', { key: 'node-' + node.id }, h('circle', { cx: pos.x, cy: pos.y, r: 22, fill: 'var(--nml-accent-soft)', stroke: 'var(--nml-accent)', strokeWidth: 1.5 }), h('text', { x: pos.x, y: pos.y + 4, textAnchor: 'middle', fontSize: '12', fill: 'var(--nml-text)' }, node.name)) })
                ),
                edges.length ? h('div', null, edges.map((edge, index) => { const a = nodes.find(node => node.id === edge.source); const b = nodes.find(node => node.id === edge.target); return h('span', { key: 'edge-label-' + index, className: 'nml-badge', style: { margin: '2px' }, title: edge.evidence || '' }, `${a ? a.name : edge.source} — ${b ? b.name : edge.target}：${edge.label || '关系'}`) })) : h('p', { className: 'nml-hint' }, '尚未从角色关系中识别到已知角色之间的关系。'),
                h('h3', { className: 'nml-section-title' }, '时间线：叙述顺序 vs 故事时间'),
                h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } },
                  h('div', null, h('strong', null, '正文叙述顺序'), timelineEvents.map(event => h('div', { key: 'narr-' + event.id, className: 'nml-source-item' }, h('span', null, `${event.chapter || '—'} · ${event.title || event['标题'] || ''}`), h('span', { className: 'nml-source-meta' }, `故事时间：${event.storyTime || event['故事时间'] || '—'} · ${event.line || event['故事线'] || ''}`)))),
                  h('div', null, h('strong', null, '按故事时间对照'), storyOrdered.map(event => h('div', { key: 'story-' + event.id, className: 'nml-source-item' }, h('span', null, `${event.storyTime || event['故事时间'] || '未记时间'} · ${event.title || event['标题'] || ''}`), h('span', { className: 'nml-source-meta' }, `叙述顺序 ${event.narrativeOrder || event['叙述顺序'] || '—'} · ${event.chapter || '—'}`))))
                ),
                h('h3', { className: 'nml-section-title' }, `伏笔看板（未收 ${(dashboard.foreshadowing && dashboard.foreshadowing.active) || 0} · 已回收 ${(dashboard.foreshadowing && dashboard.foreshadowing.recovered) || 0}）`),
                fgItems.slice(0, 40).map(item => h('div', { key: 'fg-' + (item.id || item.title), className: 'nml-source-item' }, h('div', { className: 'nml-source-head' }, h('strong', null, `${item.id || ''} ${item.title || item['标题'] || item.content || ''}`), h('span', { className: 'nml-badge' }, item.status || item['状态'] || '—'), item.overdue ? h('span', { className: 'nml-badge' }, '⚠ 过期') : null), h('span', { className: 'nml-source-meta' }, item.plannedChapter || item['计划回收章'] ? `计划回收：${item.plannedChapter || item['计划回收章']} · ` : '' + (item.content || item['内容'] || '')))),
                h('h3', { className: 'nml-section-title' }, '章节进度'),
                (p.chapters || []).map(ch => h('div', { key: 'prog-' + ch.id, className: 'nml-source-item' }, h('div', { className: 'nml-source-head' }, h('strong', null, `${ch.id || ''} ${ch.title || ''}`), h('span', { className: 'nml-badge' }, ch.status || '')), h('span', { className: 'nml-source-meta' }, `计划 ${ch.plannedWords || ch.planned_words || 0} 字 · 实际 ${ch.actualWords || ch.actual_words || 0} 字 · ${ch.percent ?? 0}%`), h('div', { style: { height: '6px', background: 'var(--nml-border)', borderRadius: '3px', overflow: 'hidden' } }, h('div', { style: { width: Math.min(100, ch.percent || 0) + '%', height: '100%', background: 'var(--nml-accent)' } })))),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn', disabled: busy, onClick: loadDashboard }, '刷新看板'))
              )
            }
            const renderAnalysisExport = () => {
              const chapters = outline.chapters || []
              const selectedCh = chapters.find(ch => ch.id === form.analysisChapter)
              const versions = (selectedCh && selectedCh.versions) || []
              const a = analysis.result && analysis.result.analysis
              return h(Fragment, null,
                h('h3', { className: 'nml-section-title' }, '文本质量分析（脚本客观统计，任何模型评分不会混入）'),
                h('div', { className: 'nml-form-grid' },
                  field('章节', select(form.analysisChapter || '', value => { setField('analysisChapter', value); setField('analysisVersion', '') }, chapters.map(ch => [ch.id, `${ch.id} ${ch.title}`]))),
                  field('版本', select(form.analysisVersion || '', value => setField('analysisVersion', value), [['', '最新版本'], ...versions.map(v => [v, v])]))
                ),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy || !form.analysisChapter, onClick: async () => { setBusy(true); setError(''); try { const value = await callChecked('qualityAnalyze', { projectId, chapter: form.analysisChapter, version: form.analysisVersion || '' }); setAnalysis({ result: value }) } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '运行文本质量分析')),
                analysis.result ? h('div', { className: 'nml-notice' },
                  h('div', null, `${analysis.result.chapter} · ${analysis.result.version} · ${analysis.result.words || a.nonSpaceChars} 非空白字符`),
                  h('div', null, `段落 ${a.paragraphCount}（中位 ${a.paragraphLengthMedian} 字，最长 ${a.paragraphLengthMax}）· 句子 ${a.sentenceCount}（平均 ${a.sentenceLengthMean} 字，最长 ${a.sentenceLengthMax}）· 对话占比 ${((a.dialogueCharRatio || 0) * 100).toFixed(1)}%`),
                  h('div', null, `重复句 ${a.repeatedSentenceCount} · 重复短语 ${a.repeatedPhraseCount} · 过长句 ${a.overlongSentenceCount} · 过长段 ${a.overlongParagraphCount} · 中文旁半角标点 ${a.halfWidthPunctuationCount}`),
                  h('div', null, '高频词：' + (a.topWords || []).slice(0, 15).map(item => `${item.word || item.text}（${item.count}）`).join('、')),
                  (a.warnings || []).length ? h('div', null, '提醒：' + (a.warnings || []).map(item => typeof item === 'string' ? item : item.message || JSON.stringify(item)).join('；')) : null
                ) : null,
                h('h3', { className: 'nml-section-title' }, '稿件导出（TXT / Markdown / DOCX / EPUB，全部本地生成）'),
                h('div', { className: 'nml-form-grid' },
                  field('格式', select(exportState.format, value => setExportState(previous => ({ ...previous, format: value })), [['markdown', 'Markdown (.md)'], ['txt', 'TXT (.txt)'], ['docx', 'Word DOCX (.docx)'], ['epub', 'EPUB3 (.epub)']])),
                  field('限定卷（整卷可选）', select(exportState.volume, value => setExportState(previous => ({ ...previous, volume: value, chapter: '' })), [['', '全书'], ...(outline.volumes || []).map(v => [v.id, `${v.id} ${v.title}`])])),
                  field('限定章节（可选，优先于卷）', select(exportState.chapter, value => setExportState(previous => ({ ...previous, chapter: value })), [['', '不限章节'], ...chapters.map(ch => [ch.id, `${ch.id} ${ch.title}`])])),
                  field('作者署名（可选）', textInput(exportState.author, value => setExportState(previous => ({ ...previous, author: value })), 'EPUB/Word 元数据作者'))
                ),
                h('label', { className: 'nml-check' }, h('input', { type: 'checkbox', checked: exportState.includeUnfinalized, onChange: event => setExportState(previous => ({ ...previous, includeUnfinalized: event.target.checked })) }), h('span', null, '包含未验收草稿（默认只导出作者已验收定稿的版本；明确勾选才会导出最新未验收草稿）')),
                h('div', { className: 'nml-card-actions' }, h('button', { type: 'button', className: 'nml-btn nml-btn-primary', disabled: busy, onClick: async () => { setBusy(true); setError(''); setNotice(''); try { const value = await callChecked('bookExport', { projectId, format: exportState.format, volume: exportState.chapter ? '' : exportState.volume, chapterIds: exportState.chapter ? [exportState.chapter] : undefined, includeUnfinalized: exportState.includeUnfinalized, author: exportState.author || '' }); const binary = atob(value.base64); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i); const blob = new Blob([bytes], { type: value.mimeType }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = value.fileName; document.body.appendChild(link); link.click(); document.body.removeChild(link); setTimeout(() => URL.revokeObjectURL(url), 5000); setExportState(previous => ({ ...previous, result: { fileName: value.fileName, bytes: value.bytes, chapters: value.chapterCount, chars: value.charCount, format: value.format } })); setNotice(`已生成并下载：${value.fileName}（${value.chapterCount} 章，${value.chars} 字，${value.bytes} 字节）`) } catch (err) { setError(errorText(err, '')) } finally { setBusy(false) } } }, '导出并下载')),
                exportState.result ? h('p', { className: 'nml-hint' }, `最近导出：${exportState.result.fileName} · ${exportState.result.format} · ${exportState.result.chapters} 章 · ${exportState.result.chars} 字 · ${exportState.result.bytes} 字节`) : null,
                h('p', { className: 'nml-hint' }, '版本对比：请到「正文版本」选择章节，切换版本查看，再选择对比版本点击“比较”。')
              )
            }
            const renderBody = () => {
              if (tab === 'overview') return renderOverview()
              if (tab === 'premise') return renderPremise()
              if (tab === 'characters') return renderCharacters()
              if (tab === 'world') return renderWorld()
              if (tab === 'outline') return renderOutline()
              if (tab === 'drafts') return renderDrafts()
              if (tab === 'memory') return renderMemory()
              if (tab === 'recommend') return renderRecommend()
              if (tab === 'skills') return renderSkills()
              if (tab === 'workbench') return renderWorkbench()
              if (tab === 'review') return renderReviewAudit()
              if (tab === 'dashboard') return renderDashboard()
              if (tab === 'analysis') return renderAnalysisExport()
              if (tab === 'style') return h(StyleCenter, { projectId, chapters: outline.chapters || [], callChecked, setError, setNotice })
              return renderOverview()
            }
            body = h(Fragment, null,
              error ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
              notice ? h('div', { className: 'nml-notice', role: 'status' }, notice) : null,
              ['outline', 'characters', 'world'].includes(tab)
                ? null
                : h('div', { className: 'nml-page-head' },
                    h('div', null, h('h3', { className: 'nml-page-title' }, STUDIO_TAB_LABELS[tab] || activeGroup.label))
                  ),
              renderBody()
            )
          } else if (view === 'project') {
            body = h(Fragment, null,
              error ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
              h('div', { className: 'nml-state' },
                h('h3', { className: 'nml-state-title' }, busy ? '正在打开作品…' : '没能打开这个作品'),
                busy ? null : h('button', { type: 'button', className: 'nml-btn', onClick: openLibrary }, '← 返回作品列表')
              )
            )
          } else {
            body = h(Fragment, null,
              error ? h('div', { className: 'nml-error', role: 'alert' }, error) : null,
              notice ? h('div', { className: 'nml-notice', role: 'status' }, notice) : null,
              renderLibrary()
            )
          }

          return h('div', { className: 'nml-root nml-studio-root' },
            h('style', null, CSS),
            h('header', { className: 'nml-header' },
              h('div', { className: 'nml-title-row' },
                h(NovelIcon, { size: 20 }),
                h('h2', { className: 'nml-title' }, tt('studio.tabTitle')),
                view === 'project' && data.project
                  ? null
                  : h('span', { className: 'nml-count' }, `${orderedProjects.length} 部作品`)
              ),
              view === 'project' && data.project ? h(Fragment, null,
                h('div', { className: 'nml-project-bar' },
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: openLibrary, title: '返回作品列表' }, '← 全部作品'),
                  orderedProjects.length > 0
                    ? h('select', { className: 'nml-select nml-project-select', value: projectId, disabled: busy, 'aria-label': '切换作品', onChange: event => { if (event.target.value !== projectId) enterProject(event.target.value) } },
                        orderedProjects.map(item => h('option', { key: item.id, value: item.id }, `${item.title}${item.genre ? ' · ' + item.genre : ''}`))
                      )
                    : h('span', { className: 'nml-hint' }, data.project.title),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, onClick: refreshProjects }, tt('header.refresh')),
                  h('button', { type: 'button', className: 'nml-btn nml-btn-small', disabled: busy, 'aria-expanded': toolsOpen, onClick: () => setToolsOpen(value => !value) }, toolsOpen ? '收起工具' : '更多工具')
                ),
                toolsOpen ? h('div', { role: 'menu', 'aria-label': '更多工具', style: { display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '8px', border: '1px solid var(--nml-border)', borderRadius: '10px', background: 'var(--nml-surface-2)' } },
                  STUDIO_TOOL_ITEMS.map(item => h('button', {
                    key: 'studio-tool-' + item.key,
                    type: 'button',
                    role: 'menuitem',
                    disabled: busy,
                    'aria-pressed': item.tab ? tab === item.tab : undefined,
                    className: 'nml-btn nml-btn-small',
                    onClick: () => {
                      if (item.backup) { setToolsBackupOpen(true); setToolsOpen(false); return }
                      setTab(item.tab); closeEditor(); setError(''); setToolsOpen(false)
                    },
                  }, item.label))
                ) : null,
                STUDIO_TOOL_TABS.includes(tab)
                  ? h('div', { className: 'nml-subtabs', role: 'tablist', 'aria-label': '更多工具' },
                      h('span', { className: 'nml-hint' }, `更多工具 · ${STUDIO_TAB_LABELS[tab] || ''}`),
                      h('button', { type: 'button', className: 'nml-subtab', disabled: busy, onClick: () => { setTab('workbench'); closeEditor(); setError('') } }, '返回创作工作台')
                    )
                  : h(Fragment, null,
                      h('div', { className: 'nml-studio-groups', role: 'tablist', 'aria-label': '作品内栏目' },
                        STUDIO_GROUPS.map(group => h('button', {
                          key: 'studio-group-' + group.key,
                          type: 'button',
                          role: 'tab',
                          'aria-selected': activeGroup.key === group.key,
                          className: 'nml-primary-tab',
                          disabled: busy,
                          onClick: () => goGroup(group.key),
                        }, group.label))
                      ),
                      h('div', { className: 'nml-subtabs', role: 'tablist', 'aria-label': activeGroup.label + '栏目' },
                        activeGroup.tabs.map(([key, label]) => h('button', {
                          key: 'studio-subtab-' + key,
                          type: 'button',
                          role: 'tab',
                          'aria-selected': tab === key,
                          className: 'nml-subtab',
                          disabled: busy,
                          onClick: () => { setTab(key); closeEditor(); setError('') },
                        }, label))
                      )
                    ),
                toolsBackupOpen ? h(SettingsDrawer, { sessionId, onClose: () => setToolsBackupOpen(false) }) : null
              ) : null
            ),
            h('div', { className: 'nml-scroll', ref: undefined },
              busy && !(view === 'project' && !data.project) ? h('div', { className: 'nml-hint' }, '正在读取/保存…') : null,
              body
            )
          )
        }

        const MoxiaWorkspace = ({ sessionId, t: tt }) => {
          const [section, setSection] = useState('studio')
          const [studioMounted, setStudioMounted] = useState(true)
          const [settingsOpen, setSettingsOpen] = useState(false)
          const selectSection = next => {
            if (next === 'studio') setStudioMounted(true)
            setSection(next)
          }
          const navButton = (key, label) => h('button', {
            key: 'section-' + key,
            type: 'button',
            role: 'tab',
            'aria-selected': section === key,
            className: 'nml-primary-tab',
            onClick: () => selectSection(key),
          }, label)
          return h('div', { className: 'nml-root' },
            h('style', null, CSS),
            h('div', { style: { display: 'flex', alignItems: 'stretch', flex: 'none', borderBottom: '1px solid var(--nml-border)', background: 'var(--dsw-alias-bg-base)' } },
              h('nav', { className: 'nml-primary-nav', role: 'tablist', 'aria-label': tt('nav.label'), style: { flex: '1 1 auto', minWidth: 0, borderBottom: 'none' } },
                navButton('studio', tt('nav.studio')),
                navButton('materials', tt('nav.materials')),
              ),
              h('div', { style: { display: 'flex', alignItems: 'center', padding: '0 12px' } },
                h('button', { type: 'button', className: 'nml-btn nml-btn-small', 'aria-expanded': settingsOpen, title: '数据与备份设置', onClick: () => setSettingsOpen(value => !value) }, '设置')
              )
            ),
            h('div', { className: 'nml-primary-body', role: 'tabpanel', style: section === 'materials' ? undefined : { display: 'none' } },
              h(Body, { sessionId, t: tt }),
            ),
            studioMounted
              ? h('div', { className: 'nml-primary-body', role: 'tabpanel', style: section === 'studio' ? undefined : { display: 'none' } },
                h(StudioBody, { sessionId, t: tt }),
              )
              : null,
            settingsOpen ? h(SettingsDrawer, { sessionId, onClose: () => setSettingsOpen(false), onGoMaterials: () => selectSection('materials') }) : null,
          )
        }

        ctx.effect(() => {
          const disposeLocale = ctx.locale.register(NS, { zh: ZH, en: EN })
          const disposeType = ctx.sidebarRightTabs.register({
            id: ID,
            kind: KIND,
            title: () => t('tab.title'),
            guide: [{
              id: 'novel-materials',
              order: 40,
              title: () => t('tab.title'),
              description: () => t('guide.description'),
              icon: NovelIcon,
            }],
          })
          const disposeBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: ID,
            locale: NS,
          }, MoxiaWorkspace))
          const disposeTitle = ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: ID,
            locale: NS,
          }, Title))
          // Close tabs opened by the former separate 作品管理 tab kind so upgrades leave no dead tab behind.
          const legacyKind = PACKAGE + ':workspace'
          for (const tab of ctx.sidebarRight.openTabs.getSnapshot()) {
            if (tab.kind !== legacyKind) continue
            try {
              ctx.sidebarRight.closeIn(tab.sessionId, tab.tabId)
            } catch (error) {
              console.warn('[novel-materials] could not close the legacy studio tab:', error)
            }
          }
          return () => {
            const openTabs = ctx.sidebarRight.openTabs.getSnapshot()
            for (const tab of openTabs) {
              if (tab.kind !== KIND) continue
              try {
                ctx.sidebarRight.closeIn(tab.sessionId, tab.tabId)
              } catch (error) {
                console.warn('[novel-materials] could not close its right-sidebar tab:', error)
              }
            }
            disposeTitle()
            disposeBody()
            disposeType()
            disposeLocale()
          }
        }, 'novel-materials: right-sidebar tab and registration')
      },
    }
  },
})
