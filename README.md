# 墨匣 · dsh-plugin-moxia

**墨匣（Moxia）** 是一个为 DeepSeek Harness（DSH）打造的右侧边栏小说创作工作台：积累、筛选、抽取拆书素材卡，把导入的 TXT 拆解成「全书大纲 / 卷级套路 / 场景」三层卡片与可复用的写作 skill，并以 `Chuangzuo.md` 的 MD/CSV 文件布局管理多部作品的故事内核、人物、世界观、大纲、正文版本、长篇记忆与专项 Skill，提供五角色创作工作台、审稿审计与多种格式导出。

> 所有素材、原书 TXT、分析笔记都只保存在你自己的电脑上。插件不包含任何用户数据，也不附带任何受版权保护的书籍示例。

## 功能特性

- **统一入口**：右侧边栏只占一个「墨匣」标签，顶部在「素材库」与「作品创作」之间切换；两个入口的界面状态互相保留（作品创作在首次进入时才加载数据）。
- **素材卡管理**：手动新增、编辑、删除素材卡，支持「场景 / 卷级套路 / 全书大纲」三层级，编辑时保留来源与扩展字段。
- **筛选与搜索**：按层级、类型、标签、状态筛选，支持全文搜索。
- **随机灵感与统计**：随机抽取一张灵感卡（有筛选条件时从筛选结果中抽取），查看类型 / 标签 / 状态统计。
- **评分**：在卡片和灵感卡上直接点星打 1–5 分（再点当前星级取消为未评分），可按「最低评分 / 未评分」筛选并按评分排序。评分归用户所有，AI 不会擅自改动你打的星。
- **使用次数与使用记录**：`useCount` 计数 + `usageLog`（记录第几章、用途与时间）。卡片上可一键 `+1 使用` / `-1`；AI 在章节通过审核后可用 `library-tool.mjs use` 自动记录，同一章重复执行不会重复计数。支持按使用次数筛选与排序。
- **适用题材（`scope`）**：给卡片标注「玄幻」「古言」等适用题材，留空即通用；可按题材筛选，防止多本书串题材。
- **组合抽卡**：一键并排抽出「冲突/桥段 + 人物/情绪 + 钩子/转折」三张卡，可单独「换这张」或「整组重抽」，并可复制含卡片 id 的组合指令。
- **抽卡冷却**：勾选「避开最近用过」并选择 3 / 5 / 10 章后，单张随机与组合抽卡都会避开使用记录里最近 N 章用过的卡（按「第X章」解析；无章节号的手动记录按近 7 天计算）。
- **标签整理**：勾选多个碎片标签合并成一个，或给单个标签改名，批量更新并自动去重。
- **完整备份与恢复**：「完整备份」保存素材卡、来源、使用记录、文本、分析、创作文档与 Skill 等完整工作区数据；「恢复备份」先显示恢复预览，支持合并或替换模式，恢复前自动备份当前状态，失败自动回滚。旧的卡片 JSON 合并导入仍保留。
- **导入 TXT**：选择 `.txt` 文件，确认书名 / 作者 / 来源备注，勾选生成「拆书素材卡」和 / 或「写作 skill」，确认有权使用后提交。导入只做保存与排队，不直接消耗模型 token。
- **来源记录面板**：显示待拆解 / 已拆解状态、勾选目标、skill 调用名与原文件路径；「复制拆解指令」一键复制到剪贴板，粘贴到聊天框发送即可触发拆解；「移除记录」两步确认删除来源登记与内部阅读副本（保留根目录原 TXT 和已生成的素材卡）。
- **自动同步**：面板打开时每 20 秒静默同步一次文件改动，正在编辑或导入时暂停同步，不覆盖表单。
- **1A 数据安全**：UI 与 CLI 共用跨进程锁、事务日志与崩溃恢复；写入前有自动备份；v1 数据自动迁移到 v2；评分、人工变体、累计使用次数与历史时间戳不会被普通编辑或重新拆书覆盖。
- **安全重拆**：`merge-cards --preview` 显示新增、AI 可安全更新字段、人工修改冲突与保留的旧卡；作者确认后用 `--apply <planId>` 应用，卡片 ID 保持稳定。
- **素材整理**：卡片可归档、移入回收站并恢复；回收站中的卡片不会出现在抽卡与统计里。
- **中文全文搜索**：使用本地 MiniSearch + Unicode 中文分词/单双字索引，支持字段权重、前缀、适度模糊匹配与相关度排序；原有筛选继续保留，基础检索不调用模型。
- **拆书增强**：识别更多中文分卷和章节格式、过滤目录与空标题、给出置信度/警告、按正文口径统计字数；`chapters.manual.json` 可人工修正章节范围。
- **任务与授权**：来源记录持久化使用权确认、文件哈希、阅读覆盖范围、任务阶段/进度/重试次数/检查点与取消请求；AI 在会话中分阶段回报，失败后可从检查点继续。
- **多部作品（第二阶段）**：右侧边栏「墨匣」顶部切到「作品创作」即可进入作品管理。每部作品有独立目录、项目 ID、书名、题材、偏好、进度；可直接新建目录或接管已有 Chuangzuo 兼容作品，不同作品互不污染。
- **人物与世界观**：角色卡 `02_characters/<id>.md` 保存身份、动机、欲望、弱点、语言习惯、绝不会做的事、关系、弧光、登场章节等；世界观 `01_world.md` 分节管理，硬性规则可标记为核心设定并受保护，修改/解锁需作者确认。
- **多级大纲与正文版本**：全书 `03_outline/book.md`、卷纲 `vol_NN.md`、章纲 `ch_NNN.md`、场景 `scenes.csv`；章节可调整顺序与状态；正文 `05_drafts/ch_NNN/vN.md` 为不可变版本，保存只追加新版本，支持版本比较、回滚为新版本、作者验收或特批定稿（特批需填写原因并记入验收台账）。
- **长篇记忆（文件权威）**：`04_state/characters_state.md`+历史 CSV、`timeline.md`（支持倒叙/插叙的故事时间与叙述顺序分离）、`foreshadowing.csv`（状态/计划与实际回收、过期/提前/冲突提示）、`04_state/memory/` 全书/分卷/单章摘要与重要物品。AI 只能写 `.novel/proposals/` 候选记忆；工作台验收后会基于最终正文自动生成待审候选，但正文定稿且作者在界面确认应用后才更新正式 MD/CSV。
- **人类创作技巧知识库**：工作区 `人类的创作技巧/` 一技巧一个 Markdown，支持标签、适用题材、来源、方法步骤/示例/风险/自己的变式，支持检索与移除到本地 `.trash`。
- **Skill 管理**：查看工作区 Skill 用途、适用题材、版本、生成来源；默认 `novel-creation-preferences` 固定生效、不可停用/替换；专项 Skill 只按当前作品绑定启用，并检查人称、男主结构、内容边界、覆盖默认偏好等冲突（提示不自动裁决）。
- **按作品智能素材检索与上下文组装**：本地规则结合作品题材、当前章纲、人物状态、情绪目标、标签/字段匹配、评分、使用频率、同作品冷却（默认 5 章）与重复风险排序，输出推荐理由、适用位置、可迁移方法、风险与原创化变体；`project-tool.mjs context` 按字符预算只组装相关来源并写上下文来源记录。使用记录可关联 `projectId / volumeId / chapterId`。
- **单模型五角色创作工作台（第三阶段）**：策划（结构化大纲建议，仅提案）→ 章纲门禁 → 写手候选正文 → 审稿（Rubric 6 项 + 个人偏好 + 质量门：数值分达阈值且无阻断/高严重度问题才通过）→ 写手修改（每章最多两轮）→ 审稿复核 → 校对 → 作者确认验收。正常验收要求当前稿通过质量门且基于同一稿完成校对；未满足时须作者显式特批并填写原因，记入 `run.acceptance` 与 `chapter_progress.csv`。模型调用使用 DSH 当前会话模型路由（`ctx.llm.stream`），不另建聊天框；五个阶段与成果工件均可追溯。
- **智能审稿中心与审计**：可对任意已保存版本单独审稿，报告保存 `06_review/ch_NNN/`；每十章连续性审计只读最近至多 10 个已验收版+状态/时间线/伏笔；卷末对账表；结局前伏笔检查（确定性清单，可选 AI 回收建议提案）。所有报告不改正文/设定，无效模型输出不会被当成通过。
- **可视化看板**：脚本统计的人物关系图（SVG）、叙述顺序与故事时间双列时间线对照、伏笔看板、章节/卷进度与记忆摘要覆盖率。
- **文本质量分析、版本对比与导出**：脚本客观统计句长/段长/对话占比/高频词/重复句与短语/过长句段/半角标点等；版本差异比较与回滚已在正文版本中；支持 TXT、Markdown、DOCX、EPUB3 本地导出（默认只导出已验收版本，可选包含未验收草稿）。
- **第三轮规则修正**：默认每章推荐 1–2 张素材；上下文优先读取上一章已验收版本；必要核心设定/章纲/创作约束预算不足时明确报错而不静默丢弃；素材正式使用记录仅在作者验收后写入；接管自定义格式作品保留原有文件内容并在插件表格区块追加维护数据。
- **验收后自动候选记忆**：工作台验收成功后，用当前会话模型基于已验收的不可变最终正文自动生成 `pending` 候选（保存在 `.novel/proposals/`，记录 `sourceRunId`、`sourceVersion`、`model`、`warnings`），不直接改正式账本；作者在「记忆与伏笔」展开审阅完整候选并确认后，才更新正式摘要、人物状态与历史、时间线、伏笔与物品；驳回不写入。生成失败不撤销验收，可在工作台重试；候选依据版本与当前验收版本不一致时拒绝应用；同一运行已有待处理或已应用候选时不重复生成。
- **真实 UAT 修复**：推理型角色 `maxTokens` 提高到 16000（验收后的记忆整理为 12000），写手/校对预算一并提高；模型桥对任何 `finish.kind === 'max-tokens'` 一律报错且不保存截断稿件；写手提示词禁止元说明并清洗开头的“本次使用小说 skill…”前导；修订提示在最多 3 条必改项之外附带最多 3 条非低严重度审稿补充建议；质量门遇到任何 `high` 严重度审稿问题即判 `revise`（即使数值分达到阈值）。

