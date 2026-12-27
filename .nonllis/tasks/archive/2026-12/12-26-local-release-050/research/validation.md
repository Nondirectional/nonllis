# 0.5.0 本地包验证

## 预先约定

以 `4f6df0c` 的干净检出为版本对照。P0 和 P1 已独立验证，本次仅调整版本、发行说明及防止版本漂移的打包回归。不改变业务提示、评测协议、安装范围、宿主权限或用户偏好，不新增模型推理。预期两种归档路径集合一致，内容与分发白名单逐件匹配，CLI、两处锁定版本、主清单、Codex 插件、MCP 握手和 omp 插件均为 `0.5.0`。

先复现只改清单后 MCP 仍报告旧版的情形。用临时 npm 前缀、空缓存与隔离 HOME 验证旧项目从 `9dd87b1` 的原始 0.4.0 离线包升级，项目文件无需重新初始化。保留初始开发目录内两份包清单的本地差异，发行物只使用版本行改动。

## 基点

`npm ci --ignore-scripts --offline --no-audit --no-fund`、`npm run build`、`npm run test:install`、`npm run test:delegate` 通过。构建 `b8cc17d4d9b1372d` 的两个归档各 127 个文件。预期版本为 0.4.0 时逐文件、MCP 及宿主预览通过，改用预期 0.5.0 时在根清单处失败。

## 验收结果

- 仅将两份清单升版后运行 `npm run build && npm test -- cli-package`，实际握手返回 0.4.0，与预期 0.5.0 不符。修复后构建时注入根清单版本，用离线包的真实 MCP 启动命令验证通过。直接运行未打包服务的源码测试标记为 `0.0.0-dev`。
- 隔离目标构建 `5e9c38faa1645056`，白名单 127 项，npm 包只按 `cli/pack.mjs` 裁剪根清单。CLI、Codex 插件、MCP、omp 插件和两处锁定版本均为 0.5.0。工作区及隔离检出的 tgz 逐字相同。两个包的本地留档均来自干净依赖的检出。
- 从原始 `9dd87b1` 的 `nonllis-0.4.0.tgz`（SHA-256 `48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6`）升级。三宿主安装、更新、doctor、非默认派发开关、无活动任务预览及旧项目原文保留通过。先前仅测 `on` 时，Pi、Codex 恰好与默认值相同。补测先核对各端原始状态，再在临时目录设置 Pi 和 Codex 为 `review`、omp 为 `on`，逐端核对升级前后状态。另有真实宿主接续用例。没有发布、推送或变更用户安装。
- 工作区与隔离构建的 typecheck、1,317 项单测、差异检查均通过。工作区评测器 295 项、隔离构建的 Node 22 子集 149 项和下列宿主回归均通过。验证限本机 Linux 环境，未测其他操作系统。版本同步已有 `.nonllis/spec/codex-cli.md` 插件契约和 `delegation.md` 打包约束，本次回归测试细化该约束。

## 复验

从本任务工作提交的独立检出根运行，安装阶段要求本地依赖缓存已就绪。`PREVIOUS_TGZ` 指向已核实的原始 `0.4.0` 离线包。

```sh
npm ci --ignore-scripts --offline --no-audit --no-fund
npm run build
python3 .nonllis/tasks/12-26-local-release-050/research/verify.py 0.5.0 "$PREVIOUS_TGZ"
(
  export HOME="$(mktemp -d)"
  export CODEX_HOME="$HOME/.codex"
  mkdir -p "$CODEX_HOME"
  set -e
  npm run typecheck
  npm test
  node --test bench/test/*.test.mjs
  npm run test:pi
  npm run test:codex -- install
  npm run test:codex
  npm run test:delegate
  npm run test:install
  npm run test:omp
  git diff --check
)
```

另用 Node 22.23.2 执行 `node node_modules/vitest/vitest.mjs run cli-args cli-context cli-package codex-mcp`。宿主测试在隔离 HOME 使用本地回环。发布包保留在 `dist/releases/0.5.0/`，进入该目录执行 `sha256sum --check SHA256SUMS`。旧压缩包可能因时间戳不同而具有不同摘要，重建时须按文件校验。

```text
6edb2cb059e9a019482274584b9527d3f5eac78d6902a108b3971ed9b456a28a  nonllis-0.5.0.tgz
7b758c47220f3dd91c35fac5f83ec4d522909fa1e6dfeb4fe3f744131b780676  nonllis.tar.gz
```
