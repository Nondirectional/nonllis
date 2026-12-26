# Journal - non (Part 2)

> Continuation from `journal-1.md` (archived at ~2000 lines)
> Started: 2026-12-26

---



## Session 54: 发布 nonllis 0.4.0 到 npm
<!-- nonllis:session 54 -->

- **Date**: 2026-12-26 · **Task**: 12-26-npm-release-040 · **Branch**: `main`
- 摘要　已将含 omp 原生插件的 nonllis@0.4.0 发布到公共 npm 并核实 latest、下载包完整性、空缓存安装和 omp 诊断。
- 提交　`9da693329b1b39a98e08aa6bcb45584d92bd4196` chore(release): 发布 nonllis 0.4.0
- 验证　npm ci、npm run typecheck、npm run build、git diff --check 通过，npm test 64 文件 1061 项通过，node --test bench/test/*.test.mjs 126 项通过
- 验证　npm run test:install、npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:delegate、npm run test:omp 均通过
- 验证　从公共 0.3.0 升级候选 CLI 并首次安装 omp 通过，node test/omp/release.mjs upgrade 以 43bcf10 旧包验证 review 与 off 的迁移及回退通过
- 验证　npm publish --dry-run 通过，清单 126 项含 omp 26 项，空缓存离线安装、CLI、Codex、MCP 初始化及 omp 版本验证通过
- 验证　npm publish 成功，npm view nonllis dist-tags 确认 latest 为 0.4.0，标准下载地址 SHA-512 和 cmp 比对通过。空缓存 npm install -g nonllis@latest 后 nonllis --version 为 0.4.0，临时 profile 实测 nonllis install omp 和 nonllis doctor omp 通过，默认 review
- 复核　independent review (Codex acp_reviewer /root/release040_review): 独立只读评审通过。核对六份文件的精确补丁、原有差异保留、安装升级说明、三宿主验证、白名单与候选包摘要。工作提交树与评审树 730b17d4ac40548afcc204326528ef6162938c2d 一致。
- 记录　已核对 npm 身份和读写权限，经用户浏览器验证后仅发布一次。注册表接受后短暂返回 404，等待标签生效与缓存过期后通过标准地址复验成功。
- 记录　dist.integrity 为 sha512-pkyiIZfDQlIu14cCK5jvRcob3zuWk5NLu7cq1vLfAs+KksDmcyK9rcTgUBt/J6gQDdT/+T9b0A1nqEnLDjbBEQ==
- 记录　dispatch: worker=0 reviewer=1（约 30 秒）。无评审修复项。保留两份包文件原有改动及 .openidea/，未推送、创建 Git 标签或升级本机集成。


## Session 55: P0.1 统一使用 light-models 并预览评测清单
<!-- nonllis:session 55 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-model-preview · **Branch**: `main`
- 摘要　P0.1 将真实主子请求统一到 group/light-models 和 high，增加无推理清单预览、响应标识及协议 6 报告。
- 提交　`9ea09754bc27f894b23a0081f13d8cb7311314d9` feat(bench): 统一轻量路由并提供无推理清单预览
- 验证　npm run build 与 npm run typecheck 通过
- 验证　npm test（隔离 HOME、CODEX_HOME）1071/1071 通过，node --test bench/test/*.test.mjs 138/138 通过
- 验证　node bench/run.mjs --live --pilot --dry-run 预览 12 次、最多 960 个请求，无推理或写入，检查通过
- 验证　node bench/run.mjs --offline --matrix 16/16，node bench/review-modes.mjs 30/30，context-probe 与 skill-probe 20、9 项通过
- 验证　24 份协议 3–5 历史报告复算及 git diff --check 通过
- 复核　independent review (acp_reviewer /root/review_p01_spec): 独立复审核对主子请求、预览、协议兼容、隐私与费用未知及规范，全部通过。
- 记录　dispatch: worker=0 reviewer=7，按 review 模式执行，实施至验收约 22 分钟。
- 记录　多轮反例补齐原生档位、辅助工具、子角色及命名空间隔离。复验后两次独立评审通过。
- 记录　原始版本中已有 omp profile 干扰，改用隔离 HOME 验证，未改动用户安装。
- 待办　P0.2 增强批次、成本与中断恢复。真实推理留到 P0.3。