## 环境要求

- **DSH**：在 Windows 上的 DSH `0.3.0-rc.5` 实测可用；`package.json` 声明 `engines.dsh: "^0.3.0-rc.5"`。其他版本尚未验证，升级 DSH 后如遇兼容问题请先提交 issue。
- **Node.js**：AI 执行拆解时会调用自带的 `library-tool.mjs`、`analyze-text.mjs`，需要 `node` 命令在 PATH 中可用（实测 Node.js 24.12.0）。
- 运行时依赖仅 `minisearch@7.3.0` 与 `fflate@0.8.2`（均 MIT、纯 JavaScript、无原生模块）。通过 DSH 插件管理器安装时会自动安装这两个依赖；若以本地目录链接方式手动启用，请在仓库目录执行一次 `npm install --omit=dev`。无需构建步骤；搜索、锁、事务、备份、导出与模型调用之外的逻辑均不访问网络。

## 安装

1. 克隆本仓库到本地任意目录：

   ```bash
   git clone https://github.com/Crazyjosens/dsh-plugin-moxia.git
   ```

2. 打开 DSH 的 **插件（Plugins）** 页面，选择 **添加插件（Add plugin）**，选中刚克隆的 `dsh-plugin-moxia` 目录（即包含 `package.json` 的那一层）。
3. 确认插件已启用。右侧边栏会出现「墨匣」标签页；如果没有立即出现，请新开一个会话或重启 DSH 后再看。

