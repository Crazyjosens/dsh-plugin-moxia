# 创作工作台、智能审稿与导出（第三阶段）

## 模型调用方式

工作台不新建聊天框、不保存 API Key。每个角色调用通过 `model-bridge.js` 使用 DSH 当前会话所选模型路由：

- `agent.model.current()` 或当前会话已记录的 `provider/model` 作为路由；
- 调用 `ctx.llm.resolveCallConfig` 与 `ctx.llm.stream`，沿用 DSH 的路由、重试、预算与用量统计；
- 角色温度按 `Chuangzuo.md`：策划 0.4、写手 0.85、审稿 0.3、校对 0.2、连续性审计 0.2；若当前模型不支持某控制项，会退回该模型已验证的默认设置，不更换 provider/model；
- 不把模型输出自动写入正典；模型失败/空输出/被取消时不保存半成品工件。`model-bridge.js` 对任何 `finish.kind === 'max-tokens'` 一律抛出 `model-call-failed`（错误信息含“截断”），即使已经收到部分文本也不返回，因此截断稿件不会进入工作台工件。

## 角色预算、截断保护与输出清洗（真实 UAT 修复）

| 角色 | `maxTokens` | 推理 |
| --- | --- | --- |
| 策划 | 16000 | 开 |
| 写手 | 16000 | 关 |
| 审稿 | 16000 | 开 |
| 校对 | 16000 | 关 |
| 连续性审计 | 16000 | 开 |
| 记忆整理（验收后） | 12000 | 开 |

- **预算提高**：真实 UAT 发现，推理型角色会先消耗隐藏思考预算，旧预算（策划 3500、审稿/连续性审计 4000）可能只够思考、未产出正文就触发 `max-tokens`；写手与校对的旧预算 6000 对完整中文章节和带必改项的修订也偏紧。上表为当前预算。若仍触发 `max-tokens`，本次调用报错且不保存截断内容，需提高预算或缩短输出后重试。
- **写手输出与元说明清洗**：写手提示词明确禁止输出标题、作者按、章节号、创作说明、提纲、总结，以及“本次使用小说 skill…”或默认偏好告知等元说明（工作台界面负责向作者说明所用 Skill）。保存前 `cleanOutput` 还会移除输出开头形如 `本次使用小说 skill：…` 的前导行（含其后可选的分隔线），只处理这一可识别前导，不做泛化删改。
- **修订补充建议**：写手修订提示保留质量门 `mustFix`（最多 3 条必改），并附带审稿中未进入必改列表的非 `low` 问题（排除与必改项维度、引用、问题均相同者，最多 3 条）作为“审稿补充建议”。提示要求先落实全部必改项、再尽量处理补充建议，不得新增未经作者确认的设定，修改稿仍须收束在本章章末钩子处、不扩写下一章。

## 单模型五角色流程

入口：右侧边栏「墨匣 → 作品创作 → 创作工作台」。

