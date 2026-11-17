## 这个 PR 改了什么

<!-- 一两句话，说清动机；关联 issue 请写 "Closes #123" -->

## 检查清单

- [ ] 本机门禁通过：`node --check`（无独立 node 时用 `ELECTRON_RUN_AS_NODE=1 "<DSH_ROOT>/DeepSeek Harness.exe"`）、该仓库 `scripts/` 下的测试脚本
- [ ] 没有 require 任何 `@deepseek-ai/dsh-client-*` 包（客户端 UI 只依赖公开 slot API 与 `--dsw-alias-*` 变量）
- [ ] 配置项改动同步写进 `cordis.patch.yml` 与 README 配置表
- [ ] 行为变更已写进 `CHANGELOG.md`，并升了 `package.json` 的 `version`
- [ ] 没有提交 `node_modules`、日志、密钥或含隐私的数据
- [ ] 如果改了官方插件的补丁逻辑，已跑 `scripts/check-patch.mjs` 并确认「五处齐全」
