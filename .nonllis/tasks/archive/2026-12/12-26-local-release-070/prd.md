# V0.7 构建和验收 nonllis 0.7.0 本地发行包

Tier: normal

## Goal

在干净的隔离构建中验证 0.7.0 的版本号、白名单、分发内容和旧项目兼容。

## Requirements

- 接续 P4.2。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 package.json:3、package-lock.json:3、codex/mcp.ts:25、README.md:7、cli/pack.mjs:1 为定位起点。范围限本项发行文件、版本说明和必要的打包回归。
- 同步 package、锁文件、MCP 和安装手册的版本。仅纳入本版本应改动的行。
- 临时用户目录执行全量安装回归，核对产物归档与内容清单。保留非本任务未提交改动。
- 保留用户改动和既有项目门槛。按 2026-12-27 用户更新，后续真实评测（含子角色）只用本地 Magpie 的 `immvira-ai/qwen4-35b-a3b`，不回退或混接旧路由，不改全局设置，不发布或推送。

## Acceptance Criteria

- [x] CLI、MCP、Codex 插件和 omp 包版本一致。离线安装与三宿主回归通过，保留本地 tgz 和摘要。
- [x] 核对 CLI、MCP、npm 包与各插件。禁止发布、推送和更新本机用户配置。
- [x] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm run build && npm run test:install` |
| 2 | 同步 package、锁文件、MCP 和安装手册的版本。仅纳入本版本应改动的行。 | `npm run build && npm run test:install` |
| 3 | 对照正反例及必要的宿主验证 | `npm run test:pi && npm run test:codex -- install && npm run test:codex && npm run test:delegate && npm run test:omp` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
