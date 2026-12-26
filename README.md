# Codex Harness Remote

本分支加入 [Alma 团队工作台](docs/ALMA_TEAM.md)。执行 `npm run build:alma`、`npm run test:alma` 可在独立本地环境中验证账号、项目、对话和共享撤权。启动本分支 Portal 后执行 `npm run start:alma`。

把这台 Mac 上已经登录的 Codex 变成一个有账号、权限隔离、项目文件管理和超级管理员驾驶舱的公网 Web 工作台。后端直接使用 `codex app-server` 的 stdio JSON-RPC，不使用 ACP，也不把 app-server 的实验性 WebSocket 暴露到公网。

```text
公网浏览器
  → Cloudflare Tunnel / Tailscale Funnel（HTTPS 出站隧道）
  → 127.0.0.1:4310（登录、RBAC、CSRF、配额、审计、SSE）
  → codex app-server（stdio，仅后端可见）
  → 本机现有 ChatGPT/Codex 登录

Codex 的项目工具
  → 项目 ACL + thread/tree 服务端绑定
  → 路径、保留目录与符号链接校验
  → 仅放行当前 tree + 独立 runtime 的 macOS Seatbelt
  → 自有项目主目录 / 老板共享项目独立 Git worktree
```

## 老板登录后使用四种模式

从老板登录页进入，点顶部 **工作台**。首次使用可在输入框旁直接选模式，再选已有项目或“新建项目”。有普通对话时直接切换；运行中或有待发消息时，另开对话即可使用其他模式。

| 模式 | 发送给谁 | 如何核对 |
| --- | --- | --- |
| Default | 当前普通对话选择的 Codex 模型 | 看工作台模型选择和实际回复。切回 Default 可继续使用原手工偏好。 |
| Auto | Luna 在主 Agent 每次推理前选择 Astra、Sol 或 Terra | “智能路由轨迹”直接显示最近一步，展开可看每步模型、耗时与用量。该模式为实验选项。 |
| 隐私 | 独立隐私项目配置的本地 OpenAI 兼容推理服务 | 模式栏显示引擎状态或模型 ID。进入后用文件读取工具核对结果，普通对话草稿留在原会话。云搜索单独按项目控制模式处理。 |
| 并发对比 | 勾选的 DeepSeek、MiniMax、豆包、Codex | 一次提交同一份问题与选定材料，卡片逐路返回。在手机上可以切换提供方，刷新后可查原答及补跑记录。 |

Auto 需要项目专用 Codex 和 `PORTAL_AUTO_ENABLED=true`；并发对比需要 `PANELIZE_LOCAL_DIR` 指向固定版本的执行器目录。构建、账号接入和独立开关见[老板操作指南](docs/SUPER_ADMIN_GUIDE.md)。

### 在另一台服务器切到自己的模型 API

**Portal 运行于 macOS，模型可以运行于同机或另一台自管服务器。** 推理服务需支持 `GET /v1/models`、`POST /v1/chat/completions`、流式 SSE 和工具调用。先在模型服务器查询实际模型 ID。若它和 Portal 分开运行，可在 Portal 的 Mac 上建立 SSH 转发，示例中远端推理服务监听自己的 8000 端口。

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18000:127.0.0.1:8000 inference@model-host
```

在 Portal 仓库的 `.env` 设置以下字段。通过转发使用 18000，同机可直接填模型的回环端口。将示例模型名替换为 `/v1/models` 中的精确 ID，窗口和输出上限按模型服务的实际设置填写。

```dotenv
LOCAL_QWEN_ENABLED=true
LOCAL_QWEN_BASE_URL=http://127.0.0.1:18000/v1
LOCAL_QWEN_MODEL=your-served-model-id
LOCAL_QWEN_CONTEXT_WINDOW=32768
LOCAL_QWEN_MAX_TOKENS=4096
```

若推理服务要求 Bearer 认证，给 `LOCAL_QWEN_API_KEY_FILE` 填入 Mac 上仅运行账号可读的密钥文件绝对路径，存放在项目工作区之外。无需认证时留空。排空现有任务后运行 `./bin/stop-local.sh` 和 `./bin/start-local.sh`。检查 `/api/health` 中 `localQwen.state=ready` 及模型 ID，再从隐私项目读取一份合成测试文件，核对显示的内容并刷新对话。[隐私项目与搜索说明](docs/LOCAL_PRIVATE_PROJECTS.md)

### 复验模型链路

仓库提供真实 Chrome 验收。运行环境需已安装 Python 的 `playwright`、Google Chrome 及对应后端。脚本创建临时数据库、随机老板账号和合成测试项目。下面的命令只跑隐私链路，使用本机或 SSH 转发后的服务；将模型名、端口换为上面的实际配置。若有认证，同时导出 `LOCAL_QWEN_API_KEY_FILE`。

```bash
LOCAL_QWEN_BASE_URL=http://127.0.0.1:18000/v1 LOCAL_QWEN_MODEL=your-served-model-id \
  python3 test/live/boss-modes.py --private-only --private-backend local
