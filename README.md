# 小说素材库 · dsh-plugin-novel-materials

一个为 DeepSeek Harness（DSH）打造的右侧边栏插件：积累、筛选、抽取拆书素材卡，并把导入的 TXT 拆解成「全书大纲 / 卷级套路 / 场景」三层卡片与可复用的写作 skill。

> 所有素材、原书 TXT、分析笔记都只保存在你自己的电脑上。插件不包含任何用户数据，也不附带任何受版权保护的书籍示例。

## 功能特性

- **素材卡管理**：手动新增、编辑、删除素材卡，支持「场景 / 卷级套路 / 全书大纲」三层级，编辑时保留来源与扩展字段。
- **筛选与搜索**：按层级、类型、标签、状态筛选，支持全文搜索。
- **随机灵感与统计**：随机抽取一张灵感卡（有筛选条件时从筛选结果中抽取），查看类型 / 标签 / 状态统计。
- **评分**：在卡片和灵感卡上直接点星打 1–5 分（再点当前星级取消为未评分），可按「最低评分 / 未评分」筛选并按评分排序。评分归用户所有，AI 不会擅自改动你打的星。
- **使用次数与使用记录**：`useCount` 计数 + `usageLog`（记录第几章、用途与时间）。卡片上可一键 `+1 使用` / `-1`；AI 在章节通过审核后可用 `library-tool.mjs use` 自动记录，同一章重复执行不会重复计数。支持按使用次数筛选与排序。
- **适用题材（`scope`）**：给卡片标注「玄幻」「古言」等适用题材，留空即通用；可按题材筛选，防止多本书串题材。
- **组合抽卡**：一键并排抽出「冲突/桥段 + 人物/情绪 + 钩子/转折」三张卡，可单独「换这张」或「整组重抽」，并可复制含卡片 id 的组合指令。
- **抽卡冷却**：勾选「避开最近用过」并选择 3 / 5 / 10 章后，单张随机与组合抽卡都会避开使用记录里最近 N 章用过的卡（按「第X章」解析；无章节号的手动记录按近 7 天计算）。
- **标签整理**：勾选多个碎片标签合并成一个，或给单个标签改名，批量更新并自动去重。
- **备份与合并导入**：导出完整卡片 JSON 备份；导入备份时按「标题 + 来源书名 + 章节位置」去重合并，不覆盖现有卡片上的修改。
- **导入 TXT**：选择 `.txt` 文件，确认书名 / 作者 / 来源备注，勾选生成「拆书素材卡」和 / 或「写作 skill」，确认有权使用后提交。导入只做保存与排队，不直接消耗模型 token。
- **来源记录面板**：显示待拆解 / 已拆解状态、勾选目标、skill 调用名与原文件路径；「复制拆解指令」一键复制到剪贴板，粘贴到聊天框发送即可触发拆解；「移除记录」两步确认删除来源登记与内部阅读副本（保留根目录原 TXT 和已生成的素材卡）。
- **自动同步**：面板打开时每 20 秒静默同步一次文件改动，正在编辑或导入时暂停同步，不覆盖表单。

## 环境要求

- **DSH**：在 Windows 上的 DSH `0.3.0-rc.5` 实测可用；`package.json` 声明 `engines.dsh: "^0.3.0-rc.5"`。其他版本尚未验证，升级 DSH 后如遇兼容问题请先提交 issue。
- **Node.js**：AI 执行拆解时会调用自带的 `library-tool.mjs`、`analyze-text.mjs`，需要 `node` 命令在 PATH 中可用（实测 Node.js 24.12.0）。
- 无第三方 npm 依赖，不需要构建，也无需 `npm install`。

## 安装

1. 克隆本仓库到本地任意目录：

   ```bash
   git clone https://github.com/Crazyjosens/dsh-plugin-novel-materials.git
   ```

