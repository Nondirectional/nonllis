# 发布 nonllis 0.4.0 到 npm

Tier: normal

## Goal

以本地 main 的 `2ceb2b1` 为基线，将含 omp 原生插件的 `nonllis@0.4.0` 发布到公共 npm，更新 `latest`，验证用户从注册表安装即可启用 omp。

## Requirements

- 同步 `package.json:3–7` 的版本、三宿主描述及 omp 关键词、`package-lock.json:3,9` 的根版本和 `codex/mcp.ts:25` 的服务版本。仅提交这些字段及下述文档、任务工件。保留两份包文件已有的未提交差异和 `.openidea/`。不升级依赖、不改宿主行为、不推送 Git、不创建标签、不升级本机集成。
- 更新 `README.md:3–17,29,46,132–133` 的 npm 与离线安装、升级和卸载说明。明确从公共 0.3.0 升级 CLI 后首次启用需执行 `nonllis install omp`，已有本地 omp 集成用 `nonllis update omp`。保留 `all` 只含 Pi 与 Codex、omp 默认 review、显式 on 启用五角色的边界。沿用 Linux x64、omp/19.8.14 和回环模型的实测范围。
- 在隔离检出仅用拟提交内容构建。按 `cli/pack.mjs:11–17`、`delegate/release.mjs:16–42` 核对 npm 包及 omp 子清单，按 `codex/build.mjs:34,42`、`omp/build.mjs:25–27` 核对版本和入口。测试与发布预演通过后交独立只读评审，通过后本地提交，核对提交内容和候选包摘要未变。
- 2026-12-26 查公共注册表，`latest` 为 0.3.0，版本列表无 0.4.0，`npm whoami` 返回 E401。发布前经 npm 登录流程恢复身份，由用户完成必要的浏览器授权。核对账号权限、目标版本和标签，凭据不入库。仅在用户明确授权公开发布后，将已验收的同一份 tgz 发布到 `https://registry.npmjs.org/`，显式使用 `--access public --tag latest`。
- 若目标已出现、标签异常变动或上传结果不明，先查注册表并比对完整性。内容一致且标签正确可直接进入发布后核验。无法确认时停止，不盲目重试、不改版本号、不撤包或强改标签。

## Plan

1. 核对工作区、基线和 `npm view nonllis dist-tags versions --json`。隔离版本与文档改动，执行 `git diff --check`、`npm ci`、`npm run typecheck`、`npm run build`。
2. 构建后运行 `npm test` 和 `node --test bench/test/*.test.mjs`，确认 `test/unit/cli-package.test.mjs:57–74` 的空缓存离线安装实际执行。运行 `npm run test:install`、`npm run test:pi`、`npm run test:codex -- install`、`npm run test:codex`、`npm run test:delegate`、`npm run test:omp`。在临时前缀从公共 0.3.0 升级至候选包并首次安装 omp。另用 `node test/omp/release.mjs upgrade <旧包绝对路径>` 验证本地 reviewer 版迁移回退，旧包由 `43bcf10` 构建。
3. 执行 `npm publish ./dist/nonllis-0.4.0.tgz --dry-run --json --access public --tag latest --registry=https://registry.npmjs.org/`，核对文件、入口及 SHA-512。完成独立评审、本地提交和发布前检查后，按授权使用同一包和参数去掉 `--dry-run` 发布。
4. 用 `npm view`、下载比对和全新临时前缀安装核实线上结果。在主检出按工作提交归属单独收尾，记录测试、评审、发布摘要和日志。

## Acceptance Criteria

- [ ] 全量验证、三宿主回归、两条升级路径和发布预演通过。候选包文件与白名单逐项一致（当前 126 项，其中 omp 26 项），不含项目数据或本机配置。CLI、包清单、Codex 插件与 MCP 初始化、omp 插件均为 0.4.0。
- [ ] 独立评审通过，工作提交带 `Task: 12-26-npm-release-040`，原有无关差异完整保留。公开发布前确认授权、账号、版本、标签和候选包摘要。
- [ ] 公共 `latest` 指向 0.4.0，`dist.integrity` 与本地 SHA-512 一致，下载包经 `cmp` 逐字节相同。空缓存隔离安装 `nonllis@latest` 后 `nonllis --version` 输出 0.4.0，临时 profile 中 `nonllis install omp` 与 `nonllis doctor omp` 成功。
- [ ] 归档、journal 和工作区索引均已核实，收尾提交与版本提交分开。
