# Changelog

本项目的重要变更记录在此。版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [1.2.0] - 2026-12-24

首个公开开源版本。

### 功能

- 右侧边栏素材库：新增、编辑、删除素材卡，支持「场景 / 卷级套路 / 全书大纲」三层级与来源关联。
- 按层级、类型、标签、状态、题材、评分、使用次数筛选，全文搜索，随机灵感与统计。
- 组合抽卡（冲突/桥段 + 人物/情绪 + 钩子/转折）、抽卡冷却、标签合并与改名、备份导出与去重合并导入。
- 导入 TXT 并排队拆解：`analyze-text.mjs` 精确切分章节并统计；AI 按结构阅读后生成三层素材卡与写作 skill。
- `library-tool.mjs` 命令行：`add-cards`、`mark-source`、`use`、`sync-doc`，统一校验、原子写入、自动刷新 `小说素材.md`。

### 开源整理

- 包名由本机临时标识改为 `dsh-plugin-novel-materials`，移除 `private`，补充 `license`、`engines.dsh` 等元数据。
- `pinyin-data.json` 改为由 Unicode 18.0.0 Unihan 的 `kMandarin` 字段生成，附带生成脚本与 Unicode License V3 声明。
- 新增 MIT 许可证、第三方声明、贡献指南、自动化测试与 GitHub Actions 工作流。
- README 补充安装、隐私、版权边界、已知限制与开发说明。

### 修复

- 自动生成的 `小说素材.md` 中，评分由 `★4` 形式改为正确的四颗星 `★★★★`。
- `slugifyTitle` 不再把连续英文 / 数字逐字符用连字符拆开（如英文书名此前会得到 `h-e-l-l-o`，现在得到 `hello`）。
- RPC 通道路径改为包唯一的 `/dsh-plugin-novel-materials`，避免与旧的本地构建或其他插件的前缀路由冲突。
