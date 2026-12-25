# 创作工作台、智能审稿与导出（第四轮）

> 本文对应墨匣第四轮的“三模式 + 动态审稿 + 最小修改 + 异步候选记忆”。规则依据是工作区 `Chuangzuo.md`（尤其 §2.1）；字段、状态与错误码以插件源码及当前界面为准。旧版“默认三稿/重写全文”“验收时立即同步生成候选记忆”的描述已废止。

> **2026-12 更新（第五轮，优先于下文旧表述）**：质量门降级为参考证据。正常验收**只拦本地确定性硬错误**（元文本乱入、截断、占位符、格式损坏）；6 项评分合成、0.75 阈值、AI 味指数与风格漂移分数仍可计算并存进运行证据，但不再展示总分、不再阻断验收。`fast` 默认路径改为“写手生成 → 本地确定性硬检 → 候选取回作者”；`review` / `revise` / `proofread` 三个动作保留但**不再自动排队**，由作者按需点击（不先审稿也能用作者修改要求直接触发 `revise`）。校对不再是验收前置条件；若运行过校对，校对稿成为验收默认文本并单独做硬检。界面一级页签收敛为「作品创作、素材库」，设置收在右上角；看板、关系图、时间线、AI 味/文风、评分与审稿、审计、备份恢复收进作品创作下的“更多工具”抽屉。下文涉及“必须先过质量门/完成校对”的段落按本节理解。

## Agent 工具与草稿来源（AI 供稿模式）

DSH Host 通过 `moxia-tools.js` 注册五个 Agent 工具，和右侧工作台共用 `workbench-core.js` 的同一批函数与 `.novel/workbench/wb_.../` 运行文件，不另建存储：

| 工具 | 用途 |
| --- | --- |
| `moxia_list_projects` | 只读列出项目 `id / title / chapterCount / nextChapter?`，用于定位 `projectId` 与待写章节。 |
| `moxia_workbench_start` | 组装上下文、推荐素材并创建运行；`draftSource` 默认 `workbench`，可显式设为 `agent`。不调用模型、不写正式草稿。 |
| `moxia_workbench_step` | 执行 `write / review / revise / proofread` 之一，复用当前会话模型路由并透传 `exec.signal`；`draftSource=agent` 的运行会拒绝 `write`（`agent-draft-source`），且不调用模型。 |
| `moxia_workbench_status` | 只读返回阶段、模式、草稿来源、活动调用、本地确定性硬检结果、审稿证据摘要（仅供参考、不阻断）、`acceptanceReadiness`、当前候选稿路径、推荐素材与最近审稿建议；不回传整章正文。 |
| `moxia_workbench_submit_draft` | AI 供稿模式（`draftSource=agent`）提交纯小说正文，写入新的不可变 `draft-vN.md`；最多 30000 字符。 |

- **草稿来源**：`run.draftSource` 取 `workbench`（默认，工作台写手）或 `agent`（当前 AI 供稿）。`startWorkbench`、RPC `workbenchStart`、工具 `moxia_workbench_start` 均支持该字段；旧运行缺少该字段时按 `workbench` 处理。
- **AI 供稿流程**：`moxia_workbench_start(draftSource:"agent")` → AI 用 `project-tool context` 读上下文后写正文 → `moxia_workbench_submit_draft`（提交即做本地硬检）→ 作者在界面读稿后接受，或按需要求 `review` / `revise` / `proofread`。审稿、校对不再自动排队；`review` 前 `modelCallCount` 保持 0，不再有写手调用。
- **提交校验与版本**：正文 trim 后必须非空、最多 30000 字符；拒绝 Markdown 标题行、代码围栏、`【写作说明】`/`[写作说明]` 等明显元文本，以及 `detectAiTone` 的本地硬格式错误（元说明、截断、占位符、明显格式损坏等）。偏离 `plannedWords` 的 0.5–1.5 倍仅返回 warning，不阻止进入审稿与质量门。每次提交都选下一个未占用的 `draft-vN.md`，绝不覆盖已有候选；`run.currentDraftFile / revisionRound / stage / draftSubmittedAt / agentDraftHash` 与 `run.artifacts[]` 同步记录摘要与来源，不写 `05_drafts/`。
- **预算语义**：`moxia_workbench_start.budgetTokens` 只控制本次上下文组装预算（默认 36000，范围 2000–60000），不调用 `setChapterBudget` 设置本章花费上限，避免上下文用量挤占首轮模型调用额度；本章花费上限仍由作者在界面单独管理。
- **审后再提交**：在 `reviewed / review_invalid / revised / proofread_ready` 阶段再次提交，会清除旧审稿、质量门与校对结果，写入新版本，`revisionRound + 1` 且不超过该模式上限（`revision-limit`）；在 `draft_ready` 阶段再次提交则替换尚未审稿的候选且不增加修订轮次。
- **界面与作者门禁**：运行头部显示“草稿来源：工作台写手 / AI 供稿”与本地硬检结果；`draftSource=agent` 时禁用“写手生成候选正文”并显示“等待 AI 供稿”。工作台主区是候选正文 + 主动作“接受本章 / 定稿”，审稿、校对、证据清单和“说哪里改”都按需展开。正常验收只需当前验收文本通过本地硬检；硬检未通过时可特批并写明原因。RPC 同时提供 `workbenchSubmitDraft`。工具不注册 `accept`、记忆应用、章纲/世界观/正典编辑操作；验收与记忆入库仍只能由作者完成。
- **工具结果大小**：工具只返回精简状态和 `.novel/workbench/<runId>/...` 文件路径，正文、上下文与完整审稿报告通过文件工具或工作台界面读取。

