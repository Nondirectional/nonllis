# omp 五角色实测

环境为 Linux x64、omp/19.8.14、隔离 HOME 和临时 Git 仓，使用本地 OpenAI Completions 回环服务。断言读取真实宿主发出的请求和磁盘内容。未连接线上模型。

## 复跑

先运行 `npm run build`。以下入口使用本地离线 tgz。

- `node test/omp/delegate.mjs roles` 验证调研、规划、比选只有 read，worker 用 write 写入指定文件，随后在 on 下对同一文件派独立 reviewer。主会话通过 grep 显式选中 worker 的行，提交后核对实际 Git blob。omp 的默认 self 草稿不会自动接管其他代理的修改。
- `node test/omp/delegate.mjs modes` 验证默认 review、明确 off、on 下的越界写入、交接后客户线指针变化、开关变化、项目别名遮蔽和单任务格式。
- `node test/omp/delegate.mjs models` 验证共享等级和 omp 模型组合得到 fixture/reviewer 与 high，反向组合得到 fixture/reviewer 与 medium。原生权限关闭、父会话等级上限、请求前偏好变化、模型不可用和非法等级均没有交付受管结果。
- `node test/omp/release.mjs upgrade /绝对路径/旧版.tgz` 先安装旧包。本次旧包从 43bcf10 导出后构建。修改过的旧 reviewer 阻止更新，恢复后迁入包内，原有 review 和 off 分别保留，config.yml 字节不变。用新版卸载后再用旧版安装，验证回退。

## 边界

- 插件角色与用户角色都可被标为 user。SDK 的 discoverAgents 返回实际 filePath，经插件链接解析后必须指向本包资源，且文件、正文、当次交接、子会话身份、请求工具和终态必须一致。只看名称或结果中的 user 不充分。
- 显式模型走原生 task 的逐项 model，受 task.perCallModel、操作者授予的模型范围、父会话和 task 等级上限约束。父会话 off 时，要求 high 的请求可能被宿主压低，必须拒绝。仅声明 thinking 时不代选模型，只接受原生继承结果完全吻合。无法核对请求结构或推理等级时禁止采用该结果。
- 主会话负责核对用户批准的文件和目标。worker 必须声明当前实施任务和非空清单，只能写已有目录下的指定文件。写入前核对当前检出、索引标记、忽略规则和嵌套仓边界。独立成员仓仅支持受管只读调研，避免写出根仓选择性提交看不到的文件。交接按单项阻塞执行，无独立队列。显式隔离检出与自定义工具集不适用于绑定原路径的交接，直接拒绝。测试和提交由主会话完成。
