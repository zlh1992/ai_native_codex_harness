# 2026-12-27 老板工作台 iOS 与 Android 客户端

| 字段 | 内容 |
| --- | --- |
| 状态 | 客户端已实现，分发待签名 |
| 日期 | 2026-12-27 |
| 负责人 | Codex |
| 关联目标 | 老板工作台 iOS 与 Android 客户端 |
| 影响范围 | 客户端、服务接入、构建、测试、运维 |
| 架构规格 | [索引](../architecture/index.md) · [强制约束](../architecture/02-project-constraints.md) · [信任边界](../architecture/04-security-and-trust-boundaries.md) · [门控](../architecture/07-e2e-release-contracts.md) |

## 背景与证据

基于 team_member 已发布到 Git 的 af6165a。现有老板 H5 已支持移动布局与恢复。参考 Alma 的工作台连接体验，优先复用现有服务与界面。

## 目标与非目标

### 目标

为老板端提供 iOS TestFlight 工程和 Android APK 工程，可扫描或输入可信 HTTPS 入口、在应用内登录与继续工作。

### 非目标

不修改员工端，不复制 Alma 全权限凭据、远程桌面或中继，不发布生产 Portal。

## 约束与风险

PRD-001、RUN-002/003、DAT-006、DEV-001 至 DEV-006。防止链接携带凭据、跨站跳转、下载泄露、会话串用。当前机器未发现 Xcode 与有效签名身份。

## 实施计划

1. 统一入口契约和原生客户端安全边界。
2. 分平台开发、接入扫码与附件，准备打包及外部签名流程。
3. 编译能验证的平台并跑边界用例、原有门控与文档检查。
4. 首轮远端 Android 标准构建已通过。macOS 15 运行器排队时间较长，改用 macOS 26，并增加 iPhoneOS Release 无签名编译。该检查不读取证书，不生成可分发的 IPA。

## 实际改动

- 老板驾驶舱增加「连接手机」，在同版本静态资源中加载锁定的 qrcode-generator 2.0.4。复用老板 H5 现有工作台和登录页，无打包内嵌生产网址。
- SwiftUI、WKWebView 和 VisionKit 负责 iOS 连接、浏览、扫码与导出。提供 XcodeGen 工程、隐私清单和分离的归档、导出、上传命令。Android 使用 Java、WebView、ZXing 和系统文件选择器。
- 两端共用可重建的图标设计。CI 对本分支执行模拟器构建与 Android 调试构建，禁止自动上传 Apple。操作见 [iOS](../../docs/MOBILE_IOS.md) 和 [Android](../../docs/MOBILE_ANDROID.md)。

## 数据、接口与安全影响

数据库、模型协议和账号 API 无迁移。扫码只传站点入口，凭据仍由现有登录页处理。原生侧保存站点和 WebView 会话，限制顶层导航及附件来源。换站清理本机状态。生产密钥、证书、APK、归档和生成工程不入库。

## 验证

| 命令或场景 | 结果 | 证据摘要 |
| --- | --- | --- |
| `npm run gate` | 通过 | macOS，215 单测和 20 E2E，零跳过 |
| `node --test test/mobile-connect.test.mjs` | 通过 | 2 项，入口脱敏、静态资源及 GIF |
| `swift mobile/Brand.swift` 和 `bash mobile/ios/scripts/check.sh` | 通过 | 79 项规则校验、Swift 解析、macOS WebKit 类型、plist、1024px RGB 图标 |
| `bash mobile/ios/scripts/check.sh --simulator` | 本机受限 | 只有命令行工具，缺 iOS SDK。无有效签名身份，未上传 |
| `bash mobile/android/scripts/check-qr.sh` | 通过 | 使用 JBR 21 和外部 ZXing Core 3.5.3，四方向均解码为预期地址 |
| 隔离临时构建目录执行 `bash build.sh && bash sign.sh && bash sample.sh` | 通过 | 本机无完整 Android SDK，独立链用 javac --release 17、android-all 15、AAPT2 8.7.3、D8 8.7.18 与 apksig 8.7.3。JUnit 5 组用例、调试包 v3 签名和资源对齐验证通过 |
| `git diff --check`、`git diff --cached --check`、Python pathlib 逐一解析变更 Markdown 相对链接 | 通过 | 无空白错误或断链 |

首轮 [GitHub Actions Android 任务](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51978765567/job/160710144286) 通过。标准命令 `gradle -p mobile/android --no-daemon :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease` 和二维码互通检查通过。下载并验证了制品摘要，其中调试 APK 的 SHA-256 为 `82397bf1b3d440997e9f4be7d520a01aedf6ecd8d9e3f43d53b5b458eeac3e64`。

第二轮 [双端 CI](https://github.com/zlh1992/ai_native_codex_harness/actions/runs/51980003685) 在提交 `f22edc9` 上全部通过。macOS 26 执行 `bash mobile/ios/scripts/check.sh --simulator` 并以 `xcodebuild -project Harness.xcodeproj -scheme Harness -configuration Release -destination 'generic/platform=iOS' -derivedDataPath "$RUNNER_TEMP/device" CODE_SIGNING_ALLOWED=NO build` 验证真机 SDK 的 Release 编译。Android 再次通过完整 Gradle 与二维码检查。交付的调试 APK 摘要为 `8445aaf266960db4c3f64053fc217f6b4a03e91f474aca50418848a5ac08e847`。已核验 GitHub 制品 SHA-256 和 APK 内的 Manifest、DEX 与资源表。

## 结论

已完成双端工程及调试 APK。本地 APK 的 SHA-256 为 `f1d2399b9e3e9bc96d8afae1c12f1abec23c3d29cdedfbc3efff7df8af7063d2`。临时签名密钥已销毁，其他签名的新版需先卸载此调试版。CI 构建的包会有不同的签名和摘要。

## 清理和回滚

验证仅使用隔离夹具。未切换公网实例。撤回本次提交并按原锁文件重新安装依赖、重启 Portal 可移除入口。测试机应在退出登录后卸载客户端。已导出的文件单独管理。

## 遗留事项

分发需适用的 Apple 开发者团队、应用记录及正式 Android 签名。尚需验证 Apple 签名归档、真机相机、真实网络登录、后台恢复与系统文件选择器。未声明已发布 TestFlight 或商店。