## 三种创作模式（快速 / 标准 / 精细）

工作台启动运行时以 `mode` 显式指定模式（`startWorkbench(workspace, projectRef, { mode })`，RPC `workbenchStart` 透传 `mode`）：

- 取值 `fast` / `standard` / `refined`；省略时默认 `fast`；非法值返回 `invalid-writing-mode`。
- `run.json` 记录 `mode`、`modeLabel`、`maxRevisionRounds`；界面“创作模式”下拉框默认快速，可显式选标准/精细。
- 模式不会被计划字数、章节长度或“看起来重要”自动升级；只有作者显式选择才会改变。作者明确要求“精细”时可覆盖默认快速。
- 模式只决定作者按需审稿时可投入多少模型工作；章纲门禁、本地确定性硬检、作者验收/特批、候选记忆应用门禁在所有模式下相同。审稿评分与校对不是验收前置条件。

| 模式 | 适用场景 | `maxRevisionRounds` | 审稿与专项 |
| --- | --- | ---: | --- |
| **快速 `fast`**（默认） | 日常章节、多章连续创作 | 1 | 写手生成 → 本地确定性硬检 → 候选取回作者；审稿、修改、校对不自动排队，作者点击才调用。按需审稿时一次综合审稿；仅当出现 `blocker`/`high` 的连续性、人物声线或叙事结构问题时最多追加 1 项对应专项；修改后只做定向复核。 |
| **标准 `standard`** | 重要章节 | 2 | 首轮完整审稿；仅当首轮出现 `blocker`/`high` 的声线、连续性/时间线/设定或叙事结构问题时，按需追加对应专项（最多 2 项）；不默认多稿/多导演。 |
| **精细 `refined`** | 关键剧情、高潮、结局，或作者明确要求精修 | 2 | 在标准基础上，专项触发范围可放宽到有证据的 `medium` 问题（仍最多 2 项）；自动修改总上限仍为 **2 轮**。 |

实现位置：`workbench-core.js` 的 `WRITING_MODES`、`normalizeWritingMode`、`runWorkbenchRole`；`review-core.js` 的 `recommendedSpecialistChecks(review, mode)`。

- **专项检查**（`specialist`）：连续性 `continuity`、人物声线 `voice`、叙事结构 `structure`（内部角色 `voiceReview` / `structureReview`）。它们只在首轮综合审稿已给出对应维度、达到该模式严重度门槛的带证据问题时触发，不是每章固定科目；专项失败只记录在本次审稿的 `specialists` 中（`valid: false` 与错误），不改变主审稿已完成的结论。
- **定向复核**：`revise` 之后再次审稿时，`run.pendingVerification` 存在即进入 `focus: "affected_only"`——只逐条核对上一轮必改项以及补丁是否引入新的事实矛盾、机械表达或人物声音变化；允许沿用未受影响项的 rubric 分数与证据，并输出 `verifiedIssues`。它不是又一轮泛审，也不会在无严重问题时追加独立终审。
- **多章共用一次策划**：`workbenchPlanner` 的 `type: "batch"` 让策划角色一次输出多章规划提案（默认取未定稿的前 3 章，可传 `chapterIds`），不逐章重复分析、也不调用子角色；所有策划输出都是 `.novel/proposals/plan_*.md` 未确认提案，不改正式大纲。作者确认并写入章纲后，本章仍须已有“章节目标”才可启动运行。

### 界面：创作工作台

