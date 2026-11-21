# dsh-health-usage · 健康使用提醒

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-bundle-blue.svg)](https://github.com/deepseek-ai/dsh)
![Node](https://img.shields.io/badge/node-%E2%89%A520-339933.svg)

一个 DSH Web UI 插件：统计你每天真正在 DSH 里的使用时长，达到每日上限（默认 3 小时）就提醒你起身休息；当某个会话累计的 token 用量又增加一个档位（默认每 100M tokens）时，也会在输入框上方提醒你及时新开会话；某一次任务（一轮对话）跑得太久时，先提醒、再按设定时间自动停止这一轮。每日上限、上限之前的提醒间隔、会话 token 提醒、单轮任务超时保护与计时开关都可以在「设置 → 健康使用」里调整。API 峰谷胶囊已经拆到独立插件 [`@yuyukawa1/dsh-peak-scheduler`](https://github.com/yuyukawa1/dsh-peak-scheduler)。

## 功能概述

- **前台计时**：只有 DSH 窗口可见、获得焦点，并且最近 30 分钟内有交互（点击、移动、滚动、键盘输入等）时才累计时长；切到别的窗口、把窗口最小化、或长时间没操作都会自动暂停。
- **每日累计**：按本机本地日期计数，每天 0 点自动归零，不会把昨天的时长带进今天。
- **顶部常驻**：在会话标题栏右侧显示「今日 2 小时 15 分钟」和环形进度；超过上限后进度环变成提醒色，并显示「该休息」。
- **休息提醒**：达到每日上限之前，每累计使用满设定的间隔（默认 60 分钟）提醒一次；达到上限（默认 3 小时）后改为每 20 分钟提醒一次。提醒卡片出现在界面顶部，可以选择：
  - 「知道了」：关掉当前这一档，到下一个提醒节点（按设定间隔 / 超限后每 20 分钟）会再次出现；
  - 「今天不再提醒」：今天剩下的时间不再弹出，明天重新开始。
- **会话 token 提醒**：单个会话的累计 token 用量（与输入框旁的用量胶囊同口径：未命中缓存的输入 + 缓存读 + 缓存写 + 输出）每再增加一个阈值（默认 200M tokens），就在输入框上方显示一条提示，建议新开会话或先精简上下文。可以选择：
  - 「知道了」：记住当前已确认的总量，等再增加一个阈值后才会再次出现；
  - 「本会话不再提醒」：这个会话之后不再提示，其他会话不受影响。
- **单轮任务超时保护**：一次任务（一轮对话）运行超过提醒时间（默认 30 分钟）时，在输入框上方显示还剩多久会自动停止；超过自动停止时间（默认 45 分钟）后，由 Host 按正常「停止」的语义结束这一轮（排队中的消息保留）。可以先点「知道了」静音这一轮；本轮结束、下一轮开始时重新计时。停止只看这一轮本身的运行时长，与前台计时、token 用量互不影响。

## 配置说明

设置 → **健康使用** 里有三个开关和五个数值设置，改完立即生效：

- **每日计时与休息提醒**：关掉后不再计时、不再显示标题栏胶囊、也不弹休息提醒；已经累计的今日时长保留，重新打开后继续。
- **每日上限**：30–720 分钟，默认 180 分钟（3 小时）；输入后按回车或点别处生效。
- **达到上限前的提醒间隔**：10–180 分钟，默认 60 分钟；达到上限后固定每 20 分钟提醒一次。
- **会话 Token 用量提醒**：关掉后不再显示会话 token 提示；默认开启。
- **提醒阈值**：1–10000（百万 tokens，按 10 取整），默认 200，即 200M tokens；改阈值后按新的步长重新判断。
- **单轮任务超时保护**：关掉后不再提醒、也不会自动停止；默认开启。
- **提醒时间**：5–180 分钟，默认 30；单轮运行超过该时长就在输入框上方提醒。
- **自动停止时间**：10–240 分钟，默认 45；单轮运行超过该时长会自动停止这一轮，并且至少比提醒时间晚 5 分钟。

开关、数值和今日计时由 Host 持久化到 `<profile>/data/dsh-health-usage/state.json`，浏览器里只留一份缓存；换端口、重启、换浏览器配置都会恢复同一天的数据。会话 token 的「已确认/已静音」记录只存在当前浏览器的 localStorage 里；正在运行的任务列表只活在 Host 内存与页面缓存里，不写盘，重启后从当前状态重新计时。

## API 峰谷

峰谷胶囊、悬停提示卡、每季度核对官网规则与法定节假日同步，已经全部搬到独立插件
**[`@yuyukawa1/dsh-peak-scheduler`](https://github.com/yuyukawa1/dsh-peak-scheduler)**。
两个功能分开关：不装 / 不启用新插件时，这里只保留计时与休息提醒；健康计时本身不依赖任何网络。

## 数据与隐私

使用统计和设置由 Host 存进 profile 下的 `data/dsh-health-usage/state.json`（`DSH_PROFILE_DIR` 下；浏览器 localStorage 只作缓存和离线兜底），不写任何远程服务、不上传、不联网。

## 已知限制

- 只统计 **DSH Web UI 前台可见** 的时间：窗口切走或最小化后不计时，所以实际「开着 DSH 的时长」可能略多于统计值。
- 达到上限后如果一直停留在 DSH 里，提醒卡片会持续显示；点「知道了」只关掉当前这一档，到下一个提醒节点（上限后每 20 分钟）会再次出现。
- 同一个浏览器里开多个 DSH 窗口/标签页时，各自计时并写同一份 Host 状态；Host 端同一天取较大值，后写入的较小值不会把累计改小，各标签页最多约 1 分钟后对齐。设置以最后一次手动修改为准：其他标签页的周期性状态同步不会把设置改回去。
- Host 状态文件按 profile 存：不同 profile 各算各的。
- 会话 token 的「知道了」和「本会话不再提醒」只记在浏览器 localStorage（`@local/dsh-health-usage/token-alerts/v1`），清空浏览器数据或换一个 origin 后会重新提醒；Host 端只同步设置。
- token 用量读的是官方 `tokenUsage` 投影，统计从会话开始累计的消耗；如果宿主版本不提供该投影，提醒只是不出现，不影响计时与休息提醒。
- 单轮任务超时保护依赖 `session/event` 的 `turn/start` / `turn/end` 事件：提醒与停止以 Host 记录的开始时间为准，页面通过 `/dsh-health-usage/state` 的 `activeTasks` 字段取数（只活在 Host 内存，DSH 重启即丢），因此打开页面或切回页面后最多约 60 秒才能对齐；「知道了」只静音当前这一轮，刷新页面会恢复提示。
- 任务横幅只在当前会话的输入框上方显示；自动停止只作用于这一轮本身，不删除会话、不改动排队的消息。

## 阈值调整

每日上限、提醒间隔和计时开关都在 **设置 → 健康使用** 里调整，无需改代码。其余计时参数在 `client.js` 顶部：

```js
const POST_REMINDER_MINUTES = 20;  // 超过上限后每隔多少分钟提醒一次
const PRE_INTERVAL_MIN_MINUTES = 10;  // 上限前提醒间隔可设的最小值（分钟）
const PRE_INTERVAL_MAX_MINUTES = 180; // 上限前提醒间隔可设的最大值（分钟）
const TICK_MS = 5000;              // 计时采样间隔
const IDLE_MS = 30 * 60 * 1000;    // 多久没有交互视为离开
const LIMIT_MIN_MINUTES = 30;      // 每日上限可设的最小值（分钟）
const LIMIT_MAX_MINUTES = 720;     // 每日上限可设的最大值（分钟）
const TOKEN_ALERT_MIN_MILLION = 1;    // 会话 token 提醒阈值可设的最小值（百万）
const TOKEN_ALERT_MAX_MILLION = 10000; // 会话 token 提醒阈值可设的最大值（百万）
const TASK_WATCH_WARN_MIN_MINUTES = 5;   // 单轮任务提醒时间可设的最小值（分钟）
const TASK_WATCH_WARN_MAX_MINUTES = 180; // 单轮任务提醒时间可设的最大值（分钟）
const TASK_WATCH_STOP_MIN_MINUTES = 10;  // 单轮任务自动停止时间可设的最小值（分钟）
const TASK_WATCH_STOP_MAX_MINUTES = 240; // 单轮任务自动停止时间可设的最大值（分钟）
const TASK_WATCH_TICK_MS = 15 * 1000;    // Host 检查超时任务的间隔
```

修改后刷新一次 DSH 页面即可生效（本插件以 link 方式安装，无需重新安装）。

## 安装与卸载

- 安装：`plugin_manager` → `install_bundle`，目标填本目录。
- 生效：安装后刷新一次 DSH 页面（Client 模块在页面加载时注册）。
- 卸载：`plugin_manager` → 禁用或移除 `@yuyukawa1/dsh-health-usage`。

## 目录结构

```text
package.json        插件清单（bundle patch + Client 入口）
cordis.patch.yml    安装时插入的 Host 行
index.js            Host half：持久化当日计时与设置、跟踪单轮任务超时（`/dsh-health-usage/state`）
client.js           计时、存储（Host + localStorage 缓存）、文案、胶囊、休息卡片、会话 token 横幅与单轮任务横幅
locale/en.json      插件页显示名（英文）
locale/zh.json      插件页显示名（中文）
icon.svg            36×36 图标
CHANGELOG.md        版本变更记录
.github/            CI（跑两套测试）与 issue / PR 模板
test/               开发期冒烟测试（不随包发布）
```

## 本地检查

CI 会在 push 时执行下列检查。为避免推送后才发现失败，建议在提交前于本地执行同一套检查：

```bash
node test/host-probe.test.mjs
node test/client-logic.test.mjs
```

若本机没有独立的 Node.js，可将 DSH 自带的 Electron 当作 Node.js 使用：

```bash
ELECTRON_RUN_AS_NODE=1 "<DSH 安装目录>/DeepSeek Harness.exe" <脚本>
```

如已配置全局 pre-push 钩子（`~/.dsh/hooks/pre-push`，由 `git config --global core.hooksPath` 指向），推送时会自动跑它认识的检查，失败即阻止推送；Node 侧的 `node --check` 与两套测试仍需手动跑。

## 兼容性

- 面向 DSH Desktop / Web；依赖 DSH 内置的 `webServer`、`client` 注入与设置页接口，随 DSH 版本升级可能变化。
- 只在当前维护者使用的 DSH 版本上验证过，不承诺兼容所有版本。

## 项目说明

- 个人自用工具的公开副本，按「够用、可读、可回滚」的原则维护；不承诺固定响应时间，也不保证兼容所有 DSH 版本。
- 变更记录见 [CHANGELOG.md](./CHANGELOG.md)；版本号遵循语义化版本。
- 本项目不是 DeepSeek Harness 官方项目，也未获得 DeepSeek 的任何背书。

## 出处与原创性

- 本项目代码为独立实现，不是任何既有插件的分支或拷贝；仅在行为上参考 DeepSeek Harness 官方文档与官方插件公开的扩展接口（`ctx` 服务、slot、`session/event` 事件）。
- 第三方依赖以 npm 包形式引用，不内嵌其源码；`node_modules` 不随仓库分发。
- 若你认为本项目与某项目高度相似，请通过 Issue 指出，核实后会补充署名或移除相关代码。

## 免责声明

1. **非官方**：本项目为个人开发，与 DeepSeek 及其关联公司无隶属或合作关系，未获其授权或背书。
2. **无担保**：软件按「现状」（AS IS）提供，不附带任何明示或默示担保，包括但不限于适销性、特定用途适用性、不侵权及无错误运行。
3. **自担风险**：使用或无法使用本软件所造成的任何直接、间接、附带、特殊或后果性损失（包括数据丢失、服务中断、账号受限、第三方费用等），作者不承担责任。请先在测试环境验证，涉及数据目录时先做备份。
4. **会改动运行环境**：本插件在 DSH 进程内注册服务、界面与本地计时数据，可能读写配置与数据目录；请自行评估对现有环境的影响。
5. **合规责任在使用者**：使用者应自行遵守所在地区法律、平台服务条款、隐私与数据保护要求；不得将本软件用于骚扰、群发、绕过风控、批量注册或其他违规用途。
6. **第三方服务**：涉及第三方 API（如 DeepSeek API）时，其费用、配额与条款由使用者自行承担与遵守。
7. **权利主张**：若你认为本项目包含你享有权利的代码或内容，请通过 GitHub Issues 联系；核实后将移除、改写或补充署名。
8. **商标**：本项目不授予任何商标、品牌或标识的使用许可。

### Disclaimer (English)

This is an unofficial, personal project. It is provided "AS IS", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement. In no event shall the authors be liable for any claim, damages or other liability, whether in an action of contract, tort or otherwise, arising from, out of or in connection with the software or the use or other dealings in the software. The plugin runs inside the DSH process and may read or write configuration and data files; evaluate it in a test environment first and keep backups. You are responsible for complying with applicable laws, platform terms of service and third-party API terms. Third-party services are billed and governed by their own providers. No trademark rights are granted. If you believe your code or rights are infringed, please open an issue and it will be reviewed.

## 贡献与安全

- 提交 PR 前请先跑本地检查（见上文），说明动机与影响面；不要提交密钥、个人数据或机器路径。
- 安全问题请通过 GitHub Security Advisory 私下报告，不要直接开公开 issue。
- 本项目以个人维护为主，合并节奏取决于可用时间。

## 许可

[MIT](LICENSE)。Copyright (c) 2026 yuyukawa1。
