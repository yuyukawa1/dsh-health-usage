## 这个 PR 改了什么

<!-- 一两句话，说清动机；关联 issue 请写 "Closes #123" -->

## 检查清单

- [ ] 本机门禁通过：`node --check index.js`、`node --check client.js`、`node test/host-probe.test.mjs`、`node test/client-logic.test.mjs`（没有独立 node 时用 `ELECTRON_RUN_AS_NODE=1 "<DSH 可执行文件>"` 代替 `node`）
- [ ] 没有 require 任何 `@deepseek-ai/dsh-client-*` 包（客户端 UI 只依赖公开 slot API 与 `--dsw-alias-*` 变量）
- [ ] 今日计时与设置只通过 Host 的 `/dsh-health-usage/state` 读写，没有新增任何联网请求
- [ ] 设置项与 README、中英文 `locale` 同步更新
- [ ] 行为变更已写进 `CHANGELOG.md`，并按语义化版本升了 `package.json` 的 `version`
- [ ] 没有提交 `node_modules`、日志、密钥或含隐私的数据
