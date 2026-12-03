# 2026-11-27 Intel 本机 Qwen 隐私调试部署

| 字段 | 内容 |
| --- | --- |
| 状态 | 完成 |
| 日期 | 2026-11-27 |
| 负责人 | Codex |
| 关联目标 | 下载量化 Qwen3.5-4B，启用老板隐私模式对话调试 |
| 影响范围 | 本地运行配置、模型服务、运维文档；不改变应用逻辑 |
| 架构规格 | [隐私项目](../architecture/10-local-private-projects.md)、[运维](../architecture/08-operations-protocol-and-evolution.md) |

## 背景与证据

当前实际部署在 portal-browser-runtime worktree；本地模型 disabled。本机 Intel i7 六核、16GiB RAM、可用磁盘约168GiB。oMLX 要求 Apple Silicon，因此使用 llama.cpp Intel CPU 后端、Qwen3.5-4B Q4_K_M GGUF 替代，保持回环 OpenAI-compatible 接口。

## 目标与非目标

目标：真实本地流式中文对话，接通隐私引擎，记录性能与回滚。非目标：语音合成、视觉、模型能力升级、云端替代、普通项目模型调整。

## 约束与风险

遵循 PRD-009；模型仅监听127.0.0.1。16GiB内存同时运行其他服务可能交换，限制上下文和并行。不得中断活动业务，不记录真实用户正文或凭据。

## 实施计划

1. 下载固定版本 llama.cpp x64 与 Q4_K_M，核对模型 SHA256。
2. 配置回环服务、单并发、8K上下文、关闭 thinking，完成直接文本与工具协议验证。
3. 备份原配置，排空运行后启用 LOCAL_QWEN 并安全重启 Portal。
4. 运行 gate、合成隐私对话验收；记录清理、性能、回滚。

## 实际改动

- 安装官方 llama.cpp b12777 x64（commit caea914e9，构建显示 1.1.0-dev），未安装不兼容 Intel 的 oMLX。
- 模型：unsloth/Qwen3.5-4B-GGUF，Qwen3.5-4B-Q4_K_M.gguf，2,740,937,888 bytes；SHA256 `00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4`，下载后核对一致。
- 官方 x64 安装包 SHA256 `992826a8bcf7123eba2330e99724acd69dadec2b191360ab0a1b1fb5cf6ab2e3` 与 GitHub release digest 一致。权重经 hf-mirror 分片下载，最终按原发布源 LFS 校验，临时分片已删除。
- 安装目录 `~/.local/share/harness-local-qwen/`；登录 LaunchAgent `local.harness-qwen-debug`，仅监听 `127.0.0.1:8011`。单并发、8K上下文、4生成/6预填充线程、CPU运行、Jinja工具协议、关闭thinking及服务正文日志。
- 两工作树私有 `.env` 设置 LOCAL_QWEN_ENABLED=true、BASE_URL=http://127.0.0.1:8011/v1、MODEL=Qwen3.5-4B-Q4_K_M、CONTEXT_WINDOW=8192、MAX_TOKENS=1024、TIMEOUT_MS=1200000。不修改应用默认模型或普通项目路由。
- 正式4310复验无活动turn/queue后按stop-local/start-local重启，普通Codex与localQwen均ready。
- 4328手机临时预览经独立管理进程接管，保留原HTTPS配置、证书生命周期及业务状态；重启前后projects/chats/messages为2/3/18。预览仍受原临时生命周期约束。
- 更新操作指南与架构的硬件适配说明；保留主仓库其他已有改动，未提交或覆盖它们。

## 数据、接口与安全影响

无迁移、无新增公共接口；保持隐私ACL。原配置与正式SQLite一致性备份在 `~/.local/share/harness-local-qwen/backup-20261127/`，目录0700/文件0600。不在代码、报告或全局日志保存凭据。

回滚：排空运行，恢复对应formal.env/main.env至原 `.env`，安全重启。`launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/local.harness-qwen-debug.plist` 停止模型；保留隐私项目与历史。预览变量由接管进程持有，下一次创建时需同步禁用。不能恢复旧数据库覆盖新业务。

模型恢复：先排空运行，再 `launchctl kickstart -k gui/$(id -u)/local.harness-qwen-debug`。状态查 `curl -s http://127.0.0.1:8011/health`，最终仍须真实问答。

## 验证

| 命令或场景 | 结果 | 证据摘要 |
| --- | --- | --- |
| `git diff --check` | 通过 | 两工作树无空白错误 |
| `npm run gate` | 通过 | 正式258 unit +25 E2E；主仓库211 unit +20 E2E；均0失败/0跳过。日志 `/tmp/harness-local-qwen-gate.log`、`/tmp/harness-main-qwen-gate.log` |
| 直接 `/v1/chat/completions` SSE | 通过 | 中文回答；prompt20/output43 tokens，首token0.706s，总7.804s，约5.5输出token/s |
| `test/live/boss-modes.py --private-only --codex <pinned-cli>` 与LOCAL_QWEN环境变量 | 通过 | 真实Chrome、隔离临时账号/数据库；实际本地模型读合成文件并回复随机值，刷新保留、隐私session映射/无Codex thread、退出清理通过；测试目录/浏览器已清理 |
| 两工作台 `/api/health` | 通过 | 4310与4328均codex=true/codexState=ready，本地模型enabled/ready且ID匹配 |
| 文档相对链接检查 | 通过 | 正式4份文档67链接、主仓库12份文档81链接，0缺失 |
| 正式账号登录补充检查 | 未通过 | 本地保存的旧密码返回401，未重试或改账号。正式版确认重启/双引擎ready；真实Chrome隐私推理验收在主仓库隔离实例完成 |

## 结论

目标达成：实际本机模型能完成中文对话及Portal隐私文件工具往返；两工作台已启用。RSS约3.9–4.3GiB，部署后可用磁盘约164GiB。CPU工具首轮明显慢于短聊天，适用于调试。

## 遗留事项

未完整验收实际模型的写入、命令、搜索和长上下文能力，对应协议/ACL由既有gate覆盖。正式登录由用户现有登录管理，不修改账号。oMLX需Apple Silicon。