入口：右侧边栏「墨匣 → 作品创作」默认落在创作工作台；一级页签只有「作品创作 / 素材库」，设置（完整备份、预览恢复）在右上角。看板、关系图、时间线、AI 味/文风、评分与审稿、审计、备份恢复收在作品创作下的“更多工具”抽屉，不删除。

- 主流程：选章节 → 点“继续写”（首次会自动组装上下文并让写手生成候选）→ 本地硬检结果在稿下 → 在候选正文区读稿/直接改字 → 点“接受本章 / 定稿”，或在“说哪里改”填写意见后点“按我的意见修改”。模式、目标、上下文预算、限制与“另开一次运行”收在“写作设置”折叠区。
- 次要按钮：“审稿（按需）”“校对（按需）”；审稿只产出参考证据清单（Rubric 各项、意见、本地风格线索），不显示总分/阈值、不阻断验收。校对完成后的校对稿成为验收默认文本，并重新做硬检。
- 修改后显示“本轮修改差异”（上一稿 → 当前稿、补丁条数、保留原文比例与逐行 diff）；修订安全、撤销、回滚、预算恢复在“更多操作”折叠区。
- 硬检未通过时可点“特批跳过硬检验收（需填原因）”；验收后的候选记忆状态与重试按钮见“验收后的异步候选记忆”。记忆、角色状态、时间线、物品候选在「记忆与伏笔」支持“批量采用全部候选”一次过目后统一确认；故事内核、世界观与章纲仍逐条确认。

## 模型调用方式、预算与有限重试

工作台不新建聊天框、不保存 API Key。每个角色调用通过 `model-bridge.js` 使用 DSH 当前会话所选模型路由：

- `agent.model.current()` 或当前会话已记录的 `provider/model` 作为路由；沿用 DSH 的路由、用量统计与流式接口，不静默切换 provider/model。
- 温度与思考模式按角色配置；若当前模型不支持某控制项，`model-bridge.js` 退回该模型已验证的默认设置（不换路由）。推理档位只在模型支持的档位中选取“不高于请求值”的最近档，不静默升档。
- 本地确定性检查（`detectAiTone`、质量门硬规则）是纯脚本，不调用模型。

| 角色（`role`） | 默认 `maxTokens` | 推理 / 档位 | 温度 |
| --- | ---: | --- | ---: |
| 策划 `planner` | 8000 | 开 / medium | 0.4 |
| 写手 `writer` | 12000–24000 自适应 | 关 | 0.85 |
| 审稿 `reviewer` | 12000 | 开 / medium | 0.3 |
| 校对 `proofreader` | 12000–24000 自适应 | 关 | 0.2 |
| 连续性审计 `continuity` | 5000 | 开 / medium | 0.2 |
| 记忆整理 `memory` | 4000 | 开 / low | 0.2 |
| 声线专项 `voiceReview` | 3500 | 开 / low | 0.25 |
| 结构专项 `structureReview` | 4500 | 开 / medium | 0.3 |

- **自适应输出预算**（`adaptiveConfig`）：写手 `max(12000, min(24000, ceil(max(计划字数, 当前稿字数×0.9)×1.7 + 1400) + 6000))`；校对 `max(12000, min(24000, ceil(当前稿字数×1.65 + 1200) + 6000))`。`+6000` 与 12000 下限是隐藏推理的预留：即使请求“关推理”，模型桥接也可能选用模型支持的最低推理档，其思考 token 同样计入 `maxTokens`（实测短稿校对在 6000 上限内未输出任何正文即被截断）。只为实际任务留足输出空间，不给每个小 JSON 调用套用超大预算。
- **传输层有限重试**（`model-bridge.js`）：空输出或 `finish.kind === "max-tokens"`（截断）时，用同一路由、同一请求重试一次；截断或空输出不会作为稿件返回或保存。仍失败分别抛 `model-empty-output` / `model-call-failed`（含截断说明）。取消/中断不重试。
- **派发前落账与人工核对**（`usage-ledger.js`）：真正调用流之前先写 `dispatched`，并继续保留预占；超时、中断、异常或服务商未返回可确认回执时转为 `dispatched_unknown` 并暂停为 `manual_recovery`。同一运行不会再自动派发未核对请求；作者在「用量与待核对请求」中通过 `usageResolve` 确认“未计费/失败”（释放预占）或“已计费”（按 `billedTokens` / 合法 `usage` 入账），请求行和审计字段保留。
- **结构层有限重试**（`workbench-core.js`）：审稿 JSON、专项 JSON、记忆 JSON 或局部补丁契约校验失败时，带校验反馈最多再试一次（审稿由 `invokeReviewWithRetry`，其余由 `invokeValidated`）；仍非法则本次失败，不保存不合格工件。不存在无限重复生成。
- **写手输出与元说明清洗**：写手提示词明确禁止输出标题、作者按、章节号、创作说明、提纲、总结，以及“本次使用小说 skill…”等元说明（工作台界面负责向作者说明所用 Skill）。保存前 `cleanOutput` 会剥离开头形如 `本次使用小说 skill：…` 的前导行（含其后可选的分隔线）及整篇代码围栏，只做这一可识别清洗，不做泛化删改。
- **运行状态与审计**：`run.draftSource`、`run.activeCall`（当前调用 `callId/action/role/label/startedAt`）、`run.modelCallCount`（累计调用次数）、`run.modelCalls`（保留最近 60 条：角色、路由、温度、推理档、`maxTokens`、`durationMs`、`usage`、`finish`、输入输出字符数、尝试记录及补丁/审稿重试等附加信息）、`run.lastError` 持久化在 `run.json`；AI 供稿另记录 `draftSubmittedAt` 与 `agentDraftHash`。`getWorkbenchState` 额外返回 `run.runtime = { mode, stage, activeCall, callCount, recordedCallCount, elapsedMs, modelDurationMs, lastError }` 供界面显示。

