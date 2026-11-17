# 健康使用提醒（Healthy usage breaks）

一个 DSH Web UI 插件：统计你每天真正在 DSH 里的使用时长，达到每日上限（默认 3 小时）就提醒你起身休息；同时在会话标题栏常驻显示 DeepSeek 当前的峰谷计费时段。每日上限、上限之前的提醒间隔和两个功能开关都可以在「设置 → 健康使用」里调整。

## 它做什么

- **前台计时**：只有 DSH 窗口可见、获得焦点，并且最近 30 分钟内有交互（点击、移动、滚动、键盘输入等）时才累计时长；切到别的窗口、把窗口最小化、或长时间没操作都会自动暂停。
- **每日累计**：按本机本地日期计数，每天 0 点自动归零，不会把昨天的时长带进今天。
- **顶部常驻**：在会话标题栏右侧显示「今日 2 小时 15 分钟」和环形进度；超过上限后进度环变成提醒色，并显示「该休息」。
- **API 峰谷**：同一区域还有一个彩色胶囊，高峰时显示「API 峰时 · 全价」，空闲时显示「API 空闲 · 5 折」；**悬停或聚焦**会展开一张提示卡：当前状态、距离下一次切换的实时倒计时、高峰时段、节假日说明、上次核对官网的日期；点击胶囊在浏览器里打开 DeepSeek 官方价格页。
- **休息提醒**：达到每日上限之前，每累计使用满设定的间隔（默认 45 分钟）提醒一次；达到上限（默认 3 小时）后改为每 20 分钟提醒一次。提醒卡片出现在界面顶部，可以选择：
  - 「知道了」：关掉当前这一档，到下一个提醒节点（按设定间隔 / 超限后每 20 分钟）会再次出现；
  - 「今天不再提醒」：今天剩下的时间不再弹出，明天重新开始。

## 开关与设置

设置 → **健康使用** 里有两个开关和两个时间设置，改完立即生效：

- **每日计时与休息提醒**：关掉后不再计时、不再显示标题栏胶囊、也不弹休息提醒；已经累计的今日时长保留，重新打开后继续。
- **API 峰时胶囊**：单独控制标题栏里的峰谷胶囊；关掉后健康计时和休息提醒不受影响。
- **每日上限**：30–720 分钟，默认 180 分钟（3 小时）；输入后按回车或点别处生效。
- **达到上限前的提醒间隔**：10–180 分钟，默认 45 分钟；达到上限后固定每 20 分钟提醒一次。

开关、上限和今日计时由 Host 持久化到 `<profile>/data/dsh-health-usage/state.json`，浏览器里只留一份缓存；换端口、重启、换浏览器配置都会恢复同一天的数据。

## API 峰谷提醒

DeepSeek 自 2026-08-17 起按北京时间峰谷计费：

- **高峰**：周一至周五 09:00–12:00、14:00–18:00（不含中国法定节假日），token 全价；
- **空闲**：其余所有时段，包括周末和法定节假日全天，token 按高峰价的 5 折计费；旧版 00:30–08:30 优惠已于 2025-09-06 取消。

> 这个胶囊只在 **DeepSeek API** 下出现：插件读取当前会话的模型供应商，仅当它是 `deepseek-official` 或 `deepseek-account` 时显示；切换到 OpenAI、pi-ai 等其他供应商时会自动隐藏，健康时长统计和休息提醒不受影响。

判定在前台完成，规则本身不依赖网络：

- 北京时间固定按 UTC+8 计算，不受电脑时区影响；
- 法定节假日表优先使用 Host 季度同步的结果，内置 `client.js` 的 `CN_HOLIDAYS` 作离线兜底，目前覆盖 2026–2027 年（依据国办发明电〔2025〕7号、国办发明电〔2026〕10号）；2028 年安排公布后由季度同步自动补上；
- 「调休上班的周末」按周末算空闲，与 DeepSeek 现行规则一致。

### 每季度核对一次

