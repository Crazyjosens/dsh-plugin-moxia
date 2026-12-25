# 作品创作（作品管理，第二阶段）使用与数据格式

## 原则

- 作品是当前工作区内的独立目录，遵循 `Chuangzuo.md` 的 `00_premise.md`、`01_world.md`、`02_characters/`、`03_outline/`、`04_state/`、`05_drafts/`、`06_review/`、`tasks/` 布局。
- 正式故事数据只保存在作品目录的 Markdown / CSV 文件中，不建立独立剧情/记忆数据库。`.dsh/novel-projects/registry.json` 只是可重建索引；`.novel/project.json` 只存项目 ID、书名、题材、偏好和绑定的专项 Skill 名称。
- 所有写入沿用第一阶段的跨进程锁、事务日志、原子写与每日备份；草稿版本文件只创建、不覆盖。
- AI 不直接改正式数据：`project-tool.mjs` 只读或写候选；界面 RPC 仅允许工作区所有者（作者）调用。定稿、核心规则修改、候选记忆应用均需作者明确确认；工作台正常验收只要求当前验收文本通过本地确定性硬检（元文本、截断、占位符、格式损坏），审稿评分与校对不是前置条件；硬检未通过时须作者显式特批并记录原因。
- 默认 `novel-creation-preferences` 始终生效、不可停用/替换。专项 Skill 按作品绑定，冲突只提示、不自动裁决。

## 目录与文件

| 文件 | 用途 |
| --- | --- |
| `00_premise.md` | 故事内核：一句话核心、三幕式一句话 |
| `01_world.md` | 世界观分节；标题为“硬性规则”的段落默认锁定。锁定标记为正文首行 `<!-- novel:locked -->` |
| `02_characters/<id>.md` | 人物卡。固定 H2：别名、身份、年龄、外貌、性格、背景经历、行为动机、核心欲望、缺点与弱点、语言习惯、绝不会做的事、人物关系、成长弧线、当前状态、已知信息、未知信息、首次登场章节、最近出现章节。保留未知扩展 H2。 |
| `03_outline/book.md` | 全书大纲分节：全书主线、主线升级阶梯、分卷规划、结局方向、情绪曲线 |
| `03_outline/vol_NN.md` | 卷纲：本卷目标、阻力升级、关键转折、新伏笔、情绪曲线、卷末钩子、备注 |
| `03_outline/ch_NNN.md` | 章纲：章节目标、主视角人物、核心冲突、情节推进、人物关系变化、情绪节拍、信息揭露、伏笔安排、章末钩子、关联素材；元数据 bullets 含 id、volume、title、planned_words |
| `03_outline/scenes.csv` | 场景：id,章节,顺序,标题,地点,人物,目标,冲突,转折,备注 |
| `04_state/chapter_progress.csv` | 章节进度：id,status,actual_words,current_version,updated_at,finalized_version,finalized_at,accepted_version,accepted_at,acceptance_mode,skipped_gates,acceptance_reason；合法状态：待规划、待写作、草稿、待审稿、修改中、已定稿。后三列记录最近一次验收方式、被特批跳过的门禁与特批原因：正常验收 `acceptance_mode=normal` 且跳过项与原因为空；特批验收为 `author-override` |
| `04_state/characters_state.md` | 人物当前状态权威表：character,姓名,位置,状态,已知信息,未知信息,关系,持有物,更新章节,更新原因 |
| `04_state/character_state_history.csv` | 状态变化历史：上述列 + recorded_at；每次更新追加一行 |
| `04_state/timeline.md` | 时间线表：id,故事时间,叙述顺序,章节,故事线,标题,描述,人物,状态。倒叙/插叙通过“故事时间”和“叙述顺序”分离表达；故事线可为主线/支线/人物线/情感线/悬念线 |
| `04_state/foreshadowing.csv` | 伏笔表：id,标题,内容,埋设章,涉及人物,关联剧情,推进记录,计划回收章,实际回收章,重要程度,状态,更新说明；状态：待埋设、已埋设、推进中、待回收、已回收、已废弃 |
| `04_state/memory/book_summary.md` | 全书摘要（全书摘要、主要角色弧光、未解决冲突） |
| `04_state/memory/volume_summaries.csv` | 分卷摘要 |
| `04_state/memory/chapter_summaries.csv` | 单章正式摘要，仅已定稿章可写 |
| `04_state/memory/items.csv` | 重要物品：id,item,owner,location,status,chapter,notes |
| `04_state/style_guide.md` | 文风锚点 |
| `05_drafts/ch_NNN/vN.md` | 正文不可变版本；每次保存不同内容追加最大版本号 +1；回滚也生成新版本并置为修改中 |
| `tasks/board.md` | 任务板 |
| `.novel/project.json` | 项目元数据（非剧情数据） |
| `.novel/proposals/` | AI 候选记忆 JSON；非正式数据。工作台验收后在后台生成并待作者确认的候选带 `createdBy`、`sourceRunId`、`sourceVersion`、`model`、`warnings` |
| `.novel/memory-jobs/` | 验收后候选记忆后台任务；`queued/running/generated/failed/superseded`，记录来源版本、正文哈希、尝试次数与失败原因。只持久化任务状态，不改正式记忆 |
| `.novel/context-logs/` | 上下文组装来源/截断日志；派生记录 |