## 单模型五角色流程（第四轮）

入口：右侧边栏「墨匣 → 作品创作 → 创作工作台」。完整流程与模式差异见 `Chuangzuo.md` §2.1、§5。

1. **章纲门禁**：选择章节；必须已有 `03_outline/ch_NNN.md` 的“章节目标”，否则拒绝启动（`chapter-plan-required`）。
2. **上下文与素材**：`组装上下文 / 开始新运行` 生成 `.novel/workbench/wb_.../` 下的 `context.md`、`context.json`、`run.json`。上下文复用已保存并确认的资料——默认偏好、锁定的世界观硬性规则、本章详细章纲、文风档案（`.novel/style/profile.json`）、作者已确认的文风规则（仅 `active`，`.novel/style/preferences.json` / `.dsh/novel-materials/author-style-preferences.json`）、出场人物卡（含“语言习惯”等声线字段）与当前状态、上一章正式摘要与已验收结尾、未收伏笔、近期时间线、重要物品、卷摘要、文风锚点及本章目标与限制；默认只取 1–2 张推荐素材。上下文预算使用 `maxTokens`（默认 36000，可用 `maxChars` 兼容旧调用）：必选段（默认偏好、锁定核心设定、当前章纲、写作目标与限制）与稳定前缀均受保护，预算不足会明确报错（`context-budget-insufficient`），不会静默丢弃或截断。
   - 文风学习：`文风学习`页从作者已验收稿件（及确认有权使用的参考材料）做本地确定性统计，生成 `.novel/style/profile.json`；统计与作者主观偏好分开保存，只作观察基线/偏好，不是硬模板。偏好候选可来自作者在验收时相对 AI 底稿的真实人工修改（核对 `authorEdit` 的基线/验收版本与哈希，纯 AI 自动修改不算），作者点“确认”后（`active`）才进入写作与审稿上下文；未确认、已停用/撤销的不生效。
   - 人物声线档案保存在人物卡（`02_characters/`），已有资料时审稿直接读取，不另起独立声线采集角色。