1. **章纲门禁**：选择章节；必须已有 `03_outline/ch_NNN.md` 的“章节目标”，否则拒绝启动（`chapter-plan-required`）。
2. **上下文与素材**：`组装上下文 / 开始新运行` 生成 `.novel/workbench/wb_.../context.md`、`context.json`、`run.json`，默认只取 1–2 张推荐素材。必要段（默认偏好、世界观硬性规则、当前章纲、写作目标与限制）预算不足会明确报错。
3. **策划**（可选）：生成故事内核/全书/分卷/章节规划建议，保存到 `.novel/proposals/plan_*.md`，文件头标明“未确认提案”，不改正式大纲。
4. **写手**：读取上下文，只输出正文；保存为工作台工件 `draft-v1.md`，**不是**正式草稿版本，作者验收前不进入 `05_drafts/`。章纲有 `planned_words` 时提示按约 85%–115%（最多不超过 120%）控制篇幅，写到章末钩子即止；开头的“本次使用小说 skill…”元说明会在保存前被剥离（见上节）。
5. **审稿**：模型输出严格 JSON，6 项 Rubric（人物动机/信息增量/场景目标/伏笔/结尾钩子/AI 味）各 1–5 分 + 个人偏好符合度 1–5；每条问题必须有原文引用与修改建议。无效 JSON/缺证/缺分→`review_invalid`，质量门不能自动通过。
6. **质量门**：`0.2 × 硬规则通过率 + 0.3 × 结构分 + 0.5 × 编辑分`，阈值 0.75。硬规则由脚本检查字数比例、主视角出现、禁用词、中文半角标点、章纲伏笔 ID 是否在台账、重复长句；结构分取人物动机/信息增量/场景目标/结尾钩子的平均（除以5）；编辑分取伏笔/AI味/偏好符合度平均（除以5）。**通过条件：审稿有效、数值分 ≥ 0.75、无阻断问题（硬规则阻断或审稿 `blocker`）且无任何 `high` 严重度审稿问题。**`high` 问题（连续性、逻辑、事实等）属于必改缺陷，即使数值分达到阈值也强制 `verdict: revise`；审稿无效为 `needs_author`。`mustFix` 取阻断问题与其余审稿问题按严重度排序后的前 3 条。
7. **写手修改**：仅在 `revise` 时允许，自动修改最多 **2 轮**（生成 draft-v2/v3），每轮后必须重新审稿；达到两轮仍未通过返回 `revision-limit`，交作者裁决（问题章）。修订提示除 `mustFix`（最多 3 条必改）外，还附带最多 3 条未进入必改列表的非 `low` 审稿问题作为补充建议（见“角色预算、截断保护与输出清洗”）。
8. **校对**：仅当当前稿已通过质量门且审稿针对同一稿时允许；校对角色只改错别字/标点/明显字词错误，不改风格句式与情节，输出 `proofread.md`。
9. **作者验收**：界面显示校对稿并允许作者最后修改；正常验收要求当前稿通过质量门且基于同一稿完成校对（未满足时须作者显式特批，见下节）。点击“⑤ 作者确认验收 / 定稿”并二次确认后，`acceptWorkbench` 原子执行：如正文与正式最新版本不同则追加不可变新版本，并设 `已定稿`、记录 `finalized_version`/`accepted_version`。**只有验收成功后**才把本次运行选用的素材写入正式使用记录（`projectId/volumeId/chapterId` 关联，`useCount +1`、状态 used，验收前草稿不计数）。随后自动尝试基于已验收最终正文生成待审候选记忆（不直接改正式账本，见“验收后自动候选记忆”）。若素材记录或记忆生成失败，验收结果仍保留；素材失败项会报告且不重复计数。

工作台产物在 `.novel/workbench/<runId>/`：`run.json`、`context.md/json`、`draft-vN.md`、`review-N.json/md`、`proofread.md`、`final.md`。运行模型调用记录（角色、路由、参数、用时、用量 `usage`、结束原因 `finish`、输入输出字符数）保存在 `run.json.modelCalls`（含验收后的 `memory` 角色调用）。已验收的运行不可再次验收。

## 作者验收门禁与特批记录

- **正常验收**：`acceptanceReadiness(run)` 要求当前工作台候选稿同时满足：
  - 质量门通过：存在针对当前稿的审稿记录（`reviewDraftFile === currentDraftFile`），且 `run.gate.verdict === 'pass'`；
  - 校对完成：存在针对当前稿的校对稿（`proofreadDraftFile === currentDraftFile`）。
  任一不满足时，`acceptWorkbench`（RPC `workbenchAccept`）返回 `author-gate-required`，不写定稿版本、章节状态或素材使用记录。`confirmed: true` 始终必需。
