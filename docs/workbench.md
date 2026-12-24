# 创作工作台、智能审稿与导出（第三阶段）

## 模型调用方式

工作台不新建聊天框、不保存 API Key。每个角色调用通过 `model-bridge.js` 使用 DSH 当前会话所选模型路由：

- `agent.model.current()` 或当前会话已记录的 `provider/model` 作为路由；
- 调用 `ctx.llm.resolveCallConfig` 与 `ctx.llm.stream`，沿用 DSH 的路由、重试、预算与用量统计；
- 角色温度按 `Chuangzuo.md`：策划 0.4、写手 0.85、审稿 0.3、校对 0.2、连续性审计 0.2；若当前模型不支持某控制项，会退回该模型已验证的默认设置，不更换 provider/model；
- 不把模型输出自动写入正典；模型失败/空输出/被取消时不保存半成品工件。

## 单模型五角色流程

入口：右侧边栏「作品管理 → 创作工作台」。

1. **章纲门禁**：选择章节；必须已有 `03_outline/ch_NNN.md` 的“章节目标”，否则拒绝启动（`chapter-plan-required`）。
2. **上下文与素材**：`组装上下文 / 开始新运行` 生成 `.novel/workbench/wb_.../context.md`、`context.json`、`run.json`，默认只取 1–2 张推荐素材。必要段（默认偏好、世界观硬性规则、当前章纲、写作目标与限制）预算不足会明确报错。
3. **策划**（可选）：生成故事内核/全书/分卷/章节规划建议，保存到 `.novel/proposals/plan_*.md`，文件头标明“未确认提案”，不改正式大纲。
4. **写手**：读取上下文，只输出正文；保存为工作台工件 `draft-v1.md`，**不是**正式草稿版本，作者验收前不进入 `05_drafts/`。
5. **审稿**：模型输出严格 JSON，6 项 Rubric（人物动机/信息增量/场景目标/伏笔/结尾钩子/AI 味）各 1–5 分 + 个人偏好符合度 1–5；每条问题必须有原文引用与修改建议。无效 JSON/缺证/缺分→`review_invalid`，质量门不能自动通过。
6. **质量门**：`0.2 × 硬规则通过率 + 0.3 × 结构分 + 0.5 × 编辑分`，阈值 0.75。硬规则由脚本检查字数比例、主视角出现、禁用词、中文半角标点、章纲伏笔 ID 是否在台账、重复长句；结构分取人物动机/信息增量/场景目标/结尾钩子的平均（除以5）；编辑分取伏笔/AI味/偏好符合度平均（除以5）。有阻断问题或分数低于阈值 → `revise`。
7. **写手修改**：仅在 `revise` 时允许，自动修改最多 **2 轮**（生成 draft-v2/v3），每轮后必须重新审稿；达到两轮仍未通过返回 `revision-limit`，交作者裁决（问题章）。
8. **校对**：仅当当前稿已通过质量门且审稿针对同一稿时允许；校对角色只改错别字/标点/明显字词错误，不改风格句式与情节，输出 `proofread.md`。
9. **作者验收**：界面显示校对稿并允许作者最后修改；点击“作者确认验收/定稿”并二次确认后，`acceptWorkbench` 原子执行：如正文与正式最新版本不同则追加不可变新版本，并设 `已定稿`、记录 `finalized_version`/`accepted_version`。**只有验收成功后**才把本次运行选用的素材写入正式使用记录（`projectId/volumeId/chapterId` 关联，`useCount +1`、状态 used，验收前草稿不计数）。若素材记录失败，验收结果仍保留并报告失败项，不重复计数。

工作台产物在 `.novel/workbench/<runId>/`：`run.json`、`context.md/json`、`draft-vN.md`、`review-N.json/md`、`proofread.md`、`final.md`。运行模型调用记录（角色、路由、参数、用时、用量、输入输出字符数）保存在 `run.json.modelCalls`。已验收的运行不可再次验收。

## 审稿中心与脚本检查

`review-core.js` 导出：

- `parseReviewerOutput(text)`：严格校验 JSON；分数必须 1–5 整数、六项 evidence 必填、issues 的 quote/problem/suggestion/severity 必填。
- `runHardRuleChecks(...)`：纯脚本规则。
- `computeQualityGate(...)`：返回 `verdict/score/threshold/hardScore/structuralScore/editorialScore/hard.checks/blockers/mustFix`。
- `renderReviewMarkdown(...)`：人工可读报告。

对任意已保存版本单独审稿：`作品管理 → 审稿与审计 → 运行智能审稿`。结果写入 `06_review/ch_NNN/review_*.json` 与 `.md`；不修改草稿和章节状态。审稿无效时报告保留原始输出与错误，质量门为 `needs_author`。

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
