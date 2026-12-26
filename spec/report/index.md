# 实施报告索引

- [2026-12-27 Alma 多账号端到端复验](2026-12-27-alma-isolation-e2e.md)

- [2026-12-27 Alma 多租户工作台](2026-12-27-alma-multitenant.md)

- [2026-12-03 手机 H5 全流程与触控回归](2026-12-03-mobile-h5-e2e.md)

- [2026-11-30 手机 H5 对话工具与发布](2026-11-30-mobile-thread-tools.md)

- [2026-11-30 手机对话布局发布](2026-11-30-mobile-thread-layout.md)

- [2026-11-26 老板手机工作台、项目树、模型与 Fast](2026-11-26-boss-mobile-workbench.md)

- [2026-11-23 老板登录四模式实测与本地 API 切换](2026-11-23-boss-login-four-mode-acceptance.md)

- [2026-11-23 老板四模式、原生逐步路由与速度对照](2026-11-23-boss-modes.md)

- [2026-11-23 team_member 合并微信任务控制分支](2026-11-23-team-member-wechat-merge.md)

- [2026-11-19 老板微信任务控制分支提交](2026-11-19-wechat-branch-publication.md)

- [2026-11-19 老板微信向已有任务下达指令](2026-11-19-wechat-task-instructions.md)

- [2026-11-19 老板微信重新绑定与只读项目范围](2026-11-19-wechat-owner-visibility.md)

- [2026-10-17 Portal 模型目录对齐与公网角色任务验证](2026-10-17-model-catalog-public-smoke.md)：阻塞；目录对齐、门控、重启和老板 GPT-6 high 推理通过；员工登录、网页浏览、GitHub clone 仍受阻。

- [2026-10-11 Codex HOME 隔离：修复共享 models_cache 被旧版 pin 覆写](2026-10-11-codex-home-isolation.md)：完成；app-server 改用项目私有 `CODEX_HOME`，共用桌面家目录在 shell 与进程两侧 fail closed，桌面模型清单恢复 10 项且 `Unknown model` 归零，配套常驻流量监控与投毒自愈告警已挂 launchd。

- [2026-10-10 本地修改归档与远端分支同步](2026-10-10-local-changes-sync.md)：实施中；将当前 `graph` 工作树修改归档并同步到 `origin/graph`。

- [2026-10-07 启用 Portal 本地 Qwen](2026-10-07-enable-local-qwen.md)：完成；双引擎 ready、真实本地审批/文件/命令/续聊/用量验证通过，200+19 发布门禁通过。

- [2026-10-04 微信渠道命令路由修复](2026-10-04-wechat-command-routing.md)：完成；修复 `/new` 新 Portal 对话和 `/models` 模型目录路由，`npm run gate` 已通过。

- [2026-10-04 oMLX 本地 Qwen 接口兼容性](2026-10-04-omlx-qwen-compatibility.md)：实施中；已验证 oMLX 模型探测、SSE、thinking、工具往返、续聊和 usage，正在切换运行配置。

- [2026-10-03 TensorFold 本地 Qwen 适配](2026-10-03-tensorfold-qwen-adaptation.md)：实施中；已验证 OpenAI-compatible 普通回复与流式 tool calls，正在对齐模型配置与容量。

- [2026-10-02 AI-native 办公竞品分析与产品机会](2026-10-02-competitor-analysis.md)：完成；面向小团队/OPC 对比 Dots、Muse、豆包工作、QwenWork、WorkBuddy、飞书 Aily，并评估微信二次开发、飞书接入和可补产品机会；生成 3 页竞品分析 PDF，并将 OPC 定位、带远端截图的 Demo、具体协作架构和正向竞品结论纳入 12 页新版产品说明书。

- [2026-09-30 产品说明书对照与 Graph 补齐](2026-09-30-product-brief-alignment.md)：完成；核对 `graph` 分支远端提交、工作区修改与 2026-09-29 产品说明书，补齐确认的实现/文档差距，并生成 `output/pdf/Codex_Harness_Graph_产品说明书_2026-09-30.pdf`。