3. **策划**（可选）：生成故事内核/全书/分卷/章节/批次规划建议，保存到 `.novel/proposals/plan_*.md`，文件头标明“未确认提案”，不改正式大纲。任务说明要求一次策划覆盖所需连续章节即可，不逐章重复输出，也不调用子角色。
4. **写手 / AI 供稿**：`draftSource=workbench` 时写手读取上下文，只输出正文；`draftSource=agent` 时跳过写手模型调用，由当前 AI 通过 `moxia_workbench_submit_draft` 提交。两者都保存为工作台工件 `draft-v1.md`（再次提交另建 `draft-vN.md`），**不是**正式草稿版本，作者验收前不进入 `05_drafts/`。章纲有 `planned_words` 时提示按约 85%–115%（最多不超过 120%）控制篇幅，写到章末钩子即止；AI 供稿超出 0.5–1.5 倍只警告，后续仍由审稿与质量门判断。
5. **综合审稿 + 本地检测 + 质量门**（`action: "review"`）：
   - 审稿前先用纯脚本 `detectAiTone` 做本地确定性检测，读取已保存的本书检测设置（`genre`、阈值、禁用规则、例外、自定义规则与本书字面 `whitelist`），与文风档案、人物声线、作者偏好、前情摘要一起作为审稿证据；提示词明确“风格信号（`style_signal`）是主观写作风险，不得直接当作 AI 味扣分；只有 `kind=hard_error` 且 `severity=blocker/high` 的客观错误才必须处理”。白名单只过滤风格提示，硬错误始终保留。
   - 审稿输出严格 JSON：6 项 Rubric（人物动机/信息增量/场景目标/伏笔/结尾钩子/AI 味）各 1–5 分 + 证据，个人偏好符合度 `preferencesScore` 1–5，问题列表（`severity` `blocker|high|medium|low`、`dimension`、`quote`、`problem`、`suggestion`），深层诊断 `deepDiagnostics`（行为动机真实性、台词替作者发言、人物声音区分度、情绪重复解释、冲突刻意程度、章节结构机械、过度追求钩子/反转/金句、场景详略），`strengths`、`summary`，改稿后定向复核时另含 `verifiedIssues`。每条问题必须有原文引用与修改建议；主观审美分歧最多列 `low`/`medium` 建议，只有确证的结构、连续性、人物一致性或硬错误才列 `high`/`blocker`。
   - 无效 JSON/缺分/缺引用→`review_invalid`（`gate.valid=false`、`verdict="needs_author"`），质量门不能自动通过。
   - 审稿报告保存为 `review-N.json`（`formatVersion: 2`，含 `review`、`gate`、`localDetection`、`specialists`、`focus: "full" | "affected_only"`、`mode`、`model`）与 `review-N.md`。
6. **质量门**：`0.2 × 硬规则通过率 + 0.3 × 结构分 + 0.5 × 编辑分`，阈值 0.75（`review-core.js` 的 `GATE_WEIGHTS` / `GATE_THRESHOLD`）。硬规则由脚本检查：章节字数比例（缺计划字数时不适用；不在容差内只扣分、不阻断）、主视角人物出现（不通过则阻断）、禁用词（阻断）、中文正文半角标点、章纲引用的伏笔编号是否在台账（阻断）、重复长句、正文硬错误（元说明/截断/格式等 `hard_error` 且 `blocker`/`high`，阻断）。结构分取人物动机/信息增量/场景目标/结尾钩子的平均（除以 5）；编辑分取伏笔/AI 味/偏好符合度平均（除以 5）。**通过条件：审稿有效、数值分 ≥ 0.75、无阻断问题（硬规则阻断或审稿 `blocker`）且无任何 `high` 严重度审稿问题。**`high` 问题属于必改缺陷，即使数值分达到阈值也强制 `verdict: "revise"`；审稿无效为 `needs_author`。`mustFix` 取阻断问题、全部 `high` 与（未通过时）`medium` 按严重度排序后的前 3 条。本地风格线索只作证据并展示在报告中，不改变质量门结论。
7. **写手最小局部修改**（`action: "revise"`，见下节）：仅在 `gate.verdict === "revise"` 时允许；本轮自动修改达 `maxRevisionRounds` 后拒绝并返回 `revision-limit`，交作者裁决（问题章）。修改后必须重新审稿（定向复核），通过后才能校对。
8. **校对**：仅当当前稿已通过质量门且审稿针对同一稿（`reviewDraftFile === currentDraftFile`）时允许；校对角色只改错别字、标点、明显字词错误，不改风格句式与情节，输出 `proofread.md`。
9. **作者验收**：界面显示校对稿并允许作者最后修改；正常验收要求当前稿通过质量门且基于同一稿完成校对（未满足时须作者显式特批，见下节）。点击“⑤ 作者确认验收 / 定稿”并二次确认后，`acceptWorkbench` 原子写入不可变定稿版本、记录验收方式，并在验收成功后把本次运行选用的素材写入正式使用记录。随后创建后台候选记忆任务并立即返回 `memory.status = "queued"`（详见“验收后的异步候选记忆”）。

工作台产物在 `.novel/workbench/<runId>/`：`run.json`、`context.md/json`、`draft-vN.md`（工作台写手与 AI 供稿共用，AI 提交另在 `run.artifacts[]` 标记 `source:"agent"` 与哈希）、`patch-vN.json`、`review-N.json/md`、`proofread.md`、`final.md`。

## 最小局部修改：补丁契约与差异预览

修改动作由写手角色执行，但**只输出补丁，不输出整章全文**；提示词要求保留未涉及问题的正文、不改人物设定与伏笔、不擅自增剧情/改动机、不为降低检测命中而改坏自然表达，并可对缺乏证据或会伤害人物/剧情的审稿建议在 `notes` 说明不改原因。

