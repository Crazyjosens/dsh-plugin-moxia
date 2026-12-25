# Third-party notices

本项目自身代码与文档采用 MIT License（见 [LICENSE](LICENSE)）。以下第三方数据随项目分发，适用其自身许可证。

## fflate 0.8.2（DOCX / EPUB 本地 ZIP 封装）

- **使用方式**：`package.json` 运行时依赖 `fflate@0.8.2`；`export-core.js` 使用其 `zipSync`/`unzipSync` 等公开 API 生成 DOCX / EPUB3 文件，未修改内嵌其源码。
- **来源**：<https://github.com/101arrowz/fflate>，npm 包 `fflate@0.8.2`。
- **许可证**：MIT。版权与许可声明取自包内 `LICENSE`：

```text
MIT License

Copyright (c) 2023 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## MiniSearch 7.3.0（本地中文全文检索）

- **使用方式**：`package.json` 的运行时依赖 `minisearch@7.3.0`；`search-core.js` 仅调用其公开 API，并增加中文分词/单双字索引适配。未修改或内嵌其源码。
- **来源**：<https://github.com/lucaong/minisearch>，npm 包 `minisearch@7.3.0`。
- **许可证**：MIT。版权与许可声明如下（取自包内 `LICENSE.txt`）：

```text
Copyright 2022 Luca Ongaro

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Unicode Character Database — Unihan (`pinyin-data.json`)

- **文件**：`pinyin-data.json`
- **内容**：中文单字到无声调 ASCII 拼音的映射，共 44,355 条，仅用于把书名转写为 ASCII skill id。
- **来源**：Unicode Han Database（Unihan）中的 `kMandarin` 字段，取自 <https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip> 内的 `Unihan_Readings.txt`。
- **数据版本**：Unicode 18.0.0（`Unihan_Readings.txt` 头部日期：2026-07-31）。
- **转换方式**：见 `scripts/build-pinyin-data.mjs`。去除声调符号、`ü` 写作 `v`、转小写；若 `kMandarin` 给出多个读音，取第一个。未修改原始数据文件，仅做格式转换与摘取。
- **许可证**：Unicode License V3，全文如下（取自 <https://www.unicode.org/license.txt>）。

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2026 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```

## Renwei（人味）— 去 AI 味规则与文风指纹（直接适配）

- **固定来源**：<https://github.com/MAXCUK/renwei>，提交 `476dc23138bee549df2fac3f76484552b59a8e57`（2026-10-12，main）。
- **采用文件**：`vendor/renwei/skills/renwei-deai/scripts/deai-check.mjs`、`lib/deai.mjs`、`lib/zh-text.mjs`、`data/rules.json`；`vendor/renwei/skills/renwei-style/scripts/style-fingerprint.mjs`、`lib/fingerprint.mjs`、`lib/zh-text.mjs`（与去 AI 味侧同一上游内容，分别保留以满足上游原相对导入）。原文件保持上游内容，来源与 SHA-256 见 `vendor/renwei/PROVENANCE.md`。
- **适配边界**：`renwei-adapter.js` 只调用上游纯 API，不启动其 CLI、不读取其工作区目录约定、不新增依赖、不调用模型；去 AI 味只取可解释的规则命中作为局部证据，**不采用其 AI 腔指数/等级作为质量结论**，对白与本书作者白名单可豁免风格提示；指纹只作低置信标注的文风漂移提醒，不阻断、不自动改写。墨匣原有 `analytics-core.js` 统计与 `style-core.js` 档案仍是一等数据；适配层不另建状态库。
- **许可证**：MIT，版权行 `Copyright (c) 2026 mol`；完整许可正文见 [vendor/renwei/LICENSE](vendor/renwei/LICENSE)，原文如下：

```text
MIT License

Copyright (c) 2026 mol

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Oh Story（退化检测规则子集改写）

- **固定来源**：<https://github.com/zenstory-ai/oh-story>，提交 `808b521c84823b7631ddad72049358ef2b0605ac`（main，2026-12-24）。
- **参考文件**：`skills/story-deslop/scripts/check-degeneration.js`（MIT）。未整体打包该脚本；只把其中保守、低误报的规则子集改写进 `analytics-core.js` 的本地检测：占位符/省略标记泄漏、段首英文助手式开场或拒绝语、Markdown 粗体残留、旁白写作工程词泄漏。对话引号内的疑似词豁免；作者仍可用现有 `disabledRules` / `exceptions` 配置禁用规则或添加例外。与 `duplicate-paragraph` / `truncated-ending` 等已有规则不重复建设。
- **许可证**：MIT，版权行 `Copyright (c) 2025-2026 oh-story-claudecode`。许可正文如下：

```text
MIT License

Copyright (c) 2025-2026 oh-story-claudecode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 仅借鉴设计、未打包代码的开源项目

以下项目均为 MIT 许可证；本轮只借鉴设计思想与交互/流程规则，没有复制其源码或规则数据到墨匣中，因此不改变运行时依赖与文件清单：

- [Oh Story DSH](https://github.com/zenstory-ai/oh-story-dsh)：DSH 原生会话/Skill 协作、子角色按需授权与运行态如实展示。
- [Sepia](https://github.com/Nanako0129/sepia)：叙事结构、叙述与节奏、字词与句式三层诊断清单。
- [Novel Style Skills](https://github.com/xianzl/novel-style-skills)：结构化文风档案、创作前检查与正文文风评价维度。
- [DeAI](https://github.com/wei125775-lab/deai)：浅层润色与深层诊断分离、修改强度与误伤保护。
- Human Writing Skill（human-writing skill，MIT License, Copyright (c) 2026 Human Writing Skill contributors）：P3-3「活人感」正向方法论概念启发（人物眼下要办的事、细节跟视角、对白在做事、设定碰到再讲、闲笔有来路等）。墨匣审稿清单措辞已全部自行改写，题材 ❌/✅ 对照句全部原创自建，未复制其文本或第三方规则文件。

详细固定提交、许可证核对与风险记录见 `docs/upstream-research-round4.md`。
