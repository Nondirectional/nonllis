# omp 原生支持验收记录

2026-12-26 在 Linux x64、Node.js 24.24.0、omp/19.8.14 上验收。构建和三宿主回归使用干净的 `main` 检出、临时用户目录与回环模型。交付范围为本地插件和离线安装包，未发布 npm，未使用线上模型，也未推断其他版本的兼容性。

## 任务归属

五项均有单独的批准范围和独立复核记录。已按各自的 `Task:` 归属行核对工作提交，逐笔确认工作提交是收尾提交的祖先，收尾提交已进入 `main`。归档中的五份 task.json 均为 completed 且指向本父任务。完整工作 OID、测试和独立评审来源见 [Journal](../../../../../workspace/non/journal-1.md) 对应 Session。父任务只提交计划、设计和本验收记录。

| 子任务与批准范围 | 工作提交 | 收尾提交 | Session | 独立复审线程 |
|---|---|---|---|---|
| [1 宿主契约探针](../../12-25-omp-host-probe/prd.md) | `9ae6a2adab`、`14c1e212d1` | `d2a11f0307` | 52 | `/root/probe_archive` |
| [2 Core 与 Workflow](../../12-25-omp-workflow/prd.md) | `b9b1495d10` | `073429910a` | 48 | `/root/review_final` |
| [3 独立评审与选择性收尾](../../12-25-omp-review-close/prd.md) | `d08f704210` | `7ed96d7b33` | 49 | `/root/review_ids3` |
| [4 插件分发与跨宿主接续](../../12-25-omp-release/prd.md) | `ebc85938ee` | `43bcf10f1a` | 50 | `/root/release_spec` |
| [5 五角色与原生模型偏好](../../12-25-omp-delegation/prd.md) | `9c163e01b2` | `b5d6628852` | 51 | `/root/omp5_final` |

子任务 1 的探针先行提交，待真实评审与收尾路径验证后才正式归档。各子任务验收以实际提交、归档状态、复核记录和测试为据，保留各阶段原始 PRD。

## 首发验收

1. **会话与工具。** [原生探针](../../12-25-omp-host-probe/research/omp-contract.md) 共 16 项通过，2 项原生能力不支持。工作流回归覆盖同轮初始化及工具续调、恢复、分叉、压缩、切目录、工作树、客户线和异常配置拒写。另在同一临时仓同时打开两个已安装插件的 omp RPC 进程，A 创建任务后 B 首轮显示无任务。B 创建另一个任务后，按 A、B、A 查询，三轮都只绑定各自任务，两份会话指针逐字节不变。
2. **角色与工具隔离。** 原生派发钩子只给角色名，收紧活动工具后请求仍可能带 report_issue。适配器另行核对有效定义和子会话身份，核验实际模型请求并在执行时限制工具与文件。首发使用受管用户角色，第二批迁入插件并核对有效文件路径。项目同名遮蔽、越权工具、取消和候选变化均阻止提交。无法确认时保留待评审。
3. **安装与收尾。** 独立插件和离线 tgz 均经安装验证。测试覆盖默认和命名 profile、手改保护、更新、禁用和卸载。临时项目从 init、create、模拟批准后的 start 到独立评审和 close 跑通。工作和归档分开提交，保留用户暂存项与同文件其他改动，验证中断恢复和重复调用。omp 与 Pi、Codex 分别往返接续同一 PRD，无需重新初始化。

## 第二批验收

[五角色实测](../../12-25-omp-delegation/research/omp-delegation.md) 覆盖显式 on、默认 review、明确 off 和设置变化。原生 task 按当次交接执行。worker 写入受当前任务、客户线、文件清单和根仓可提交范围限制，独立成员仓只读。共享和 omp 模型字段逐项合并，实际请求核验模型和等级，遇原生权限、强制模型或等级冲突拒绝派发。旧版 review 和 off 分别完成升级与回退，保留配置。

## 复跑

- `node test/omp/probe.mjs runtime`、`session`、`safety` 分组运行。两项 unsupported 记录的是原生接口局限，产品验收另看适配器的拒绝用例。
- `npm run build`、`npm run typecheck`、`npm test` 通过，64 个测试文件共 1061 项。
- `npm run test:install`、`npm run test:pi`、`npm run test:codex -- install`、`npm run test:codex`、`npm run test:delegate`、`npm run test:omp` 通过。
- `node test/omp/release.mjs upgrade /绝对路径/旧版.tgz` 通过。旧包由 `43bcf10` 对应的首发代码构建。