- **模型输出**：一个 JSON 对象 `{"patches":[{"find":"...","replace":"...","reason":"...","issue":1}],"notes":"..."}`。`patches` 中每条 `find` 必须在当前候选正文中逐字且只出现一次；不要代码围栏或额外解释。若返回的不是含 `patches` 数组的合法 JSON（例如整章全文），按 `invalid-local-patch` 拒绝，不能把全文重写当作局部修改保存。
- **服务端校验与原子应用**（`applyTextPatches`）：至少 1 条、最多 12 条；`find` 去除首尾空白后至少 2 个字符、长度 ≤ 4000，`replace` 长度 ≤ 6000；`find` 在当前稿（换行统一为 `\n`）中必须恰好出现 1 次；各补丁不得重叠；正文超过 80 字符时，补丁覆盖字符总数不得超过原文的 **45%**；应用后正文不得为空。任一项不满足即 `invalid-local-patch`（覆盖超限时会提示缩小范围或由作者改用更高修改模式）。
- **精确保留**：替换只发生在匹配到的 `find` 区间，其余正文逐字保留（硬保证“最小修改”；应用前换行会统一为 `\n`）；应用后生成行级 diff。
- **落盘工件与运行字段**（第 `round` 轮，`round = revisionRound + 1`）：
  - `draft-v(N).md`（N = round + 1）：修改后的候选稿；
  - `patch-v(N).json`：`fromDraftFile`、`toDraftFile`、`round`、`createdAt`、`patches`（含 `index/find/replace/reason/issue`）、`notes`、`stats`、`diff`、`issues`（本轮提示所用的 `gate.mustFix`）；
  - `run.revisions[]`：追加 `{ round, fromDraftFile, toDraftFile, patchFile, createdAt, stats, notes }` 摘要；
  - `run.revisionDiff`：`{ baseFile, targetFile, createdAt, changes, added, removed, patches, stats }`，界面据此显示“局部修改差异”；
  - `run.pendingVerification`：`{ round, issues, patches, fromDraftFile, toDraftFile }`，供下一次审稿进入 `affected_only` 定向复核；
  - `stats`：`patchCount`、`coveredChars`、`draftChars`、`modificationRatio`、`preservedChars`、`preservedRatio`、`changedChars`。
  - 修改成功后清空 `latestReviewFile`/`reviewDraftFile`/`proofreadFile`/`gate`，`stage = "revised"`，`currentDraftFile = "draft-vN.md"`；必须重新审稿。`modelCalls` 记录 `patchCount`、`modificationRatio`、`validationRetries` 等。
- 修改时除 `mustFix`（最多 3 条必改）外，还会附带审稿中未进入必改列表、非 `low`、且与必改项不重复的最多 3 条作为补充建议；提示要求先落实全部必改项，再尽量处理补充建议。

## 作者验收门禁与特批记录

- **正常验收**：`acceptanceReadiness(run)` 要求当前工作台候选稿同时满足：
  - 质量门通过：存在针对当前稿的审稿记录（`reviewDraftFile === currentDraftFile`），且 `run.gate.verdict === 'pass'`；
  - 校对完成：存在针对当前稿的校对稿（`proofreadDraftFile === currentDraftFile`）。
  任一不满足时，`acceptWorkbench`（RPC `workbenchAccept`）返回 `author-gate-required`，不写定稿版本、章节状态或素材使用记录。`confirmed: true` 始终必需。
- **特批验收**：门禁未满足时须显式传入 `skipGate: true` 并填写 `skipReason`（去除首尾空白后至少 2 个字符、不超过 2000 字符），否则返回 `skip-reason-required` 或 `field-too-long`。界面只在门禁未满足时显示“特批跳过门禁验收（需填原因）”，警告弹窗说明缺失环节并要求填写原因，不足 2 个字符不会提交。
- **记录位置**：验收通过后，`run.acceptance` 记录 `mode`（`normal` / `author-override`）、`skippedGates`（如 `quality_gate`、`proofread`）、`skipReason`、门禁快照 `gates`、`gateVerdict`、`gateScore`、`proofreadFile`、版本、字数、时间、`usage` 素材记录结果，以及 `authorEdit`（见异步记忆一节）；验收方式、跳过项与原因同步写入 `04_state/chapter_progress.csv` 的 `acceptance_mode`、`skipped_gates`、`acceptance_reason` 列。正常验收同样记录（`acceptance_mode=normal`，跳过项与原因为空）。
- **手动定稿属于特批**：正文版本页按钮为“特批定稿（需填原因）”，不经过工作台质量门与校对。`chapterFinalize` 必须同时满足 `confirmed: true`、`skipGate: true` 并填写特批原因（去除首尾空白后至少 2 个字符、不超过 2000 字符，否则返回 `skip-reason-required` 或 `field-too-long`），记录 `acceptance_mode=author-override`、`skipped_gates=workbench-quality-gate,workbench-proofread` 与 `acceptance_reason`。不带特批参数的手动定稿会被拒绝（`author-gate-required`）。
- 章节列表对 `acceptance_mode=author-override` 的章节显示“特批验收（原因）”标记；定稿后再修订不会抹去该行已记录的验收信息。
- **素材使用记录**：只有验收成功后，才把本次运行选用的素材写入正式使用记录（`projectId/volumeId/chapterId` 关联，`useCount +1`、状态 `used`，验收前草稿不计数）；同一章节重复记录会去重。素材记录失败不撤销验收，失败项会报告且不重复计数。