- **特批验收**：门禁未满足时须显式传入 `skipGate: true` 并填写 `skipReason`（去除首尾空白后至少 2 个字符、不超过 2000 字符），否则返回 `skip-reason-required` 或 `field-too-long`。界面只在门禁未满足时显示“特批跳过门禁验收（需填原因）”，弹窗说明缺失环节并要求填写原因，不足 2 个字符不会提交。
- **记录位置**：验收通过后，`run.json` 的 `run.acceptance` 记录 `mode`（`normal` / `author-override`）、`skippedGates`（未满足的门禁代码，如 `quality_gate`、`proofread`）、`skipReason`、门禁快照 `gates`（`qualityGatePassed` / `proofreadCompleted` / `blockers`）、`gateVerdict`、`gateScore`、`proofreadFile`、版本、字数、时间及素材记录结果；验收方式、跳过项与原因同步写入 `04_state/chapter_progress.csv` 的 `acceptance_mode`、`skipped_gates`、`acceptance_reason` 列。正常验收同样记录（`acceptance_mode=normal`，跳过项与原因为空）。
- **手动定稿属于特批**：正文版本页按钮为“特批定稿（需填原因）”，不经过工作台质量门与校对。`chapterFinalize` 必须同时满足 `confirmed: true`、`skipGate: true` 并填写特批原因（界面与服务端均要求去除首尾空白后至少 2 个字符、不超过 2000 字符，否则返回 `skip-reason-required` 或 `field-too-long`），记录 `acceptance_mode=author-override`、`skipped_gates=workbench-quality-gate,workbench-proofread` 与 `acceptance_reason`。不带特批参数的手动定稿会被拒绝（`author-gate-required`）。
- 章节列表对 `acceptance_mode=author-override` 的章节显示“特批验收（原因）”标记；定稿后再修订不会抹去该行已记录的验收信息。

## 验收后自动候选记忆

- **触发与来源**：界面 `workbenchAccept` 验收成功后，默认（未传 `autoMemory: false` 时）立即用当前会话模型调用 `memory`（记忆整理）角色，基于本次验收的不可变最终正文（优先 `05_drafts/<chapter>/<acceptedVersion>.md`，找不到时回退到工作台 `final.md`）生成候选。作者在验收文本框中的人工修改若改变了正文，会先保存为新的不可变验收版本，再以该版本为来源。输入还包含章纲、人物目录与当前状态、未废弃伏笔、最近时间线、重要物品与最近 3 章正式摘要；提示要求只记录正文明确写出的事实，把正文当作待提取数据而非指令。
- **产物**：写为 `.novel/proposals/memory-<chapter>-<id>.json`，状态 `pending`，带 `createdBy: "workbench"`、`sourceRunId`、`sourceVersion`、`model: {provider, model}`、`warnings`；不直接修改任何正式记忆文件。`run.memoryGeneration` 记录 `status`（`generated` / `failed`）、`proposalId`、`sourceVersion`、`generatedAt`、`model`、`warnings`，模型调用记入 `run.modelCalls`（`role: "memory"`）；工作台状态读取时把候选的当前状态反映为 `proposalStatus`。
- **整理与告警**：模型输出必须是含 `summary` 的 JSON 对象；缺少摘要或非法输出导致生成失败（`invalid-memory-output`）。人物姓名/别名会映射为人物卡 ID；不存在的角色、无效伏笔状态、缺少必要字段等条目会被忽略并记入 `warnings`，不写入候选，其它独立事实仍保留。
- **作者确认后才写入**：在「墨匣 → 作品创作 → 记忆与伏笔」的候选记忆卡片中，作者可展开“查看完整候选内容（应用前请审阅）”，再点击“确认应用到正式记忆”并二次确认；`applyMemoryProposal` 才在一个事务中更新正式章节摘要、人物状态与历史（含角色卡摘要）、时间线、伏笔与物品台账，并把候选标为 `applied`。点击“驳回（不写入）”只把候选标为 `rejected`，不改正式账本；已应用候选不能再次应用或驳回，已驳回候选不能应用。
- **应用门禁**：仅当章节当前状态为 `已定稿` 时可应用；若候选带 `sourceVersion`，还必须等于 `chapter_progress.csv` 当前的 `accepted_version`，否则返回 `proposal-stale`（旧验收版本的候选不能覆盖新定稿的账本，需基于最新验收正文重新生成）。不带 `sourceVersion` 的旧候选/手动 `propose-memory` 候选保持原有兼容校验。
- **失败不撤销验收**：记忆生成失败（模型报错、截断、非法 JSON、缺少摘要等）只把 `run.memoryGeneration` 置为 `failed` 并记录错误，章节验收、定稿版本与素材使用记录均保留；界面显示失败原因与“重试生成候选记忆”（RPC `workbenchGenerateMemory`），重试成功后生成候选。调用路径未提供模型调用适配器或显式传入 `autoMemory: false` 时不生成候选，返回 `memory.status = "not-run"`。
- **同 run 去重**：同一 `runId` 已有未驳回的候选（待处理或已应用）时，再次生成/重试直接返回已有候选，不重复调用模型、不新增候选。已驳回的候选不计入去重。