2. 打开 DSH 的 **插件（Plugins）** 页面，选择 **添加插件（Add plugin）**，选中刚克隆的 `dsh-plugin-novel-materials` 目录（即包含 `package.json` 的那一层）。
3. 确认插件已启用。右侧边栏会出现「小说素材库」标签页；如果没有立即出现，请新开一个会话或重启 DSH 后再看。

更新时在仓库目录执行 `git pull`，再在 DSH 中重新加载 / 启用该插件即可。停用或移除插件会移除右侧栏标签页、样式和 RPC 通道，但不会删除工作区里的素材卡、来源记录、TXT、分析缓存和自动生成的文档。

## 使用方式

### 手动积累

打开右侧边栏「小说素材库」，点击新增卡片，填写标题、层级、类型、标签与拆解字段即可。所有改动会立即写入当前工作区的 `.dsh/novel-materials/`。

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

三个脚本都只读写本地工作区文件，不访问网络：

```bash
# 把 AI 拆出的候选卡写入素材库（自动生成 UUID、强制待整理、重算来源卡数、刷新文档）
node library-tool.mjs add-cards "<workspace>" "<cards.json>" --source "<sourceId>" --replace-source

# 更新来源拆解状态：pending | processing | done | failed
node library-tool.mjs mark-source "<workspace>" "<sourceId>" done

# 记录素材卡使用情况（同一章重复执行不会重复计数）
node library-tool.mjs use "<workspace>" --cards "<id1>,<id2>" --chapter "第12章" --note "用途" --mark-used

# 仅重新生成 小说素材.md
node library-tool.mjs sync-doc "<workspace>"

# 统计 TXT 章节结构（输出到 .dsh/novel-materials/analysis/<id>/）
node analyze-text.mjs "<workspace>" "<sourceId>"
```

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

- 卡片和来源的所有增删改（UI 与 AI）共用 `core.js` 校验与原子写入；UI 编辑保留 `level`、`sourceId` 及未知扩展字段。
- 自动修复非法 / 重复 / 字面量 `randomUUID` 的卡片 id；删除卡片时只删匹配的那一条。
- AI 通过 `library-tool.mjs` 写入卡片和更新来源状态（自动生成真实 UUID、强制 `draft`、维护来源卡数、重新生成 `小说素材.md`），不手工拼 JSON。
- 同一来源重拆使用 `--replace-source`，只替换该来源之前生成的卡，不重复堆叠。
- `skillSlug` 同时对磁盘已有 skill 目录和 `sources.json` 已预留的 slug 查重，避免同名书互相覆盖。
- `小说素材.md` 只有在内容实际变化时才重写；若工作区已有同名非自动生成文件，则写到 `小说素材_自动生成.md`。
- RPC 通道仅允许工作区所有者（owner）调用。

## 已知限制

- 仅在 Windows + DSH `0.3.0-rc.5` 上测试过，macOS / Linux 与其他 DSH 版本未验证。
- 仅支持 TXT，不支持 EPUB / DOCX / PDF / 扫描件 OCR。
- 拆解质量取决于当前会话模型与阅读覆盖范围；插件会要求 AI 如实说明哪些章节细读、哪些略读，但不能保证分析一定准确。
- 素材库为单用户本地工具设计，不含多人协作或云同步。

## 目录结构

```text
.
├─ index.js               # DSH Host 插件：RPC 通道与系统提示词
├─ client.js              # 右侧边栏前端（window.__ModuleLoader__ 模块）
├─ core.js                # 校验、原子写入、评分 / 使用计数、拼音 slug 等共享数据层
├─ doc.js                 # 生成 小说素材.md
├─ analyze-text.mjs       # TXT 章节切分与客观统计
├─ library-tool.mjs       # AI 写入卡片 / 来源状态 / 使用记录的 CLI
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

需要 Node.js 20 及以上（CI 在 Node 20 与 24 上运行）：

```bash
# 运行全部测试（使用 Node 内置测试运行器，无第三方依赖）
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

本项目代码与文档采用 [MIT License](LICENSE)。第三方数据（Unicode Unihan）按其自身许可证授权，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
