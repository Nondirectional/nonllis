# nonllis 0.6.0 本地验收

以 P3.2 收尾提交 `2a23944` 的隔离检出为基点。发行源改动仅含根清单、锁文件两处版本、README 和安装示例测试。构建仍由根版本生成 CLI、Codex 插件及 MCP 启动路径、服务端版本和 omp 插件。未改协议、依赖、用户安装或模型路由，未发布或推送。

## 结果

- 基点构建、安装和 128 项清单按 0.5.0 校验通过，强制要求 0.6.0 时在根清单处拒绝。仅升清单后，新增 README 测试捕获了过期的 0.5.0 文件名。更新示例后通过。
- 两个隔离检出各执行离线依赖安装和构建。npm 包逐字相同。兼容 tar 的时间戳会变，两次解包内容按清单逐件核对。每种包各 128 个文件，npm 根清单按 `cli/pack.mjs` 裁剪。真实 MCP initialize、CLI、插件和两处锁定版本均为 0.6.0。
- 从原始 0.4.0 和留档 0.5.0 分别离线升级，三宿主 update、doctor、非默认派发模式与旧项目内容保留通过。另用 0.5.0 初始化项目并构造旧任务指针，升级前后用两版 CLI 核对三端 turn、compact 的原会话与新窗口预览，项目内容和修改时间未变。此项是模拟指针，另由真实宿主回归覆盖跨端交接。
- Linux x64，Node 24.24.0、npm 11.21.3。类型检查、72 文件 7,201 项单测、299 项评测器测试、Node 22.23.2 子集 260 项和差异检查通过。Pi（含 359 项自检）、Codex CLI 0.180.0、omp 19.8.15、派发和安装回归通过。Codex 在临时目录提示无法创建 PATH 别名，插件安装及调用通过。宿主使用回环模拟服务，未做模型效果评测，未测 Node 20 或其他平台。

## 复验

从本次工作提交或收尾提交的干净检出根运行。使用已填充的 npm 缓存。将 PREVIOUS_TGZ 设为留档 `dist/releases/0.5.0/nonllis-0.5.0.tgz` 的绝对路径。NODE22_BIN 指向 Node 22 的 bin 目录。需已安装三宿主。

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
  task=.nonllis/tasks/12-26-local-release-060
  if [ ! -d "$task" ]; then task="$archive/12-26-local-release-060"; fi
  verify="$archive/12-26-local-release-050/research/verify.py"
  git archive 9dd87b17f9020034a653b406d6fe3b937434093c | tar xf - -C "$temp/old"
  for dir in "$temp/old" .; do
    (cd "$dir" && npm ci --cache "$cache" --ignore-scripts --offline --no-audit --no-fund && npm run build)
  done
  old="$temp/old/dist/nonllis-0.4.0.tgz"
  echo "48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6  $old" | sha256sum -c -
  echo "6edb2cb059e9a019482274584b9527d3f5eac78d6902a108b3971ed9b456a28a  $PREVIOUS_TGZ" | sha256sum -c -
  python3 "$verify" 0.6.0 "$old"
  python3 "$verify" 0.6.0 "$PREVIOUS_TGZ"
  python3 "$task/research/session-upgrade.py" "$PREVIOUS_TGZ" dist/nonllis-0.6.0.tgz
  npm run typecheck
  npm test
  node --test bench/test/*.test.mjs
  PATH="$NODE22_BIN:$PATH" node node_modules/vitest/vitest.mjs run cli-args cli-context cli-package codex-mcp
  npm run test:pi
  npm run test:codex -- install
  npm run test:codex
  npm run test:delegate
  npm run test:install
  npm run test:omp
  git diff --check
)
```

在本地留档目录 `dist/releases/0.6.0/` 运行 `sha256sum -c SHA256SUMS`。摘要对应首次隔离构建。

```text
d267cc4ba0b1cae1772662d6802289a6cd9c71ea92334285d5fcc6b0e86a2577  nonllis-0.6.0.tgz
f7244f55f0ed6ce478be5edbbbdb8ec9eae744f1c3d665a25ef03f467f1e51eb  nonllis.tar.gz
```
