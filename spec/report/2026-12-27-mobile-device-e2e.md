# 2026-12-27 老板端手机应用端到端复验

| 字段 | 内容 |
| --- | --- |
| 状态 | 完成 |
| 日期 | 2026-12-27 |
| 负责人 | Codex |
| 关联目标 | 两个分支尽量完成端到端测试，按复现问题最小修复 |
| 影响范围 | 原生模拟器、H5、CI、验证夹具 |
| 架构规格 | [强制约束](../architecture/02-project-constraints.md) · [信任边界](../architecture/04-security-and-trust-boundaries.md) · [门控](../architecture/07-e2e-release-contracts.md) |

## 背景与证据

现有工程在 GitHub 编译通过，原生端到端交互未验证。参见[前次报告](2026-12-27-boss-native-mobile.md)。

## 目标与非目标

### 目标

通过临时 HTTPS 站点、真实 Portal、iOS 和 Android 模拟器验证老板端登录及工作台，补跑移动 H5 核心回归。

### 非目标

不发布商店，不修改生产服务和本机账号，不使用生产内容，不引入无关重构。

## 约束与风险

遵守 PRD-001/002、RUN-001/002/003、DAT-006 和 DEV 约束。使用临时目录、随机测试账号和协议夹具。防范跨账号数据泄漏、凭据进入日志、测试配置混入正式构建。

## 实施计划

1. 核对远端基准与原有用例，补充可复跑的端到端场景。
2. 对明确复现的问题做最小改动并复验，不放松生产规则或原有发布门控。
3. 在 macOS 运行完整 gate，核对文档及提交，回读远端分支。

## 实际改动

- GitHub 的 [早期 iOS 任务](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51978765567/job/160710143785) 在分配运行器之前被取消。检查注释确认 ARM64 容量不足。曾改用 macOS 26 Intel 队列，下载并校验固定版本 XcodeGen，减少从源码构建工具的等待。
- 新增一次性 HTTPS 入口、模拟器测试及服务端校验。移动端必须自己完成登录、选择项目与对话、发送、展示本次回复、注销。独立验证一次入队和持久化的一问一答。操作见 [iOS](../../docs/MOBILE_IOS.md) 与 [Android](../../docs/MOBILE_ANDROID.md)。
- [Android 首次回归](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51981688467/job/160719396094) 收到回复，重载失败。手机恢复对话时等待不可见文件树，在 Linux 的文件沙箱返回 501 时中断。macOS Chrome 以相同错误重现。修复限老板手机布局，进入项目及回复结束时不再隐式加载隐藏的文件树，返回桌面宽度时补取。桌面显式文件操作及后端权限保持不变。
- iOS 初次尝试已完成原生地址确认，网页控件的辅助功能查找超时。将原生连接与清除交给 XCUITest，在同一模拟器上用应用宿主 XCTest 驱动真正的 PortalSession 与 WKWebView，增加重载复验。两项都通过且服务端回执完整才计为成功。
- [第二轮 Android](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51985056171/job/160730106959) 已通过 HTTPS、原生确认、登录、项目选择、发送、回复、重载和注销，服务端确认只接收一条消息。iOS Intel 模拟器在键盘输入和页面等待处报错，未记录到登录页成功响应。iOS 夹具改用具备 TLS SAN 的 localhost，在专用设备上先验证系统 HTTPS 连接，显式等待键盘和页面完成加载。改用 ARM64 运行器复测，正式包和后端认证规则均未变化。

## 数据、接口与安全影响

无数据迁移或生产协议变动。全程使用随机临时账号、数据库及假 Codex。仅 iPhone 专用模拟器及 Android 独立 e2e 包信任当次生成的证书，正常包仍采用系统 TLS 校验。只输出阶段、计数和结果。不得发布测试密钥或带测试数据的系统诊断附件。

## 验证

| 命令或场景 | 结果 | 证据摘要 |
| --- | --- | --- |
| `python3 test/live/boss-mobile.py` | 通过 | 修复前注入文件树故障可以复现，修复后恢复消息，并确认切回桌面加载文件。覆盖 320/390/568/820/1280px |
| `H5_BROWSER=webkit python3 test/live/boss-mobile.py` | 通过 | WebKit 复验同一套含移动触摸及桌面切换的场景 |
| `node mobile/e2e.mjs check` | 通过 | 本机证书、独立 Portal 启动和合成数据初始化 |
| `node mobile/e2e.mjs ios` | [通过](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51988725857/job/160741746139) | iPhone 模拟器两项测试通过。原生连接、清除连接、应用内 WKWebView 登录、项目与对话、回复、重载、注销均通过。另已编译未签名 iPhone Release |
| `node mobile/e2e.mjs android` | [通过](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51988725857/job/160741745955) | Android API 35 模拟器通过原生确认、WebView 登录、选项目与对话、收发、重载、注销。另通过单元测试、二维码解析及两种构建 |
| 本机 macOS WKWebView 交叉验证 | 通过 | 一次性 AppKit 测试加载同一 PortalSession 和测试交互脚本，在测试进程内对 localhost 校验临时根证书。未修改系统信任设置 |
| 本机 Chrome HTTPS 交互与系统 QR 解码 | 通过 | 一次性本地脚本，使用回环解析的合成域名和短期 TLS 证书。真实页面点击「连接手机」，用 CoreImage 解码 GIF 仅得到规范登录地址。实测登录、收发、刷新及注销，注销后 me 返回 401 |
| `node --test test/navigation.test.mjs` | 通过 | 16 项，含历史导航和过期请求隔离。首次将布局判断散落在调用处导致独立函数测试失败，已将判断收回文件加载逻辑，保留原测试 |
| `npm run gate` | 通过 | macOS 215 项单测及 20 项端到端测试，均无跳过 |
| `git diff --check`、`git diff --cached --check` 和 Python pathlib 相对链接校验 | 通过 | 无空白错误和断链 |

## 结论

[提交 5f34be2 的双端工作流](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51988725857) 全部通过。两端分别记录到登录页成功、登录成功、消息入队一次、注销成功，TLS 错误均为零。提交后从服务端核对各自的历史，均有一条用户消息和一条模拟回复。本机已验证手机恢复对话与桌面文件树显示。客户端加载站点的 H5，站点部署对应版本后才具备本次修复。

## 清理和回滚

临时服务、账号数据、证书、端口映射、测试包及模拟器在测试结束时清理。构建只上传普通调试 APK 和原有 JVM 测试报告。若需回滚此轮改动，可按倒序撤销 5f34be2、a595d5f、be29fd5，恢复原 H5 和工作流，无需迁移。

## 遗留事项

真机相机取景、系统文件选择器、正式签名及 TestFlight 分发不在模拟器范围内。模型后端采用协议夹具。