- [Graph 产品说明书实现对照补充](../../docs/PRODUCT_BRIEF_CURRENT.md)：随 2026-09-30 对照修订；补充三种审核策略、证据边界和当前扩展能力。

- [2026-09-27 老板隐私项目切换本机 Qwen](2026-09-27-local-qwen-private-engine.md)：完成（发布 gate 仍受既有环境失败限制）；活动本地 API 命名已全面替换为 Qwen，已验证本机 Qwen OpenAI-compatible API、DSH worker 和隔离 Portal 真实问答。

- [2026-09-27 恢复官方模型认证](2026-09-27-official-model-auth.md)：完成；恢复官方地址并验证真实模型请求成功，完整 gate 仍受既有环境失败限制。

- [2026-09-27 统一服务启停与备忘录命令](2026-09-27-unified-service-controls.md)：启停脚本与备忘录已对齐、微信重新绑定成功、四入口登录已验收（公网老板由用户确认）；完整 gate 仍有依赖/环境失败。

- [2026-09-25 员工工作台工具明细折叠优化](2026-09-25-collapsible-tool-details.md)：完成（本地服务已重启；完整 gate 受环境依赖限制）。

- [2026-09-24 微信渠道接入老板固定项目](2026-09-24-wechat-harness-channel.md)：实施中（只读入口已验证；扫码与发布门控待验收）；正在增加老板 standard 项目只读入口并重新生成二维码。

- [2026-09-15 员工工作图筛选与 graph 发布](2026-09-15-employee-work-graph-filter.md)：完成；已推送、重启并验证四个入口认证，公网 Chrome 自动化限制已记录。

本目录记录仓库每次修改的意图、计划、实际结果和验证证据。报告是带日期的实现快照，不替代长期有效的 [架构规格](../architecture/index.md)。

## 强制流程

1. 开始修改前，复制 [TEMPLATE.md](TEMPLATE.md) 创建 `YYYY-MM-DD-short-topic.md`。
2. 先填写背景、目标/非目标、影响分析和实施计划，并把状态设为“计划中”或“实施中”。
3. 实施期间记录实际决策、偏差、迁移和风险，不能只保留最初设想。
4. 完成后填写验证命令与结果、数据清理、回滚方式、结论和遗留事项，再把状态设为“完成”或“阻塞”。
5. 将新报告加入本索引。若改变长期架构、不变量、公开接口或 E2E 契约，同时更新 `spec/architecture/`。

同一业务目标的连续修复可以更新同一报告；不相关修改不得混在一个报告。报告中禁止写密码、token、Cookie、私有 key、完整 prompt、命令秘密或生产文件内容。

## 报告状态

- **计划中**：只有分析和计划，尚未修改。
- **实施中**：已有改动，但验证或结论尚未闭环。
- **完成**：计划范围已实现，验证通过，结论和遗留项完整。
- **阻塞**：无法继续，必须写清阻塞条件、已完成工作和恢复入口。
- **撤销**：决定不实施，必须说明原因和是否存在残留。

## 当前报告

- [2026-11-12 bench3/bench4 Fast 适配部署](2026-11-12-team-member-bench34-deployment.md)：完成（已部署）；7d59a5c 加本机适配，254+24 门控及双角色 Fast 真实推理通过。

- [2026-09-24 本机新 Named Tunnel 公网准备](2026-09-24-new-local-named-tunnel.md)：实施中；本机准备与 Cloudflare 交接清单。

- [手机聊天阅读与输入空间](2026-09-13-mobile-chat.md)：2026-09-14已联合部署；老板/员工共用移动端布局，双公网新资源验证通过。