更新时在仓库目录执行 `git pull`，再在 DSH 中重新加载 / 启用该插件即可。停用或移除插件会移除右侧栏标签页、样式和 RPC 通道，但不会删除工作区里的素材卡、来源记录、TXT、分析缓存和自动生成的文档。

## 使用方式

### 手动积累

打开右侧边栏「墨匣」，点击新增卡片，填写标题、层级、类型、标签与拆解字段即可。所有改动会立即写入当前工作区的 `.dsh/novel-materials/`。

### TXT 拆解流程

导入只做保存与排队，不直接调用模型。对 AI 说「拆解《书名》」后，插件通过系统提示词引导当前会话：

1. 运行 `analyze-text.mjs` 做精确章节切分与客观统计（章节数、中位字数、段长、句长、对话占比、各章起止行号），不靠模型心算。
2. 按结构阅读：开局前 15–30 章细读，卷 / 阶段边界与高潮章细读，其余分批抓情节节点；滚动笔记写入 `analysis/<id>/notes.md`，并在卡片来源备注里如实记录阅读覆盖范围。
3. 若勾选了素材卡：按三层拆解并统一进入**待整理**（`draft`）：
   - 1 张 `book`（全书大纲）：主线升级阶梯、阻力递进、长线悬念节奏、套路组合顺序；
   - 主要阶段 / 卷 4–12 张 `arc`（卷级套路）：按篇幅定，每卡覆盖真实章节区间，写清阶段目标、阻力加码、情绪曲线、套路排列与变体；
   - 6–12 张 `scene`（场景）：可迁移的桥段、人物动机、钩子技法。
