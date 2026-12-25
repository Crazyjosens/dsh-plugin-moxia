# 聊天桥：在聊天里使用墨匣完成写作与入库

聊天桥（[`chat-bridge.mjs`](../chat-bridge.mjs)）为「只在聊天里写小说、不操作右侧插件界面」提供一条受控通道。它**直接复用插件核心模块**（`project-outline.js`、`project-memory.js`、`project-store.js`、`review-core.js`）、同一把跨进程锁、事务日志、不可变版本与每日自动备份，不另建第二套剧情库，也不绕过质量与门禁校验。

## 前置条件

工作区规则（`AGENTS.md`）已由作者明确放宽「正典文件只能由界面写」，并约定：**只有作者在聊天中给出带目标章号/提案 ID 与动作词的明确确认口令，才允许聊天桥写正典**。泛泛的「是 / 确认 / OK」或章号不符一律拒绝。

## 命令

```bash
PLUGIN="D:/Program Files (x86)/文学创作/墨匣插件/dsh-plugin-moxia"
WS="D:/Program Files (x86)/文学创作"

# 只读：项目章节进度、候选与记忆任务概览
node "$PLUGIN/chat-bridge.mjs" "$WS" status <projectId>

# 只读：对任意正文文件跑本地确定性硬规则（主视角、禁用词、伏笔编号、硬错误等）
node "$PLUGIN/chat-bridge.mjs" "$WS" check <projectId> <ch_NNN> --file "<正文.txt>"

# 保存不可变新版本（作者确认「保存第N章」后执行）
node "$PLUGIN/chat-bridge.mjs" "$WS" save-draft <projectId> <ch_NNN> --file "<正文.txt>" --confirm "保存第N章"

# 验收定稿（作者确认「验收第N章」后执行；先过本地硬规则）
node "$PLUGIN/chat-bridge.mjs" "$WS" accept <projectId> <ch_NNN> --confirm "验收第N章" [--version vN]
# 硬规则未过且作者仍坚持时，必须显式特批并写原因：
node "$PLUGIN/chat-bridge.mjs" "$WS" accept <projectId> <ch_NNN> --confirm "特批验收第N章" --skip-gate --reason "原因"

# 应用候选记忆（作者确认「应用第N章记忆」后执行；含已定稿/proposal-stale 守卫）
node "$PLUGIN/chat-bridge.mjs" "$WS" apply-memory <projectId> <proposalId> --confirm "应用第N章记忆"

# 应用已接受的批量章纲提案条目（作者确认「确认第N章章纲」后执行）
node "$PLUGIN/chat-bridge.mjs" "$WS" apply-outline <projectId> <proposalId> --item <itemId> --confirm "确认第N章章纲"
```

## 门禁与审计

- 确认口令必须同时包含**动作词**（保存/存稿/写入、验收/定稿、应用/确认）与**目标**（`第N章`、`ch_NNN` 或完整 `proposalId`）；特批验收还须包含「特批」且 `--reason` 至少 2 字符。
- 正常验收由 `acceptChapterDraft` 以 `acceptance_mode=normal` 落盘，前置本地硬规则检查；未通过时拒绝并提示修复或特批。特批以 `author-override` 记录跳过项与原因到 `04_state/chapter_progress.csv`。
- `apply-memory` 沿用 `applyMemoryProposal` 的全部校验：仅已定稿章可写、`sourceVersion` 必须等于当前 `accepted_version`、已应用/已驳回不可重复应用。
- 每次写入追加一行 JSON 到 `<projectDir>/.novel/chat-bridge/log.jsonl`，记录时间、命令、确认原话、版本/提案 ID 与特批原因，便于作者回查。
- 聊天桥与「创作工作台」共用正典文件和跨进程锁，不要并发运行。故事内核、世界观、角色卡与每 10 章审计结论仍由作者在插件界面确认。
