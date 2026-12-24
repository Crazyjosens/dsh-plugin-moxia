# 完整备份与恢复

## 备份内容

备份目录包含 `manifest.json` 与 `files/` 副本。清单记录格式版本、数据结构版本、创建时间、类型、文件数、总字节数，以及每个文件的相对路径、大小和 SHA-256。

默认范围是工作区中除以下内容以外的全部普通文件：

- `.dsh/novel-materials/.control/`（锁、事务、恢复计划）
- `.dsh/novel-materials/backups/`（防止备份递归）
- `.dsh-created-plugins/`（旧插件副本/程序）
- `node_modules/`、`.git/`、符号链接

因此会包含素材库、来源、评分/使用历史、内部文本副本、分析结果、`.dsh/skills/`、现有创作文档、作品 MD/CSV 目录、TXT 原件及后续插件设置。备份仅本地生成，不联网。

## 命令

```bash
node backup-tool.mjs backup "<workspace>" --label "说明"
node backup-tool.mjs backup "<workspace>" --out "<工作区外的新目录>"
node backup-tool.mjs list "<workspace>"
node backup-tool.mjs verify "<workspace>" "<backupId>"
node backup-tool.mjs preview "<workspace>" "<backupId>" --mode merge
node backup-tool.mjs preview "<workspace>" "<backupId>" --mode replace
node backup-tool.mjs apply "<workspace>" "<planId>"
```

工作区内的手动备份只能位于 `.dsh/novel-materials/backups/` 下；其他位置请用 `--out` 指向工作区外目录。

## 恢复模式

- **merge（默认）**：按 ID 恢复缺失卡片和来源，保留现有 ID 与关联；同 ID 但内容不同的条目保留当前值并列在预览。文件只恢复缺失项，内容不同的文件保留当前版本（预览中标记 conflict）。合并后会校验来源关联，避免恢复出悬空引用。
- **replace**：用备份中的素材库与来源替换当前正式数据，并用备份中的冲突文件覆盖现有文件；本地存在但备份中没有的文件不会被删除（会在预览中保持未选中/保留）。
- 预览保存在 `.control/restore-plans/`，30 分钟内有效并绑定当前 `revision`。应用前重新核对备份哈希、plan 基准版本与过期时间。
- 应用恢复前自动创建 `pre-restore` 完整备份；正式写入仍走日志事务。若恢复中途失败，事务引擎回滚全部文件；若回滚中崩溃，下一次操作继续回滚。已成功应用的 plan 不能重复使用。

## 旧版 JSON 备份

旧界面导出的 JSON 仍可从侧栏「导入备份」合并：按「标题 + 来源书名 + 章节位置」去重，不覆盖现有卡片。旧格式不包含文本、分析、Skill 与完整来源文件，不等价于上面的完整备份。

## 校验失败

- `invalid-backup` / `backup-corrupt`：清单或文件哈希不匹配，恢复被拒绝，不修改正式数据。
- `unsupported-backup-version`：备份格式来自未来版本。
- `version-conflict`：预览后当前数据变化，重新预览。
- `recovery-required`：有事务未能完成回滚，按提示解决占用/空间后重试，不要删除控制目录。
