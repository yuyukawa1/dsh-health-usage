# dsh-health-usage · 健康使用提醒

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.14.0-blue.svg)](CHANGELOG.md)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-bundle-blue.svg)](https://github.com/deepseek-ai/dsh)
![Node](https://img.shields.io/badge/node-%E2%89%A520-339933.svg)

> [!IMPORTANT]
> **个人自用工具，按现状公开，不维护、不接受建议或贡献。**
>
> 本项目是作者为满足自己的日常使用而编写的 DSH 插件，现在仅把源码公开供参考。它不是面向公众的产品，也不是作者打算持续维护的开源项目。
>
> - **不维护、不提供支持**：不承诺后续更新、缺陷修复、功能增强、兼容适配、安全响应或任何形式的支持；不保证任何版本在特定 DSH、操作系统或浏览器上可用。
> - **不接收反馈与贡献**：不接受 issue、bug 报告、功能建议、PR、讨论、赞助或合作邀请；请勿把本项目当作维护中的项目提交反馈，也不要期待作者回复、评审或合并。
> - **可自行处理**：需要修复或新功能请自行阅读、修改源码或 fork，并自行承担结果；作者没有回复、合并或回传改动的义务。
> - **许可证**：仓库按 [MIT 许可证](./LICENSE) 公开，允许依许可证使用、复制、修改、分发和再许可；本节声明不限制、不改变许可证赋予你的权利。

一个作者自用、按现状公开的 DeepSeek Harness（DSH）Web UI 插件，用于统计每天在 DSH 前台的活跃使用时长，并在达到每日上限时提醒休息；同时提供会话级 token 用量提醒与单轮任务超时提醒，并可选择自动停止超时任务（默认关闭）。每日上限、上限前的提醒间隔、token 提醒阈值、单轮任务提醒与自动停止时间都可以在「设置 → 健康使用」中调整。设置页采用 Material 3 风格的分组卡片、开关与描边输入框，安装 Material 3 皮肤时自动沿用其动态配色。

## 开发说明

作者不是专业软件开发者。本项目是作者在 DeepSeek Harness（DSH）辅助下完成开发、整理和测试的个人自用插件，供学习与自用参考；不代表 DSH 或 DeepSeek 官方，也未经专业代码审计、安全认证或法律审查。

## 项目简介

**做什么**

- 统计本机本地日期下、DSH 窗口可见且有交互时的前台使用时长，按天累计。
- 在会话标题栏显示今日使用时长与进度，并在到达提醒节点时弹出休息提醒。
- 在输入框上方提示单个会话的 token 用量跨过新档位，以及单轮任务运行过久。
- 可选地自动停止运行超时的单轮任务（默认关闭，与手动点击「停止」语义一致）。

**不做什么**

- 不采集、不上传任何使用数据；没有账号体系、遥测或远程接口。
- 不修改 DSH 的模型、计费或会话内容，不读取消息正文。
- 不控制 DSH 之外的进程，不执行重启、删除会话等操作。
- 不提供跨设备同步；数据只存在本机 profile 与当前浏览器中。

## 功能

- **前台计时**：仅当 DSH 窗口可见、获得焦点，且最近 3 分钟内有交互（点击、移动、滚动、键盘输入等）时累计时长；切换到其他窗口、最小化，或超过 3 分钟没有任何输入时自动暂停，返回并产生输入后从当前时刻继续计时，不补计离开期间。
- **每日累计**：按本机本地日期计数，每天 0 点自动归零，不把昨天的时长带入今天。
- **M3 设置页**：采用 Material 3 分组圆角卡片、开关与描边数字输入框；检测到 Material 3 皮肤的 `--m3-*` 变量时自动沿用动态配色，未启用时回退到 DSH 主题色。
- **顶部常驻**：在会话标题栏右侧显示「今日 2 小时 15 分钟」与环形进度。进度环按已用比例显示红黄绿三色：低于上限 80% 为绿色，80%–120% 为黄色，超过上限 120% 后为红色；达到上限时文案切换为「该休息」。深色主题下使用同一组色相的高亮变体。
- **近 21 天分页柱状图**：鼠标悬浮或键盘聚焦标题栏胶囊时，弹出卡片以柱状图展示最近 21 天的每日使用时长与 21 天合计。每页显示 7 天，按时间从旧到新编号，共 3 页：第 1 页为 14–20 天前，第 2 页为 7–13 天前，第 3 页为今天至 6 天前（打开时默认停在最新页，即第 3 / 3 页），每页内部按从旧到新排列。卡片顶部左侧显示「数据仅存本机」，右侧显示 21 天合计，两侧使用相同的 11px 次要文字样式。卡片最底部一行在左、右两侧各放一个翻页按钮（左侧「‹」翻到更早一页，右侧「›」翻到较近一页），中间居中把剩余的提示语与页码写在一起：「只统计 DSH 前台活跃时长 · 第 x / 3 页」，不显示日期区间；胶囊聚焦时也可用键盘 ← / → 翻页。卡片可接收鼠标点击，指针从胶囊移入卡片时保持当前页，离开后收起并回到默认的第 3 / 3 页。柱子沿用进度环的三色档位（低于上限 80% 绿色、80%–120% 黄色、超过 120% 红色），今日柱高亮，柱高按 21 天中最大值统一比例；历史时长每天自动归档，保留最近 30 天，并随 Host 状态持久化。
- **休息提醒**：达到每日上限之前，每累计使用满设定间隔（默认 45 分钟）提醒一次；达到上限（默认 2 小时）后改为每 20 分钟提醒一次。提醒卡片出现在界面顶部，可以选择：
  - 「知道了」：关闭当前这一档，到下一个提醒节点（按设定间隔 / 超限后每 20 分钟）再次出现；
  - 「今天不再提醒」：今天剩余时间不再弹出，明天重新开始。
- **会话 token 提醒**：单个会话累计 token 用量（与输入框旁用量胶囊同口径：未命中缓存的输入 + 缓存读 + 缓存写 + 输出）每再增加一个阈值（默认 150M tokens），在输入框上方提示新开会话或精简上下文。可以选择：
  - 「知道了」：记住当前已确认总量，再增加一个阈值后才会再次出现；
  - 「本会话不再提醒」：该会话之后不再提示，其他会话不受影响。
- **单轮任务超时提醒**：一轮对话运行超过提醒时间（默认 30 分钟）时，在输入框上方显示提醒横幅；默认只提醒，不会自动停止。需要时可在设置中开启「自动停止超时任务」，开启后会显示距离自动停止的剩余时间，超过自动停止时间（默认 60 分钟）后由 Host 以正常「停止」语义结束这一轮（排队中的消息保留）。可先点「知道了」静音当前这一轮；本轮结束、下一轮开始时重新计时。停止只依据这一轮自身的运行时长，与前台计时和 token 用量互不影响。

## 兼容性与依赖

- 面向 DSH Desktop / Web，使用 DSH 的 `webServer` 与 Client 注入、设置页、slot 与 `session/event` 接口。
- 运行时不依赖任何 npm 包，无 `dependencies`、无 `postinstall` 脚本、无私有源。
- 仓库内工具与测试需要 Node.js ≥ 20（`engines.node`）；CI 使用 Node.js 22。
- DSH 的扩展接口可能随版本演进。本插件在撰写时的 DSH 版本上验证；升级 DSH 后建议先在测试 profile 中确认计时、提醒与自动停止仍然正常。

## 安装

1. 通过 `plugin_manager` 的 `install_bundle` 安装本目录（作者没有发布到 npm 或插件市场的计划；第三方自行分发的版本与作者无关，也不提供安装支持）。
2. 刷新一次 DSH 页面，使 Client 模块与样式注册生效。
3. 在「设置 → 健康使用」中按需调整开关与数值。

卸载或禁用：在 `plugin_manager` 中禁用或移除 `@yuyukawa1/dsh-health-usage`。已写入的本地计时与设置文件可按需保留或删除。

## 配置

设置界面提供四个开关与五个数值项，修改后立即生效。下表中的「键」是持久化在 Host 状态文件 `settings` 对象中的字段名（不是对外公开的配置 schema）。

| 键 | 默认值 | 取值范围 | 说明 |
| --- | --- | --- | --- |
| `timerEnabled` | `true` | 布尔 | 每日计时与休息提醒总开关；关闭后不计时、不显示标题栏胶囊、不弹休息提醒，已累计的今日时长保留。 |
| `limitMinutes` | `120` | 30–720，步进 5 | 每日上限（分钟）。 |
| `preIntervalMinutes` | `45` | 10–180，步进 5 | 达到上限前的提醒间隔（分钟）；达到上限后固定每 20 分钟提醒一次。 |
| `tokenAlertEnabled` | `true` | 布尔 | 会话 token 用量提醒开关。 |
| `tokenAlertMillion` | `150` | 1–10000 | 会话 token 提醒阈值（百万 tokens），按 10 取整。 |
| `taskWatchEnabled` | `true` | 布尔 | 单轮任务超时提醒开关；关闭后既不提醒也不自动停止。 |
| `taskAutoStopEnabled` | `false` | 布尔 | 自动停止超时任务的开关；默认关闭，关闭时只提醒不停止，开启后才按 `taskStopMinutes` 自动停止。 |
| `taskWarnMinutes` | `30` | 5–180，步进 5 | 单轮运行超过该时长时提醒（分钟）。 |
| `taskStopMinutes` | `60` | 10–240，步进 5，且 ≥ 提醒时间 + 5 | 自动停止开启时生效：单轮运行超过该时长则停止这一轮（分钟）。 |

开关、数值、今日计时和会话 token 提醒记录由 Host 持久化到 `<profile>/data/dsh-health-usage/state.json`，浏览器 localStorage 只保留缓存与离线兜底。换端口、重启或更换浏览器配置后，同一天的数据会恢复。

## 使用示例

- **默认节奏**：每日上限 2 小时，达到上限前每 45 分钟提醒一次；超限后每 20 分钟提醒一次。
- **延长专注时段**：把每日上限调到 300 分钟、提醒间隔调到 90 分钟；达到 5 小时后进入每 20 分钟提醒。
- **更早介入**：把每日上限调到 90 分钟、提醒间隔调到 30 分钟。
- **token 提醒更敏感**：把阈值从 150M 调到 100M；只想在极长会话时提醒，可调到 500M 或更高。
- **长时间任务保护**：默认只在 30 分钟后提醒；如需自动结束超时任务，打开「自动停止超时任务」开关，默认停止时间为 60 分钟。若任务通常需要更久，可把两者分别调到 60 / 90 分钟，自动停止时间始终至少比提醒时间晚 5 分钟。

## 数据与权限

- **Host 状态**：`<profile>/data/dsh-health-usage/state.json`，包含当天的日期、已用秒数、最近 30 天的每日历史时长（供最近 21 天的分页柱状图使用）、已确认的提醒档位、是否「今天不再提醒」，以及上述设置项与设置时间戳。写入采用临时文件 + 原子重命名。
- **浏览器本地存储**（按 origin 隔离）：
  - `@local/dsh-health-usage/state/v1`：本地计时缓存；
  - `@local/dsh-health-usage/settings/v2`：设置缓存与设置时间戳；
  - `@local/dsh-health-usage/token-alerts/v1`：会话 token 的「已确认」与「已静音」记录（含会话标识与会话累计 token 数）。
- **本地接口**：页面只向同源的 `/dsh-health-usage/state` 发起 GET / POST，用于读写上述状态；Host 只在该路径上响应，不向任何第三方域名发送请求。
- **日志**：自动停止超时任务时，Host 日志会记录一条包含会话 ID 的提示；不记录消息正文、凭据或其他用户内容。
- 插件不读取、不存储 API Key、账号凭据或聊天内容。

## 已知限制

- 只统计 **DSH Web UI 前台可见** 的时间：窗口切走或最小化后不计时，因此「开着 DSH 的时长」可能略多于统计值。
- 达到上限后，提醒卡片按 20 分钟一档反复出现；点「知道了」只关闭当前这一档，到下一个提醒节点会再次出现。
- 同一浏览器中打开多个 DSH 窗口/标签页时，各自计时并写同一份 Host 状态；Host 对同一天取较大值，后写入的较小值不会把累计改小，各标签页最多约 1 分钟后对齐。设置以最后一次手动修改（按时间戳）为准，周期性状态同步不会把新设置改回旧值。
- Host 状态文件按 profile 分别存放，不同 profile 的数据互不影响。
- 会话 token 的「知道了」与「本会话不再提醒」随 Host profile 跨日保存。只要仍使用同一 profile，即使更换浏览器或端口、清空浏览器数据或重启 DSH，已同步的记录仍有效。旧 localStorage 记录在打开插件时合并迁移，浏览器缓存也用于 Host 不可用的场景。最多保留 200 个有操作记录的会话，达到上限时优先保留静音。
- token 用量读取官方 `tokenUsage` 投影，统计自会话开始累计的消耗；若宿主版本不提供该投影，token 提醒不会出现，但不影响计时与休息提醒。
- 单轮任务超时保护依赖 `session/event` 的 `turn/start` 与 `turn/end` 事件：提醒与停止以 Host 记录的开始时间为准，页面通过 `/dsh-health-usage/state` 的 `activeTasks` 字段取数；该字段只存在于 Host 内存，DSH 重启后丢失，页面打开或切回后最多约 60 秒对齐。「知道了」只静音当前这一轮，刷新页面后会恢复提示。
- 任务横幅只在当前会话的输入框上方显示；自动停止只作用于当前这一轮，不删除会话、不改动排队消息。
- 时间计算使用本机本地时区与系统时钟；系统时钟被大幅调整时，跨天判断与提醒档位可能随之变化。

## 故障排查

- **标题栏不显示今日使用胶囊**：确认「设置 → 健康使用」中的「每日计时与休息提醒」已开启；窗口需可见、获得焦点，且最近 3 分钟内有输入才会累计。
- **使用时长长时间不变**：窗口处于后台、最小化，或无输入超过 3 分钟时会暂停计时；返回并产生输入后继续累计。
- **会话 token 提醒未出现**：确认对应开关与阈值已启用，并确认当前 DSH 宿主提供官方 `tokenUsage` 投影；宿主不提供该投影时此提醒不生效，但不影响计时与休息提醒。
- **单轮任务未提醒或未自动停止**：确认「单轮任务超时提醒」已开启；若需要自动停止，确认「自动停止超时任务」开关也已打开。`activeTasks` 只保存在 Host 内存，DSH 重启后会丢失，页面需等待下一次轮询（约 60 秒）或重新打开后刷新显示。
- **数据未按预期同步**：同一浏览器的多个标签页最多约 1 分钟对齐；token 提醒的「知道了」与「本会话不再提醒」只保存在当前浏览器，清除站点数据后会重置。

## 安全问题与支持

本项目不提供安全响应、漏洞修复、公告或奖励。作者不接收安全报告，也不承诺任何处理时限或结果；请不要把任何问题或建议发给作者并期待回复。若你不放心，请自行审查源码、停用插件，或在遵守 MIT 许可证的前提下自行修复。详细说明见 [SECURITY.md](./SECURITY.md)。

## 免责声明与使用风险

1. **按现状提供**：本软件按「现状」（AS IS）和「现有」（AS AVAILABLE）状态提供，不附带任何明示或默示担保，包括但不限于适销性、特定用途适用性、不侵权、准确性、无错误、不中断或适合特定 DSH 版本的担保。完整担保与责任条款以 [MIT 许可证](./LICENSE) 为准。
2. **责任限制**：在适用法律允许的最大范围内，作者不对使用或无法使用本软件造成的任何直接、间接、附带、特殊、惩罚性或后果性损失承担责任，包括但不限于数据丢失、工作中断、设备或健康损害、账号受限、第三方费用及利润损失。本条不排除或限制依法不得排除或限制的责任。
3. **不是医疗或安全设备**：这是一款个人计时与提醒工具，不是医疗器械、健康监测设备，也不提供医疗、健康、法律或安全建议。计时、休息提醒、token 提醒可能因 DSH 更新、浏览器节流、系统休眠、时钟调整或缺陷而延迟、误报或失效；请勿把本插件作为健康管理、工作安全或关键任务的唯一依靠。
4. **自动停止的任务风险**：自动停止默认关闭。开启后，Host 仅按配置尝试停止已超时的当前单轮任务，可能中断正在生成的内容或工具调用，也可能因宿主变更、事件丢失或计时偏差而提前、延迟或未能停止。重要任务请自行手动停止并保存进度，作者不承担因提醒或停止造成的任何损失。
5. **合规责任**：使用者应自行确保安装、使用和分发行为符合适用法律、DSH 平台规则、你的组织政策及所在地区要求。本插件只读写你的本地 DSH profile 数据，不提供合规认证；你需自行评估是否适合你的场景。
6. **不额外限制许可证权利**：本节不限制、也不改变 [MIT 许可证](./LICENSE) 赋予你的权利；如本免责声明与许可证条款冲突，以许可证条款为准。
7. **权利通知**：如你善意认为本项目包含侵犯你合法权利的内容，可通过 GitHub 平台提供的正式渠道联系版权人；本声明不承诺特定的删除、署名、回复或处理时限，法律强制规定的除外。

## 商标与非关联声明

DeepSeek Harness、DeepSeek、Google、Material Design、Material 3、Node.js、GitHub、Microsoft 等及其他名称、标识为其各自权利人的商标、注册商标、服务标识或商号。本项目为作者个人的独立第三方项目，与上述权利人无隶属、合作、赞助或背书关系，也未声称获得其审核、认证或许可；文中提及仅用于客观说明兼容性或使用场景，不构成对其商标权的使用许可。本项目不授予任何第三方商标、品牌或标识的使用许可。

## 相关项目

作者另有一个独立的 `@yuyukawa1/dsh-peak-scheduler` 峰谷提示插件，不在本仓库范围内；其可用性、公开状态和维护政策以该仓库为准，作者同样不承诺维护。健康计时本身不依赖任何网络。

## 目录结构

```text
package.json        插件清单（bundle patch + Client 入口）
cordis.patch.yml    安装时插入的 Host 行
index.js            Host 端：持久化当日计时与设置、跟踪单轮任务超时（/dsh-health-usage/state）
client.js           Client 端：计时、存储（Host + localStorage 缓存）、文案、胶囊、休息卡片、会话 token 横幅与单轮任务横幅
locale/en.json      插件页显示名（英文）
locale/zh.json      插件页显示名（中文）
icon.svg            36×36 图标
README.md           项目说明
CHANGELOG.md        版本变更记录
LICENSE             许可证文本（MIT）
NOTICE              版权与第三方代码说明
SECURITY.md         安全与支持说明（不提供响应或修复）
CONTRIBUTING.md     贡献与反馈政策（不接收 issue、PR 或建议）
.github/            CI 工作流（仅在作者 push 或手动触发时运行自检）
test/               开发期冒烟测试（含单轮任务看门狗测试；不随包发布）
```

## 本地检查（仅供自行审查或修改时参考）

作者自用仓库的 CI 仅在自己的 `main` 分支 push 或手动触发时运行 Host、Client 与单轮任务看门狗三组自检；这不是对贡献者的邀请，也不构成持续维护或兼容承诺。若你 fork 后自行修改，可参考以下命令在 Node.js 20+ 上自检，作者不提供运行支持：

```bash
node --check index.js
node --check client.js
node test/host-probe.test.mjs
node test/client-logic.test.mjs
node test/watchdog.test.mjs
```

若本机没有独立的 Node.js，可将 DSH 自带的 Electron 当作 Node.js 使用：

```bash
ELECTRON_RUN_AS_NODE=1 "<DSH 安装目录>/DeepSeek Harness.exe" test/watchdog.test.mjs
```

## 贡献与反馈

**不接受外部贡献或反馈。** 请勿提交 issue、bug 报告、功能建议、PR、讨论或合作邀请，也不要期待作者回复、评审、合并或转发给上游。需要改动请在遵守 [MIT 许可证](./LICENSE) 的前提下自行 fork 或另立维护版本，风险与结果自负。完整政策见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 变更记录

当前版本为 0.14.0；各版本的变更见 [CHANGELOG.md](./CHANGELOG.md)。

## 许可证

本项目以 [MIT 许可证](./LICENSE) 发布。Copyright (c) 2026 yuyukawa1。版权与第三方代码说明见 [NOTICE](./NOTICE)。

## 代码来源与素材说明

- 本仓库的 JS/MJS 源文件、内联样式、测试、locale 与 `icon.svg` 是为本项目专门编写、绘制的内容（编写与整理过程使用了 DSH 辅助），源文件带 MIT SPDX 标识，版权人为 yuyukawa1。本项目不接受外部投稿，也不包含从其他项目复制、抓取或反编译的代码。
- 运行时仅加载 Node.js 内置模块与 DSH 宿主提供的 `react`，无第三方依赖、vendored 代码、压缩或混淆脚本，也不含第三方字体、图片或图标库；前端不发第三方网络请求。
- “Material 3”仅用于描述界面风格与主题变量，不表示包含或获得 Google 的代码、字体、图标或背书；其他名称见上节商标声明。

以上为作者自查后的声明，不构成对第三方权利的保证；完整说明见 [NOTICE](./NOTICE)。

## Abstract (English)

A publicly shared, personal-use third-party DeepSeek Harness Web UI plugin that tracks foreground usage time per local day, shows a header pill, and reminds the user to take breaks at configurable daily limits. Its hover card shows "Stored on this machine only" at the top left next to a 21-day total and presents a 21-day usage history as three seven-day pages numbered from oldest (page 1) to newest (page 3, opened by default). A bottom row holds an older arrow on the left, a newer arrow on the right, and the centered text "DSH foreground activity only · Page x of 3" (no date-range caption); the pill also supports ArrowLeft/ArrowRight while focused. It also warns when a session's cumulative token usage crosses a threshold, and can remind on or automatically stop a single conversation turn that runs too long. **It is provided as-is and is not a maintained project:** the author makes no commitment to support, updates, compatibility, security response, or replies to feedback, and does not accept issues, feature suggestions, or pull requests. Others may use, modify, or fork it under the MIT License at their own risk. All data stays local: the Host persists state under the DSH profile, the browser keeps a cache in localStorage, and the plugin talks only to its own same-origin `/dsh-health-usage/state` route. No telemetry, no credentials, no dependencies. It is only a personal timer and reminder, not medical or safety equipment; do not rely on its reminders or optional auto-stop for health, safety, or critical tasks. It was developed and tested by a non-professional author with the assistance of DeepSeek Harness (DSH); it is not an official DSH/DeepSeek project and has not undergone professional audit or certification. Provided "AS IS" under the MIT License, without warranties of any kind; not affiliated with, sponsored by, or endorsed by DeepSeek or any other trademark owner.