```

手边尚无本地模型时可显式使用 `--private-backend minimax-test`。它仅在临时验收实例中把合成测试问题、测试文件工具结果及该次模型上下文交给 MiniMax，页面标注“云端代测”。密钥从 `MINIMAX_API_KEY` 或现有 Panelize 私有密钥文件读取。正式 Portal 继续按上面的回环配置工作。一次验收全部四种模式可运行以下命令。

```bash
python3 test/live/boss-modes.py --codex "$PWD/.tools/portal-router/bin/codex" \
  --panelize "$PANELIZE_LOCAL_DIR" --private-backend minimax-test
```

## 当前 Mac 一键管理

```bash
/Users/starwin/Documents/ChatGPT/codex-harness-remote/start.command
/Users/starwin/Documents/ChatGPT/codex-harness-remote/stop.command
/Users/starwin/Documents/ChatGPT/codex-harness-remote/restart.command
/Users/starwin/Documents/ChatGPT/codex-harness-remote/status.command
/Users/starwin/Documents/ChatGPT/codex-harness-remote/health.command
/Users/starwin/Documents/ChatGPT/codex-harness-remote/reset-wechat-qr.command
```

以上入口管理 Portal、公网隧道和老板微信 relay。启动会等待就绪；重置二维码后需要重新扫码。[完整操作说明](docs/SERVICE_CONTROL.md)。

## 快速开始

要求：macOS、Node.js 22.13+，以及已经完成 `codex login` 的 Codex/ChatGPT App。

模型边界：老板和员工的普通项目、微信固定项目均使用本机已登录的 ChatGPT 官方 Codex 订阅；项目配置固定为 `openai_http` + `https://chatgpt.com/backend-api/codex`，启动脚本会拒绝其他上游地址。老板新建的 `local_private` 隐私项目当前使用显式开启的本机回环 Qwen OpenAI-compatible 服务（配置统一使用 `LOCAL_QWEN_*`），不会作为普通项目或微信渠道的 fallback。

```bash
cd /Users/starwin/Documents/ChatGPT/codex-harness-remote
./bin/install-mac.sh
./bin/create-super-admin.sh
./bin/start-public.sh
```