## 接管已有 Chuangzuo 作品

「墨匣 → 作品创作 → 项目」中填写已有目录名和书名，勾选“接管已有兼容目录”再创建。系统只补齐缺失的扩展文件/元数据，不覆盖已有 MD/CSV、人物卡或草稿。已有 `03_outline/ch_NNN.md` 与 `05_drafts/ch_NNN/vN.md` 会在列表中以兼容方式识别；首次编辑时会补进 `chapter_progress.csv`。非空不兼容目录不会被静默覆盖。

现有空目录（例如 `小说1`）直接填写该目录名即可初始化。

## 章节状态与定稿门禁

1. 创建章纲 → 状态为待写作；保存新正文版本 → 草稿或修改中；可手动设为待审稿/修改中。
2. 正常定稿/验收走「创作工作台」：当前验收文本通过本地确定性硬检后，由作者确认验收（详见 [workbench.md](workbench.md)）。审稿、评分与校对只作参考证据，不阻断验收。
3. 正文版本页的“特批定稿（需填原因）”是作者显式特批路径，不经过工作台硬检与校对。`chapterFinalize` 必须传 `confirmed: true`、`skipGate: true` 并填写原因（界面与服务端均要求去除首尾空白后至少 2 个字符、不超过 2000 字符，否则返回 `skip-reason-required` / `field-too-long`），由服务端记录 `acceptance_mode=author-override`、`skipped_gates=workbench-quality-gate,workbench-proofread` 和 `acceptance_reason`；不带 `skipGate: true` 的手动定稿会被拒绝（`author-gate-required`）。工作台特批验收把 `acceptance_mode=author-override`、`skipped_gates`（未通过的本地硬检，如 `hard_check`；旧运行的 `quality_gate`/`proofread` 记录保留兼容，多个以逗号分隔）和 `acceptance_reason` 写入 `chapter_progress.csv`，并把原因记入 `run.json` 的 `run.acceptance.skipReason`。
4. 定稿后仍可保存新版本：自动变为修改中，旧版本与定稿文件不被改写；`acceptance_mode` 等验收记录保留在该行，直到下一次验收覆盖。正式章节摘要和候选记忆只有在当前状态为已定稿时才能应用。

## 候选记忆格式

AI 先读取正文（作者提供或明确允许阅读的草稿），把建议写到工作区临时 JSON 文件，再运行：

```bash
node project-tool.mjs propose-memory "<workspace>" "<projectId>" ch_012 --file "<payload.json>"
```

payload 示例：