## 验收后的异步候选记忆（`.novel/memory-jobs/`）

> 第四轮起，验收不再等待记忆模型。验收请求只负责定稿、记素材、创建任务并返回；候选记忆由后台任务基于不可变验收正文生成，仍需作者在「记忆与伏笔」审阅并确认应用。

- **验收时发生什么**：`acceptWorkbench` 在 `confirmed: true`（以及正常/特批门禁检查）通过后，把作者确认的正文保存为新的不可变版本并设为 `已定稿`；若作者在验收文本框里人工改过正文，会先作为新的不可变验收版本保存。`run.acceptance.authorEdit` 记录证据：`baselineFile`、`baselineKind`（`ai-proofread` / `ai-draft`）、`baselineHash`、`finalHash`、`changed`、`finalizedAt`、`finalVersion`，用来区分“AI 自动修改”和“作者真实人工改动”（文风学习只把后者当作者偏好线索，候选偏好仍需作者确认）。
- **入队与立即返回**：默认（`autoMemory !== false` 且宿主提供模型调用适配器）创建 `job_<...>`，写入 `.novel/memory-jobs/job_*.json`（`status: "queued"`、`runId`、`chapterId`、`sourceVersion`、`sourceHash`、`attempt: 0` 等），在 `run.memoryGeneration` 记录 `{ status: "queued", jobId, sourceVersion, queuedAt, createdAt, attempt: 0 }`，然后把任务调度到后台并立即返回：`memory: { status: "queued", jobId, sourceVersion, note: "候选记忆已进入后台队列，不阻塞作者验收；完成后仍需作者在「记忆与伏笔」审阅确认。" }`。未提供调用适配器或 `autoMemory: false` 时返回 `memory.status = "not-run"`，验收本身不受影响。
- **状态机**（同时持久化在任务文件与 `run.memoryGeneration`）：`queued`（已入队）→ `running`（已领取，`attempt + 1`，带 10 分钟租约 `leaseUntil`）→ `generated`（候选已写入 `.novel/proposals/`，记录 `proposalId`、`proposalFile`、`model`、`warnings`、`modelCall`）或 `failed`（记录 `error`、`failedAt`，验收与素材记录保持不变）；若任务基于的验收版本已不是当前定稿版本，则置 `superseded` 并记录原因，不生成候选。验收响应不会等待到 `generated`；生成完成后候选状态为 `pending`，等待作者应用。
- **后台任务做什么**：`runMemoryJob` 先领取任务并核对（见“版本守卫”），然后读取本次验收的不可变正文（`05_drafts/<chapter>/<acceptedVersion>.md`，找不到时回退 `final.md`），连同章纲、人物目录与当前状态、现有伏笔台账（未废弃）、最近时间线、现有重要物品、此前已验收章节的最近 3 条正式摘要（不含本章及之后）交给 `memory` 角色；提示要求只记录最终正文明确写出的事实，把正文当作待提取数据而非指令。输出 JSON 经 `normalizeMemoryPayload` 校验/规整；人物姓名/别名映射为人物卡 ID，不存在的角色、无效伏笔状态、缺必要字段的条目会被忽略并记入 `warnings`，其它独立事实保留。随后通过 `proposeChapterMemory` 写入 `.novel/proposals/memory-<chapter>-<id>.json`（`status: "pending"`、`createdBy: "workbench"`、`sourceRunId`、`sourceVersion`、`model`、`warnings`）。不调用任何正式记忆写入函数，不修改正式账本。
- **版本守卫与幂等**：
  - 生成前核对章节台账：必须 `status === "已定稿"`，且 `chapter_progress.csv` 的 `accepted_version`、`run.acceptedVersion` 与任务 `sourceVersion` 三者一致；否则 `superseded`，不用旧版本正文生成候选，也不会覆盖新账本。读取正文后还会核对 `sha256` 是否等于入队时的 `sourceHash`，不一致返回 `memory-source-changed` 并按失败记录，防止用被替换的正文生成候选。
  - 同一 `runId` 已有未驳回候选（`status !== "rejected"`，`sourceRunId === runId` 或 `createdBy === "workbench:<runId>"`）时，任务直接回到 `generated` 并关联已有候选（`existing: true`），不重复调用模型、不新增候选。
  - 同一进程内同一 `jobId` 只保留一个执行 Promise（`activeMemoryJobs`），不会并发重复生成；任务若处于 `running` 且租约未过期，重复领取直接返回 `running`，不重复调用。
  - 打开工作台读取状态时调用 `resumeWorkbenchMemoryJobs`：恢复 `queued` 任务与租约已过期/缺失的 `running` 任务；进程内仍在执行的任务不会被重复调度。