老板打开 [老板登录](http://127.0.0.1:4310/boss/login)，员工打开 [员工登录](http://127.0.0.1:4310/employee)。`install-mac.sh` 会按 `package-lock.json` 自动安装锁定的 npm 运行依赖，并建立本地 memsearch/ONNX 环境，无需另行执行安装命令。

`install-mac.sh` 会把 `cloudflared` 安装或复制到本项目的 `.tools/cloudflared`；运行时拒绝引用其他项目的可执行文件。公网临时地址：

```bash
./bin/start-public.sh
```

本地服务与公网隧道使用独立 PID 和生命周期。关闭隧道不会关闭本地服务：

```bash
./bin/status.sh          # 查看本地与公网状态、当前公网地址
./bin/stop-tunnel.sh     # 只关闭公网，本地 4310 继续运行
./bin/start-tunnel.sh    # 只启动公网隧道
./bin/stop.sh            # 按顺序停止公网和本地服务
```

默认 macOS `launchd` 使用独立标签 `com.codex-harness-remote.server` 与 `com.codex-harness-remote.tunnel` 托管进程；退出启动终端不会停止服务。当前 Mac 使用显式 detached 模式，由相同脚本记录和核验进程身份；退出启动终端不停止，系统重启后需重新启动。日志位于 `~/Library/Logs/CodexHarnessRemote/`。

公网同样分为 `<公网地址>/boss/login` 与 `<公网地址>/employee`；老板登录后进入驾驶舱，并可打开 `/boss/workbench`。

首次生产部署推荐 Cloudflare named tunnel，并在 `.env` 设置 `PUBLIC_ORIGIN=https://codex.example.com`、`PUBLIC_TUNNEL_MODE=named`。若仍需从本机 HTTP 登录，保持 `COOKIE_SECURE=false`；公网请求会根据隧道的 HTTPS 转发头自动获得 Secure Cookie。详细步骤见 [公网部署指南](docs/PUBLIC_DEPLOYMENT.md)。

## 已实现

- 用户名/密码登录；scrypt 密码哈希；数据库只保存会话 token 的 SHA-256；HttpOnly、SameSite=Strict Cookie；CSRF、Origin 校验、登录限速与安全响应头。
- 员工只看到自己的项目和老板明确分享的项目。超级账户可以查看全局项目元数据，但不能凭管理员角色读取员工项目内容。
- 老板项目可同时授权多名员工；每名员工绑定独立 Git worktree。新授权会复制 owner 当前 HEAD、已跟踪修改和未跟踪文件，同时将老板在该项目已有的全部对话一次性 fork 为员工私有副本。双方后续对话互不影响；撤权先排空运行再关闭工作树，脏树保留且同一员工可恢复原授权。
- API 拒绝绝对路径、`..`、`.git` 等内部路径和越界符号链接；删除操作移动到 `.data/trash`，便于恢复。
- Codex app-server 只使用 stdio；不向浏览器提供原始 RPC；会话/turn 映射由服务端验证。
- Portal 启动的 Codex app-server 永久关闭原生长期记忆，并在 ready 前读取有效配置验证；业务长期记忆由 Portal 按用户隔离，Codex 自主调用 `memory_search/add/update/delete`（非关键词自动保存），复用 memsearch/Milvus，支持当前来源授权、引用、chat 开关、人工管理和分享确认。
- 关闭 Codex 内置 Shell、浏览器、插件、外部 MCP 和电脑控制；保留原生 apply-patch/diff、approval、plan、goal、skills 与子代理。动态 `workspace_*` 工具仍由后端做 ACL 和路径校验；通过校验的项目内文件变更会自动接受。
- 项目命令使用无秘密环境，并套用 macOS Seatbelt：默认不能读这台 Mac 的用户主目录或其他用户工作区；网络权限由超级管理员按用户开关。
- 命令超时、输出上限、进程/文件描述符上限、用户并发、全局并发、项目数和存储配额；员工项目硬上限 100，全局 Codex turn 硬上限 40，Portal 同时运行 11 个 root turn，默认 EXECUTE 可使用全部 11 席。
- 浏览器内项目/对话管理、同项目不同对话并发、流式 Codex 输出、可游标重放的语义事件、工具活动、停止 turn、文件树、编辑器、上传、可恢复删除。浏览器写入、任务快照和交付仍等待整个 access 空闲。
- 可拖拽调整项目栏、对话栏、文件栏以及文件树/预览区；支持 SVG/图片、DOT 配套 SVG、PDF、Excel、CSV/TSV、Markdown、JSON 和源代码预览。
- 独立老板驾驶舱：全局指标、员工创建/停用/重置密码、网络与配额、项目授权/worktree 生命周期和审计；原工作台保留给员工及老板自己的项目。
- 员工任务首页：老板 roadmap 拆分的线性任务、每个 chat 独立且默认 EXECUTE 的模式、项目内自动 approval、plan/diff/goal 展示和最终回复不可变提交快照；提交证据不随 chat/turn 删除，完整对话优先从 Codex thread 读取并由本地确定性消息快照兜底。

## 常用命令

```bash
npm test
npm run check
npm run gate
./bin/healthcheck.sh
./bin/status.sh
node src/cli.mjs list-users
node src/cli.mjs reset-password --username=superadmin
```

`npm run gate` 是合并前门控：先运行全部静态检查与单元测试，再用隔离数据库和协议兼容的假 App Server 完成老板/双员工授权、worktree 隔离、同 access 多 chat 并发与浏览器写锁、运行中项目删除阻断、任务提交审核、SSE 游标重放与跨对话/跨用户拒绝、撤权排空/恢复和 thread 故障恢复的真实 HTTP 端到端流程。

完整门控需要在 macOS 主机终端或等价 CI 中运行，因为它会监听临时 loopback 端口并启动嵌套 Seatbelt 来验证真实命令隔离；受限代理沙箱内不能用跳过这些用例来代替发布门控。

官方说明：Codex app-server 专用于把 Codex 嵌入富客户端，支持历史、审批和流式事件；其 WebSocket 传输仍为实验性，因此本项目选用稳定的本机 stdio，再由自己的 HTTPS/SSE 应用层对外提供服务。[Codex App Server 文档](https://learn.chatgpt.com/docs/app-server)

规范入口：[项目规格](spec/index.md) · [架构规格与强制约束](spec/architecture/index.md) · [实施报告](spec/report/index.md)

操作资料：[架构与安全边界（简版）](docs/ARCHITECTURE.md) · [用户记忆运维](docs/MEMORY.md) · [本地隐私项目](docs/LOCAL_PRIVATE_PROJECTS.md) · [超级管理员指南](docs/SUPER_ADMIN_GUIDE.md) · [公网部署指南](docs/PUBLIC_DEPLOYMENT.md)

## 多人 Work Graph

老板可由项目资料与员工能力生成工作图，自动分享项目、下发清单，按人工/辅助/自动方式验收与返工，完成后继续下发依赖任务。使用方式与运行开关见 [工作图操作指南](docs/WORK_GRAPH.md)，设计约束见 [多人工作图架构](spec/architecture/09-human-work-graph.md)。
