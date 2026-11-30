# 参与贡献

本项目由个人维护，按现状提供，欢迎 issue 与 PR。提交前请阅读以下约定。

## 提交 issue

1. 确认版本：查看 `package.json` 的 `version`，或 DSH 插件列表。
2. 先在本地重载插件并复现一次，排除环境与缓存因素。
3. 搜索已有 issue，避免重复。
4. **日志请先脱敏**：删除 API Key、会话 ID、用户名、私人路径等敏感信息。

## 提交 PR

- 目标分支：直接向默认分支提交。
- 运行时：Node.js 20+，ES Modules；优先使用标准库与 DSH 公开接口，新增依赖需在 PR 中说明理由。
- 提交信息：遵循 Conventional Commits，例如 `fix: 修正空配置时的启动异常`、`docs: 补充配置说明`。
- 面向用户的行为变更：必须同步修改 `CHANGELOG.md` 与 `package.json` 的版本号（补丁位即可）。
- 新增配置项：需同时更新 README、`locale/zh.json` 与 `locale/en.json` 的说明文案；DSH 插件不使用独立的配置 schema 文件。

## 本地检查

提交前请在本地执行与 CI 相同的检查：

```bash
node --check index.js
node --check client.js
node test/host-probe.test.mjs
node test/client-logic.test.mjs
```

若本机没有独立的 Node.js，可将 DSH 自带的 Electron 当作 Node.js 使用：

```bash
ELECTRON_RUN_AS_NODE=1 "<DSH 安装目录>/DeepSeek Harness.exe" --check index.js
```

## 不得进入仓库的内容

- `node_modules/`、构建产物、缓存；
- 数据库、日志原文；
- 真实密钥、Token、会话 ID、私聊内容；
- 开发者本机的绝对路径。
