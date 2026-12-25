# 命令行参考（给 AI 和开发者）

墨匣的日常使用都在右侧边栏界面里完成。下面这些脚本主要给**当前会话里的 AI** 调用，或者给想批量处理工作区文件的技术用户使用。它们都只读写本地工作区文件，不访问网络。

把 `<workspace>` 换成你的工作区文件夹路径；脚本在墨匣的插件目录里（或工作区里 `node_modules/dsh-plugin-moxia` 对应的位置）。如果懒得记路径，也可以直接对 AI 说你要做的事，让它按系统提示调用这些脚本。

## 素材卡（`library-tool.mjs`）

```bash
# 新增 AI 候选卡：自动生成 UUID、强制为待整理、记录字段指纹
node library-tool.mjs add-cards "<workspace>" "<cards.json>" --source "<sourceId>"

# 重新拆书前先预览差异（不修改正式数据），把返回的 planId 给用户确认后再应用
node library-tool.mjs merge-cards "<workspace>" "<cards.json>" --source "<sourceId>" --preview
node library-tool.mjs merge-cards "<workspace>" --apply "<planId>"
# 旧的 --replace-source 已停用，会返回 replace-source-removed 并提示改用安全合并

# 归档 / 从归档恢复（移入回收站用界面；恢复用 restoreTrash RPC）
node library-tool.mjs archive "<workspace>" "<cardId>"
node library-tool.mjs archive "<workspace>" "<cardId>" --restore

# 记录素材卡使用（同一章重复执行不会重复计数）
node library-tool.mjs use "<workspace>" --cards "<id1>,<id2>" --chapter "第12章" --note "用途" --mark-used
# 关联具体作品/卷/章，用于按作品统计与冷却
node library-tool.mjs use "<workspace>" --cards "<id>" --chapter "第12章" --project "<projectId>" --volume "vol_01" --chapter-id "ch_012" --mark-used

# 来源拆解状态：pending | processing | done | failed
node library-tool.mjs mark-source "<workspace>" "<sourceId>" done

# 仅重新生成 小说素材.md
node library-tool.mjs sync-doc "<workspace>"
```

## 拆书任务与章节分析

```bash
# 持久化任务：start | progress | cancel | finish | fail | reset
node library-tool.mjs task "<workspace>" "<sourceId>" start
node library-tool.mjs task "<workspace>" "<sourceId>" progress --phase reading --percent 35 --checkpoint "已读第1-20章"
node library-tool.mjs task "<workspace>" "<sourceId>" finish --closely "第1-30章" --skimmed "第31-100章"

# 统计 TXT 章节结构（输出到 .dsh/novel-materials/analysis/<id>/）
node analyze-text.mjs "<workspace>" "<sourceId>"
# 用确认后的章节范围文件覆盖自动切分（1-based，含首尾行）
node analyze-text.mjs "<workspace>" "<sourceId>" --manual "<chapters.json>"
```

## 备份与恢复（`backup-tool.mjs`）

```bash
node backup-tool.mjs backup "<workspace>" --label "阶段性备份"
node backup-tool.mjs list "<workspace>"
node backup-tool.mjs preview "<workspace>" "<backupId>" --mode merge
node backup-tool.mjs apply "<workspace>" "<planId>"
```

## 作品读取与推荐（`project-tool.mjs`）

这个工具只读，或者只写候选，不会直接修改正式设定、大纲、正文或状态。

```bash
node project-tool.mjs list "<workspace>"
node project-tool.mjs context "<workspace>" "<projectId>" --chapter ch_012 --max-chars 12000
node project-tool.mjs recommend "<workspace>" "<projectId>" --chapter ch_012 --query "情绪紧张的反转"
node project-tool.mjs propose-memory "<workspace>" "<projectId>" ch_012 --file "<memory-payload.json>"
node project-tool.mjs skills "<workspace>"
node project-tool.mjs techniques "<workspace>" --query "反转"
```

> 正式数据默认以界面写入为准；不要手工编辑 `library.json`、`sources.json`、`小说素材.md`，也不要让脚本直接改作品目录里的正式 Markdown / CSV。工作区规则允许时，聊天路径可用 `chat-bridge.mjs` 在作者明确确认后写入正典（锁、备份、门禁与界面一致），详见 [chat-bridge.md](chat-bridge.md)。数据格式和更多约定见 [projects.md](projects.md)、[data-safety.md](data-safety.md)、[workbench.md](workbench.md)。
