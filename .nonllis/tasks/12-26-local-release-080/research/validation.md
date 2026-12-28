# nonllis 0.8.0 本地评估包

基点 f0f0f28。版本修改前，P5.2 隔离候选通过构建、离线安装和 0.7.0 清单验证。以 0.8.0 校验同一候选时，在根版本断言按预期被拒。两份干净克隆仅改 README、根清单版本和锁文件两处版本。暂存的三份文件与受测版本逐字一致。保留工作区原有格式、依赖顺序及 peer 改动，未纳入发行包。

## 验收结论

- 两次独立构建的 npm 包逐字一致。两份 tar.gz 压缩字节不同，按路径和内容验证后均与发行目录一致。每种包都含白名单内 128 个文件。核实根清单、锁文件、CLI、Codex 插件、MCP initialize 与 omp 包均为 0.8.0。
- 从 0.4.0、0.5.0、0.6.0 和 0.7.0 分别离线升级。Pi、Codex 和 omp 保留非默认派发偏好、既有项目和自定义规范。另用留档 0.7.0 初始化 Git 项目并模拟旧指针，验证三个宿主的 turn、compact、绑定和新窗口。升级后核对 spec draft、spec doctor、stats、explain、check。旧会话识别正确，新窗口 check 返回 2，项目快照含文件内容和修改时间保持不变。
- 产物留在 `dist/releases/0.8.0/`，下表为第一份构建。进入该目录执行 `sha256sum -c SHA256SUMS`。没有安装到用户环境、发布或推送。

```text
2a59f474ac09f13e18ea5ea71588e772789a614873ccd05e7d3e08a10691f4de  nonllis-0.8.0.tgz
78589da0908aa13cb196a2ff6465e21b5a011c4953057f29e1951268e9542505  nonllis.tar.gz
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
  task=.nonllis/tasks/12-26-local-release-080
  if [ ! -d "$task" ]; then task="$archive/12-26-local-release-080"; fi
  verify="$archive/12-26-local-release-050/research/verify.py"
  git archive 9dd87b17f9020034a653b406d6fe3b937434093c | tar xf - -C "$temp/old"
  for dir in "$temp/old" .; do
    (cd "$dir" && npm ci --cache "$cache" --ignore-scripts --offline --no-audit --no-fund && npm run build)
  done
  old="$temp/old/dist/nonllis-0.4.0.tgz"
  echo "48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6  $old" | sha256sum -c -
  python3 "$verify" 0.8.0 "$old"
  for version in 0.5.0 0.6.0 0.7.0; do
    (cd "$RELEASES/$version" && sha256sum -c SHA256SUMS)
    python3 "$verify" 0.8.0 "$RELEASES/$version/nonllis-$version.tgz"
  done
  python3 "$task/research/session-upgrade.py" "$RELEASES/0.7.0/nonllis-0.7.0.tgz" dist/nonllis-0.8.0.tgz
  npm run typecheck
  npm test
  node --test bench/test/*.test.mjs
  PATH="$NODE22_BIN:$PATH" node node_modules/vitest/vitest.mjs run cli-args cli-context cli-draft cli-stats cli-package codex-mcp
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

Linux x64、Node 24.24.0、npm 11.21.3。类型检查、74 个文件共 7,241 项测试、评测器 299 项、Node 22.23.2 子集 300 项通过。离线安装、Pi 1.9.0（含 359 项自检）、Codex CLI 0.180.0 安装与完整测试、派发、omp 19.8.15 及三端实际接续全部通过。宿主以临时用户目录和回环响应运行。Codex 提示临时目录下无法创建 PATH 别名，未影响命令执行。未验证 Node 20 和非 Linux 平台。

产品候选的[同路由对照及反例](../../12-26-stats-final-comparison/research/comparison.md)单独归档。该评测在改版本号前进行，0.8.0 CLI 对留存的 1,165 对全量和 18 对专项数据离线复算通过。没有重新调用真实模型。业务交付减少、误报上升，仍有评审证据不足、额外派发和收尾一致性风险。安装验收不能证明整体交付改善，仅供本地评估。