4. 若勾选了 skill：生成 `.dsh/skills/<skillSlug>/`，包含：
   - `SKILL.md`（调用名 `skillSlug` 用拼音 slug，标题与说明用原书书名 `skillTitle`；仅点名时启用，不替代 `novel-creation-preferences`）；
   - `references/style-profile.md`（语言画像，引用脚本统计精确值）、`scene-patterns.md`（场景引擎）、`character-dynamics.md`（人物动力）、`outline-structure.md`（大纲蓝图：卷 / 阶段划分、主线升级阶梯、套路组合顺序与间隔、伏笔埋收节奏表、迁移模板）、`voice-samples.md`（原创仿写示例，非原文摘抄）、`source.md`（来源、阅读范围与使用边界）。

### 命令行辅助脚本

脚本都只读写本地工作区文件，不访问网络：

```bash
# 新增 AI 候选卡（自动生成 UUID、强制待整理、记录字段指纹）
node library-tool.mjs add-cards "<workspace>" "<cards.json>" --source "<sourceId>"

# 安全重拆：先预览差异（不修改正式数据），把返回的 planId 给用户确认后再应用
node library-tool.mjs merge-cards "<workspace>" "<cards.json>" --source "<sourceId>" --preview
node library-tool.mjs merge-cards "<workspace>" --apply "<planId>"
# 旧 --replace-source 已停用：会返回 replace-source-removed 并提示使用安全合并

# 持久化拆书任务：start | progress | cancel | finish | fail | reset
node library-tool.mjs task "<workspace>" "<sourceId>" start
node library-tool.mjs task "<workspace>" "<sourceId>" progress --phase reading --percent 35 --checkpoint "已读第1-20章"
node library-tool.mjs task "<workspace>" "<sourceId>" finish --closely "第1-30章" --skimmed "第31-100章"

# 归档 / 从归档恢复；移入回收站用 delete RPC，恢复用 restoreTrash RPC
node library-tool.mjs archive "<workspace>" "<cardId>"
node library-tool.mjs archive "<workspace>" "<cardId>" --restore

# 完整本地备份、校验、恢复预览与应用（备份路径可传 ID 或目录）
node backup-tool.mjs backup "<workspace>" --label "阶段性备份"
node backup-tool.mjs list "<workspace>"
node backup-tool.mjs preview "<workspace>" "<backupId>" --mode merge
node backup-tool.mjs apply "<workspace>" "<planId>"

# 更新来源拆解状态：pending | processing | done | failed
node library-tool.mjs mark-source "<workspace>" "<sourceId>" done

# 记录素材卡使用情况（同一章重复执行不会重复计数）
node library-tool.mjs use "<workspace>" --cards "<id1>,<id2>" --chapter "第12章" --note "用途" --mark-used
# 关联具体作品/卷/章（用于按作品统计与冷却；同章去重按项目区分）
node library-tool.mjs use "<workspace>" --cards "<id>" --chapter "第12章" --project "<projectId>" --volume "vol_01" --chapter-id "ch_012" --mark-used

# 作品读取、上下文组装、素材推荐（AI 可调用；只读/只写候选，不修改正式设定）
node project-tool.mjs list "<workspace>"
node project-tool.mjs context "<workspace>" "<projectId>" --chapter ch_012 --max-chars 12000
node project-tool.mjs recommend "<workspace>" "<projectId>" --chapter ch_012 --query "情绪紧张的反转"
node project-tool.mjs propose-memory "<workspace>" "<projectId>" ch_012 --file "<memory-payload.json>"
node project-tool.mjs skills "<workspace>"
node project-tool.mjs techniques "<workspace>" --query "反转"

# 仅重新生成 小说素材.md
node library-tool.mjs sync-doc "<workspace>"

# 统计 TXT 章节结构（输出到 .dsh/novel-materials/analysis/<id>/）
node analyze-text.mjs "<workspace>" "<sourceId>"
# 先用确认后的章节范围文件覆盖自动切分（1-based，含首尾行）
node analyze-text.mjs "<workspace>" "<sourceId>" --manual "<chapters.json>"
```