Host half（`index.js`）负责核对官方规则，最多每 90 天一次：

- 抓取 DeepSeek 官方价格页，用页面里「……为高峰时段」那句话解析出时段，与内置的 09:00–12:00、14:00–18:00 比对；页面对不上时标记为「可能已变」，不会悄悄改写判定；
- 抓取 `timor.tech` 的年度节假日日历（当前年和次年，只保留放假日），与内置表合并；
- 结果写入 `<profile>/data/dsh-health-usage/peak-probe.json`，页面通过同源路由 `/dsh-health-usage/peak` 读取；
- 首次启用时立即核对一次，之后每 6 小时检查是否到期；失败保留上一次结果并记录错误，悬停卡会提示「核对失败」，判定仍退回内置规则。

## 数据与隐私

使用统计和设置由 Host 存进 profile 下的 `data/dsh-health-usage/state.json`（`DSH_PROFILE_DIR` 下；浏览器 localStorage 只作缓存和离线兜底），不写任何远程服务、不上传。Host half 每季度只发起两次匿名 GET：官方价格页和 timor.tech 节假日接口；不带凭据、不带查询参数、不做任何遥测。

## 已知限制

- 只统计 **DSH Web UI 前台可见** 的时间：窗口切走或最小化后不计时，所以实际「开着 DSH 的时长」可能略多于统计值。
- 达到上限后如果一直停留在 DSH 里，提醒卡片会持续显示；点「知道了」只关掉当前这一档，到下一个提醒节点（上限后每 20 分钟）会再次出现。
- 同一个浏览器里开多个 DSH 窗口/标签页时，各自计时并写同一份 Host 状态；Host 端同一天取较大值，后写入的较小值不会把累计改小，各标签页最多约 1 分钟后对齐。
- Host 状态文件按 profile 存：不同 profile 各算各的。
- 季度核对需要能访问 `api-docs.deepseek.com` 与 `timor.tech`；离线或官网改版时，悬停卡会显示核对失败，峰谷判定继续使用内置规则和内置 2026–2027 节假日表。

## 调整阈值

每日上限、提醒间隔、两个开关都在 **设置 → 健康使用** 里调整，无需改代码。其余计时参数在 `client.js` 顶部：

```js
const POST_REMINDER_MINUTES = 20;  // 超过上限后每隔多少分钟提醒一次
const PRE_INTERVAL_MIN_MINUTES = 10;  // 上限前提醒间隔可设的最小值（分钟）
const PRE_INTERVAL_MAX_MINUTES = 180; // 上限前提醒间隔可设的最大值（分钟）
const TICK_MS = 5000;              // 计时采样间隔
const IDLE_MS = 30 * 60 * 1000;    // 多久没有交互视为离开
const LIMIT_MIN_MINUTES = 30;      // 每日上限可设的最小值（分钟）
const LIMIT_MAX_MINUTES = 720;     // 每日上限可设的最大值（分钟）
```

修改后刷新一次 DSH 页面即可生效（本插件以 link 方式安装，无需重新安装）。

## 安装与卸载

- 安装：`plugin_manager` → `install_bundle`，目标填本目录。
- 生效：安装后刷新一次 DSH 页面（Client 模块在页面加载时注册）。
- 卸载：`plugin_manager` → 禁用或移除 `@yuyukawa1/dsh-health-usage`。

## 结构

```text
package.json        插件清单（bundle patch + Client 入口）
cordis.patch.yml    安装时插入的 Host 行
index.js            Host half：每季度核对峰谷规则与法定节假日，持久化当日计时/设置（`/dsh-health-usage/state`）
client.js           计时、存储（Host + localStorage 缓存）、文案、峰谷判定、悬停卡、胶囊与提醒卡片
locale/en.json      插件页显示名（英文）
locale/zh.json      插件页显示名（中文）
icon.svg            36×36 图标
test/               开发期冒烟测试（不随包发布）
```

## 本地门禁