| 日期 | 报告 | 状态 | 范围 |
| --- | --- | --- | --- |
| 2026-09-22 | [老板员工端到端复测](2026-09-22-portal-e2e-followup.md) | 完成（已部署） | 修复详情/附件迟到污染、审核刷新丢预览及冷启动登录保护；双员工闭环，192+19 门控 |
| 2026-09-22 | [Workgraph Chrome 双员工闭环验收](2026-09-22-workgraph-browser-acceptance.md) | 完成（已部署） | Chrome 三图七任务闭环、返工与老板最终验收；修复规划进度跨项目污染；181+19 门控、重启后新图通过 |
| 2026-09-22 | [员工模型开放与 Token 看板](2026-09-22-model-access-token-dashboard.md) | 完成（已部署） | 双方七模型与对话强度、独立全站 Token 账本、老板看板；176+19 门控，真实 GPT 入账与双公网验证 |
| 2026-09-14 | [员工标签页独立会话](2026-09-14-employee-tab-sessions.md) | 已部署 | 同 Chrome 双账号实测通过，165+19 门控，双公网新资源一致；员工刷新重登录 |
| 2026-09-14 | [规划失败恢复与诊断](2026-09-14-planner-recovery.md) | 已部署 | 162+19 门控；双公网新资源一致，Codex/索引 ready；原失败计划未重试 |
| 2026-09-13 | [工具明细与异步摘要](2026-09-13-tool-details.md) | 09-14已部署 | graph：输入输出、异步Luna-low、隐私禁云摘要及手机布局；157+19门控，双公网新资源一致，真实摘要未验通 |
| 2026-09-12 | [老板隐私项目与本地 DeepSeek](2026-09-12-local-private-projects.md) | 代码完成（未部署） | graph：不可分享项目、本地 DSH、项目记忆、审批与 query-only 搜索；150+19 门控，真实模型/搜索待验收 |
| 2026-09-12 | [真实模型多人工作图闭环验收](2026-09-12-live-work-graph-acceptance.md) | 已完成 | 真实三棒 AI 交付闭环、五类动线/证据修复、139+18 门控与 graph 部署 |
| 2026-09-12 | [双角色公网端到端验收与修复](2026-09-12-public-acceptance.md) | 完成（公网复验） | 双角色真实登录/模型/文件/导航验收；范围读取、布局、CDN 缓存修复；129+18 门控及清理 |
| 2026-09-12 | [登录导航修复与团队看板](2026-09-12-navigation-and-kanban.md) | 完成（本地/公网已更新） | 会话四态、导航/草稿保护、Trello 风格任务与员工看板；125+18 门控通过 |
| 2026-09-10 | [节点附件与双模式验收](2026-09-10-delivery-attachments-review.md) | 完成（本地已部署） | 多文件上传、工作区路径、老板固定附件、节点 auto/assisted 与文档审核；110+18 门控通过 |
| 2026-09-10 | [老板与员工固定域名](2026-09-10-fixed-role-domains.md) | 已部署（09-11） | 双固定 HTTPS 入口已通，正式 Named Tunnel 接管，旧 Quick/临时 connector 已撤下 |
| 2026-09-09 | [Codex 自主记忆工具](2026-09-09-memory-tools.md) | 完成（已部署） | 复用 memsearch/Milvus，四工具 CRUD 替代自动注入与关键词提取；99+17 门控及真实 Codex 验证 |
| 2026-09-08 | [事件历史与进度复核](2026-09-08-event-history-review.md) | 完成 | 历史重放、真实工具名、记忆与任务状态 review |
| 2026-09-08 | [Work Graph 可读性与视图区分](2026-09-08-work-graph-readability.md) | 完成 | 任务标题完整显示、节点和看板纵向滚动、三种投影选中态与缩放范围 |
| 2026-09-07 | [用户记忆隔离与 Portal 记忆层](2026-09-07-user-memory-isolation.md) | 完成（未部署） | `graph`：关闭 Codex 原生长期记忆，增加按用户隔离、当前项目授权约束的跨项目记忆与分享确认 |
| 2026-09-06 | [多人 Work Graph 实施](2026-09-06-human-work-graph-implementation.md) | 完成（未部署） | `graph`：P0–P4 闭环；最终 gate 90 项单元/集成及 16 项 HTTP 全部通过，生产仍为 `team_member` |
| 2026-09-06 | [多人 Work Graph 最小演进计划](2026-09-06-human-work-graph-plan.md) | 完成（仅计划文档） | 当前能力核对、多人 DAG、员工资料、自动分享、待办、交接、审核、调度、截图 UI、分期与验收计划；后续实施见上方记录 |
| 2026-09-06 | [移动端项目与对话选择区扩容](2026-09-06-mobile-workbench-selection.md) | 完成 | 手机端老板/员工工作台选择区高度、触控目标、回归与发布验证 |
| 2026-09-06 | [运行中输入、消息队列与调整方向](2026-09-06-running-input-queue.md) | 完成 | 持久队列、编辑/取消、原生 steer、FIFO 与恢复/权限验证 |
| 2026-09-06 | [老板工作台模型选择](2026-09-06-boss-model-selection.md) | 完成 | 按对话保存老板 root 模型，白名单与权限校验，实际 thread/turn 参数和门控验证 |
| 2026-09-06 | [角色入口分离与共享对话分叉](2026-09-06-role-portals-share-chat-forks.md) | 完成 | 独立老板/员工入口、文件与历史一次性 fork、隔离续聊、版本固定与发布验证 |
| 2026-09-06 | [HTML 产物内嵌预览](2026-09-06-html-artifact-preview.md) | 完成 | 老板/员工 HTML 默认渲染、主动内容 sandbox 与 HTTP/前端契约 |
| 2026-09-06 | [运行中对话空白用户气泡修复](2026-09-06-running-turn-empty-user-bubble.md) | 完成 | 运行中对话恢复、用户消息补绘与前端回归测试 |
| 2026-09-06 | [对话独立模式、项目内自动放行与并发执行](2026-09-06-chat-mode-auto-access-concurrency.md) | 完成 | chat 模式持久化、项目内免确认、同 access 多对话并发与 EXECUTE 默认容量 |
| 2026-09-06 | [文件系统、运行时与代码交付加固](2026-09-06-filesystem-runtime-delivery-hardening.md) | 完成 | 文件 TOCTOU 防护、异步授权复验、access 级 runtime 与 Git 快照交付 |
| 2026-09-06 | [超级管理员账号接管边界澄清](2026-09-06-admin-account-takeover-boundary.md) | 完成 | 明确管理员直接内容 ACL、账号接管恢复权与宿主机访问的边界 |
| 2026-09-05 | [Spec Review 八项问题修复](2026-09-05-spec-review-remediation.md) | 完成 | 文件边界、原生 approval、生命周期、ACL、运行终态、任务推进、trash 配额与启动 ready 加固 |
| 2026-09-05 | [当前实现基线：P0/P1 加固、协作语义与发布门控](2026-09-05-current-implementation-baseline.md) | 完成 | 对当前工作树实现、审计问题处置、协议升级和验证证据的完整快照 |
| 2026-09-05 | [Spec 治理初始化](2026-09-05-spec-governance-bootstrap.md) | 完成 | 新建架构/报告体系并固化后续修改规则 |

- [2026-11-12/13 Qwen Uncensored oQ5e 替换](2026-11-12-qwen-uncensored-replacement.md)：完成；直连下载和复用128.57GB文件，37文件校验、真实老板隐私工具及员工403通过，254+24门控通过。

- [2026-11-04 Fast、项目归档与账号密码](2026-11-04-fast-archive-password.md)

- [2026-11-27 Intel 本机 Qwen 隐私调试部署](2026-11-27-intel-local-qwen-debug.md)

- [2026-11-27 H5 实际启动、对话验收与截图交付](2026-11-27-h5-live-screenshots.md)