## 作品创作与 Chuangzuo.md 布局（第二阶段）

打开右侧边栏「墨匣」，在顶部切到「作品创作」（若仍显示旧界面请刷新 DSH 页面）。每部作品就是一个工作区目录，默认初始化/兼容以下结构：

```text
<作品目录>/
  00_premise.md                 故事内核（一句话核心、三幕式）
  01_world.md                   世界观分节；`<!-- novel:locked -->` 标记核心设定保护
  02_characters/<id>.md          人物卡，一人一个 Markdown 文件
  03_outline/book.md             全书大纲
  03_outline/vol_01.md           卷纲（可多卷）
  03_outline/ch_001.md           章纲；可配置场景见 scenes.csv
  03_outline/scenes.csv          场景规划与顺序
  04_state/characters_state.md   人物当前状态权威表
  04_state/character_state_history.csv  状态变化章节、原因、时间历史
  04_state/timeline.md           时间线表（故事时间 / 叙述顺序 / 故事线 / 章节）
  04_state/foreshadowing.csv     伏笔台账（中文表头，含 id/埋设章/内容/计划回收章/状态等）
  04_state/chapter_progress.csv  章节状态与验收记录（待规划/待写作/草稿/待审稿/修改中/已定稿；含验收方式/跳过门禁/特批原因）
  04_state/style_guide.md        文风锚点
  04_state/memory/               全书/分卷/单章摘要 CSV、重要物品 items.csv
  05_drafts/ch_001/v1.md ...     不可变正文版本，只增不改
  06_review/                     审阅文档（目录保留）
  tasks/board.md                 任务板
  .novel/project.json            仅项目元数据：项目 ID、书名、题材、偏好、绑定 Skill
  .novel/proposals/              AI 候选记忆/修改建议（含验收后自动生成的待审候选，非正式数据）
  .novel/context-logs/           每次上下文组装的来源与截断记录（派生日志）
```