```json
{
  "summary": "本章发生了什么事",
  "characters": ["char_ab12cd34"],
  "events": ["本章关键事件"],
  "openConflicts": ["仍未解决的冲突"],
  "characterStates": [{"character": "char_ab12cd34", "location": "当前位置", "condition": "状态/伤势", "known": "已知信息", "unknown": "未知信息", "relationships": "关系变化", "possessions": "持有物", "reason": "变化原因"}],
  "timeline": [{"storyTime": "故事内时间", "narrativeOrder": "1", "line": "主线", "title": "事件标题", "description": "事件描述", "characters": "涉及人物"}],
  "foreshadowing": [{"id": "fs_x", "title": "伏笔标题", "内容": "内容", "埋设章": "ch_012", "计划回收章": "ch_020", "状态": "已埋设"}],
  "items": [{"item": "物品名", "owner": "持有者", "location": "位置", "status": "状态", "chapter": "ch_012", "notes": "备注"}]
}
```

`propose-memory` 只写 `.novel/proposals/memory-ch_012-*.json`，不会改任何正式文件。

**工作台验收后的后台候选**：工作台验收成功会先保存不可变定稿、写入素材使用记录并立即返回；候选记忆任务在 `.novel/memory-jobs/` 排队，随后用当前会话模型基于本次验收的不可变最终正文在后台提取，写入 `.novel/proposals/`，状态 `pending`，带 `createdBy: "workbench"`、`sourceRunId`（来源运行）、`sourceVersion`（生成时依据的验收版本）、`model: {provider, model}` 与 `warnings`（被忽略条目等整理提醒）。生成只写候选，不直接改正式账本；后台失败不撤销验收，可在工作台重试；版本过期（`superseded`）的旧任务不会生成候选覆盖最新账本；同一运行/版本已有未驳回（待处理或已应用）候选时不会重复生成或重复调用。候选卡片可展开“查看完整候选内容（应用前请审阅）”后再决定是否应用。生成、租约恢复、去重与重试细节见 [workbench.md](workbench.md)。

作者在「墨匣 → 作品创作 → 记忆与伏笔」查看候选并点击「确认应用到正式记忆」（`confirmed: true`）后，系统在一个事务中更新正式摘要 CSV、人物状态表+历史、角色卡摘要、时间线 MD、伏笔 CSV、物品 CSV，并把候选标为 `applied`（已应用候选不能重复应用）。若本章未定稿或未确认，应用被拒绝，候选保持原状；若候选带 `sourceVersion`，还要求它等于 `chapter_progress.csv` 当前的 `accepted_version`，否则返回 `proposal-stale`，防止旧正文候选覆盖新定稿的账本。点击「驳回（不写入）」只把候选标为 `rejected`，不写任何正式文件；驳回后的候选不能应用。

## 技巧库与 Skill

- 技巧库目录固定为工作区 `人类的创作技巧/`。插件生成的技巧为一个 Markdown 文件，含适用场景、方法步骤、示例、不适用与风险、自己的变式；“移除”只会移入 `人类的创作技巧/.trash/` 备份。目录中原有人工笔记（除 README.md 外）也会被列出。
- Skill 目录来自 `.dsh/skills/<name>/SKILL.md`。列出用途/触发条件/适用题材（frontmatter 的 scope 或默认说明）、版本（SKILL.md 内容 SHA-1 前 12 位）、引用文件、若来自拆书则关联 `sources.json` 的生成来源。
- 项目绑定列表存于 `.novel/project.json` 的 `skills`，只接受存在的专项 Skill 名称，不接受 `novel-creation-preferences`。默认 Skill 不可停用/替换；清空专项绑定即对该作品停用专项，不修改磁盘上的 Skill 文件。
- 冲突检查覆盖：覆盖/忽略默认偏好声明（error）、第一/第三人称冲突（warning）、多男主与默认单男主冲突、成人/露骨内容与默认边界冲突、多个专项 Skill 之间明显人称冲突、重复调用名与缺少默认默认偏好。只报告，不自动取舍；出现冲突按工作区规则交作者裁决。

## 上下文组装与推荐

`project-tool.mjs context` 只组装与当前章节有关：

