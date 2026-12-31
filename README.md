# dsh-health-usage · 健康使用提醒

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.14.0-blue.svg)](CHANGELOG.md)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-bundle-blue.svg)](https://github.com/deepseek-ai/dsh)
![Node](https://img.shields.io/badge/node-%E2%89%A520-339933.svg)

> 作者自用的个人插件，非 DSH / DeepSeek 官方项目，按 MIT 许可证公开。升级 DSH 后如遇接口变化，可停用或按 LICENSE 自行修改。

DeepSeek Harness（DSH）的 Web UI 插件：统计每天在 DSH 前台活跃的使用时长，达到上限时提醒休息；同时提供会话 token 用量提醒、单轮任务超时提醒和可选的超时自动停止（默认关闭）。各项数值可在「设置 → 健康使用」中调整。

## 功能

- **前台计时**：DSH 窗口可见、获得焦点，且最近 3 分钟内有交互时累计；切到后台、最小化或 3 分钟无输入就暂停，回来操作后继续，不补计离开的时间。
- **每日累计**：按本机日期计数，每天 0 点归零。
- **标题栏胶囊**：显示今日时长和进度环；低于上限 80% 为绿，80%–120% 为黄，超过 120% 为红。达到上限时显示「该休息」。
- **近 21 天分页柱状图**：悬浮或键盘聚焦胶囊时展开，共 3 页、每页 7 天，默认停在最新页；← / → 翻页。历史保留最近 30 天。
- **休息提醒**：达到每日上限前，每满设定间隔（默认 45 分钟）提醒一次；达到上限（默认 2 小时）后每 20 分钟提醒一次。可选「知道了」（到下一个提醒点再出现）或「今天不再提醒」（明天恢复）。
- **会话 token 提醒**：单个会话累计用量每增加一个档位（默认 150M tokens）就在输入框上方提醒一次。可选「知道了」（再增一个档位才再提醒）或「本会话不再提醒」。
- **单轮任务超时提醒**：一轮运行超过设定时间（默认 30 分钟）时在输入框上方提醒，默认不停止。可在设置中打开「自动停止超时任务」（默认 60 分钟）；到点由 Host 以正常「停止」结束当前这一轮，排队消息保留。运行时长只按这一轮自身计算，与前台计时和 token 用量无关。
- **M3 设置页**：使用 Material 3 风格的分组卡片、开关与输入框；检测到 `--m3-*` 变量时沿用皮肤配色，否则回退到 DSH 主题色。

## 兼容性与依赖

- 面向 DSH Desktop / Web，使用 DSH 的 `webServer`、Client 注入、设置页、slot 与 `session/event` 接口。
- 运行时不依赖任何 npm 包，无 `dependencies`、无 `postinstall`、无私有源；只加载 Node.js 内置模块与 DSH 提供的 `react`。
- 仓库测试需要 Node.js ≥ 20（`engines.node`）；CI 使用 Node.js 22。
- 已在当前版本的 DSH 上验证；DSH 升级后建议先确认计时、提醒与自动停止仍正常。

## 安装

1. 在 `plugin_manager` 中用 `install_bundle` 安装本目录。
2. 刷新一次 DSH 页面，让 Client 模块与样式生效。
3. 在「设置 → 健康使用」中按需调整。

禁用或卸载：在 `plugin_manager` 中禁用或移除 `@yuyukawa1/dsh-health-usage`。已写入的本地状态文件按需保留或删除。

## 配置

设置修改后立即生效。下表键名是 Host 状态文件 `settings` 对象中的字段。

| 键 | 默认值 | 取值范围 | 说明 |
| --- | --- | --- | --- |
| `timerEnabled` | `true` | 布尔 | 每日计时与休息提醒开关；关闭后不计时、不显示胶囊、不弹休息提醒，已累计的今日时长保留。 |
| `limitMinutes` | `120` | 30–720，步进 5 | 每日上限（分钟）。 |
| `preIntervalMinutes` | `45` | 10–180，步进 5 | 达上限前的提醒间隔；达上限后固定每 20 分钟提醒一次。 |
| `tokenAlertEnabled` | `true` | 布尔 | 会话 token 提醒开关。 |
| `tokenAlertMillion` | `150` | 1–10000 | token 提醒阈值（百万），按 10 取整。 |
| `taskWatchEnabled` | `true` | 布尔 | 单轮超时提醒开关；关闭后既不提醒也不自动停止。 |
| `taskAutoStopEnabled` | `false` | 布尔 | 超时自动停止开关；关闭时只提醒。 |
| `taskWarnMinutes` | `30` | 5–180，步进 5 | 单轮运行超过该时长时提醒（分钟）。 |
| `taskStopMinutes` | `60` | 10–240，步进 5，且 ≥ 提醒时间 + 5 | 自动停止开启时生效：单轮超过该时长就停止这一轮（分钟）。 |

开关、数值、今日计时、历史和会话 token 提醒记录由 Host 保存到 `<profile>/data/dsh-health-usage/state.json`；浏览器 localStorage 只作缓存与离线兜底。换端口、重启或更换浏览器配置后，同一个 profile 的数据会恢复。

## 使用示例

- 默认节奏：每日上限 2 小时，上限前每 45 分钟提醒，超限后每 20 分钟提醒。
- 把上限调到 300 分钟、提醒间隔调到 90 分钟，即可按更长节奏工作；把阈值从 150M 调到 100M 会让 token 提醒更频繁。
- 若任务通常超过 30 分钟，可把提醒/自动停止调到 60 / 90 分钟；自动停止必须至少比提醒晚 5 分钟。

## 数据与权限

- **Host 状态**：`<profile>/data/dsh-health-usage/state.json`，包含当天日期、已用秒数、最近 30 天历史、已确认的提醒档位、「今天不再提醒」、设置与时间戳，以及各会话的 token 确认/静音记录。写入采用临时文件 + 原子重命名。
- **浏览器本地存储**（按 origin 隔离）：`@local/dsh-health-usage/state/v1`（计时缓存）、`@local/dsh-health-usage/settings/v2`（设置缓存）、`@local/dsh-health-usage/token-alerts/v1`（token 记录缓存与 Host 不可用时兜底）。
- **本地接口**：页面只向同源 `/dsh-health-usage/state` 发 GET / POST，不向第三方域名发送请求。
- **日志**：自动停止超时任务时，Host 日志只记一条包含会话 ID 的提示，不记录消息正文或凭据。
- 插件不读取、不存储 API Key、账号凭据或聊天内容。

## 已知限制

- 只统计 DSH 窗口在前台且有交互的时间；切走、最小化或 3 分钟无输入时不计数。
- 达到每日上限后每 20 分钟提醒一次；点「知道了」只关当前这一档，到下一个提醒点会再出现。
- 同一浏览器多标签各自计时并写入同一个 Host 状态；同一天的累计取较大值，不会倒退，但其他标签页通常要等下一次同步才看到最新数字（最多约 1 分钟）。设置以最后一次手动修改的时间戳为准。
- Host 状态按 profile 分开保存，不同 profile 的数据互不影响。
- 会话 token 的「知道了」与「本会话不再提醒」保存在同一个 Host profile 里，跨日、换浏览器/端口、清站点数据或重启后仍有效；旧浏览器记录会在打开插件时合并迁移。最多保留 200 个有记录的会话，满了优先保留静音。
- token 提醒不计算账单，只读取 DSH 提供的会话累计用量（`tokenUsage`，口径与输入框旁的用量胶囊一致：未命中缓存的输入 + 缓存读 + 缓存写 + 输出）。若宿主版本不提供这项数据，token 提醒不显示，但计时和休息提醒照常工作。
- 单轮任务超时保护依赖 `session/event` 的轮次开始/结束事件，运行时长记在 Host 内存里；DSH 重启后重新计时，页面打开或切回后最多约 60 秒刷新状态。「知道了」只静音当前这一轮，刷新页面后会恢复提示。
- 任务横幅只在当前会话的输入框上方显示；自动停止只作用于当前这一轮，不删除会话，也不改动排队消息。
- 时间按本机时区和系统时钟计算；大幅调整系统时间可能影响跨天判断与提醒档位。

## 故障排查

- **标题栏没有今日时长**：确认「设置 → 健康使用」里的每日计时已开启；窗口需可见、获得焦点，并且最近 3 分钟内有输入。
- **使用时长长时间不变**：窗口在后台、最小化，或超过 3 分钟没有输入时会暂停；回来操作后继续累计。
- **token 提醒没出现**：确认对应开关与阈值已开启，并确认当前 DSH 版本提供会话累计用量（`tokenUsage`）；旧版本缺这项数据时不显示，不影响计时和休息提醒。
- **单轮任务没提醒或没自动停止**：确认单轮任务超时提醒已开启；需要自动停止时再确认「自动停止超时任务」也已打开。DSH 重启后要等下一次轮询（约 60 秒）或重新打开页面才刷新状态。
- **多个标签页数字暂时不同**：各自计数后经 Host 合并，通常约 1 分钟内对齐；同一天的累计不会因为旧标签页回写而变小。

## 安全与许可

自动停止默认关闭；开启后到点会中断当前这一轮。这是计时和提醒工具，不替代医疗或安全设备。插件只读写本机 DSH profile 数据。项目以 [MIT 许可证](./LICENSE) 发布；安全说明见 [SECURITY.md](./SECURITY.md)，参与方式见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 目录结构

```text
package.json        插件清单（bundle patch + Client 入口）
cordis.patch.yml    安装时插入的 Host 行
index.js            Host 端：持久化状态、跟踪单轮任务超时（/dsh-health-usage/state）
client.js           Client 端：计时、存储、文案、胶囊、提醒横幅
locale/             插件页显示名（中/英）
icon.svg            图标
README.md / CHANGELOG.md / LICENSE / NOTICE / SECURITY.md / CONTRIBUTING.md
.github/            CI 工作流
test/               开发期测试（不随包发布）
```

## 本地检查

在 Node.js 20+ 下运行：

```bash
node --check index.js
node --check client.js
node test/host-probe.test.mjs
node test/client-logic.test.mjs
node test/watchdog.test.mjs
```

没有独立 Node.js 时，可把 DSH 的 Electron 当 Node 用：

```bash
ELECTRON_RUN_AS_NODE=1 "<DSH 安装目录>/DeepSeek Harness.exe" test/watchdog.test.mjs
```

## 代码与素材

本仓库的 JS/MJS、内联样式、测试、locale 与 `icon.svg` 为项目自行编写/绘制（开发与整理使用了 DSH 辅助），源文件带 MIT SPDX 标识。运行时只加载 Node.js 内置模块与 DSH 提供的 `react`，没有第三方依赖或外部字体/图片；“Material 3”只用于描述界面风格与主题变量。

## 变更记录

当前版本为 0.14.0；各版本的变更见 [CHANGELOG.md](./CHANGELOG.md)。

## 许可证

本项目以 [MIT 许可证](./LICENSE) 发布。Copyright (c) 2026 yuyukawa1。版权与第三方代码说明见 [NOTICE](./NOTICE)。

## Abstract (English)

A personal third-party DeepSeek Harness (DSH) Web UI plugin that tracks foreground usage time per local day, shows a header pill with a 21-day chart, and reminds the user to take breaks at configurable limits. It also warns when a session's cumulative token usage crosses a threshold and can remind on or optionally stop a single turn that runs too long (auto-stop is off by default). State is stored locally in the DSH profile with a browser localStorage cache; the plugin only talks to its same-origin `/dsh-health-usage/state` route and sends no telemetry. Released under the MIT License.