- `.dsh/novel-projects/registry.json` 只是可重建索引；剧情与设定不存数据库，正式数据始终是作品目录中的 MD/CSV。
- `05_drafts/ch_NNN/vN.md` 不可变：普通内容编辑产生 `vN+1`；“回滚”把旧版内容保存为新版本并置为`修改中`，不删除任何历史版本。
- 章节/文稿正式定稿、世界观核心设定修改、候选记忆应用都需要作者在界面中明确确认。正常验收要求工作台当前稿通过质量门并完成校对；未满足门禁的工作台验收属于作者显式特批，须填写原因并记入该次运行的 `run.json` 与 `chapter_progress.csv`；手动定稿同样属于作者显式特批，原因记入 `chapter_progress.csv`（没有工作台运行记录）。`project-tool.mjs` 对 AI 只读或写候选，不提供修改正式 MD/CSV 的写入命令。
- 世界观当前支持按条目编辑与锁定；人物状态以 `04_state/characters_state.md` 为权威并同步角色卡摘要，历史保留在 CSV。重要物品通过候选记忆应用或 owner RPC `itemSave` 修改；当前界面尚未单独提供物品编辑表单。
- 本阶段聚焦多级大纲与正文版本；独立审稿中心、关系图看板与 DOCX/EPUB 导出已在第三阶段补齐（见下文「已知限制」与 [docs/workbench.md](docs/workbench.md)）。
- 详细的数据格式、AI 候选记忆格式和操作说明见 [docs/projects.md](docs/projects.md)。

## 数据存放位置

所有数据都在**当前工作区**内，不写入插件目录：

| 内容 | 位置 |
| --- | --- |
| 素材卡 | `.dsh/novel-materials/library.json` |
| 来源记录 | `.dsh/novel-materials/sources.json` |
| 供 AI 阅读的 UTF-8 副本 | `.dsh/novel-materials/texts/<id>.txt` |
| 分析缓存（统计、章节表、阅读笔记） | `.dsh/novel-materials/analysis/<id>/` |
| 原始 TXT | 当前工作区根目录 |
| 生成的写作 skill | `.dsh/skills/<skillSlug>/` |
| 自动生成的阅读文档 | `小说素材.md`（勿手工编辑） |
| 跨进程锁、事务与恢复计划 | `.dsh/novel-materials/.control/`（程序控制数据，勿手工修改） |
| 自动/手动完整备份 | `.dsh/novel-materials/backups/`（默认保留最近 12 份自动备份） |
| 数据架构版本 | `library.json` / `sources.json` 的 `version: 2` 与 `revision` |

## 数据与隐私

- 插件只在本机读写工作区文件，**没有遥测、统计上报或任何把素材发往外部的代码**。
- 「拆解」由你主动发起的 DSH 会话及其配置的模型完成。会话读取本地文件时，文件内容会按 DSH 与模型服务商的规则发送给模型；这属于 DSH / 模型服务的数据处理范围，不是本插件上传的。
- 仓库本身不包含任何用户素材、书名、阅读笔记、密钥或本机路径；`.gitignore` 已排除 `.dsh/` 与 `小说素材.md`。提交 issue 或 PR 时，也请不要粘贴真实的个人素材、书稿内容或密钥。
- 导入时仅接受 `.txt`，单文件 ≤ 30 MB，自动识别 UTF-8 / GBK(GB18030) / UTF-16，并拒绝二进制 / 乱码文件和过短文本（< 20 字）。

## 版权与使用边界

- **只导入你有权使用的文本**：公版作品、获得作者授权的作品，或明确以开放许可证发布的作品。导入确认勾选只是提醒，插件无法替你核实权利归属。
- 本插件生成的是结构分析、写法总结与**原创**变体示例；请勿把原书的长段落、独创情节或人物设定直接搬进自己的作品或二次分发。`voice-samples.md` 要求是仿写而非原文摘抄。
- 你导入的书籍、生成的卡片与 skill 的版权与合规责任由使用者承担；本项目的 MIT 许可证只覆盖本仓库的代码与文档，不授予任何第三方作品的任何权利。
- 仓库不附带受版权保护的书籍、素材库或拆解成果作为示例。

## 可靠性设计

