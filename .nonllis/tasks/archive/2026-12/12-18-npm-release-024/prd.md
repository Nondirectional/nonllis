# 发布 nonllis 0.2.4 到 npm

## Goal

将 main 上已提交的按客户线创建任务和会话内动态切线功能发布为公共 npm 的 nonllis@0.2.4，更新 latest。

## Requirements

- 以 2db8434 为基线，包含功能提交 0f06d39。沿用上次补丁版本发布方式，同步 package.json:3、package-lock.json:3,9、README.md:7,10 和 codex/mcp.ts:24。
- 只提交本次版本差异和任务工件，保留 package.json、package-lock.json 已有改动及 .openidea/，不推送 Git，不更改本机插件安装。
- 按 cli/pack.mjs:10 和 delegate/release.mjs:18 的清单，从隔离的拟提交内容构建，核对 session-line.ts 和双端插件。校验、预演、独立评审通过后先提交版本，再向 https://registry.npmjs.org/ 发布核验过的 tgz。
- 核实 npm 身份和线上版本，身份失效时由用户完成浏览器验证。若目标版本已占用，先核验线上包，不覆盖或另发版本。

## Acceptance Criteria

- [x] 类型检查、全量单测、构建、两端真实宿主和安装回归、npm publish --dry-run 与独立评审通过。
- [x] 本地版本提交仅含预期差异。发布后公共 latest 为 0.2.4，线上包 SHA-512 与本地一致，空缓存隔离安装后 nonllis --version 为 0.2.4。
- [x] 记录发布结果和工作提交，归档任务，保留原工作区改动。