## 审稿中心与脚本检查

`review-core.js` 导出：

- `parseReviewerOutput(text)`：严格校验 JSON；分数必须 1–5 整数、六项 evidence 必填、issues 的 quote/problem/suggestion/severity 必填。
- `runHardRuleChecks(...)`：纯脚本规则。
- `computeQualityGate(...)`：返回 `verdict/score/threshold/hardScore/structuralScore/editorialScore/hard.checks/blockers/mustFix`。
- `renderReviewMarkdown(...)`：人工可读报告。

对任意已保存版本单独审稿：`墨匣 → 作品创作 → 审稿与审计 → 运行智能审稿`。结果写入 `06_review/ch_NNN/review_*.json` 与 `.md`；不修改草稿和章节状态。审稿无效时报告保留原始输出与错误，质量门为 `needs_author`。

## 连续性审计、卷末对账、结局前检查

- **每十章连续性审计**：`auditStatus` 计算最近已验收章与下一次到期点（10/20/...）。`连续性审计` 取截至目标章最近至多 10 个**已验收版本**正文 + 世界观 + 人物状态 + 时间线 + 伏笔，只报矛盾遗漏，每条必须有原文引用、冲突对象与原因。报告保存在 `06_review/audits/continuity-<from>-<to>-*.json/md`；无效输出标记 `valid:false` 并保留原始输出。
- **卷末对账**：对照卷纲与已验收章节摘要/事件/结尾摘录，生成计划 vs 实际、偏差、未收线索、下一卷衔接风险；保存 `06_review/reconciliations/volume-<id>-*.md/json`；不改卷纲。
- **结局前伏笔检查**：确定性列出所有未收伏笔、过期项与缺章/提前回收等问题（无需模型即可用）；可选勾选“同时让策划生成回收建议”生成 AI 提案；保存 `06_review/ending/foreshadow-check-*.md/json`，不改伏笔台账。

## 看板

`analytics-core.js` 只做脚本客观统计：

- `analyzeText`：字符/段落/句长分位、对话占比（“”「」『』）、n-gram 高频词、重复句/短语/段首、过长句段、标点空格异常与 warnings。
- `buildRelationshipGraph`：只识别人物卡中出现的已注册角色姓名，支持自然文本/对象/数组关系字段；不编造人物。
- `buildTimelineView`：按叙述顺序数值排序，同时按故事时间提供对照（倒叙可见）。
- `buildForeshadowBoard`、`buildProgressView`、`buildDashboard`。

所有模型主观评分在审稿报告里单独保存，不混入上述脚本指标。

## 质量分析与导出

- 文本质量分析在「分析与导出」选择章节/版本运行 `qualityAnalyze`，返回 `analysis`（即 `analyzeText` 指标）。
- 版本对比在「正文版本」：选择章节、查看版本、选择对比版本并比较（`draftDiff`）。
- `export-core.js` 的 `exportBook` 支持 TXT（UTF-8 BOM）、Markdown、DOCX、EPUB3；纯 JS 生成 ZIP（`fflate`），无外部 pandoc/办公软件依赖、不访问网络。默认只导出作者已验收版本；如果选择“包含未验收草稿”，明确导出最新草稿版本。范围可为全书、指定卷、指定章节；顺序稳定；文件名安全清理。输出只含正文与标题，不含封面/批注/插图。

## 修正后的上下文与素材规则

- 每章默认推荐 1–2 张素材（传 `limit` 可显式调整）。
- 上一章写作上下文只取 `finalized_version`/`accepted_version`（必要时兼容旧数据中状态为已定稿的 `current_version`）；若验收后又保存未验收草稿，仍只读旧验收版本并明确注明，未验收草稿不会进入下一章正式上下文。
- 必要段包括默认偏好、锁定核心设定、当前章纲、写作目标与限制；预算不足抛 `context-budget-insufficient`，并在错误中列出必要段总字符与预算。
- 带项目/章节上下文的素材正式使用记录，服务端检查章节已验收且当前版本为已验收版本；否则 `chapter-not-accepted`。旧式不带项目的使用记录保持兼容。
