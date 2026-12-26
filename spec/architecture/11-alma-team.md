# Alma 团队模式

## 运行边界

Alma 的 Go 入口在原有服务启动前选择 `team` 子命令。团队模式只初始化独立路由、内嵌界面和指向单一回环 Portal 的 HTTP 客户端。其他子命令仍为原版行为，不能用于团队授权。构建和启动流程见 [本地指南](../../docs/ALMA_TEAM.md)。

```text
团队页面或 Portal H5
  → Alma team（当前连接的 HTTP / 私有 WebSocket）
  → Portal（会话、CSRF、角色、项目授权、私有聊天、配额和审计）
  → SQLite、授权工作树、队列及受沙箱约束的执行服务
```

- 复用 Alma 的 router、originguard、wshub、threadshttp、jsonx。团队模式禁止进入个人模式的全局缓存、Node 回退、全局消息广播、屏幕、终端及配对接口。未知路径默认拒绝。
- 入口仅限 IPv4 回环。固定 Host、同源写入和 WebSocket Origin，拒绝歧义路径。转发头采用白名单。仅重命名并转发当前端口的 Portal 会话 Cookie。前端和后端的 cookie 名不同，浏览器的同一主机跨端口不构成安全隔离，仍要求可信本机环境。
- Portal 管理授权和持久化。客户端不能通过提供 userId、路径、上游线程 ID 或项目 ID 代替授权。共享与撤销继续适用 [领域不变量](03-domain-model-and-invariants.md)。此模式不增加组织级身份系统或独立的模型账户。

## 协议与生命周期

| 团队接口 | 服务端行为 |
| --- | --- |
| GET `/api/workspaces`、`/api/threads` | Portal 通过 `GET /api/team/catalog` 返回一次同步读取的授权项目与本人的聊天摘要。按用户和当前 access ID 同时匹配，按会话计算数量。workspaceId 仅过滤现有授权。 |
| POST `/api/threads` | 仅接收 workspaceId、title。由 Portal 再次验证项目及 CSRF，创建绑定当前树的私有对话。 |
| GET `/api/threads/:id`、`/messages` 子资源 | 检查对话所有者、当前授权与线程映射。映射成 Alma 线性消息和 activePath。屏蔽宿主路径、原始元数据和上游 thread 标识。 |
| POST `/api/threads/:id/send` | 接收 text、clientRequestId。按原队列幂等入队，202 仅确认受理，回复须读取对话。 |
| GET `/api/workspaces/:id/files`、`/api/threads/:id/approvals` | 分别读取原有的授权文件树及待审批项。写入与审批操作使用完整 Portal 页面及既有接口。 |
| `/ws/threads?threadId=…` | 每连接独立通道。先通过 Portal `GET /api/chats/:id/cursor` 验权，随后每秒复验，更新仅发 thread_updated 信号，客户端重新读取已授权详情。会话失效、撤权或后端错误时关闭。 |

未选对话时页面定期复验项目及身份。切换页面、账号、选中对话或失去授权时中止旧请求并清理私有内容。正文渲染为文本，页面不保存凭据或历史。Portal 的 H5、任务、审批、记忆、管理员与文件路径沿用原有处理器及 SSE 撤权规则。协议覆盖本模式和原有 H5 所需的子集，未承诺原版桌面或手机客户端可直接登录。

### 未发送草稿

重复选择当前项目或对话不重置输入。页面隐藏或收到同站登录广播时，先移除私有界面，再用原有的会话和授权流程重新加载。未发送草稿仅可暂存在标签页内存中，且需要相同账号、相同会话、相同项目和对话、当前授权验证成功、输入框为空才恢复。已在发送的内容不自动重发。退出、撤权或换号后不得将草稿带入其他会话。
