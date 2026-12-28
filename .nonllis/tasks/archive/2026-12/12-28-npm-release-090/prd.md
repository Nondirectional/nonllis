# 发布 nonllis 0.9.0 到公共 npm 并同步 GitHub main

Tier: normal

## Goal

以已推送的 b59223a 为基线，将支持按任务选择子代理模型与思考强度的 nonllis 0.9.0 发布为 npm latest，并同步远端 main。

## Requirements

- npm 当前 latest 为 0.8.0，维护账号 nondirectional。按新增功能升级次版本。只更新 package.json:3、package-lock.json:3,9 和 README.md:5–11 的版本说明与安装示例。保留 cli/args.ts、包文件已有改动及 .openidea/，不升级依赖、不改用户集成。
- 按 cli/pack.mjs:13–14、delegate/release.mjs、codex/build.mjs:10–42 和 omp/build.mjs:26–27 在隔离目录从拟提交内容构建并核对包清单、版本、摘要与入口。使用 npm publish --dry-run 预演，独立评审通过后提交。
- 复核版本未占用、发布身份、latest 和包摘要，使用同一 tgz 发布到 https://registry.npmjs.org/，显式指定 --access public --tag latest。遇到注册表状态变化或结果不明时先核实完整性，禁止盲重试、撤包和强改标签。
- 验证线上包，按项目流程归档并常规推送 main。沿用 npm 分发，不另建 GitHub Release、Git 标签或强制推送。

## Acceptance Criteria

- [ ] npm ci、npm run build、npm run typecheck、npm test 和 test:install、test:pi、test:codex、test:delegate、test:omp 回归通过。CLI、MCP、Codex 与 omp 包版本一致，白名单和预演核对通过。
- [ ] 独立只读评审通过。提交只含发行相关字段、文档及任务材料，未提交改动保留。
- [ ] npm latest 为 0.9.0，远端 dist.integrity 与本地 SHA-512 一致，下载文件逐字节一致，临时前缀全新安装与从 0.8.0 升级均输出 0.9.0。
- [ ] 发布和归档记录可追溯，GitHub main 与本地最终提交一致。