CI 在 push 时会跑这些检查，等红叉出现已经晚了。推送前先在本机跑同一套：

```bash
node test/host-probe.test.mjs
node test/client-logic.test.mjs
```

维护者本机没有独立 node，跑法是把 DSH 自带的 Electron 当 node 用：

```bash
ELECTRON_RUN_AS_NODE=1 "<DSH_ROOT>/DeepSeek Harness.exe" <脚本>
```

本机已配置全局 pre-push 钩子（`~/.dsh/hooks/pre-push`，由 `git config --global core.hooksPath` 指向），推送时会自动跑本仓库能识别的检查（ruff / metadata / 编译 / pytest），失败即阻止推送；Node 侧脚本目前仍需手动跑。

## 关于本项目

- 个人自用工具的公开副本，按「够用、可读、可回滚」的原则维护；不承诺固定响应时间，也不保证兼容所有 DSH 版本。
- 变更记录见 [CHANGELOG.md](./CHANGELOG.md)（若有）；版本号遵循语义化版本。
- 本项目不是 DeepSeek Harness 官方项目，也未获得 DeepSeek 或腾讯的任何背书。

## 出处与原创性

- 本项目代码为独立实现，不是任何既有插件的分支或拷贝；仅在行为上参考 DeepSeek Harness 官方文档与官方插件公开的扩展接口（`ctx` 服务、slot、`session/event` 事件、qqbot 传输层）。
- 第三方依赖以 npm 包形式引用，不内嵌其源码；`node_modules` 不随仓库分发。
- 若你认为本项目与某项目高度相似，请通过 Issue 指出，核实后会补充署名或移除相关代码。

## 免责声明

1. **非官方**：本项目为个人开发，与 DeepSeek、腾讯 QQ 及其关联公司无隶属或合作关系，未获其授权或背书。
2. **无担保**：软件按「现状」（AS IS）提供，不附带任何明示或默示担保，包括但不限于适销性、特定用途适用性、不侵权及无错误运行。
3. **自担风险**：使用或无法使用本软件所造成的任何直接、间接、附带、特殊或后果性损失（包括数据丢失、服务中断、账号受限、第三方费用等），作者不承担责任。请先在测试环境验证，涉及数据目录时先做备份。
4. **会改动运行环境**：本插件在 DSH 进程内注册服务、工具与界面，可能读取/写入配置文件与数据目录；请自行评估对现有环境的影响。
5. **合规责任在使用者**：使用者应自行遵守所在地区法律、平台服务条款（包括 QQ 开放平台条款）、隐私与数据保护要求；不得将本软件用于骚扰、群发、绕过风控、批量注册或其他违规用途。
6. **第三方服务**：涉及第三方 API（如 QQ 开放平台、DeepSeek API）时，其费用、配额与条款由使用者自行承担与遵守。
7. **权利主张**：若你认为本项目包含你享有权利的代码或内容，请通过 GitHub Issues 联系；核实后将移除、改写或补充署名。
8. **商标**：本项目不授予任何商标、品牌或标识的使用许可。

### Disclaimer (English)

This is an unofficial, personal project. It is provided "AS IS", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement. In no event shall the authors be liable for any claim, damages or other liability, whether in an action of contract, tort or otherwise, arising from, out of or in connection with the software or the use or other dealings in the software. The plugin runs inside the DSH process and may read or write configuration and data files; evaluate it in a test environment first and keep backups. You are responsible for complying with applicable laws, platform terms of service and third-party API terms. Third-party services are billed and governed by their own providers. No trademark rights are granted. If you believe your code or rights are infringed, please open an issue and it will be reviewed.

## 贡献与安全

- 提交 PR 前请先跑本地门禁（见上文），说明动机与影响面；不要提交密钥、个人数据或机器路径。
- 安全问题请通过 GitHub Security Advisory 私下报告，不要直接开公开 issue。
- 本项目以个人维护为主，合并节奏取决于可用时间。