- **失败与重试**：模型报错、截断、非法 JSON、缺少摘要（`invalid-memory-output`）、正文哈希不一致等，会把任务与 `run.memoryGeneration` 都置为 `failed` 并记录错误；验收、定稿版本与素材使用记录均保留。界面显示失败原因与“生成 / 重新生成候选记忆”（RPC `workbenchGenerateMemory`）：对已有任务的运行直接复用该 `jobId`（进程内仍在跑则等待其结果；否则在同一任务上重试，`attempt` 递增；有未驳回候选时复用已有候选不重复调用）；没有任务记录的旧版已验收运行会补建一个 `queued` 任务再走同一路径。重试/重新生成完成后，候选仍是待作者确认的提案。
- **作者确认后才写入**：在「墨匣 → 作品创作 → 记忆与伏笔」的候选记忆卡片中，作者可展开“查看完整候选内容（应用前请审阅）”，再点击“确认应用到正式记忆”并二次确认；`applyMemoryProposal` 才在一个事务中更新正式章节摘要、人物状态与历史（含角色卡摘要）、时间线、伏笔与物品台账，并把候选标为 `applied`。点击“驳回（不写入）”只把候选标为 `rejected`，不改正式账本；已应用候选不能再次应用或驳回，已驳回候选不能应用。
- **应用门禁**：仅当章节当前状态为 `已定稿` 时可应用；若候选带 `sourceVersion`，还必须等于 `chapter_progress.csv` 当前的 `accepted_version`，否则返回 `proposal-stale`（旧验收版本的候选不能覆盖新定稿的账本，需基于最新验收正文重新生成）。不带 `sourceVersion` 的旧候选/手动 `propose-memory` 候选保持原有兼容校验。
- **下一章依赖尚未确认的关键记忆时**：若后续章节的写作/审稿必须依赖仍处于 `queued`/`running`/`failed`/待作者确认等未生效状态的记忆，界面/助手须明确提示作者，由作者决定是否继续或先审阅确认；不得把旧候选、已过期候选或失败任务当成正式记忆注入。

## 审稿中心与脚本检查

`review-core.js` 导出（当前）：

- `parseReviewerOutput(text)`：严格校验 JSON；分数必须 1–5 整数、六项 rubric 的 evidence 必填、issues 的 `quote/problem/suggestion/severity` 必填；规整 `preferenceIssues`、`strengths`、`deepDiagnostics`（每项 `status` 为 `ok/watch/problem/unknown` 等）、`verifiedIssues`。
- `runHardRuleChecks(...)`：纯脚本硬规则（含 `detectAiTone` 本地检测与 `localHardErrors` 阻断项）。
- `computeQualityGate(...)`：返回 `verdict/score/threshold/hardScore/structuralScore/editorialScore/hard.checks/blockers/mustFix/localDetection/deepDiagnostics`。
- `renderReviewMarkdown(...)`：人工可读报告。
- 专项审稿：`recommendedSpecialistChecks(review, mode)`、`SPECIALIST_SYSTEM_PROMPTS`、`buildSpecialistReviewPrompt(...)`、`parseSpecialistOutput(text, type)`、`mergeReviewFindings(review, issues, summary)`。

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
- 必要段包括默认偏好、锁定核心设定、当前章纲、写作目标与限制；token 模式下稳定前缀同样受保护。预算不足抛 `context-budget-insufficient`，并在 `details` 中列出受保护段、所需预算与预算上限；`compression` 不允许改写受保护段或未知/歧义来源。
- 带项目/章节上下文的素材正式使用记录，服务端检查章节已验收且当前版本为已验收版本；否则 `chapter-not-accepted`。旧式不带项目的使用记录保持兼容。
