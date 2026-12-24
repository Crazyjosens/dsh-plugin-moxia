# renwei vendor provenance

## 固定来源

- 上游仓库：<https://github.com/MAXCUK/renwei>
- 默认分支：`main`
- 固定 commit：`476dc23138bee549df2fac3f76484552b59a8e57`
- 获取方式：按上述 commit 浅克隆（`git clone --depth 1 --single-branch`），vendor 前以 `git rev-parse HEAD` 复核。
- 许可证：MIT（GitHub API `license.spdx_id` 同为 `MIT`）。
- 上游 `LICENSE` 原文位置：`vendor/renwei/LICENSE`。其中 L1 为 `MIT License`，空行后的 L3 为：

  > `Copyright (c) 2026 mol`

  上游这六个源码/数据文件本身没有逐文件的版权或 MIT 头，只有 `LICENSE` 文件承载完整许可。为遵守“原样加入”，本次没有向这些文件添加或改写任何字节；MIT 授权、版权行与再分发条件以本目录的 `LICENSE` 为准，后续修改/分发时须保留它。

## 文件清单与 SHA-256

以下文件均从固定 commit 的原文件**逐字节复制**，没有 CRLF/LF 转换、没有重新格式化、没有加注释或删改内容。`Bytes` 为 UTF-8 文件实际字节数；`SHA-256` 为整文件摘要。

| 上游相对路径（vendor 内同路径） | Bytes | SHA-256 | 用途 |
|---|---:|---|---|
| `LICENSE` | 1060 | `593ccb36ae78a1794107e2f7d42200ac28d9082a342ec102090cdf5944785bbe` | MIT 许可与版权行 |
| `skills/renwei-deai/scripts/deai-check.mjs` | 6238 | `3d93e7df5f3db35cf97ed7d1ec58de5d043fa100e8700f2a895025e449a98062` | 上游参考 CLI；adapter 不 import，避免 argv/exit/console 副作用 |
| `skills/renwei-deai/scripts/lib/deai.mjs` | 14085 | `975c26cfc3d3ff7dda8da407f35e4e4ca0dc6ef1e0a2c37a6706310479da17a9` | 纯检测 API；adapter 直接 import |
| `skills/renwei-deai/scripts/lib/zh-text.mjs` | 9793 | `6912c00a7bd785e99f3cc3f4f5b51b107f5cbc7037e8703972da0fe2e94b16a0` | 中文分段/分句/引号遮罩；adapter 用于 offset 定位 |
| `skills/renwei-deai/data/rules.json` | 42013 | `e2d223b731c89bb9335d37b3c234c5cf9ff0a659e676a52ac075680ad7931eb1` | 规则库与节奏阈值；`version: 1` |
| `skills/renwei-style/scripts/style-fingerprint.mjs` | 3414 | `817ae508af3e4942cc98af61e4bfce9a9009fd8ca6053bda58afec5f942fca95` | 上游参考 CLI；adapter 不 import |
| `skills/renwei-style/scripts/lib/fingerprint.mjs` | 13409 | `29ba950e93705d07a2c50a02d5fb0ceaaa5b76dc74e937a26a8fb6f28d553697` | 纯指纹/漂移 API；adapter 直接 import |
| `skills/renwei-style/scripts/lib/zh-text.mjs` | 9793 | `6912c00a7bd785e99f3cc3f4f5b51b107f5cbc7037e8703972da0fe2e94b16a0` | 与 deai 侧 `zh-text.mjs` 上游字节完全相同的本地依赖副本 |

### 为什么有两个 `lib/zh-text.mjs`

上游 `skills/renwei-style/scripts/lib/fingerprint.mjs` 第 15 行按相对路径 `./zh-text.mjs` 导入；`skills/renwei-deai/scripts/lib/deai.mjs` 也按相对路径 `./zh-text.mjs` 导入。上游原有两个目录下的 `zh-text.mjs` 字节完全相同（SHA-256 同为 `6912c00a…b16a0`），上游 `style-fingerprint.mjs` 也导入 `./lib/zh-text.mjs`。

因此，逻辑上本次引入的是任务指定的 **6 个源码/数据文件**；物理上，为使 vendor 内两个上游脚本无需改动即可独立运行、且 adapter 能直接 import 上游 `fingerprint.mjs`，保留了这份字节相同的第二副本。它是原样依赖副本，不是新模块。除 `LICENSE` 外，vendor 内共 7 个物理上游文件。不得为了“只剩 6 个物理文件”而修改 vendor 内的 import 语句或删除该副本，否则会破坏上游文件的逐字节原样性。

## 采用方式（固定口径）

- **deai：只取规则命中做本地检测证据。** adapter 调用上游 `loadRuleBook`、`buildRules`、`analyzeText` 的纯 API，只返回 `report.rules` 的命中、位置、原文引文、提示和原始计数。**不返回、不使用 `index` 或 `grade` 作为结论**；只作为“改稿线索”，0 命中不等于没有文学问题。
- **low 项：** 保留上游 severity 与原文证据，不据此直接定性为 AI 写作，不自动改写；输出 `notes` 明确说明。
- **fingerprint：仅作漂移提醒。** 无基线只返回当前文风指标；有基线时返回 15 项基线/当前值、阈值与偏离状态，以及总体漂移提示。`drift` 标为 `advisory: true / blocking: false / autoRewrite: false`，并保留上游 <1500 字基线、<800 字当前稿的低样本提示；不阻断、不自动改写。
- **运行方式：** 只直接 import 两个纯库；不 import 两个 CLI 入口，不启动子进程、不调用模型、不向仓库外发送正文、不新增运行时依赖。两个 CLI 文件仅作为上游原样参考保留，仍可单独运行。
- **不改上游行为：** 规则阈值、规则文本、指纹算法均为固定 commit 原样；适配层对位置、返回结构和“仅提醒”语义的补充只在本仓库根目录的 `renwei-adapter.js` 中完成。

## 本次范围

纳入：上述 `LICENSE`、`deai-check.mjs`、`lib/deai.mjs`、`lib/zh-text.mjs`（含 style 侧同字节副本）、`data/rules.json`、`style-fingerprint.mjs`、`lib/fingerprint.mjs`。

未纳入：renwei 的 README、SKILL.md、references、presets、prompts、tests、novel 工作区脚本及其他无关规则。来源仓库的许可证与版权仍归上游作者；本仓库仅做本地适配，不代表上游对墨匣的背书。

## 核验记录

- `git ls-remote --symref https://github.com/MAXCUK/renwei.git HEAD` → `refs/heads/main`、`476dc23138bee549df2fac3f76484552b59a8e57`。
- 浅克隆内 `git rev-parse HEAD` → `476dc23138bee549df2fac3f76484552b59a8e57`。
- 上述 8 个文件的 SHA-256 与克隆内对应原文件一致；两个 CLI 的 `--help` 均退出 0。
- adapter 测试见 `test/renwei-adapter.test.mjs`；该测试只使用 Node 内置模块，不联网、不调用模型。
