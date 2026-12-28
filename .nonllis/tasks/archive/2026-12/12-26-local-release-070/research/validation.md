# nonllis 0.7.0 本地验收

从 P4.2 收尾 cc1aa77 的干净克隆构建，先按旧版验证，再用新版本断言检查能否检出过期清单。只更新清单、锁文件的版本行和 README。Codex 构建器从根清单生成插件版本、缓存位置和 MCP 版本，omp 和 CLI 沿用同一来源。隔离用户目录核对两次构建、归档内容和升级，保留 0.6.0 会话及已有项目覆盖。只做本机验证，不修改用户安装，不发布或推送。

## 构建与兼容

- 基点用 0.6.0 断言和离线安装验证通过。强制用 0.7.0 断言时按预期在根版本拒绝。
- 两份独立克隆使用缓存离线安装依赖，生成的 npm 包逐字一致。tar 压缩文件的时间戳不同，解包后与同一发行目录比对通过。两种包各 128 个文件。CLI、MCP initialize、Codex 插件、omp 和锁定版本一致。逐文件比较暂存的两份清单和 README 与受测克隆，未包含用户的格式及 peer 改动。
- 分别从原始提交重建的 0.4.0、留档 0.5.0 与 0.6.0 升级，三个宿主的非默认派发模式、原项目和自定义规范保留。另由 0.6.0 初始化项目，构造旧会话指针，核对升级前后的三端 turn、compact 与新窗口预览。升级后再验 spec draft 和按旧会话运行的 spec doctor，文件内容及修改时间不变。
- 留档在 dist/releases/0.7.0/。以下摘要对应第一份独立构建，在留档目录运行 `sha256sum -c SHA256SUMS` 验证。

```text
5f28e09f10a5ad1c9ea65aa6a3519c0103ddada2c310c171c40978e18efc7999  nonllis-0.7.0.tgz
735c1725f5e50aaad71b142f38db95e32d32e733e12e37bd6d2f619137a5e2d2  nonllis.tar.gz
```

## 复验

从干净的工作提交或收尾提交检出执行，三宿主已安装且 npm 缓存有依赖。RELEASES 指向原工作区 dist/releases 绝对路径，NODE22_BIN 为 Node 22 的 bin 目录。第二次在另一干净克隆重复依赖安装与构建，使用 cmp 比较 npm 包，再次运行 verify.py 核对压缩包内容。

```sh
(
  set -e
  cache=$(npm config get cache)
  temp=$(mktemp -d)
  export HOME="$temp/home" CODEX_HOME="$temp/home/.codex"
  export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" XDG_CACHE_HOME="$HOME/.cache"
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  unset PI_CODING_AGENT_DIR OMP_PROFILE PI_PROFILE PI_CONFIG_DIR NONLLIS_LINE CODEX_THREAD_ID
  mkdir -p "$CODEX_HOME" "$temp/old"
  archive=.nonllis/tasks/archive/2026-12
  task=.nonllis/tasks/12-26-local-release-070
  if [ ! -d "$task" ]; then task="$archive/12-26-local-release-070"; fi
  verify="$archive/12-26-local-release-050/research/verify.py"
  git archive 9dd87b17f9020034a653b406d6fe3b937434093c | tar xf - -C "$temp/old"
  for dir in "$temp/old" .; do
    (cd "$dir" && npm ci --cache "$cache" --ignore-scripts --offline --no-audit --no-fund && npm run build)
  done
  old="$temp/old/dist/nonllis-0.4.0.tgz"
  echo "48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6  $old" | sha256sum -c -
  python3 "$verify" 0.7.0 "$old"
  for version in 0.5.0 0.6.0; do
    (cd "$RELEASES/$version" && sha256sum -c SHA256SUMS)
    python3 "$verify" 0.7.0 "$RELEASES/$version/nonllis-$version.tgz"
  done
  python3 "$task/research/session-upgrade.py" "$RELEASES/0.6.0/nonllis-0.6.0.tgz" dist/nonllis-0.7.0.tgz
  npm run typecheck
  npm test
  node --test bench/test/*.test.mjs
  PATH="$NODE22_BIN:$PATH" node node_modules/vitest/vitest.mjs run cli-args cli-context cli-draft cli-package codex-mcp
  npm run test:install
  npm run test:pi
  npm run test:codex -- install
  npm run test:codex
  npm run test:delegate
  npm run test:omp
  git diff --check
)
```

## 范围和结果

Linux x64、Node 24.24.0、npm 11.21.3。类型检查、73 个文件共 7217 项测试、评测器 299 项、Node 22.23.2 子集 276 项、差异检查通过。离线安装、Pi（含 359 项自检）、Codex CLI 0.180.0、派发与 omp 19.8.15 含真实跨宿主接续均通过。宿主采用隔离用户目录和回环响应，旧会话升级样例使用模拟指针。没有新增真实模型调用或评测调用费，未验证 Node 20 或非 Linux 平台。
