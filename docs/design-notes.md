# nonllis 设计前置验证：pi 行为探针报告

> 目的：在写 design 之前，用真实 pi（v1.9.0）验证 PRD 第 7 节列出的 4 个行为，避免设计建立在文档假设上。
> 探针：`/tmp/nonllis-probe/index.ts`（本地路径 `-e` 加载），驱动方式：print 模式 / RPC 模式 / 伪终端 TUI。
> 判据：以**模型自述**（"quote the `<nonllis-state>` tag from your system prompt"）和**会话文件落盘内容**为准，`ctx.getSystemPrompt()` 在非 run 上下文中读不到 section，不作判据。

## 结论一览

| # | 问题 | 结论 | 对 design 的影响 |
|---|---|---|---|
| 1 | `systemPromptOptions.sections` 的 diff 在 compact / resume 后是否保持 | **是**。compact 后（11539 → 9422 tokens）模型仍看到段落；`/new` 后首轮也立即带段落 | 会话开始注入与每轮注入可共用同一 section 机制，无需持久 message |
| 2 | `/new`（`/clear` 等价）后 `before_agent_start` 是否重新触发首轮注入 | **是**。`session_shutdown(new)` → `session_start(new)` → 首轮 `before_agent_start` 正常触发，`messageType: "user"` | 扩展内的"首轮"缓存必须按 session 失效；用 `session_start` 事件重置 |
| 3 | `before_agent_start` 内同步读本地文件的耗时 | **可忽略**。5 次 stat+read 一个小文件 0.03–0.9 ms；pi 自身在 `before_agent_start` 前有约 3 s 的固定开销（`prompt` response → `message_start`） | 不需要异步预取或 1.5 s 超时保护 |
| 4 | 本地路径 package `/reload` 能否重载源码 | **是**。改 `.ts` → `/reload` → `session_shutdown(reload)` → `session_start(reload)`，新常量值生效 | D1 的"本地路径安装 + 改完 `/reload`"开发循环成立 |

## 关键发现（文档没写清、必须写进 design 的）

### F1. `sections` 每轮从空开始，扩展必须每轮重新赋值

- 实测：第 N 轮设置 `sections["nonllis-state"]`，第 N+1 轮进入 `before_agent_start` 时 `Object.keys(sections)` 为 `[]`；若本轮不设，模型这一轮就看不到段落（模型答 "NO"）。
- 每轮都赋值后，模型每轮都能看到，且 pi 自动只 patch 变化部分（见 F2）。
- **结论**：nonllis 扩展在每次 `before_agent_start` 都读状态文件、构造完整 section 文本并赋值。不要在扩展里缓存"上次文本"来决定是否赋值——diff 是 pi 做的，不是扩展做的。

### F2. pi 的 section diff 落盘形态：独立的 `system` 消息，`sections` 字段只含变化项

会话文件中观察到的结构：

```
[system #1]  sections: {preamble, tools, rules, …, nonllis-state}   ← 首轮完整提示
[user] [assistant]
[system #2]  sections: {nonllis-state: "state=vB", codemode, mcp_servers}   ← 只含变化项
[user] [assistant]
[system #3]  sections: {nonllis-state: "state=vC"}                          ← 只含变化项
```

- `role: "system"`、`content: ""`，文本在各 key 的值里。
- 这就是文档所说"appends one system message patching only the changed sections"。对 provider 前缀缓存友好：不变的前缀不重发。
- compact 后消息序列变为 `system, compactionSummary, …`，首个 system 消息被重建，段落仍在。

### F3. section 值不要自带 XML 标签——pi 会按 key 名自动包裹

- 我把值写成 `<nonllis-state>…</nonllis-state>`，pi 包了一层后变成双层（`<nonllis-state>\n<nonllis-state>state=vB…</nonllis-state>\n</nonllis-state>`）。
- **结论**：section 值写裸内容，tag 名交给 pi。key 命名建议用 `nonllis_state`（与 pi 内置 `preamble` / `tools` / `rules` / `codemode` / `mcp_servers` 风格一致）。

### F4. 会话开始注入与每轮注入的边界

- `session_start` 事件本身不能改上下文（文档 + Trellis 实证），但它会**先于**首轮 `before_agent_start` 触发，且带 `reason: startup | reload | new | resume | fork`。
- 因此"会话开始注入"= 在 `session_start` 里置一个 `firstTurn = true` 标记，首轮 `before_agent_start` 多注入一段 startup 内容，之后各轮只注入状态段。
- `reload` 也是新 session：标记要重置。

### F5. RPC / 非扩展命令的细节（影响后续自动化测试）

- 扩展命令（`registerCommand`）经 `prompt` 发送时 `disposition: "handled"`，**不会起 run**，没有 `agent_settled`。
- `ctx.ui.notify` 在 RPC 下变成 `extension_ui_request`（fire-and-forget），宿主不回 `extension_ui_response` 时会**持续重发**；写扩展时用 `ctx.hasUI` 守卫，测试脚本要忽略这类记录。
- 手动 `compact` 在会话太小时报 `Nothing to compact (session too small)`；要验证 compact 需把 `.pi/settings.json` 的 `compaction.keepRecentTokens` 调小。
- `agent_settled` 可能早于 `prompt` 命令的 `response` 到达：驱动脚本必须**先订阅再发送**。

## 对 PRD 的修正

- PRD §3.1 "注入稳定性" 原写"同一状态下的注入文本字节稳定；状态变化才改文本"——表述改为：**每轮重新赋值完整 section 文本**，文本内容由状态决定，状态不变则文本不变（diff 由 pi 负责）。
- PRD §7 四项全部验证通过，转为 design 的既定事实。

## 探针文件

- `/tmp/nonllis-probe/index.ts`：探针扩展
- `/tmp/nonllis-probe/probe-rpc.mjs`：RPC 驱动（T2–T5）
- `/tmp/nonllis-probe/tui_reload.py`：伪终端驱动 `/reload`（T6）
- `/tmp/nonllis-probe-work/.pi/settings.json`：compact 阈值

验证完成后可删除；design 阶段若需回归，可移入 `nonllis/test/probe/`。
