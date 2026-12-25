# 贡献指南

> **停止维护公告（2026-12-25）**：本仓库已停止维护，不再主动更新功能或修复问题；仍接受 issue 与 PR，是否采纳由作者决定。以下约定继续作为提交参考；也可自行 Fork（MIT 许可证）。

感谢你愿意改进「墨匣」！提交 issue 或 PR 前请先阅读以下约定。

## 报告问题

- 请说明 DSH 版本、操作系统、Node.js 版本，以及复现步骤、期望结果和实际结果。
- 如果是界面问题，请尽量提供截图；**先打码或清除个人素材、书名、路径、会话标题等隐私信息**。
- 不要粘贴真实的密钥、token、个人书稿或未获授权的原文内容。

## 提交代码

1. Fork 仓库并从 `main` 创建分支。
2. 本项目不需要构建步骤，运行时依赖仅 `minisearch@7.3.0` 与 `fflate@0.8.2`（均 MIT、纯 JS）。请尽量不新增依赖；如确需新增，请在 PR 中说明理由、许可证，并同步更新 `package-lock.json` 与 `THIRD_PARTY_NOTICES.md`。
3. 修改后运行测试：

   ```bash
   npm test
   ```

4. 行为变更请同步更新 `README.md` 与 `CHANGELOG.md`；界面文案变更请同时更新 `locale/en.json`、`locale/zh.json` 以及 `client.js` 内的中英文词条。
5. 提交 PR 时说明改动目的、验证方式，以及是否影响已有工作区数据格式。

## 代码约定

- 使用 2 空格缩进、单引号、无分号（与现有代码保持一致）。
- 运行时代码只使用 Node.js 内置模块、DSH 提供的模块与现有两个运行时依赖，不引入框架。
- 所有素材卡与来源记录的写入都应经过 `schema.js` 校验和 `transaction-store.js` 事务提交（UI RPC 与 CLI 共用）；不要让 AI 直接手写 `library.json`。
- 面向用户的错误提示沿用现有中文文案风格；英文界面词条保持完整。

## 隐私与版权红线

- 不得在仓库、测试夹具、issue 或 PR 中加入真实用户素材、真实书籍原文、个人信息或密钥。测试请使用临时目录和自拟的虚构数据。
- 不得加入下载盗版书籍、绕过版权保护或抓取未授权全文的功能。
- 新增第三方代码或数据必须兼容 MIT 许可证，并在 `THIRD_PARTY_NOTICES.md` 中记录来源与许可证全文；不确定时请先开 issue 讨论。

## 发版步骤（维护者）

1. 更新 `package.json` 的 `version`，在 `CHANGELOG.md` 顶部补对应版本的变更记录，并同步更新 `README.md` 中受影响的功能与安装要求。
2. 确认 CI 通过（Node 22 / 24；工作区全文检索使用内置 `node:sqlite`，需 Node.js 22.13+，旧版自动降级到 MiniSearch）。
3. 提交并推送到 `main`：

   ```bash
   git add package.json CHANGELOG.md README.md
   git commit -m "chore(release): vX.Y.Z"
   git push origin main
   ```

4. 打 tag 并创建 GitHub Release（**push 不会自动创建 Release**）：

   ```bash
   gh release create vX.Y.Z --title "墨匣 vX.Y.Z" --notes-file <发布说明.md> --latest
   ```

   tag 应指向本次发版的 `main` 提交；发布说明可摘取 `CHANGELOG.md` 对应小节。

## 许可证

提交贡献即表示你同意以 [MIT License](LICENSE) 授权你的贡献，并确认你有权作出该授权。无需签署额外的 CLA。
