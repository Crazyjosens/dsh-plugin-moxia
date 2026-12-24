# 上游开源模块调研（第四轮：文学质量与效率）

> 调研日期：2026-12-24（Asia/Shanghai）。
>
> 范围：只核实下述六个仓库的默认分支、许可证、指定主题相关文件，并在系统临时目录中的浅克隆上读取、运行小型探针；没有向插件仓库安装依赖，没有修改插件源码、`package.json`、`THIRD_PARTY_NOTICES.md`。本文件是本次唯一写入仓库的文件。
>
> 下文中的“实测探针”是本次自行构造的小样本运行结果，不是上游基准成绩；行号均对应表内固定的 commit。

## 0. 结论先行

1. 六个仓库均存在、非空、未归档，默认分支都是 `main`，GitHub API 与各仓库 `LICENSE` 都确认 **MIT**；固定 SHA 见下表。
2. **本轮最值得真正采用的是 `MAXCUK/renwei` 的六个 ESM 源码/数据文件**：`deai-check.mjs`、`lib/deai.mjs`、`lib/zh-text.mjs`、`data/rules.json`，以及 `style-fingerprint.mjs`、`lib/fingerprint.mjs`（两个脚本共用一份 `lib/zh-text.mjs`）。它们都是 `type: module` 的纯 JavaScript，只依赖 Node 内置模块，上游声明 Node >=18，不需要新增运行时依赖，适合直接适配到本插件。
3. `zenstory-ai/oh-story` 的价值主要在**问题分级、书级白名单、定点复查、退化检查和作者记忆边界**，不在整套照搬。其句式检测器是 120KB 的 CommonJS CLI、无模块导出；若后续要少量复用代码，优先只移植 `style-whitelist.js`（52 行）和 `check-degeneration.js`（572 行）并补 ESM 入口，句式规则只借鉴分级与阈值思路，避免与 renwei 的 71 条规则重复计分。
4. `oh-story-dsh` 是强绑定 DSH Host/Browser API 的 TypeScript/React/Cordis 工程，且针对 DSH `0.3.0-rc.4`；当前插件声明 `^0.3.0-rc.5`，只能借鉴“原生会话/按需子角色/运行状态”的接线方式，不能当纯 JS 模块引入。
5. `sepia`、`novel-style-skills`、`wei125775-lab/deai` 的核心产物都是提示词/规则文档或 Python 脚本，而非可直接嵌入的 ESM 检测模块。sepia 的 30 项诊断是**人工启发式三诊**，不是自动检测器；novel-style 的评估脚本有四个维度固定写死为 6 分；deai 的 Python 脚本没有引号遮罩，实测会把正常对白中的“仿佛……”“——”直接判 FAIL。三者均建议只借鉴设计。

> **落地状态（主代理补充）**：本轮已将 Renwei 的 `deai-check` 纯规则引擎与 `style-fingerprint` 纯 API 原样放入 `vendor/renwei/`，由 `renwei-adapter.js` 适配。`analytics-core.js` 的 `detectAiTone` 仅把其 `excess > 0` 命中作为 `advisory` 补充字段，不并入 AI 味评分/质量门，不使用上游 `index/grade`；`style-core.js` 在文风档案与漂移结果中附带 Renwei 指纹供人工对照。其余五个项目仍只借鉴设计，没有复制源码。

## 1. 仓库、许可证与固定版本

核实方式：`git ls-remote --symref https://github.com/<owner>/<repo>.git HEAD` 取得默认分支与 HEAD；`git clone --depth 1 --single-branch` 后以 `git rev-parse HEAD` 复核；许可证正文读取自克隆；GitHub API 的 `license.spdx_id` 全部为 `MIT`、`archived` 全部为 `false`。