- 卡片和来源的 UI 与 CLI 写入共用 `workspace-lock.js` 的跨进程锁、`transaction-store.js` 的日志事务与 `schema.js` 的严格校验。进程内队列只用于排队，不作为并发保护。详见 [docs/data-safety.md](docs/data-safety.md)。
- 事务状态显式区分 `staging/prepared/committing/committed/rolling-back/rolled-back`：提交中崩溃幂等前滚，回滚中崩溃继续回滚。原子写只使用临时文件 + `fsync` + `rename`，绝不降级为直接覆盖。
- 非法或未知版本的数据会被拒绝并保持磁盘原样，不会自动删除卡片、替换 ID、清空来源或截断字段。v1 → v2 迁移前强制创建完整备份。
- 普通内容编辑只提交可编辑字段并带卡片 `revision`；过期编辑返回 `version-conflict`。评分、累计次数、使用历史和来源关联由独立操作维护。
- 重拆先 `merge-cards --preview` 再 `--apply <planId>`；按稳定 `originKey` 与字段指纹识别 AI 可更新字段，人工修改进入冲突清单、默认保留；未匹配旧卡不删除。旧 `--replace-source` 参数已停用，仅返回迁移提示。
- `skillSlug` 同时对磁盘已有 skill 目录和 `sources.json` 已预留的 slug 查重，避免同名书互相覆盖。
- `小说素材.md` 只有在内容实际变化时才重写；若工作区已有同名非自动生成文件，则写到 `小说素材_自动生成.md`。
- 完整备份逐文件校验 SHA-256；恢复先生成计划并校验 `revision`，应用前再次校验备份、版本和过期时间，自动创建 `pre-restore` 备份。详见 [docs/backup-restore.md](docs/backup-restore.md)。
- 自动备份每日首次修改前触发一次；迁移、恢复、安全合并前也会自动备份。备份保存在本地，不上传、不进入模型提示。
- RPC 通道仅允许工作区所有者（owner）调用。

## 已知限制

- 开发与界面验收在 Windows + DSH `0.3.0-rc.5` 上进行，CI 在 Ubuntu + Node 20/24 上运行单元测试；macOS 与其他 DSH 版本未验证。
- 导入仅支持 TXT，不支持导入 EPUB / DOCX / PDF 或扫描件 OCR；导出支持 TXT / Markdown / DOCX / EPUB3（默认仅导出已验收版本）。
- 拆解质量取决于当前会话模型与阅读覆盖范围；插件会要求 AI 如实说明哪些章节细读、哪些略读，但不能保证分析一定准确。
- 素材库为单用户本地工具设计，不含多人协作或云同步。
- 第三阶段已覆盖单模型五角色创作工作台、独立审稿中心/质量门、十章连续性审计、卷末对账、结局前伏笔检查、人物关系图/时间线/伏笔/进度看板、文本质量分析、TXT/Markdown/DOCX/EPUB 导出，以及第二轮五处规则修正；多智能体八席位剧组模式（L2）和可选向量语义检索尚未实现。
- 智能素材检索与上下文组装目前是本地确定性规则/分词匹配，不是向量语义检索，也不调用第二个模型；推荐结果仍需作者判断和原创化改写。
- 记忆候选仅保存建议；工作台验收后会自动生成待审候选，但只有作者在界面展开审阅并确认应用后才写入正式 MD/CSV；生成失败可重试且不撤销验收。界面已补重要物品编辑/删除与最近人物状态历史展示。
- 工作台模型调用使用 DSH 当前会话模型路由；若当前模型/供应商拒绝温度或推理力度控制项，会自动退回该模型已验证的默认控制设置，不更换路由。模型调用耗时取决于所选模型；角色预算已提高以减少截断，但输出达到 token 上限时本次调用报错且不保存截断内容，需重试。
- 章节自动切分仍是启发式；低置信度、目录或异常标题应在拆解前人工检查。手动修正通过 `chapters.manual.json` / `--manual` 完成。
- 任务进度、检查点是 AI 通过脚本按实际阶段回报的协作式记录，不是后台自动运行模型的长任务队列。取消请求在 AI 下一次调用脚本时生效。
- 跨进程锁只承诺本机本地磁盘；网络共享目录、多机同时编辑不支持。

## 目录结构

