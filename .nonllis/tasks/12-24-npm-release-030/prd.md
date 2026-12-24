# 发布 nonllis 0.3.0 到 npm

Tier: normal

## Goal

以本地 main 的 05df0f6 为基线，将已验收的轻量化工作流、自动收尾、小改免任务、review 模式及独立开关发布为公共 npm 的 nonllis@0.3.0，更新 latest。

## Requirements

- 规划时公共 latest 为 0.2.4，0.3.0 尚未发布。同步 package.json:3、package-lock.json:3,9、codex/mcp.ts:25 和 README.md:7,10。保留两个包文件中原有的未提交差异与 .openidea/，不推送 Git，不升级本机插件。
- 在隔离副本从拟提交内容构建，按 cli/pack.mjs:10–17、delegate/release.mjs:16 和 codex/build.mjs:34,42 核对发布清单、CLI、Pi、Codex 插件和 MCP 版本。校验、预演、独立评审通过后提交版本，仅向 https://registry.npmjs.org/ 发布同一份核验过的 tgz。
- 规划时 npm whoami 返回 E401。发布前通过 npm 登录流程恢复身份，由用户在浏览器完成授权。复查目标版本、发布权限和 latest，若版本已占用先核验线上包，不覆盖、不擅自换号。

## Acceptance Criteria

- [ ] 类型检查、全量单测、构建、Pi、Codex、安装及派发回归、离线安装与 npm publish --dry-run 通过，独立评审通过。
- [ ] 版本提交仅含上述四个文件的版本差异及任务文件。公共 latest 为 0.3.0，下载包与本地 tgz 的 SHA-512 和文件内容一致，空缓存隔离安装 nonllis@latest 后 nonllis --version 返回 0.3.0。
- [ ] 记录发布核验结果与工作提交，单独归档和记录日志，核实原有工作区改动保留。