<!-- 表格必须列：项目/固定 commit SHA/许可证文件路径与版权行/采用方式/具体文件/理由与风险 -->
| 项目 | 固定 commit SHA | 许可证文件路径与版权行 | 采用方式 | 具体文件 | 理由与风险 |
|---|---|---|---|---|---|
| [zenstory-ai/oh-story](https://github.com/zenstory-ai/oh-story) | `808b521c84823b7631ddad72049358ef2b0605ac`（main，2026-12-24） | [`LICENSE`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/LICENSE) L3：`Copyright (c) 2025-2026 oh-story-claudecode` | **仅借鉴**（两个小文件可作后续 ESM 移植候补） | [`skills/story-deslop/scripts/check-ai-patterns.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/check-ai-patterns.js)、[`ai-patterns-long.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/ai-patterns-long.js)、[`ai-patterns-short.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/ai-patterns-short.js)、[`style-whitelist.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/style-whitelist.js)、[`check-degeneration.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/check-degeneration.js)、[`references/deslop-guide.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/references/deslop-guide.md) | 检测、分级、复查、作者豁免的设计成熟；但检测器是无导出的 CJS CLI，整包照搬成本高且与 renwei 重叠。适合借鉴“review_required/advisory + mechanical/semantic + 书级白名单 + 复扫上限”。 |
| [zenstory-ai/oh-story-dsh](https://github.com/zenstory-ai/oh-story-dsh) | `651637a6335feb4eda18aab5e8001a88ed1c97c7`（main，2026-12-21） | [`LICENSE`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/LICENSE) L3：`Copyright (c) 2026 worldwonderer`；[`packages/dsh-plugin/LICENSE`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/LICENSE) 与之 SHA-256 相同 | **仅借鉴** | [`docs/ARCHITECTURE.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/docs/ARCHITECTURE.md)、[`packages/dsh-plugin/src/role-tool.ts`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/src/role-tool.ts)、[`skill-provider.ts`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/src/skill-provider.ts)、[`client/production-runtime.ts`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/src/client/production-runtime.ts) | TypeScript/React/Cordis，peer 依赖十余个 DSH 包并锁定 Host 线；没有独立的小型 ESM 文学模块。可借鉴原生会话所有权、Skill 桥接、`subagents.startActivation`、运行态状态机，不宜复制实现。 |
| [MAXCUK/renwei](https://github.com/MAXCUK/renwei) | `476dc23138bee549df2fac3f76484552b59a8e57`（main，2026-10-12） | [`LICENSE`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/LICENSE) L3：`Copyright (c) 2026 mol` | **直接适配（首选）** | **去AI味**：[`skills/renwei-deai/scripts/deai-check.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/scripts/deai-check.mjs)、[`lib/deai.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/scripts/lib/deai.mjs)、[`lib/zh-text.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/scripts/lib/zh-text.mjs)、[`data/rules.json`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/data/rules.json)；**文风指纹**：[`skills/renwei-style/scripts/style-fingerprint.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-style/scripts/style-fingerprint.mjs)、[`lib/fingerprint.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-style/scripts/lib/fingerprint.mjs) | 纯 ESM、仅 Node 内置模块、无 npm 依赖，代码体量小且自带测试。需注意 AI 腔指数和等级对短文本很敏感，规则默认也会扫对白；应作为可解释的局部提示，而非全文质量总分或自动改写指令。 |
| [Nanako0129/sepia](https://github.com/Nanako0129/sepia) | `c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37`（main，2026-12-06） | [`LICENSE`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/LICENSE) L3：`Copyright (c) 2026 Nanako Tsai` | **仅借鉴** | [`skills/sepia/references/rubric.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/skills/sepia/references/rubric.md)、[`narrative-pass.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/skills/sepia/references/narrative-pass.md)、[`style-pass.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/skills/sepia/references/style-pass.md)、[`scripts/check_persona.py`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/scripts/check_persona.py) | 三层诊断是给模型读的 Markdown 方法/rubric，不是可执行 JS 检测器。Python 脚本只校验版本号与 persona 文件结构。可借鉴“三层顺序、逐条引证、不得合成作者概率、反过度纠正白名单”，阈值须本地校准。 |
| [xianzl/novel-style-skills](https://github.com/xianzl/novel-style-skills) | `649308e305d1cda1ce4b1f9154115981e9240713`（main，2026-05-08） | [`LICENSE`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/LICENSE) L3：`Copyright (c) 2026`（版权人未具名）；有 [`NOTICE.md`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/NOTICE.md) L1–L9 声明受 forge-skill 启发、非官方分支 | **仅借鉴** | [`README_ZH.md`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/README_ZH.md)、[`forge-novel-style/references/novel_style_schema.md`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/forge-novel-style/references/novel_style_schema.md)、[`novel_style_validator.py`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/forge-novel-style/scripts/novel_style_validator.py)、[`novel_style_fusion.py`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/forge-novel-fusion/scripts/novel_style_fusion.py)、[`novel_style_eval.py`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/eval-novel-style/scripts/novel_style_eval.py)、[`novel-use/SKILL.md`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/novel-use/SKILL.md) | 档案分层（L0–L9）与“先过故事发动机”可借鉴；代码全是 Python 标准库。评估脚本四个维度固定 6 分、仅少量启发式有效；融合脚本默认只是主档案补缺，不是语义级融合。BOM 输入还会触发 JSONDecodeError。 |
| [wei125775-lab/deai](https://github.com/wei125775-lab/deai) | `c53d22e733c9607675b7e0c63b04dedebca7dd8a`（main，2026-09-06） | [`LICENSE`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/LICENSE) L3：`Copyright (c) 2026 wei125775-lab` | **仅借鉴** | [`SKILL.md`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/SKILL.md)、[`references/calibration.md`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/references/calibration.md)、[`references/gates.md`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/references/gates.md)、[`scripts/check_deai.py`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/scripts/check_deai.py) | 四档操作、A/B/C 分级、信息守恒、删除上限值得借鉴；Python 脚本仅 185 行、无 JSON/无引号隔离，实测会把对白中的“仿佛……”“——”判 FAIL。不要直接当质量门禁。 |

补充：`git ls-remote` 核实的固定 SHA 与浅克隆 `git rev-parse HEAD` 一致；`novel-style-skills` 与 `deai` 都没有根 `package.json`，因此不存在可直接 `import` 的 ESM 入口。

## 2. 直接适配首选：MAXCUK/renwei

### 2.1 文件、依赖与可移植性

上游根 `package.json`：`"type": "module"`、`"license": "MIT"`、`"engines": {"node": ">=18"}`，无 `dependencies`/`devDependencies`；测试命令是 Node 自带 `node --test`。本次只运行了 `tests/deai.test.mjs`、`tests/style.test.mjs`、`tests/zh-text.test.mjs`，结果为 **24 passed / 0 failed**。

| 文件 | 行数 | 形态与导出 | 依赖 | 适配判断 |
|---|---:|---|---|---|
| `skills/renwei-deai/scripts/deai-check.mjs` | 186 | CLI 入口；`node:fs`、`node:path`、`node:util parseArgs` 与两个本地模块 | 本地 `zh-text.mjs`、`deai.mjs`、`data/rules.json` | 适合直接适配；但自动读的是 renwei 的工作区约定，需改成显式参数或插件配置 |
| `skills/renwei-deai/scripts/lib/deai.mjs` | 408 | 导出 `loadRuleBook`、`buildRules`、`matchRule`、`analyzeText`、`renderText`、`renderSummary`、`summarize` 等 | `node:fs`、`node:path`、`node:url`、`zh-text.mjs` | 首选适配；纯函数集中，报告结构稳定 |
| `skills/renwei-deai/scripts/lib/zh-text.mjs` | 327 | 中文段落/分句/对话遮罩、统计、章节排序等纯函数 | `node:fs`、`node:path` | 与 style 共用；移植时只保留一份，避免两处漂移 |
| `skills/renwei-deai/data/rules.json` | 874 | 规则书：71 条规则 + 3 条节奏阈值；`version: 1` | 无 | 可直接带走；须保留来源与版本字段，修改规则时记录派生版本 |
| `skills/renwei-style/scripts/style-fingerprint.mjs` | 87 | CLI 入口：样本指纹、`--save`、`--compare`、`--baseline`、`--json` | 本地 `zh-text.mjs`、`fingerprint.mjs`；Node 内置 | 可直接适配；输出基线 JSON，便于做仓库内本地文件 |
| `skills/renwei-style/scripts/lib/fingerprint.mjs` | 346 | 导出 `fingerprint`、`METRICS`、`diffMetrics`、`drift`、`compareTexts` 与渲染函数 | 本地 `zh-text.mjs` | 首选适配；可用作“文风漂移提醒”而非强制门禁 |

原文位置：`deai-check.mjs` L2–L18（导入）、L20–L36（CLI 契约）、L162–L186（报告与退出）；`lib/deai.mjs` L54–L56（规则读取）、L112–L130（构建规则）、L136–L153（遮罩/区间）、L172–L315（分析主流程）；`lib/zh-text.mjs` L52–L81（分段）、L83–L122（分句）、L124–L169（对话遮罩/比例）；`style-fingerprint.mjs` L8–L20（用法）、L59–L86（对比/基线/保存）；`lib/fingerprint.mjs` L107–L194（指纹主体）、L196–L219（15 项指标与阈值）、L221–L243（漂移）、L247–L271（对比学习）。

### 2.2 去AI味检测：`deai-check.mjs` + `lib/deai.mjs` + `rules.json`

**输入/输出。** CLI 接受文件、目录（只收 `.md/.txt`）或 `-` 标准输入；选项含 `--genre`、`--extra`、`--allow`、`--no-workspace`、`--json`、`--all`、`--max-index`、`--list-rules`。`--json` 返回 `{files:[...], summary:{...}}`，单文件报告含 `chars/han/paragraphs/sentenceCount/avgSentence/sentenceCV/narrationParagraphs/singleSentenceRatio/dialogueRatio/index/grade/counts/rules/rhythm`；每条规则命中含 `line/column/match/before/after`。默认文本模式每条最多展示 5 处；指定 `--max-index` 且超限时退出 1，普通检测退出 0。实现见 `deai-check.mjs` L20–L36、L162–L186，`deai.mjs` L304–L315、L327–L362。

**规则规模。** `rules.json` 有 71 条规则：high 21、medium 34、low 16；按类别为 cliche 24、structure 18、telling 6、sublimation 7、dialogue 5、modifier 6、connector 2、residue 3。权重 high/medium/low = 3/2/1（L3）；等级线为 `<1 自然`、`<3 有些 AI 腔`、`<6 AI 腔明显`、否则 `AI 腔严重`（L16–L21）。

**阈值与计分。**

- 每条规则有 `limit`（每万字允许次数）与可选 `genre` 覆盖（如 `structure.simile-density` 通用 5、古风 8）；命中先受题材和 `allow` 影响，再按 `Math.round(limit * han / 10000)` 算允许量，`excess = max(0, count - allowed)`。`structure.dash` 默认每万字 6 次。见 `deai.mjs` L112–L130、L203–L219，`rules.json` L477–L485。
- 只有 `excess > 0` 才计分；`score = Σ excess×weight + Σ rhythm.weight`，`index = round(score / max(1, han/1000), 1)`。`grade` 是固定阈值，不是概率。见 `deai.mjs` L296–L299。
- 节奏项：叙述句至少 20 句且句长变异系数 `<0.4`；叙述段至少 15 个且单句段占比 `>0.7`；连续叙述段同一汉字开头 `>3` 段。见 `rules.json` L22–L45，`deai.mjs` L259–L294。
- 每条规则有 `scope`（`all`/`dialogue`/`narration`），默认 `all`；对话范围由 `dialogueMask` 的引号状态识别，`maskText` 将被屏蔽位置替换为 `。`，防止正则跨过遮罩。见 `deai.mjs` L123–L137、L151–L155，`zh-text.mjs` L124–L155。

**本次实测。**

- 用 3 句、60 个汉字的合成样本（含“眼中闪过一丝”“不易察觉的笑意”“嘴角勾起一抹弧度”“空气仿佛凝固”“不是……而是”“这一刻，他终于明白”“命运的齿轮”等）运行 `deai-check.mjs - --json --no-workspace`：`index=22`、`grade=AI 腔严重`；报告 9 条超限规则（6 条 high、1 条 medium、2 条 low 的超额合计），而非把每个词面重复都单独列出。JSON 中 `excess` 与 `count` 是两个字段，适配时必须区分“命中次数”和“超额次数”。
- 对一段 38 个汉字、以对白为主（对话占比 0.92）的探针运行：**high=0、medium=0、low=4，但 `index=4`、`grade=AI 腔明显`**。命中了 `dialogue.tag-density`、`sublimation.this-moment`、`structure.simile-density`、`structure.dash`。这说明低权重项在短文本上也会把固定等级推高，且 `scope: all` 的规则会扫描角色台词。

**适配建议与误伤风险。**

- 直接复制以上四个 deai 文件（加一份共用 `zh-text.mjs`）并保留 `LICENSE` 与版权声明到 `THIRD_PARTY_NOTICES.md`；无需额外运行时依赖，也无需换 Node 版本。
- **不要把 `index`/`grade` 当作文本质量总分**：公式按 `han/1000` 归一化，越短放大越明显；本次 60 字探针直接到 22、38 字对白探针直接到“明显”。UI 应优先展示规则名、行号、片段、`count/allowed/excess/hint`，并将等级标为“参考”；可另设最小长度/最小句数，不显示或至少弱化短片段等级。
- **对白豁免需产品化**：目前 21 条 high 规则全部 `limit=0`；大量 cliche 规则是 `scope: all`。角色故意使用的夸张、口头禅、修辞、题材腔会被算入。建议保留 `--allow`/`genre`，再叠加“本书作者白名单”（书级字面片段）和“本章语境性忽略”，不要静默删掉作者原句。
- CLI 的 `findWorkspaceRoot`、`设定/去AI味.json`、`设定/禁用词.txt`、`进度.md` 是 renwei 自己的目录约定，不能当作墨匣作品目录协议；在插件里应直接调用 `loadRuleBook/buildRules/analyzeText`，配置来自墨匣自己的 schema，并做规则 id/未知项校验（`buildRules`/`unknownRuleRefs` 已有基础）。
- 规则里大量正则使用 `\u` 区间与 `u` 标志，Node 24 可运行；若用户自定义 `/正则/`，仍应捕获非法正则、限制长度/超时并避免把用户配置直接当可信指令。

### 2.3 文风指纹：`style-fingerprint.mjs` + `lib/fingerprint.mjs`

**输入/输出。** `node style-fingerprint.mjs <样本…>` 计算指纹；`--save path` 保存 `version:1` 基线 JSON；`--compare A B` 比较原稿/改稿；`--baseline path <章节…>` 做漂移检查；`--json` 输出机器可读结果。指纹包含：

- `sentence.avg/median/cv/short/medium/long`（短句 ≤10 字、长句 ≥26 字）；
- `paragraph.avgHan/singleSentenceRatio`、`dialogueRatio`；
- 每千字的逗号/句号/感叹号/问号/省略号/破折号/分号/冒号/顿号密度，及每千字比喻词、“叠字地”，每百字“的/了”；
- 叙述句首字 Top5 的占比、2–4 字高频片段 Top20（跳过含常见虚词的片段，并做 maximal-grams 归并）。

实现见 `style-fingerprint.mjs` L59–L86，`fingerprint.mjs` L21–L38、L44–L99、L107–L194。基线文件包含 `version:1`、`sentence` 等字段，CLI 校验 `base.version !== 1 || !base.sentence` 时拒绝。输出渲染不足 1500 汉字的指纹时给出“指标可能不稳定”的提示（L315）；漂移渲染对基线 <1500 字、当前 <800 字给出仅供参考提示（L342–L345）。

**15 项漂移指标及阈值**（`fingerprint.mjs` L196–L219）：

| 指标 | 判定 | 阈值 |
|---|---|---|
| 平均句长 `sentence.avg` | 相对 | >20% |
| 句长变异系数 `sentence.cv` | 相对 | >25% |
| 短句占比 / 长句占比 | 绝对百分点 | >12pp |
| 平均段长 `paragraph.avgHan` | 相对 | >30% |
| 单句段占比 | 绝对百分点 | >15pp |
| 对话占比 | 绝对百分点 | >12pp |
| 逗号/千字 | 相对 | >20% |
| 感叹号、问号、省略号/千字 | 相对且最小绝对差 | >60%，且差 ≥2 |
| 破折号、比喻词/千字 | 相对且最小绝对差 | >60%，且差 ≥1 |
| “的”/百字 | 相对 | >20% |
| “了”/百字 | 相对 | >25% |

`drift()` 统计偏离项：`0` 项为“和基线一致”，`1–2` 项为“轻微偏离”，**≥3 项为“文风漂移”**（L238–L243）。本次拿 222 汉字的自制散文样本保存基线再回测，15 项指标齐全，`offCount=0`、结论“和基线一致”；但样本只有 222 汉字，上游的文本模式会提示基线不足 1500 字，不能据此认为短样本稳定。

**适配建议与误伤风险。**

- 这组文件很适合直接适配。它把“文风”拆成可追溯的数字，不会调用模型，也可作为作者档案中的客观侧栏；保留 `version:1` 以利未来迁移。
- **强度只做提醒**：3 项偏离是上游经验阈值，不是文学质量结论；打斗章句长下降、回忆章对话占比下降都可能合理。UI 应显示具体指标和样本长度，默认不阻断保存/定稿。
- **基线要分场景**：指标把全部段落和所有标点混在一起统计（`joined`），对话与叙述文体的变化会表现为文风漂移；建议按“全书基线 + 可选章节类型/视角子基线”，或至少展示最近章节趋势，不能用一个全局数字处罚有意变体。
- **样本不足要显式标记**：上游只发文字提示，不禁止输出；墨匣在 <1500 字基线或 <800 字当前稿时最好标 `lowConfidence`，禁止把短片段对比包装成确定结论。
- 若同时采用 renwei 去AI味与指纹，两个模块共用同一套 `zh-text.mjs`，请统一分句与引号语义，否则同一段文本在两个功能中的“对话占比”可能不一致。

## 3. zenstory-ai/oh-story：重点在流程与分级，不是整包引入

### 3.1 技术形态

`story-deslop/scripts` 下的文件都是 CommonJS（`'use strict'`、`require`），无第三方 npm 运行时依赖，只使用 `fs/path` 等 Node 内置模块。关键规模：

| 文件 | 行数/大小 | 导出与入口 | 说明 |
|---|---:|---|---|
| `check-ai-patterns.js` | 2410 行，约 120KB | CLI 入口，无 `module.exports`；加载即解析 `process.argv` | 31 类句式/风格提示；需拆出口才能作为库嵌入 |
| `ai-patterns-long.js` | 290 行 | `module.exports = { LONG_PROFILE }` | 长篇阈值与三个长篇专属扫描器 |
| `ai-patterns-short.js` | 109 行 | `module.exports = { SHORT_PROFILE }` | 短篇阈值与短篇塑料反应扫描；阈值依据短篇/整篇尺度 |
| `check-degeneration.js` | 572 行 | CLI 入口，无导出 | 复读、截断、占位符、作者元信息、工程词等硬缺陷 |
| `style-whitelist.js` | 52 行 | 导出 `loadStyleWhitelist`、`styleSpans`、`maskStyleText` | 当前书目局部 `.deslop-whitelist`，一行一个字面片段 |
| `normalize-punctuation.js` | 约 20KB | CLI 入口 | 标点规范化，非本轮文学诊断重点 |

另外 `SKILL.md` L21–L36 把本地正文扫描放在 Phase 1，并明确“脚本命中只是线索，零命中不替三层扫描”；L80–L95 把复扫和标点规范化放在改写之后，且要求只针对新发现最多复扫三轮。这是一套**扫描→语义定位→授权改写→原文对照复扫→交付**的流程，不是“点一下自动去 AI”工具。

### 3.2 本地检测与问题分级：`check-ai-patterns.js`

**输入/输出。** CLI 可以一次传多个正文文件，选项：

- `--mode=auto|long|short`：`auto` 仅对 basename 为 `正文.md` 且同目录存在 `设定.md`/`小节大纲.md`/`题材与大纲.md` 的短篇判定为 `short`，否则 `long`（L496–L509）。
- `--json` 输出 `{fail_on, findings, blocking, review_required, advisory}`；每条 `finding` 含 `file`、`line`、`column`、`type`、`severity`、`message`、`excerpt`，以及 `review`（`mechanical`/`semantic`），见 L534–L557。
- `--fail-on=blocking|review_required|all`；普通模式默认 `all`（任何 finding 退出 1），`--fail-on=blocking` 对纯句式提示返回 0，`--fail-on=review_required` 才在存在 `blocking` 或 `review_required` 时退出 1（L570–L581）。`--summary` 默认只打印一行且不阻断，除非显式传 `--fail-on`。`--respect-skip` 只把前 6 行含 `<!-- 去味:跳过 -->` 的 blocking/review_required 降为 advisory（L426–L433），不会在默认模式自动跳过。

**两级风险。** `REVIEW_CLASSES`（L392–L424）把 31 类提示分为 `mechanical` 与 `semantic`；句式规则本身没有 `blocking`，输出只有 `review_required` 与 `advisory`。单处/低密度的修辞型规则可由 `review_required` 降为 `advisory`，超过阈值（并随篇幅缩放）才升级，见 `check-ai-patterns.js` L692–L724 与其 profile 定义。它对“是否是 AI 写的”不作判断，而是给“需要上下文复核的读感风险”分级。

**长篇/短篇阈值差异**（`ai-patterns-long.js` L233–L290；`ai-patterns-short.js` L53–L107）：

| 配置 | long | short |
|---|---:|---:|
| 长段落阈值 | 200 字 | 叙述 100 字；对白/独白段 150 字 |
| 连续短叙述句成串（`stutterMinRun`） | 6 | 9 |
| 旁白破折号 advisory | ≥4 处且 ≥1.5/千字 | ≥6 处且 ≥1.5/千字 |
| 旁白破折号 review_required | ≥8 处且 ≥2.5/千字 | 不升级（`allowReviewRequired: false`） |
| 旁白省略号 | ≥10 处且 ≥6.0/千字 | ≥6 处且 ≥3.5/千字 |
| 套式反应细节 | ≥4 处且 ≥1.5/千字 | ≥8 处且 ≥3.0/千字 |
| 比喻标记下限 | 7 | 12 |
| 感叹/问号等密度 | 各按 profile 单独限定 | 各按 profile 单独限定 |

例如 `CLICHE_PATTERNS` 要求总命中 ≥8 且 ≥12/千字才报套词密度；`METAPHOR_MARKER_PATTERN` 排除了“好像”的一部分推测用法；`STOCK_REACTION_PATTERNS` 把单次身体反应留给语境，成片达到 4 处/1.5 千字才提示。这些是“单次正常、成片才提示”的设计，能降低逐词误伤。原文可查 `check-ai-patterns.js` L67–L187、L392–L424、L739–L844。

**本次实测。**

- 用仓库自带 `demo/去AI味对照/改前.md` 跑 `--mode=long --json --fail-on=all`：退出 1，`review_required=2`（均为 `trailer-ending`）、`advisory=5`（套词密度、两处 not-is、否定排比、音量反差），`blocking=0`。
- 用与前面 renwei 相同的 3 句合成样本跑长篇模式：退出 1，仅 2 条（`not-is-comparison` advisory、`trailer-summary` review_required），`blocking=0`。这与 renwei 的高密度逐词命中形成明显对照：oh-story 的默认取向是“先看语境与聚集，宁可少报”，不能把它当作对 renwei 的替代或叠加分数。
- 其仓库自带 `scripts/test-ai-patterns.mjs` 共 27 项，本次完整运行 **27 passed / 0 failed**（约 20 秒），覆盖面板遮罩、白名单、长短篇模式、行尾、阈值和异常括号输入。

**风险。**

- 阈值基于中文网文语料和作者校准，长篇/短篇模式又混用“叙述段/可见字数”等自定义口径；换到墨匣的散文、同人、对话体、系统流时，一些 `review_required` 可能只是体裁特征。
- `--fail-on=all` 本意是 CI 提示；若接入编辑器/保存动作会制造大量硬失败。必须用 `--fail-on=review_required` 或只展示、不阻断。
- 无导出、加载即跑 CLI，直接 `import` 会解析宿主 `process.argv` 并可能退出进程；适配时必须抽出纯函数入口或作为受控子进程运行，不能原样放入插件主进程。
- 把 renwei 与 oh-story 同时做成 hard gate 会让作者同一句被重复计分；建议选一个主检测器，另一个只在作者要求“更严格的网文去味”时按需启用。

### 3.3 定点改写、白名单与复扫

`style-whitelist.js` 是最小、最易适配的代码：读取当前书目录的 `.deslop-whitelist`（若正文在 `正文/` 则向上一级），忽略空行与 `#` 注释，按字面长度降序；`styleSpans` 用 `indexOf` 找所有字面出现位置，`maskStyleText` 以 `？` 替换这些字符（L7–L39）。它**不支持正则、不向父目录继承**；`check-ai-patterns.js` L518–L543 先在 `maskStyleText` 结果上跑扫描，因此保证的是“某本作者明确选择的原句不计风格提示”，不是关闭整类检测。

适配建议：

- 在墨匣 UI 中把白名单做成“本书/当前项目”的显式作者决定，展示每个字面片段的来源/用途（建议存于作品侧而非插件全局），避免跨书泄漏。
- 原文一旦编辑，白名单里的字面片段可能不再匹配；要提示作者重新确认。反过来，若片段仍然匹配，它会同时遮住该片段里新出现的问题（例如作者改坏了同一句），因此白名单只应用于**风格提示**，事实错误、退化/截断/占位符、章节工程词等仍须单独检查。
- 复扫流程可直接借鉴 `SKILL.md` L21–L36、L80–L95：改前备份 → 对改动范围回读 → 用同一模式复扫 → 只处理新增问题，最多三轮 → 无新问题停止。保留“确需保留可带理由确认”的出口，不能通过静默删除规则来制造 0 命中。
- 按问题名限定范围（情绪/节奏/对话/收尾/解释安排感）见 `deslop-guide.md` L52–L69 与 `signal-index.md` L7–L22；这对墨匣的“定点改写”交互很有价值：检查范围不自动扩成整章改稿，范围外问题单列提醒。

### 3.4 退化/硬缺陷：`check-degeneration.js`

**输入/输出。** CLI 接受文件与 `--json`/`--fail-on`，只报告不重写文本。它检查：长句/整行复读、截断、占位符/拒绝语/乱码/Markdown 粗体残留、审查拼音替代、开篇作者元信息、写作工程词泄漏（L7–L23、L242–L470）。关键阈值：

- 同一长叙述句（可见字数 ≥12）出现 ≥3 次 → `blocking`；紧邻整行相同且去引号后可见字数 ≥8 → `blocking`；20 行窗口内近乎重复（Jaccard ≥0.85）→ `advisory`。短句、纯对白/弹幕刷屏等有专门豁免（L25–L32、L242–L374）。
- `TODO`、`占位符`、`（此处省略）`、替换字符 U+FFFD、英文 AI 拒绝语、Markdown `**粗体**` 残留 → `blocking`；审查拼音、开篇 500 字作者/催更元声明 → `review_required`；章节工程词按 tier1/tier2 和穿书语境区分 blocking/advisory（L37–L99、L402–L550）。

**适配建议。** 这类“模型坏掉”的硬缺陷比风格词更确定，适合在“生成/接受稿件”前后跑一次，并优先于文学规则展示；文件末尾缺终止/闭合标点也可能只是片段输入，不能对用户摘录直接判损坏，应限制在“完整章节/导出前”的场景。它同样是 CJS CLI、无导出；若要复用，移植函数并补充输入为片段、对白复现、引号缺失的边界测试。

### 3.5 作者习惯：`author-memory.md` + `author_memory_commit.js`

上游把作者记忆当作独立协议，而不是从文本中自动推断“像 AI 的风格”：

- 只记作者明确说过的稳定、范围清楚的习惯；长期但含糊的要先问；“以后都这样”才覆盖旧条；一次性要求、成稿推测模式、小说事实不进作者记忆（`skills/story-long-write/references/author-memory.md` L7–L9、L29–L41）。
- 两层存储：工作区 `.story/作者记忆/` 放 global/genre/workflow（AP 编号），书目录 `.story/作者记忆/` 放 book（BP 编号）；`kind` 分为 `prose_style|story_design|workflow|delivery|interaction`；状态有 active/pending/conflict/rejected/superseded（`author-memory.md` L11–L27；脚本头注释与 `QUERY_COMBOS`/`KINDS`/`SCOPE_LEVELS`）。
- 查询面向任务：写正文取 `prose_style + story_design`；**去 AI 味/改写只取 `prose_style`**；审稿取 `delivery + interaction + 必要 prose_style`；单次查询上限 2048 字节，优先本书例外，超限必须报告被省略条目（L20–L27、L57–L64）。
- `author_memory_commit.js` 是约 1824 行 CommonJS，仅用 Node 内置 `crypto/fs/path/perf_hooks`；用 `event_id` 幂等、存储锁、原子写入，并以 JSON 状态为提交点，渲染 `作者画像.md` 等派生物。它定义 `STATE_MAX_BYTES=2MB`、视图硬上限 65536B、画像软提醒 12288B、变更记录软提醒 24576B、断言建议 120B（脚本顶部常量）。

**适配建议。** 墨匣已有自己的作品记忆/canonical MD/CSV 体系，不要把该脚本原样引入并另建 `.story/作者记忆/` 作为第二份真相，否则会出现两套偏好来源。应借鉴其**授权门槛、scope/kind、replace/forget、查询预算、显式回执**，落到墨匣现有 schema/UI；从正文自动抽取“作者习惯”只能作为待作者确认的候选，不能自动成为规则或 canon。oh-story-dsh 的 Skill bridge 也明确规定：独立的 `story-deslop`/`story-review` 只消费调用方传入的偏好，不自行读写作者记忆（`packages/dsh-plugin/src/skill-provider.ts` L32）。

### 3.6 oh-story 采用结论

- **合法复用性**：MIT 允许在保留版权与许可声明的前提下修改、再分发上述文件。
- **本轮建议**：不整包复制。若后续需要强化“定点复查/作者豁免/退化检测”，可把 `style-whitelist.js`（52 行）与 `check-degeneration.js`（572 行）作为第一批候补，转成有导出的 ESM 模块并补测试；`check-ai-patterns.js` 的 31 类规则只按需移植（先做误报语料评估、与 renwei 去重），不要以未经校准的方式直接扩大 120KB 规则面。`author_memory_commit.js` 只借鉴协议。

## 4. zenstory-ai/oh-story-dsh：只借鉴 DSH 原生接线

### 4.1 技术事实与复用成本

- 根包 `"type": "module"`、`"engines": {"node": ">=24.0.0"}`、`pnpm@11.7.0`；插件包 `packages/dsh-plugin/package.json` 声明 `"dsh": ">=0.3.0-rc.4 <0.3.1-0"`、`license: MIT`；上述 DSH peer 依赖（`@deepseek-ai/dsh-fs`、`dsh-session`、`dsh-skill`、`dsh-subagent`、`dsh-tools` 等）版本均为 `>=0.3.0-rc.4 <0.3.1-0`，另有 `@deepseek-ai/schemastery ^3.20.1`。开发依赖还有 React 18、TypeScript 6、Cordis、Vitest、Playwright 等（`engine`/peer 段见 `packages/dsh-plugin/package.json` L34–L39、L85–L97；根 `package.json` 的 `engines`、`scripts`、`devDependencies` 段显示 Node/pnpm 与开发工具链）。
- 源码是 `.ts/.tsx`、Host+Browser 双入口；`src/client/index.tsx` 约 158KB，工作台用 React 官方插槽、ConversationController/useChat 等服务（`docs/ARCHITECTURE.md` L61–L84）。**没有可独立抽出的纯 JS 文学质量检测模块**；状态机函数虽在 `production-runtime.ts` 中不依赖外部包，但它是 `.ts` 且绑定本仓库 UI 类型，移植需类型擦除和回归测试。
- 当前墨匣 `package.json` 的 `engines.dsh` 是 `^0.3.0-rc.5`，而上游开发/验证目标为 `0.3.0-rc.4`（`docs/ARCHITECTURE.md` L37）。即便复制某个 Host 接入函数，也必须针对当前 DSH 版本重新核对契约，不能假定可直接使用。

### 4.2 可借鉴的四个面

1. **DSH 原生会话/工作台所有权**：`docs/ARCHITECTURE.md` L7–L17 明确“Workspace、Session、历史、Agent loop、Provider、权限、Chat UI 都归 DSH”，插件只贡献文件树、编辑器、生产投影、预览等。Browser 只注册四个官方插槽（`conversation.hero.frame`、`shell.overlay`、`plugins.bundle.config`、`tool.call.toolview`，L61–L68），不在插件里重建聊天/会话/第二 Agent runtime。墨匣若要做文学面板，应嵌进现有会话槽位/文件数据，不另起请求循环或模型连接。
2. **Skill 提供者与桥接**：`skill-provider.ts` L20–L34 在加载上游 Skill 正文时前置一段精简 `<oh-story-dsh-integration>`：声明 DSH 拥有 workspace/model/permissions/session/tools/subagents；禁止启动第二 runtime、dashboard、SSE、polling；工具只使用 DSH 可见集；作者记忆只走对应写作 Skill。其 `parseBundledSkill`/provider 工厂在 L301–L452，解析 YAML frontmatter，坏文件跳过并上报 `complete:false`，不因一个 Skill 坏掉撤回整组。这比把 Skill 文本原样注入更安全，可借鉴“能力声明 + 渐进桥接 + 完整度状态”。
3. **子角色按需调用**：`role-tool.ts` 用 `oh_story_role` 工具，经 DSH `subagents.startActivation` 以 `provider:"spawn"` 启子会话，`maxDepth:1`、`delivery:"caller"`，子角色共享当前 workspace/权限/模型/生命周期（L44–L50、L144–L187、L217–L288）。`RoleAgents.restrictable` 只保留当前 Agent 可见且可继承的工具，并对每个缺失工具只告警一次；`RoleAgents.configure` 在 `agent.ctx.effect` 里注册 persona 前缀并限制工具，插件卸载/取消时释放（L65–L133）。`roleTools` 按角色最小授权（如 consistency-checker 仅 read/glob/grep，writer 才有写入与可选 bash/pwsh；L189–L201）。这正是“子角色按需调用、而不是常驻多 Agent”的做法。
4. **运行状态展示**：`client/production-runtime.ts` 把任务状态定义为 `awaiting_confirmation|pending|running|dispatched_unknown|succeeded|failed|canceled`（L1–L30），`reconcileProductionJobs` 只在真实会话队列/运行态和可关联工作区产物之间推断进度（L258–L327）；当付费/外部任务可能已派发但未找到产物时落到 `dispatched_unknown`，文案提示先刷新核对、避免重复计费，而不是乐观显示完成或自动重试。这套“未知也是合法状态、终态不复活、产物关联后才成功”的状态设计比它的 React 实现更值得借鉴。

### 4.3 风险与采用结论

直接移植会引入大量 DSH 版本敏感 API、React/TS 构建链和长期跟随成本；且其插件不是本轮文学检测模块的来源。**仅借鉴**四个设计原则：不拥有会话/模型、不启动第二 runtime；Skill 内容显式桥接且完整性可报错；子角色用显式工具按需激活并继承调用者权限；进度/成功只由可核对状态与真实产物推出，无法确认时显示 `unknown` 并提供人工核对。许可证虽为 MIT，但若未来复制任何 TS/React 片段，仍需保留 MIT 声明并针对 `0.3.0-rc.5` 单独验证。

## 5. Nanako0129/sepia：诊断方法可借鉴，不是 JS 模块

### 5.1 三层诊断的实际内容

`README.zh-CN.md` L29–L39 明确把诊断分成三层（原文称三个 pass）：**叙事架构**（主题/情节/结局/时间/情绪/角色网络/现实参照 7 组）、**篇章推进/叙述节奏**（段落—问题序列、中段节奏、节奏位置变换）与**措辞风格**（句法模板、用词、语域、句长节奏）。配套的 `references/rubric.md` L1–L5 列了 30 项人工特征，逐条给出 Human/AI 的语料参考值，但明确说明这是 `heuristic triage`，不是 classifier、不是 authorship probability，也不要合成一个总分；L9–L22 要求分组读、每条必须引用原文证据、不能把数值当切分阈值、对极端远离 AI 方向的过度纠正单独标 advisory。`narrative-pass.md` L26–L131 给各组的生成/修订动作，并限定每篇只执行 3–5 个动作；`style-pass.md` L5–L17 把表面症状按编辑优先级排列，L67–L97 处理句长节奏与反误伤，L81–L96 明确把作者既有习惯、正确语法、单个破折号、受保护引文等列为“不要动”。

这些文件是**给执行模型读的提示词/诊断清单**，不能直接变成确定性的“检查器”。其中文专用部分（`references/languages/zh.md`，约 31KB）也仍是规则说明，不是代码。

### 5.2 Python 脚本的真实用途

- `scripts/check_versions.py`（370 行）：标准库，只检查 `plugin.json`/`marketplace.json` 与 `SKILL.md` frontmatter 的版本声明是否一致、四个必需文件是否都声明版本；与文学质量无关（L1–L37）。
- `scripts/check_persona.py`（466 行）：标准库，按 `references/voices/PERSONA-TEMPLATE.md` 校验 persona 文件的固定 H2 段顺序、Status 六键、Rules override 表、两条固定禁令、许可/同意字段、引文长度等结构；明确“只检查结构与契约，从不判断风格”（L1–L45）。它能用于“文风档案完整性”而不是“小说质量评分”，若墨匣要引入作者声纹档案，可借鉴其契约字段，但 Python 移植成本与 consent 模型未必适合当前产品。

### 5.3 采用建议与风险

**仅借鉴**：三层的处理顺序（先结构/节奏，最后字词）、每条问题必须引用短证据、按组诊断避免一次通读导致偏差、对过度纠正设白名单、区分“指标方向”与“固定阈值”。不要直接搬 Human/AI 百分比当墨匣评分线：这些参考值包含英文小说及特定语料，仍需在中文网文与同人上校准。若用于自动生成提示，只能产出顾问式问题与证据位置，不应给出“AI 概率”或一票否决。

## 6. xianzl/novel-style-skills：档案 schema 与故事发动机可借鉴，Python 评分不可直接用

### 6.1 实际文件与依赖

仓库由 `forge-novel-style`、`forge-novel-fusion`、`novel-use`、`use-novel-style`、`eval-novel-style` 五个 Skill 目录构成；核心是 Markdown 提示词/工作流与 Python 脚本，**没有根 `package.json`、没有 JS 模块**。脚本导入均来自标准库（`json/pathlib/re/statistics/sys/dataclasses/argparse/copy/datetime/typing`）。`NOTICE.md` 声明项目受 `YIKUAIBANZI/forge-skill` 启发、非官方分支；`LICENSE` 是匿名版权行 `Copyright (c) 2026`。

### 6.2 文风档案、校验、融合与评估

- **档案 schema**：`style.json` 是唯一真相，`style.md` 只是人读摘要；分为 meta、`L0_style_boundary`、`L1_narrative_voice`、`L2_sentence_syntax`、`L3_diction_texture`、`L4_scene_rhythm`、`L5_dialogue_style`、`L6_emotion_handling`、`L7_anti_ai_patterns`、`L8_style_examples`、`L9_corrections`。`L0/L1/L2/L4/L5` 的若干条目采用 `trait/evidence/source/confidence` 这类证据字段；`L8` 明确写“short transformed example, not source text”，强调只迁移抽象机制、不复制原文/角色/受保护设定（`novel_style_schema.md` L1–L14、L16–L146、L148–L154）。
- **结构校验**：`novel_style_validator.py` 检查 11 个必需层、`meta.type == "novel_style"`、L0 必须有版权护栏、核心摘要字段是否为空；遍历所有带 `trait` 的对象，统计有 `evidence` 的比例，覆盖率 <50% error、50%–75% warning（L11–L23、L41–L62、L65–L122）。它不检查字段语义、矛盾、文风质量。实测一个 2 条 trait（均带 evidence）的最小档案：11 层齐全，`Validation: PASS`，trait 2/2、high-confidence 2。
- **融合**：`novel_style_fusion.py` 的默认策略是 `dominant-spine + layer-fill`（L43–L98）：完整复制主导档案的各层；其余档案只填空字段、合并列表、追加反AI规则/版权护栏/示例（示例截到 8 条）；不解决“华丽措辞 vs 极简短句”等语义冲突，也不自动调用 validator。`forge-novel-fusion/SKILL.md` L61–L88 把一致性检查交给模型 Phase 4，最后请作者校准贡献图；所以“融合”更多是显式拼装流程，不能把它当自动对齐算法。若移植，建议输出 contribution map、每层单一主来源、冲突清单；不要让默认主导档案悄悄覆盖作者明确选择。
- **创作前检查**：`novel-use/SKILL.md` L21–L55 要求先跑 Story Engine Gate：本章最难忘的具体场景、POV 角色当下要什么、谁/什么阻挡、被迫做什么选择、拒绝会立刻失去什么、章末什么不可逆地改变、与前两章戏剧形状的差别；缺一项就停下来重建章核。L57–L68 把“只介绍系统/流程/设定”“只埋线”“只让主角明白”等列为无效章核，L70–L214 给设计文档腔、作者层泄漏、POV 信息权限、对话问答化、句词密度、结尾解释、字数控水等通用护栏。这些可转成墨匣创作前的作者确认问题/审计清单。
- **文风评价**：`novel_style_eval.py` 的 7 个 0–10 分维度中，`narrative_voice_fit`、`diction_texture_fit`、`scene_rhythm_fit`、`emotion_handling_fit` 四个直接固定为 6 分；实际参与计算的只有句法（根据 L2 文本关键词匹配短/长句目标）、对白占比（根据 L5 关键词匹配对白多/少目标）和 `anti_ai_resistance = max(0, 10 - ai_hit_count)`（`novel_style_eval.py` L15–L64、L118–L143）。`AI_PATTERN_HINTS` 是 11 个词面（“不禁/仿佛/似乎/一种/复杂的情绪/内心深处/说不清/空气中弥漫/这一刻/他知道/她知道”），每出现一次扣 1 分，无聚集阈值、无引号/作者白名单。

**本次实测。**

- 用同一份最小档案加一段 8 句、约 12 字/句的对白稿运行评估脚本：返回 `Overall: 7.4/10`，其中四个固定维度各 6、句法 9、对白 9、反AI 10；`sentence_count=8`、`avg_sentence_length=12.1`、`sentence_length_stdev=9.5`、`dialogue_ratio=0.263`、`ai_pattern_hits=0`。这个总分含四个常量，不能作为可靠的风格拟合度。
- `novel_style_validator.py` 与 `novel_style_eval.py` 都以 `encoding="utf-8"` 读取 JSON/style 文件；若文件带 UTF-8 BOM（部分 Windows PowerShell 或导出流程容易产生），首次运行即 `JSONDecodeError: Unexpected UTF-8 BOM`，去 BOM 后才通过。移植到 Node 侧若要读这些档案，应显式处理 BOM，不要把此错误当成作者档案非法。

### 6.3 采用建议与风险

**仅借鉴**：L0–L9 的工作化分层适合做墨匣“作者文风档案”字段设计；validator 的 `evidence` 覆盖率门槛（50% error/75% warning）可借鉴为“无证据不下结论”；Story Engine Gate 可直接用于开写前问题清单；评估环节绝对不能照搬“四维固定 6 分”与逐词扣分，应改成有证据的维度评分/单项建议。Python 代码本身规模小，如未来必须运行需自带 Python 环境，违背“Node-first、无新运行时依赖优先”，建议以 JS 重写数据结构校验，不必搬脚本。整个仓库没有测试目录/测试文件，规则效果需自行回归验证。

## 7. wei125775-lab/deai：只借鉴分档与护栏，不引入 Python 门禁

### 7.1 分层、强度与误伤保护

`SKILL.md` 把操作分为四档：**清理**（默认，只清语言，剧情结构不动）、**重构**（只有用户明确放行才可动结构/剧情骨架）、**检测**（只报告）、**新写**（L24–L34、L36–L46）。纵深链路：预检（材料/信息守恒、说话位置）→架构（只挑 2–5 个动作，症状先报告、动刀要授权）→段落删剪→句级 A–G 门禁→硬禁词/标点脚本清零→冷读（L36–L47）。规则分 A 硬信号（必改）、B 软信号（标出给作者定）、C 禁动（作者习惯/行业规范/实测站不住，永远不碰），优先级明确写为**作者风格文档 > C 禁动 > A 硬改 > B 软判**（L49–L58）。

硬护栏值得单独借鉴：不新增剧情因果/事件（虚构）和不编造事实（非虚构）；不删伏笔/钩子/人物特征等功能；轻度/中度/重度删除上限 ≤15%/≤25%/≤35%；没命中的句子逐字保留；改后每个实词能指出原文出处；只处理解决该问题的最小范围（L67–L74）。`calibration.md` L25–L30、L32–L59 进一步要求信息守恒（不删观点/限定词/让步）和网文“别误伤”：强因果、伏笔回收、爽点按时结算、主动主角、短段、线性推进、心理独白是网文行业常态，不能只因“像 AI 标签”就删。L61–L71 还按 DeepSeek/Claude 与 Gemini/GPT 区分破折号揭晓等特征的力度；L73–L82 明确哪些人类带数值尚未在中文网文上复算，只能做相对判断。这些比它自带的脚本更有迁移价值。

### 7.2 Python 脚本的真实行为与局限

`scripts/check_deai.py` 只有 185 行，Python 3 标准库 `re/sys`，无第三方依赖。入口为 `python3 check_deai.py <稿件文件...>`（无参数从 stdin 读，UTF-8 失败回退 GBK）；输出两类：`FAIL`（字面 A 级，需清零）与 `REMIND`（语境/B 级，人定）；有任意 FAIL 退出 1，否则 0（L1–L15、L99–L146、L149–L185）。字面规则规模：

- 标点：破折号 `[—–]{1,2}|--`、省略号 `…+|\.\.\.+`、提示冒号（前 0–8 字含“总结/一句话/核心/关键…”）；
- 硬黑话 30 个、网文一级模板词 47 个（如“仿佛/一丝/眼中闪过/嘴角勾起/微不可察/深吸一口气”）；`CONTEXT_WORDS` 10、`LYRIC_WORDS` 14、`SUMMARY_SHELLS` 13 归 REMIND；
- 弱化副词“缓缓/微微/轻轻/淡淡”合计密度：去空白字符数 ≥300 且 >3 次/千字时追加一条 REMIND；另有顿号二连近似提醒。

**本次实测。** 对 `test/01-ai-prose.md` 运行：退出 1，12 个 FAIL、6 个 REMIND，符合其样例预期。对一段仅两行的正常对白探针运行：

```text
她笑道：“仿佛……你早就知道？”
“别急——我慢慢说。”
```

输出退出 1，累计 3 个 FAIL：`破折号`（命中第二句对白内 `——`）、`省略号`（命中第一句对白内 `……`）、`模板:仿佛`。这不是偶发边界，而是 `scan()` 直接在整段原文上做 `finditer`，没有像 renwei/oh-story 那样先遮罩引号（L99–L134）。同时它没有 JSON 输出、没有定位到列号、没有规则开关/自定义白名单；`SKILL.md` 的删除比例与 C/B 级判断都只是给模型的文字约束，代码并不执行。

### 7.3 采用建议与风险

**仅借鉴**：四档操作变量应进入墨匣的重写契约（清理/检测只读；重构必须作者确认/可回退），A/B/C 优先级与“作者习惯高于规则”应成为 UI/审计策略；信息守恒、功能保留、非增删实词、删除上限可作为生成校验清单或人工确认项。**不要直接运行 `check_deai.py` 当门禁**：它会把对白中的破折号、省略号、常见修辞一律判 A，和当前 oh-story 的上下文分级方向相反；它的词表还会因子串叠加重复报告（如 `能力沉淀` 同时命中硬黑话与语境词 `沉淀`，`全链路` 叠加 `链路`）。更不要把它上面的 oh-story 转述当成当前 oh-story 的真实规则，当前实现对标准省略号/对白破折号有明确保留与分级。

## 8. 给主代理的采用顺序与集成边界

### 8.1 P0：直接适配 renwei 六个文件

1. 将 `deai-check.mjs`、`deai.mjs`、`zh-text.mjs`、`rules.json` 与 `style-fingerprint.mjs`、`fingerprint.mjs` 引入（共享一份 `zh-text.mjs`），保留上游 `LICENSE` 与版权声明，在拷贝/派生文件中加入来源注释，并在 `THIRD_PARTY_NOTICES.md` 写明来源仓库、固定 SHA、MIT 许可证与上游版权行 `Copyright (c) 2026 mol`；不改写作者原署名。打包时确保 `rules.json` 随插件发布、路径从 `import.meta.url` 解析，不依赖当前工作目录。
2. 把 `deai-check` 的默认“AI 腔指数/等级”降级为参考信息：以规则命中、行号、匹配片段、超额次数、改法提示为主体；对短片段不显示等级或显示低置信提示。新增墨匣自己的阈值/题材/作者白名单配置，不依赖 renwei 的 `设定/去AI味.json` 发现逻辑。
3. 指纹功能先作为“文风漂移提醒”与“原稿/改稿对比”读侧工具：显示 15 项指标、基线样本量、触发阈值的项；保存基线为显式动作；不自动把漂移当成失败，也不自动改写。首选按书建立基线，并允许按章/场景选择不同基线。
4. 将上游测试移植或等价回归：规则加载/非法规则、段落/引号/对话遮罩、短文本等级警示、重复运行稳定性、BOM 输入、空文件/无中文文本、`--json` 输出字段、保存基线后重新加载；不要只测正常整数样例。

### 8.2 P1：只做小范围二次适配的 oh-story

- 若产品需要“作者明确保留原句”的机制，优先参考/移植 `style-whitelist.js` 的书级字面白名单设计；若需要“模型坏掉”的硬缺陷保护，再考虑移植 `check-degeneration.js` 的复读/截断/占位符/工程词检查。两者都要转 ESM、拆 CLI、补边界测试，并在 `THIRD_PARTY_NOTICES.md` 保留 `Copyright (c) 2025-2026 oh-story-claudecode`。
- `check-ai-patterns.js` 的 31 类规则、长短篇 profile 与 `--ack`/复扫流程本轮只作为设计参考；若以后移植，先抽样用墨匣/作者自有语料测误报，优先移植“单次正常、成簇/成密度才提示”的规则，不直接复制全部 high 规则，也不和 renwei 同时做硬门禁。
- 作者习惯只做“显式确认的偏好档案”，不要复制 `author_memory_commit.js` 的状态库；所有自动推断只能是待确认候选。

### 8.3 P2：只借鉴的四个方向

- **oh-story-dsh**：原生会话/权限/工具所有权，Skill 桥接，子角色按需激活，状态机与 `dispatched_unknown` 的诚实状态。
- **sepia**：三层诊断顺序、30 项分组 rubric、逐条引证、不得合成概率/总分、反过度纠正白名单。
- **novel-style-skills**：L0–L9 文风档案 schema、证据覆盖率、故事发动机 Gate、分层融合时的显式贡献图/冲突清单；不要使用四维固定 6 分的评估脚本。
- **deai**：四档修改强度、A/B/C 规则分级、作者风格优先、信息守恒与删除护栏；不要使用带无条件对白命中的 Python 检查器。

### 8.4 统一护栏（建议写进后续实现/评审）

- 任何检测/评分结果只作建议或作者可确认的候选；不得自动改正文、不得自动改 canon/人物状态/伏笔/长期记忆；改写必须有原稿备份、范围授权、可回退版本，并只对改动范围复扫。
- 每个提示必须能解释触发依据：规则 id/中文名、原文位置、命中片段、阈值/允许量、是 mechanical 还是 semantic、是作者白名单/作者习惯豁免还是待确认；不能只给一个神秘总分。
- 不把不同上游的阈值直接相加或相互“校准”；先确定每个维度只由一个主模块负责，其余模块只在显式请求时用于对照。
- 不上传正文来完成本地检测；不新增 Python/第三方模型运行时依赖；需要模型改稿时沿用墨匣现有权限/审批/版本体系，并保护用户隐私与引文权利。

## 9. 原始证据索引

| 用途 | 固定版本原文 | 本次引用位置 |
|---|---|---|
| renwei 规则与权重 | [`data/rules.json`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/data/rules.json) | L3 权重；L16–L21 等级；L22–L45 节奏阈值；L47 起 71 条规则；L477–L485 破折号 |
| renwei 去AI味主流程 | [`lib/deai.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/scripts/lib/deai.mjs) | L112–L153、L172–L315 |
| renwei 中文文本工具 | [`lib/zh-text.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-deai/scripts/lib/zh-text.mjs) | L52–L81、L83–L122、L124–L169 |
| renwei 指纹 | [`lib/fingerprint.mjs`](https://raw.githubusercontent.com/MAXCUK/renwei/476dc23138bee549df2fac3f76484552b59a8e57/skills/renwei-style/scripts/lib/fingerprint.mjs) | L107–L194、L196–L219、L221–L243、L247–L271、L315、L342–L345 |
| oh-story 句式检测器 | [`check-ai-patterns.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/check-ai-patterns.js) | L14–L59、L392–L433、L496–L581、L692–L724、L739–L844 |
| oh-story 长短篇阈值 | [`ai-patterns-long.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/ai-patterns-long.js) / [`ai-patterns-short.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/ai-patterns-short.js) | long L233–L290；short L53–L107 |
| oh-story 白名单 | [`style-whitelist.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/style-whitelist.js) | L7–L39 |
| oh-story 退化检测 | [`check-degeneration.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/scripts/check-degeneration.js) | L7–L23、L25–L99、L242–L374、L402–L550 |
| oh-story 流程/语义索引 | [`SKILL.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/SKILL.md)、[`deslop-guide.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/references/deslop-guide.md)、[`signal-index.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-deslop/references/signal-index.md) | SKILL L21–L36、L80–L95；guide L52–L69；signal L7–L22 |
| oh-story 作者记忆 | [`author-memory.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-long-write/references/author-memory.md)、[`author_memory_commit.js`](https://raw.githubusercontent.com/zenstory-ai/oh-story/808b521c84823b7631ddad72049358ef2b0605ac/skills/story-long-write/scripts/author_memory_commit.js) | 文档 L7–L41、L57–L64；脚本常量见顶部 L27–L35 |
| oh-story-dsh 架构 | [`docs/ARCHITECTURE.md`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/docs/ARCHITECTURE.md) | L7–L17、L21–L33、L37、L47–L49、L61–L68、L74–L84 |
| oh-story-dsh 角色/技能/状态 | [`role-tool.ts`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/src/role-tool.ts)、[`skill-provider.ts`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/src/skill-provider.ts)、[`production-runtime.ts`](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/651637a6335feb4eda18aab5e8001a88ed1c97c7/packages/dsh-plugin/src/client/production-runtime.ts) | role L44–L50、L65–L133、L144–L205、L217–L321；skill L20–L34、L301–L452；runtime L1–L30、L258–L327 |
| sepia 三层/ rubric | [`README.zh-CN.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/README.zh-CN.md)、[`rubric.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/skills/sepia/references/rubric.md) | README L29–L39；rubric L1–L22、L24–L77、L79–L102 |
| sepia pass 细节 | [`narrative-pass.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/skills/sepia/references/narrative-pass.md)、[`style-pass.md`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/skills/sepia/references/style-pass.md) | narrative L1–L5、L26–L131；style L1–L17、L19–L31、L67–L97 |
| sepia 脚本 | [`check_versions.py`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/scripts/check_versions.py)、[`check_persona.py`](https://raw.githubusercontent.com/Nanako0129/sepia/c2d7c3d47bd5e4ab6bde0bcf78edd8a02526ef37/scripts/check_persona.py) | versions L1–L37；persona L1–L45 |
| novel-style 档案与校验 | [`novel_style_schema.md`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/forge-novel-style/references/novel_style_schema.md)、[`novel_style_validator.py`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/forge-novel-style/scripts/novel_style_validator.py) | schema L1–L154；validator L11–L23、L41–L62、L65–L122、L144–L156 |
| novel-style 融合/评估/Gate | [`novel_style_fusion.py`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/forge-novel-fusion/scripts/novel_style_fusion.py)、[`novel_style_eval.py`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/eval-novel-style/scripts/novel_style_eval.py)、[`novel-use/SKILL.md`](https://raw.githubusercontent.com/xianzl/novel-style-skills/649308e305d1cda1ce4b1f9154115981e9240713/novel-use/SKILL.md) | fusion L17–L28、L43–L98、L141–L185；eval L15–L64、L90–L143、L161–L168；novel-use L21–L55、L57–L68、L70–L214 |
| deai 流程/检查器 | [`SKILL.md`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/SKILL.md)、[`check_deai.py`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/scripts/check_deai.py) | SKILL L24–L81；script L1–L15、L27–L56、L58–L85、L99–L146、L157–L185 |
| deai 校准/门禁 | [`calibration.md`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/references/calibration.md)、[`gates.md`](https://raw.githubusercontent.com/wei125775-lab/deai/c53d22e733c9607675b7e0c63b04dedebca7dd8a/references/gates.md) | calibration L25–L30、L32–L82；gates L7–L17、L19–L35、L37–L57、L60–L75 |