1. 默认 `novel-creation-preferences` 与当前作品绑定的专项 Skill；
2. 作品元数据/内核；世界观硬性规则与相关设定；
3. 当前章纲涉及的人物卡与 `04_state` 最新状态（人数多时只取章纲中出现的人物；人物少时全部加载）；
4. 全书大纲、当前卷纲、当前章纲；
5. 上一章正式摘要与**上一章作者已验收版本**的结尾 500 字；如果定稿后又有未验收新草稿，只读取已验收版本并在上下文注明；如果上一章尚未验收，不加载其草稿正文，只注明状态；
6. 未收伏笔、近期时间线、重要物品、卷摘要、文风锚点、本章目标与限制；
7. 本地检索出的默认 1–2 张（Chuangzuo.md 建议每章 1–2 张）相关素材卡及推荐理由/风险/变体建议。

以上默认偏爱、世界观硬性规则、当前章纲、写作目标与限制为**必要段**：若预算不足以完整容纳，`assembleWritingContext` 会返回 `context-budget-insufficient` 并列出所需预算与受保护段，不会静默截断或丢弃；作者需提高预算或精简非必要设定后再运行。

首选用 `maxTokens`（工作台默认 36000，范围 64–200000）：必选段与稳定前缀标记为 `protected`，其余为 `compressible`，按优先级填充，超出时截断并在来源记录标记；`compression` 候选只允许替换已有来源的可压缩段，未知来源、受保护段或歧义来源会被拒绝。仍保留 `maxChars` 兼容路径（默认 36000 字符，最小 2000、最大 60000）。每次组装写 `.novel/context-logs/`（不写 canon），记录章节、预算、token 估算、包含/截断/压缩/排除的节、实际读到的文件、Skills、推荐卡 id、用户输入。可传 `writeLog:false`（RPC）或 `--json` 查看结构。

推荐打分（`recommend-core.js`）完全本地：题材 scope 匹配（不匹配默认跳过，`allowOtherGenre` 可显式放宽并扣分）、章纲/查询关键词命中、标签/字段重合、用户评分（1 星降权）、累计使用次数、卡片状态/完整度、同作品最近冷却（默认 5 章，按 `projectId`+`chapterId`/章号；`includeRecent` 可显式包含并给出重复风险）、同作品历史使用次数。输出包含推荐理由、适用位置、可迁移方法、风险、原创化变体建议和匹配分。推荐是确定性规则，不是向量语义检索，也不调用模型。

### 作品关联的素材使用记录

作者确认采用后，界面调用 `useCard` 或 CLI：

```bash
node library-tool.mjs use "<workspace>" --cards "<cardId>" --chapter "第12章" --project "<projectId>" --volume "vol_01" --chapter-id "ch_012" --note "采用了什么方法" --mark-used
```

`usageLog` 新增条目会带 `projectId`、`volumeId`、`chapterId`；旧记录没有 `projectId` 时仍按兼容方式参与当前作品的章号冷却。去重按章标签在同一项目内比较；未绑定项目的旧式用法保持原行为。不同作品的冷却与使用统计互不影响。

**使用记录门禁**：只要记录携带 `projectId` + `chapterId`（工作台验收自动记录或界面“采用并记录”），服务端会检查该章当前已验收/已定稿且验收版本等于当前版本；未验收或定稿后又有未验收新草稿时返回 `chapter-not-accepted`，不写入正式使用记录。工作台里勾选的素材只作为本次候选，作者验收成功后才正式 `useCount +1`。

**接管旧作时的自定义格式**：`characters_state.md`、`timeline.md` 若原本是自由纯文本或非插件表格，第一次通过插件更新时会把原文完整保留在文件前部，并在 `<!-- novel:managed-table:start -->…<!-- novel:managed-table:end -->` 区块追加插件维护表，不转换或删除人工内容；`foreshadowing.csv` 保留原自定义列与值，只补必要默认列；人物卡/世界观/大纲/摘要/技巧的 Markdown 前言和未知 H2 节保留。此规则由测试覆盖。
