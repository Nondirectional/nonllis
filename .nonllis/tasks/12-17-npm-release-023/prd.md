# 发布 nonllis 0.2.3 到 npm

## Goal

按用户授权，将已合入 main 的灵活提交规则发布至 npm latest。

## Requirements

- 基于 466d527 同步包和锁文件版本、README.md:7 离线示例及 codex/mcp.ts:24 服务版本。沿用最近版本节奏从 0.2.2 升到 0.2.3。
- 依照 cli/pack.mjs:10 的白名单打包，在隔离目录从 Git 暂存内容构建。保留工作区原有改动，不推送 Git，不变更全局安装。
- 发布前完成校验、预演、独立评审。只发布核验过的 tgz，完成后验证公网产物。

## Acceptance Criteria

- [ ] 类型、单元、构建、两端及安装回归通过，tgz 清单与版本准确，独立评审通过。
- [ ] npm latest 指向 0.2.3，线上包与本地 SHA-512 相同，空缓存安装后 nonllis --version 正确。
- [ ] 版本单独提交，保留原有未提交改动，记录结果并归档。