```text
.
├─ index.js               # DSH Host 插件：RPC 通道与系统提示词
├─ client.js              # 右侧边栏前端（window.__ModuleLoader__ 模块）
├─ core.js                # 向后兼容的纯校验、评分 / 使用计数、拼音 slug 等共享函数
├─ atomic-write.js        # fsync + rename 原子写，无覆盖回退
├─ workspace-lock.js      # 跨进程锁、心跳、陈旧锁回收
├─ transaction-store.js   # 双文件事务日志、前滚/回滚恢复、版本号
├─ schema.js              # 严格字段校验与 v1 → v2 迁移
├─ card-merge.js          # 安全重拆：稳定 ID、字段指纹、预览/应用
├─ task-store.js          # 持久化拆书任务、检查点、覆盖记录
├─ backup.js              # 完整备份、校验、预览、恢复与回滚
├─ backup-tool.mjs        # 备份与恢复 CLI
├─ search-core.js         # 本地 MiniSearch 中文检索
├─ analyzer-core.js       # 章节切分与客观统计纯函数
├─ project-format.js      # MD 分节/表格、CSV 与章节号解析
├─ project-store.js       # 作品元数据、人物卡、世界观分节、项目文件事务
├─ project-outline.js     # 全书/卷/章纲、场景、不可变正文版本
├─ project-memory.js      # 人物状态、时间线、伏笔、摘要、物品与候选记忆
├─ techniques-store.js    # 人类创作技巧知识库
├─ skill-store.js         # Skill 目录、项目绑定与冲突检查
├─ recommend-core.js      # 按作品素材推荐与上下文组装
├─ project-tool.mjs       # AI 只读/候选记忆 CLI
├─ review-core.js         # Rubric 校验、硬规则脚本、质量门
├─ workbench-core.js      # 五角色工作台状态机、工件、作者验收门禁与验收后候选记忆
├─ audit-core.js          # 审稿报告、连续性审计、卷末对账、结局前检查
├─ model-bridge.js        # 复用 DSH 当前会话模型路由的调用桥
├─ analytics-core.js      # 文本质量指标、关系图/时间线/看板数据
├─ export-core.js         # TXT/Markdown/DOCX/EPUB 本地导出
├─ doc.js                 # 生成 小说素材.md
├─ analyze-text.mjs       # TXT 章节切分、人工修正与客观统计 CLI
├─ library-tool.mjs       # AI 写入卡片 / 安全合并 / 任务 / 使用记录的 CLI
├─ docs/                  # 数据安全、作品、工作台/审稿/导出指南
├─ sync-doc.mjs           # 仅刷新 小说素材.md
├─ pinyin-data.json       # 由 Unicode Unihan kMandarin 生成的拼音表（见 THIRD_PARTY_NOTICES.md）
├─ scripts/
│  └─ build-pinyin-data.mjs
├─ test/                  # node:test 自动化测试
├─ locale/                # 中英文界面标题与描述
├─ icon.svg               # 插件图标
├─ cordis.patch.yml       # DSH bundle 声明
├─ package.json
├─ CHANGELOG.md
├─ CONTRIBUTING.md
├─ LICENSE
└─ THIRD_PARTY_NOTICES.md
```

## 开发与测试

需要 Node.js 20 及以上（CI 在 Node 20 与 24 上运行）。安装运行时依赖后运行测试：

```bash
# 首次安装依赖（MiniSearch 与 fflate，均纯 JS、无原生模块）
npm install --ignore-scripts

# 运行全部测试（Node 内置测试运行器）
npm test

# 或
node --test
```

`pinyin-data.json` 由 Unicode 字符数据库 Unihan 的 `kMandarin` 字段生成，用于把中文书名转写成小写 ASCII 拼音 slug。重新生成：

```bash
node scripts/build-pinyin-data.mjs <path-to-Unihan_Readings.txt>
```

数据来源、版本与许可证全文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

欢迎提交 issue 与 PR，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

本项目代码与文档采用 [MIT License](LICENSE)。第三方依赖 MiniSearch、fflate（均 MIT）与第三方数据 Unicode Unihan 按其自身许可证授权，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
